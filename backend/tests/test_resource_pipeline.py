"""
Unit & Integration Tests for Fast Resource Pipeline, Cached AI Skill Canonicalization,
Structured Unknown Skills, ProjectSpec Audit Rubrics, Lazy Quiz Prep, and Hide-Known State.
"""

import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

from database import get_db_path, init_db  # noqa: E402
from main import app, create_app, parse_allowed_origins  # noqa: E402
from models.schemas import ResourceBatchRequest, ResourceWeekTask  # noqa: E402
from services.audit_service import create_submission_job, reconcile_interrupted_audits  # noqa: E402
from services.auth_service import validate_auth_config, verify_learner_token  # noqa: E402
from services.gemini_client import (  # noqa: E402
    GeminiServiceError,
    _apply_model_generation_defaults,
    generate_structured_json,
)
from services.rate_limiter import clear_rate_limits  # noqa: E402
from services.resource_service import (  # noqa: E402
    build_resource_cache_key,
    clear_resource_runtime_state,
    generate_resources_batch,
    generate_resources_for_week,
)
from services.rubric_service import build_project_rubric  # noqa: E402
from services.skill_service import clear_skill_runtime_state, normalize_structured_skill_list  # noqa: E402


class ResourceAndDynamicSkillTests(unittest.TestCase):
    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._db_path = Path(self._tmp_dir.name) / "test_resources.db"
        self._prev_db = os.environ.get("SKILLPATH_DB_PATH")
        self._prev_database_path = os.environ.get("DATABASE_PATH")
        self._prev_key = os.environ.get("GEMINI_API_KEY")
        os.environ.pop("DATABASE_PATH", None)
        os.environ["SKILLPATH_DB_PATH"] = str(self._db_path)
        os.environ["GEMINI_API_KEY"] = "test-placeholder-key"
        init_db()
        clear_resource_runtime_state()
        clear_skill_runtime_state()
        clear_rate_limits()
        self.client = TestClient(app)
        sess = self.client.post("/api/session").json()
        self.token = sess["token"]
        self.learner_id = verify_learner_token(self.token)
        self.headers = {"X-Learner-Token": self.token}

    def tearDown(self):
        clear_resource_runtime_state()
        clear_skill_runtime_state()
        clear_rate_limits()
        if self._prev_db is not None:
            os.environ["SKILLPATH_DB_PATH"] = self._prev_db
        else:
            os.environ.pop("SKILLPATH_DB_PATH", None)
        if self._prev_database_path is not None:
            os.environ["DATABASE_PATH"] = self._prev_database_path
        else:
            os.environ.pop("DATABASE_PATH", None)
        if self._prev_key is not None:
            os.environ["GEMINI_API_KEY"] = self._prev_key
        else:
            os.environ.pop("GEMINI_API_KEY", None)
        self._tmp_dir.cleanup()

    def _register_sample_plan(self, hide_known=False, with_project_spec=False):
        payload = {
            "targetRole": "Quantum Simulation Architect",
            "planTrack": "Personalized Skill-Gap Track",
            "summary": "Custom plan using previously unseen skills.",
            "existingSkills": [
                {"id": "q-lang++", "name": "Q-Lang++"},
                {"id": "tensor-lattice v2.1", "name": "Tensor-Lattice v2.1"},
            ],
            "missingSkills": [
                {"id": "zyphoria-sdk", "name": "Zyphoria-SDK"},
                {"id": "cryo control / telemetry", "name": "Cryo Control / Telemetry"},
            ],
            "hideKnown": hide_known,
            "weeks": [
                {
                    "weekNumber": i,
                    "focusSkills": [{"id": skill_id, "name": skill_name}],
                    "title": f"Applying {skill_name}",
                    "description": f"Practical modules for {skill_name}.",
                    "learningObjectives": [f"Build using {skill_name}"],
                    "resources": [],
                    "estimatedHours": "6 hrs",
                    "miniProject": f"Implement a verified {skill_name} simulation runner with error handling.",
                    "projectSpec": (
                        {
                            "title": f"{skill_name} Verification Runner",
                            "description": f"Custom {skill_name} project spec",
                            "objectives": [f"Execute {skill_name} workflow"],
                            "technicalRequirements": [skill_name],
                            "expectedFilePatterns": [".py"],
                            "acceptanceCriteria": [f"Implements {skill_name} solver"],
                            "requiredFeatures": [
                                {
                                    "id": "custom_solver",
                                    "title": f"{skill_name} Solver",
                                    "description": f"Core {skill_name} execution",
                                    "category": "implementation",
                                    "signals": [skill_name.lower(), "solve("],
                                    "critical": True,
                                }
                            ],
                        }
                        if with_project_spec
                        else None
                    ),
                    "quiz": {"questions": []},
                }
                for i, (skill_id, skill_name) in enumerate(
                    [
                        ("zyphoria-sdk", "Zyphoria-SDK"),
                        ("cryo control / telemetry", "Cryo Control / Telemetry"),
                        ("optical pulse calibration", "Optical Pulse Calibration"),
                        ("distributed entanglement bus", "Distributed Entanglement Bus"),
                    ],
                    start=1,
                )
            ],
        }
        res = self.client.post("/api/plans/register", json=payload, headers=self.headers)
        self.assertEqual(res.status_code, 200)
        return res.json()

    def test_01_cache_hit_and_normalization(self):
        k1 = build_resource_cache_key("Quantum Simulation Architect", ["Zyphoria-SDK", "Cryo Control"], "Zyphoria Runtime", "Intermediate")
        k2 = build_resource_cache_key(" quantum   simulation architect ", ["cryo control", " zyphoria-sdk "], "  zyphoria runtime ", "intermediate")
        k3 = build_resource_cache_key("Quantum Simulation Architect", ["Zyphoria-SDK", "Cryo Control"], "Zyphoria Runtime", "Advanced")
        self.assertEqual(k1, k2)
        self.assertNotEqual(k1, k3)

        call_count = 0

        async def fake_llm(prompt, response_schema, system_instruction, timeout_seconds=18.0):
            nonlocal call_count
            call_count += 1
            return {
                "resources": [
                    {
                        "platform": "Official Documentation",
                        "recommendedTopic": "Zyphoria-SDK Core Runtime Reference",
                        "type": "Documentation",
                        "isPaid": False,
                    },
                    {
                        "platform": "MIT OpenCourseWare",
                        "recommendedTopic": "Cryo Telemetry & Signal Calibration",
                        "type": "Lecture Track",
                        "isPaid": False,
                    },
                ]
            }

        with patch("services.resource_service.generate_structured_json", side_effect=fake_llm):
            req = {
                "targetRole": "Quantum Simulation Architect",
                "existingSkills": [{"id": "q-lang++", "name": "Q-Lang++"}],
                "task": {
                    "weekNumber": 1,
                    "title": "Zyphoria Runtime",
                    "focusSkills": [{"id": "zyphoria-sdk", "name": "Zyphoria-SDK"}],
                    "difficulty": "Intermediate",
                },
            }
            r1 = self.client.post("/api/resources/single", json=req, headers=self.headers).json()
            self.assertEqual(r1["status"], "ready")
            self.assertFalse(r1["cached"])
            self.assertEqual(call_count, 1)

            req["targetRole"] = " quantum simulation architect "
            req["task"]["title"] = "  zyphoria runtime "
            r2 = self.client.post("/api/resources/single", json=req, headers=self.headers).json()
            self.assertEqual(r2["status"], "ready")
            self.assertTrue(r2["cached"])
            self.assertEqual(call_count, 1)

            from services import resource_service
            resource_service._MEMORY_CACHE.clear()
            r3 = self.client.post("/api/resources/single", json=req, headers=self.headers).json()
            self.assertTrue(r3["cached"])
            self.assertEqual(call_count, 1)

    def test_02_parallel_concurrency_and_single_flight_dedup(self):
        call_count = 0
        active_now = 0
        max_seen_concurrent = 0

        async def slow_fake_llm(prompt, response_schema, system_instruction, timeout_seconds=18.0):
            nonlocal call_count, active_now, max_seen_concurrent
            call_count += 1
            active_now += 1
            max_seen_concurrent = max(max_seen_concurrent, active_now)
            await asyncio.sleep(0.12)
            active_now -= 1
            return {
                "resources": [
                    {
                        "platform": "Reference Guide",
                        "recommendedTopic": f"Guide Reference #{call_count}",
                        "type": "Documentation",
                        "isPaid": False,
                    }
                ]
            }

        async def run_scenario():
            tasks = [
                ResourceWeekTask(weekNumber=i, title=f"Unseen Topic {i}", focusSkills=[{"id": f"skill-{i}", "name": f"UnseenSkill-{i}"}])
                for i in range(1, 7)
            ]
            req = ResourceBatchRequest(targetRole="Systems Architect", existingSkills=[], tasks=tasks)
            t0 = time.perf_counter()
            res = await generate_resources_batch(req)
            elapsed = time.perf_counter() - t0
            self.assertEqual(res["completed"], 6)
            self.assertEqual(res["failed"], 0)
            self.assertLessEqual(max_seen_concurrent, 3)
            self.assertGreaterEqual(max_seen_concurrent, 2)
            self.assertLess(elapsed, 0.55)

            call_count_before = call_count
            same_task = ResourceWeekTask(weekNumber=1, title="Concurrent Unseen Topic", focusSkills=["Helios-v3"])
            results = await asyncio.gather(
                generate_resources_for_week("Platform Engineer", [], same_task),
                generate_resources_for_week("Platform Engineer", [], same_task),
                generate_resources_for_week("Platform Engineer", [], same_task),
            )
            self.assertEqual(call_count - call_count_before, 1)
            for item in results:
                self.assertEqual(item["status"], "ready")

        with patch("services.resource_service.generate_structured_json", side_effect=slow_fake_llm):
            asyncio.run(run_scenario())

    def test_03_partial_failure_isolation_streaming_and_single_week_retry(self):
        plan = self._register_sample_plan(with_project_spec=True)
        plan_id = plan["id"]

        # Verify persisted projectSpec drove the audit rubric directly without domain hardcoding
        self.assertIn("Zyphoria-SDK Solver", plan["weeks"][0]["rubricSummary"]["requiredFeatures"])

        attempts_by_topic = {}

        async def partial_fail_llm(prompt, response_schema, system_instruction, timeout_seconds=18.0):
            if "Cryo Control" in prompt:
                count = attempts_by_topic.get("Cryo", 0) + 1
                attempts_by_topic["Cryo"] = count
                if count == 1:
                    raise GeminiServiceError(504, "AI request timed out.")
            return {
                "resources": [
                    {
                        "platform": "University Engineering Portal",
                        "recommendedTopic": "Practical Verification & Telemetry Course",
                        "type": "Course",
                        "isPaid": False,
                    }
                ]
            }

        with patch("services.resource_service.generate_structured_json", side_effect=partial_fail_llm):
            stream_res = self.client.post(
                "/api/resources/stream",
                json={
                    "planId": plan_id,
                    "targetRole": "Quantum Simulation Architect",
                    "existingSkills": [{"id": "q-lang++", "name": "Q-Lang++"}],
                    "tasks": [
                        {"weekNumber": 1, "title": "Applying Zyphoria-SDK", "focusSkills": ["Zyphoria-SDK"]},
                        {"weekNumber": 2, "title": "Applying Cryo Control / Telemetry", "focusSkills": ["Cryo Control / Telemetry"]},
                        {"weekNumber": 3, "title": "Applying Optical Pulse Calibration", "focusSkills": ["Optical Pulse Calibration"]},
                    ],
                },
                headers=self.headers,
            )
            self.assertEqual(stream_res.status_code, 200)
            chunks = [json.loads(line) for line in stream_res.text.strip().splitlines() if line.strip()]
            by_week = {c["weekNumber"]: c for c in chunks}

            self.assertEqual(by_week[1]["status"], "ready")
            self.assertEqual(by_week[3]["status"], "ready")
            self.assertEqual(by_week[2]["status"], "error")
            self.assertEqual(by_week[2]["errorCode"], "TIMEOUT")
            self.assertTrue(by_week[2]["retryable"])

            retry_res = self.client.post(
                "/api/resources/single",
                json={
                    "planId": plan_id,
                    "targetRole": "Quantum Simulation Architect",
                    "existingSkills": ["Q-Lang++"],
                    "bypassCache": True,
                    "task": {"weekNumber": 2, "title": "Applying Cryo Control / Telemetry", "focusSkills": ["Cryo Control / Telemetry"]},
                },
                headers=self.headers,
            ).json()
            self.assertEqual(retry_res["status"], "ready")
            self.assertEqual(len(retry_res["resources"]), 1)

    def test_04_lazy_quiz_explicit_error_and_valid_prep(self):
        plan = self._register_sample_plan(hide_known=True)
        self.assertTrue(plan["hideKnown"])
        plan_id = plan["id"]

        # When AI fails, quiz prep MUST return explicit 503 error instead of canned fake MCQs
        with patch("services.roadmap_service.generate_structured_json", side_effect=GeminiServiceError(503, "Service overloaded")):
            err_res = self.client.post(f"/api/plans/{plan_id}/weeks/1/quiz/prepare", headers=self.headers)
            self.assertEqual(err_res.status_code, 503)

        # When AI succeeds, 10 dynamic questions persist with answers stripped before submission
        fake_questions = {
            "questions": [
                {
                    "question": f"Zyphoria scenario {i + 1}",
                    "options": ["Option A", "Option B", "Option C", "Option D"],
                    "correctAnswerIndex": 1,
                    "explanation": "Option B handles fault isolation cleanly.",
                }
                for i in range(10)
            ]
        }
        with patch("services.roadmap_service.generate_structured_json", return_value=fake_questions):
            prep_res = self.client.post(f"/api/plans/{plan_id}/weeks/1/quiz/prepare", headers=self.headers)
            self.assertEqual(prep_res.status_code, 200)
            updated = prep_res.json()
            self.assertEqual(len(updated["weeks"][0]["quiz"]["questions"]), 10)
            self.assertNotIn("correctAnswerIndex", updated["weeks"][0]["quiz"]["questions"][0])

        patch_res = self.client.patch(
            f"/api/plans/{plan_id}/hide-known",
            json={"hideKnown": False},
            headers=self.headers,
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertFalse(patch_res.json()["hideKnown"])

    def test_05_dynamic_ai_skill_canonicalization_cached_and_legacy_compatible(self):
        # Legacy string arrays normalize cleanly into structured {id, name, normalizedKey} items
        legacy = normalize_structured_skill_list(["  Q-Lang++ ", "q-lang++", "Six Sigma Black Belt", "C# / .NET 9"])
        self.assertEqual([s["name"] for s in legacy], ["Q-Lang++", "Six Sigma Black Belt", "C# / .NET 9"])

        # Dynamic AI canonicalization resolves unseen semantic aliases / packed inputs ONCE and caches
        call_count = 0

        async def fake_canon(prompt, response_schema, system_instruction, timeout_seconds=12.0):
            nonlocal call_count
            call_count += 1
            return {
                "entries": [
                    {
                        "original": "alpha-net beta-ops",
                        "skills": [
                            {"id": "alpha-net", "name": "Alpha-Net", "aliases": []},
                            {"id": "betaops v2", "name": "BetaOps v2", "aliases": ["beta-ops"]},
                        ],
                    }
                ]
            }

        with patch("services.skill_service.generate_structured_json", side_effect=fake_canon):
            req_body = {
                "rawSkills": ["alpha-net beta-ops"],
                "targetSkills": ["Alpha-Net", "BetaOps v2", "Zyphoria-SDK"],
                "targetRole": "Orbital Ops Engineer",
            }
            r1 = self.client.post("/api/skills/canonicalize", json=req_body, headers=self.headers).json()
            self.assertTrue(r1["aiResolved"])
            self.assertFalse(r1["cached"])
            self.assertEqual([s["name"] for s in r1["skills"]], ["Alpha-Net", "BetaOps v2"])
            self.assertEqual(call_count, 1)

            # Second identical request hits persistent cache without calling Gemini again
            r2 = self.client.post("/api/skills/canonicalize", json=req_body, headers=self.headers).json()
            self.assertTrue(r2["cached"])
            self.assertEqual(call_count, 1)

        # Rubric derived generically from unknown project specs works without hardcoded domain map
        rubric = build_project_rubric(
            target_role="Bio-Polymer Lab Engineer",
            week_title="Viscosity Kinetic Solver",
            focus_skills=["BioPolymer-Sim v3"],
            mini_project="Build a viscosity kinetic solver module in Fortran or Julia.",
            learning_objectives=["Model temperature dependence"],
        )
        self.assertEqual(rubric["generatedBy"], "generic_spec_extractor")
        self.assertIn("biopolymer-sim v3", rubric["requiredTechnologies"])

    def test_06_gemini_quota_exhausted_no_loop_and_transient_retry(self):
        import httpx

        daily_calls = 0

        class _FakeAsyncClient:
            def __init__(self, responses):
                self._responses = responses

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def post(self, url, json=None, headers=None):
                nonlocal daily_calls
                daily_calls += 1
                idx = min(daily_calls - 1, len(self._responses) - 1)
                return self._responses[idx]

        daily_429_resp = httpx.Response(
            429,
            json={
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for free tier requests per day",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaValue": "20",
                                }
                            ],
                        },
                        {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "5200s"},
                    ],
                }
            },
        )

        # Daily quota exhaustion must NOT retry in a tight loop (strictly 1 upstream attempt)
        with patch("services.gemini_client.httpx.AsyncClient", return_value=_FakeAsyncClient([daily_429_resp])):
            r = self.client.post(
                "/api/generate",
                json={"payload": {"contents": [{"parts": [{"text": "Hello"}]}]}},
                headers=self.headers,
            )
        self.assertEqual(r.status_code, 429)
        self.assertEqual(daily_calls, 1)
        body = r.json()
        self.assertEqual(body["error"]["code"], "QUOTA_EXHAUSTED")
        self.assertFalse(body["error"]["retryable"])
        self.assertEqual(body["error"]["quotaScope"], "daily")
        self.assertEqual(body["error"]["retryAfterSeconds"], 5200)
        self.assertEqual(r.headers.get("retry-after"), "5200")
        self.assertIn("daily quota", body["error"]["message"].lower())

        # Temporary short rate-limit spike with RetryInfo <= 5s performs one bounded backoff retry
        daily_calls = 0
        transient_429 = httpx.Response(
            429,
            json={
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Requests per minute limit reached",
                    "details": [{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "1s"}],
                }
            },
        )
        ok_resp = httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]},
        )
        with (
            patch("services.gemini_client.httpx.AsyncClient", return_value=_FakeAsyncClient([transient_429, ok_resp])),
            patch("services.gemini_client.asyncio.sleep", new_callable=AsyncMock) as sleep_mock,
        ):
            r_ok = self.client.post(
                "/api/generate",
                json={"payload": {"contents": [{"parts": [{"text": "Hello"}]}]}},
                headers=self.headers,
            )
        self.assertEqual(r_ok.status_code, 200)
        self.assertEqual(daily_calls, 2)
        sleep_mock.assert_called_once()

    def test_07_production_security_cors_rate_limit_and_db_path(self):
        # 1. /api/generate requires valid signed X-Learner-Token
        r_anon = self.client.post(
            "/api/generate",
            json={"payload": {"contents": [{"parts": [{"text": "Hello"}]}]}},
        )
        self.assertEqual(r_anon.status_code, 401)

        r_forged = self.client.post(
            "/api/generate",
            json={"payload": {"contents": [{"parts": [{"text": "Hello"}]}]}},
            headers={"X-Learner-Token": "lrn_forged." + ("0" * 64)},
        )
        self.assertEqual(r_forged.status_code, 401)

        # 2. Application per-session rate limit returns 429 APP_RATE_LIMITED cleanly
        clear_rate_limits()
        with (
            patch.dict(os.environ, {"RATE_LIMIT_GENERATE_PER_MIN": "2"}, clear=False),
            patch(
                "main.generate_content_raw",
                new_callable=AsyncMock,
                return_value={"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]},
            ),
        ):
            for _ in range(2):
                ok_res = self.client.post(
                    "/api/generate",
                    json={"payload": {"contents": [{"parts": [{"text": "Hi"}]}]}},
                    headers=self.headers,
                )
                self.assertEqual(ok_res.status_code, 200)

            limited_res = self.client.post(
                "/api/generate",
                json={"payload": {"contents": [{"parts": [{"text": "Hi"}]}]}},
                headers=self.headers,
            )
        self.assertEqual(limited_res.status_code, 429)
        limited_body = limited_res.json()
        self.assertEqual(limited_body["error"]["code"], "APP_RATE_LIMITED")
        self.assertTrue(limited_body["error"]["retryable"])
        self.assertEqual(limited_body["error"]["quotaScope"], "application_rate_limit")
        self.assertGreaterEqual(int(limited_res.headers.get("retry-after", "0")), 1)
        clear_rate_limits()

        # 3. Production startup fails closed without secret/origins and enforces strict CORS
        with patch.dict(
            os.environ,
            {"ENVIRONMENT": "production", "SKILLPATH_SESSION_SECRET": "short", "ALLOWED_ORIGINS": ""},
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                validate_auth_config()
            with self.assertRaises(RuntimeError):
                parse_allowed_origins()

        with patch.dict(
            os.environ,
            {"ENVIRONMENT": "production", "ALLOWED_ORIGINS": "*"},
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                parse_allowed_origins()

        prod_db = Path(self._tmp_dir.name) / "prod_override.db"
        with patch.dict(
            os.environ,
            {
                "ENVIRONMENT": "production",
                "SKILLPATH_SESSION_SECRET": "prod-secret-minimum-32-chars-long-value",
                "ALLOWED_ORIGINS": "https://skillpath.example.com/",
                "DATABASE_PATH": str(prod_db),
            },
            clear=False,
        ):
            self.assertEqual(parse_allowed_origins(), ["https://skillpath.example.com"])
            self.assertEqual(get_db_path(), prod_db)
            prod_app = create_app()
            with TestClient(prod_app) as prod_client:
                allowed_pre = prod_client.options(
                    "/health",
                    headers={
                        "Origin": "https://skillpath.example.com",
                        "Access-Control-Request-Method": "GET",
                    },
                )
                self.assertEqual(allowed_pre.status_code, 200)
                self.assertEqual(
                    allowed_pre.headers.get("access-control-allow-origin"),
                    "https://skillpath.example.com",
                )
                self.assertNotEqual(
                    allowed_pre.headers.get("access-control-allow-credentials"),
                    "true",
                )

                blocked_pre = prod_client.options(
                    "/health",
                    headers={
                        "Origin": "https://evil.example.com",
                        "Access-Control-Request-Method": "GET",
                    },
                )
                self.assertIsNone(blocked_pre.headers.get("access-control-allow-origin"))

                health_ok = prod_client.get("/health")
                self.assertEqual(health_ok.status_code, 200)
                self.assertEqual(health_ok.json(), {"status": "ok", "database": "ok"})

        with patch("main.check_db_health", return_value=False):
            health_bad = self.client.get("/health")
        self.assertEqual(health_bad.status_code, 503)
        self.assertEqual(health_bad.json()["database"], "unavailable")

        # 4. Restart reconciliation cleans up stale PENDING/AUDITING submissions
        plan = self._register_sample_plan()
        res_complete = self.client.post(
            f"/api/plans/{plan['id']}/weeks/1/resource",
            json={"completed": True},
            headers=self.headers,
        )
        self.assertEqual(res_complete.status_code, 200)

        sub = create_submission_job(
            plan_id=plan["id"],
            week_number=1,
            learner_id=self.learner_id,
            raw_repo_url="https://github.com/octocat/Hello-World",
            schedule_background=False,
        )
        self.assertEqual(sub["status"], "PENDING")
        reconciled = reconcile_interrupted_audits()
        self.assertEqual(reconciled, 1)

        after_sub = self.client.get(f"/api/submissions/{sub['submissionId']}", headers=self.headers)
        self.assertEqual(after_sub.status_code, 200)
        sub_data = after_sub.json()["submission"]
        self.assertEqual(sub_data["status"], "AUDIT_FAILED")
        self.assertEqual(sub_data["errorCode"], "SERVER_RESTARTED")

    def test_08_thinking_defaults_and_skip_clean_canonicalize(self):
        # 1. Gemini 3 receives minimal thinkingLevel default while non-Gemini-3 strips thinkingConfig cleanly
        g3_body = _apply_model_generation_defaults(
            {"generationConfig": {"responseMimeType": "application/json"}},
            "gemini-3-flash-preview",
            default_thinking_level="minimal",
        )
        self.assertEqual(g3_body["generationConfig"]["thinkingConfig"], {"thinkingLevel": "minimal"})

        g25_body = _apply_model_generation_defaults(
            {"generationConfig": {"responseMimeType": "application/json", "thinkingConfig": {"thinkingLevel": "minimal"}}},
            "gemini-2.5-flash",
        )
        self.assertNotIn("thinkingConfig", g25_body["generationConfig"])

        # verify generate_structured_json forwards thinkingLevel="minimal" automatically on Gemini 3
        captured = {}

        async def _fake_raw(payload, system_instruction=None, timeout_seconds=120.0):
            captured["payload"] = payload
            return {"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]}

        with (
            patch.dict(os.environ, {"GEMINI_MODEL": "gemini-3-flash-preview"}, clear=False),
            patch("services.gemini_client.generate_content_raw", side_effect=_fake_raw),
        ):
            parsed = asyncio.run(
                generate_structured_json(
                    prompt="test",
                    response_schema={"type": "OBJECT", "properties": {"ok": {"type": "BOOLEAN"}}},
                    system_instruction="sys",
                    timeout_seconds=10.0,
                )
            )
        self.assertEqual(parsed, {"ok": True})
        self.assertEqual(captured["payload"]["generationConfig"]["thinkingConfig"], {"thinkingLevel": "minimal"})

        # 2. Clean disjoint single-token skills must NOT burn an unnecessary Gemini canonicalization call
        canon_calls = 0

        async def _fail_if_called(*args, **kwargs):
            nonlocal canon_calls
            canon_calls += 1
            return {"entries": []}

        with patch("services.skill_service.generate_structured_json", side_effect=_fail_if_called):
            res_clean = self.client.post(
                "/api/skills/canonicalize",
                json={
                    "rawSkills": ["Python", "SQL"],
                    "targetSkills": ["FastAPI", "Docker"],
                    "targetRole": "Backend Developer",
                },
                headers=self.headers,
            )
        self.assertEqual(res_clean.status_code, 200)
        body_clean = res_clean.json()
        self.assertFalse(body_clean["aiResolved"])
        self.assertEqual(canon_calls, 0)
        self.assertEqual([s["name"] for s in body_clean["skills"]], ["Python", "SQL"])


if __name__ == "__main__":
    unittest.main()
