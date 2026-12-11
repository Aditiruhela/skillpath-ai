"""
Deterministic Unit & Integration Tests for Duration-Aware Dynamic Scope Planning,
SQLite Backward-Compatible Migration, Downstream Scope Exclusion, Arbitrary Unseen Skills,
and Offline Quality Evaluation (0 Gemini API calls).
"""

import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

from database import init_db  # noqa: E402
from evals.roadmap_eval import (  # noqa: E402
    NOT_YET_MEASURED,
    compare_duration_pair,
    run_offline_evaluation,
)
from main import app  # noqa: E402
from models.schemas import ResourceWeekTask  # noqa: E402
from services.auth_service import verify_learner_token  # noqa: E402
from services.rate_limiter import clear_rate_limits  # noqa: E402
from services.resource_service import (  # noqa: E402
    build_resource_cache_key,
    clear_resource_runtime_state,
    generate_resources_for_week,
)
from services.roadmap_validator import (  # noqa: E402
    compute_learning_budget,
    validate_roadmap_structure,
)
from services.rubric_service import build_project_rubric_async  # noqa: E402
from services.skill_service import clear_skill_runtime_state  # noqa: E402


def _sample_week(num: int, skill_id: str, skill_name: str, title: str, project: str, prereqs=None, depth="Core Application"):
    return {
        "weekNumber": num,
        "focusSkills": [{"id": skill_id, "name": skill_name}],
        "depthLevel": depth,
        "prerequisiteSkills": prereqs or [],
        "title": title,
        "description": f"Deep scoped study of {skill_name}.",
        "learningObjectives": [
            f"Explain {skill_name} mechanisms",
            f"Build practical exercises using {skill_name}",
            f"Verify {title} edge cases",
        ],
        "resources": [],
        "estimatedHours": "12-14 hrs/week",
        "miniProject": project,
    }


def _sample_scope(target: str, duration: int, hours: float, deferred=None, dep_order=None):
    budget = compute_learning_budget(duration, hours)["totalBudgetHours"]
    return {
        "targetGoal": target,
        "startingContext": "Starting with basic problem-solving context.",
        "requestedDurationWeeks": duration,
        "hoursPerDay": hours,
        "totalBudgetHours": budget,
        "breadthAssessment": f"Scoped to {budget}h budget.",
        "depthStrategy": "Prioritize prerequisites before applied topics.",
        "dependencyOrder": dep_order or ["Skill Alpha", "Skill Beta"],
        "includedScope": dep_order or ["Skill Alpha", "Skill Beta"],
        "deferredTopics": deferred or [],
        "achievableOutcome": f"By the end of this roadmap, you should be able to apply {target} fundamentals within {budget}h.",
        "assumptions": ["Consistent daily study cadence."],
    }


class DurationScopePlanningTests(unittest.TestCase):
    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._db_path = Path(self._tmp_dir.name) / "test_duration.db"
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

    def test_01_learning_budget_calculation_and_boundaries(self):
        b4_low = compute_learning_budget(4, 1.0)
        b6_high = compute_learning_budget(6, 4.0)
        self.assertEqual(b4_low["weeklyHoursBudget"], 7.0)
        self.assertEqual(b4_low["totalBudgetHours"], 28.0)
        self.assertEqual(b6_high["weeklyHoursBudget"], 28.0)
        self.assertEqual(b6_high["totalBudgetHours"], 168.0)

        with self.assertRaises(ValueError):
            compute_learning_budget(0, 2.0)
        with self.assertRaises(ValueError):
            compute_learning_budget(25, 2.0)
        with self.assertRaises(ValueError):
            compute_learning_budget(4, 0.25)
        with self.assertRaises(ValueError):
            compute_learning_budget(4, 18.0)

    def test_02_validator_detects_mismatched_weeks_duplicates_deferred_leakage_and_prereq_inversion(self):
        # Mismatched duration + duplicate stretched week
        bad_plan = {
            "targetRole": "Systems Architect",
            "scopePlan": _sample_scope("Systems Architect", 4, 2.0, deferred=["Advanced Formal Proofs"]),
            "weeks": [
                _sample_week(1, "core-io", "Core I/O", "Buffered I/O Basics", "Build a Buffered I/O Basics CLI reader."),
                _sample_week(2, "core-io", "Core I/O", "Buffered I/O Basics", "Build a Buffered I/O Basics CLI reader."),
                _sample_week(3, "advanced-formal-proofs", "Advanced Formal Proofs", "Proof Engines", "Implement Proof Engines checks."),
            ],
        }
        res = validate_roadmap_structure(bad_plan, requested_weeks=4, hours_per_day=2.0, strict_duration=True)
        self.assertFalse(res["valid"])
        self.assertTrue(any("Requested 4 weeks" in e for e in res["errors"]))
        self.assertEqual(res["metrics"]["duplicateTopicCount"], 1)
        self.assertGreaterEqual(res["metrics"]["deferredLeakageCount"], 1)

        # Prerequisite ordering violation + tight budget overclaim
        inverted_plan = {
            "targetRole": "Unseen Discipline",
            "scopePlan": {
                **_sample_scope("Unseen Discipline", 2, 1.0, deferred=["Deep Research"], dep_order=["Foundational X", "Applied Y"]),
                "achievableOutcome": "Gain complete mastery of everything in 2 weeks.",
            },
            "weeks": [
                _sample_week(1, "applied-y", "Applied Y", "Applied Y Practice", "Create an Applied Y workflow.", prereqs=["Foundational X"]),
                _sample_week(2, "foundational-x", "Foundational X", "Foundational X Core", "Verify Foundational X exercises."),
            ],
        }
        res2 = validate_roadmap_structure(inverted_plan, requested_weeks=2, hours_per_day=1.0, strict_duration=True)
        self.assertTrue(res2["valid"])  # Structural fields present, semantic concerns surfaced in warnings
        self.assertGreaterEqual(res2["metrics"]["prerequisiteOrderViolations"], 1)
        self.assertTrue(any("claims broad mastery" in w for w in res2["warnings"]))

    def test_03_register_plan_enforces_422_and_persists_scope_and_arbitrary_unseen_skills(self):
        # Reject mismatched duration via HTTP 422
        bad_payload = {
            "id": "plan_bad_dur",
            "targetRole": "Bio-Polymer Acoustic Synthesis",
            "summary": "Scoped test",
            "requestedDurationWeeks": 4,
            "hoursPerDay": 2.0,
            "scopePlan": _sample_scope("Bio-Polymer Acoustic Synthesis", 4, 2.0, deferred=["Nano-Scale Cryo Imaging"]),
            "weeks": [
                _sample_week(1, "aerolattice-cad", "AeroLattice CAD", "AeroLattice Foundations", "Design an AeroLattice CAD mesh."),
                _sample_week(2, "piezomesh-v4", "PiezoMesh v4", "PiezoMesh Acoustic Modeling", "Simulate PiezoMesh v4 damping."),
            ],
        }
        bad_res = self.client.post("/api/plans/register", json=bad_payload, headers=self.headers)
        self.assertEqual(bad_res.status_code, 422)

        # Accept valid plan containing completely unseen domain & skill names (zero source edits)
        good_payload = {
            "id": "plan_unseen_ok",
            "targetRole": "Bio-Polymer Acoustic Synthesis",
            "summary": "By the end of this roadmap, you should be able to design basic PiezoMesh v4 acoustic structures.",
            "requestedDurationWeeks": 2,
            "hoursPerDay": 1.5,
            "scopePlan": _sample_scope(
                "Bio-Polymer Acoustic Synthesis",
                2,
                1.5,
                deferred=["Ultrasonic Implant Fabrication"],
                dep_order=["AeroLattice CAD", "PiezoMesh v4"],
            ),
            "existingSkills": [{"id": "polymer-chemistry-101", "name": "Polymer Chemistry 101"}],
            "missingSkills": [
                {"id": "aerolattice-cad", "name": "AeroLattice CAD"},
                {"id": "piezomesh-v4", "name": "PiezoMesh v4"},
            ],
            "weeks": [
                _sample_week(1, "aerolattice-cad", "AeroLattice CAD", "AeroLattice Geometry Core", "Generate an AeroLattice CAD lattice validator.", depth="Foundational"),
                _sample_week(2, "piezomesh-v4", "PiezoMesh v4", "PiezoMesh Wave Damping", "Build a PiezoMesh v4 simulation harness.", prereqs=["AeroLattice CAD"], depth="Core Application"),
            ],
        }
        ok_res = self.client.post("/api/plans/register", json=good_payload, headers=self.headers)
        self.assertEqual(ok_res.status_code, 200)
        created = ok_res.json()
        self.assertEqual(created["hoursPerDay"], 1.5)
        self.assertEqual(created["totalBudgetHours"], 21.0)
        self.assertEqual(created["scopePlan"]["deferredTopics"], ["Ultrasonic Implant Fabrication"])
        self.assertEqual(created["weeks"][0]["depthLevel"], "Foundational")
        self.assertEqual(created["weeks"][1]["prerequisiteSkills"], ["AeroLattice CAD"])
        self.assertEqual(created["weeks"][1]["focusSkills"][0]["name"], "PiezoMesh v4")

        fetched = self.client.get("/api/plans/plan_unseen_ok", headers=self.headers)
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json()["scopePlan"]["deferredTopics"], ["Ultrasonic Implant Fabrication"])

    def test_04_sqlite_migration_preserves_existing_legacy_roadmaps(self):
        legacy_db = Path(self._tmp_dir.name) / "legacy_pre_scope.db"
        with sqlite3.connect(legacy_db) as conn:
            conn.executescript(
                """
                CREATE TABLE plans (
                    id TEXT PRIMARY KEY,
                    learner_id TEXT NOT NULL,
                    target_role TEXT NOT NULL,
                    plan_track TEXT NOT NULL DEFAULT 'Personalized Skill-Gap Track',
                    summary TEXT NOT NULL,
                    existing_skills_json TEXT NOT NULL,
                    missing_skills_json TEXT NOT NULL,
                    total_weeks INTEGER NOT NULL,
                    hide_known INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE plan_weeks (
                    plan_id TEXT NOT NULL,
                    week_number INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL,
                    focus_skills_json TEXT NOT NULL,
                    learning_objectives_json TEXT NOT NULL,
                    objectives_completed_json TEXT NOT NULL,
                    resources_json TEXT NOT NULL,
                    selected_resource_index INTEGER NOT NULL DEFAULT 0,
                    estimated_hours TEXT NOT NULL,
                    mini_project TEXT NOT NULL,
                    rubric_json TEXT NOT NULL,
                    unlocked INTEGER NOT NULL DEFAULT 0,
                    resource_completed INTEGER NOT NULL DEFAULT 0,
                    project_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
                    project_verified INTEGER NOT NULL DEFAULT 0,
                    quiz_json TEXT NOT NULL,
                    quiz_passed INTEGER NOT NULL DEFAULT 0,
                    quiz_score INTEGER,
                    user_answers_json TEXT NOT NULL,
                    PRIMARY KEY (plan_id, week_number)
                );
                """
            )
            conn.execute(
                """
                INSERT INTO plans (id, learner_id, target_role, plan_track, summary, existing_skills_json, missing_skills_json, total_weeks, hide_known, created_at, updated_at)
                VALUES ('plan_legacy_01', ?, 'Legacy Engineer', 'Track', 'Saved before scope updates', '[]', '["OldSkill"]', 1, 0, 'Jan 01, 2026', '2026-01-01T00:00:00Z')
                """,
                (self.learner_id,),
            )
            conn.execute(
                """
                INSERT INTO plan_weeks (plan_id, week_number, title, description, focus_skills_json, learning_objectives_json, objectives_completed_json, resources_json, selected_resource_index, estimated_hours, mini_project, rubric_json, unlocked, resource_completed, project_status, project_verified, quiz_json, quiz_passed, quiz_score, user_answers_json)
                VALUES ('plan_legacy_01', 1, 'Legacy Module', 'Old desc', '["OldSkill"]', '["Obj 1"]', '[false]', '[]', 0, '8 hrs/week', 'Build legacy app', '{}', 1, 0, 'NOT_SUBMITTED', 0, '{"questions":[]}', 0, NULL, '[-1]')
                """
            )
        conn.close()

        os.environ["SKILLPATH_DB_PATH"] = str(legacy_db)
        init_db()

        res = self.client.get("/api/plans/plan_legacy_01", headers=self.headers)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["id"], "plan_legacy_01")
        self.assertEqual(data["weeks"][0]["title"], "Legacy Module")
        self.assertEqual(data["weeks"][0]["focusSkills"][0]["name"], "OldSkill")

    def test_05_downstream_scope_exclusion_in_resources_quiz_and_rubric(self):
        # 1. Cache key backwards-compatibility + scope differentiation
        k_plain = build_resource_cache_key("Role", ["SkillA"], "TopicA", "Intermediate")
        k_scoped = build_resource_cache_key(
            "Role",
            ["SkillA"],
            "TopicA",
            "Intermediate",
            hours_per_day=1.0,
            scope_plan={"deferredTopics": ["Advanced Z"]},
        )
        self.assertNotEqual(k_plain, k_scoped)

        captured_prompts = {}

        async def fake_res_llm(prompt, response_schema, system_instruction, timeout_seconds=18.0):
            captured_prompts["resource"] = prompt
            return {
                "resources": [
                    {
                        "platform": "Official Docs",
                        "recommendedTopic": "SkillA Core Guide",
                        "format": "Docs",
                        "estimatedMinutes": 35,
                        "searchQuery": "SkillA core guide",
                    }
                ]
            }

        async def run_async_checks():
            with patch("services.resource_service.generate_structured_json", side_effect=fake_res_llm):
                out = await generate_resources_for_week(
                    target_role="Custom Target",
                    existing_skills=[],
                    task=ResourceWeekTask(
                        weekNumber=1,
                        title="Core A",
                        focusSkills=["SkillA"],
                        difficulty="Foundational",
                        learningObjectives=["Learn SkillA"],
                    ),
                    hours_per_day=1.0,
                    scope_plan={
                        "achievableOutcome": "Build SkillA CLI",
                        "deferredTopics": ["Quantum Compiler Passes"],
                    },
                )
            self.assertEqual(out["status"], "ready")
            self.assertIn("Quantum Compiler Passes", captured_prompts["resource"])
            self.assertIn("1.0 hours/day", captured_prompts["resource"])

            async def fake_rubric_llm(prompt, response_schema, system_instruction, timeout_seconds=25.0):
                captured_prompts["rubric"] = prompt
                return {
                    "requiredTechnologies": ["SkillA"],
                    "requiredFeatures": [
                        {
                            "id": "feat_1",
                            "title": "CLI Feature",
                            "description": "Works cleanly",
                            "expectedFiles": ["main.py"],
                            "codeSignals": ["def run"],
                            "weight": 50,
                        }
                    ],
                    "expectedFiles": ["main.py"],
                    "codeSignals": ["def run"],
                    "functionalExpectations": ["Passes tests"],
                }

            with patch("services.rubric_service.generate_structured_json", side_effect=fake_rubric_llm):
                await build_project_rubric_async(
                    target_role="Custom Target",
                    week_title="Core A",
                    focus_skills=["SkillA"],
                    mini_project="Build SkillA CLI",
                    learning_objectives=["Learn SkillA"],
                    scope_plan={
                        "achievableOutcome": "Build SkillA CLI",
                        "deferredTopics": ["Quantum Compiler Passes"],
                    },
                )
            self.assertIn("Quantum Compiler Passes", captured_prompts["rubric"])

        import asyncio

        asyncio.run(run_async_checks())

        # Register scoped plan and verify quiz prep prompt includes deferred exclusion
        plan_res = self.client.post(
            "/api/plans/register",
            json={
                "id": "plan_quiz_scope",
                "targetRole": "Custom Target",
                "summary": "Scoped test",
                "requestedDurationWeeks": 1,
                "hoursPerDay": 1.0,
                "scopePlan": _sample_scope("Custom Target", 1, 1.0, deferred=["Kernel Hypervisor"], dep_order=["SkillA"]),
                "weeks": [_sample_week(1, "skilla", "SkillA", "SkillA Core", "Build a SkillA core checker.")],
            },
            headers=self.headers,
        )
        self.assertEqual(plan_res.status_code, 200)

        quiz_payload = {
            "questions": [
                {
                    "question": f"Scoped Q{i}?",
                    "options": ["A", "B", "C", "D"],
                    "correctAnswerIndex": 0,
                    "explanation": "Expl",
                }
                for i in range(10)
            ]
        }

        async def fake_quiz_llm(prompt, response_schema, system_instruction, timeout_seconds=40.0):
            captured_prompts["quiz"] = prompt
            return quiz_payload

        with patch("services.roadmap_service.generate_structured_json", side_effect=fake_quiz_llm):
            q_res = self.client.post("/api/plans/plan_quiz_scope/weeks/1/quiz/prepare", headers=self.headers)
        self.assertEqual(q_res.status_code, 200)
        self.assertIn("Kernel Hypervisor", captured_prompts["quiz"])
        self.assertIn("DO NOT test these", captured_prompts["quiz"])

    def test_06_offline_evaluation_harness_and_pairwise_truncation_detector(self):
        report = run_offline_evaluation()
        metrics = report["metrics"]
        self.assertEqual(metrics["schema_valid_rate"], 1.0)
        self.assertEqual(metrics["duration_compliance_rate"], 1.0)
        self.assertEqual(metrics["duplicate_topic_rate"], 0.0)
        self.assertEqual(metrics["project_alignment_rate"], 1.0)
        self.assertEqual(metrics["prerequisite_order_violation_rate"], 0.0)
        self.assertEqual(metrics["pairwise_duration_value_rate"], 1.0)
        self.assertTrue(report["personalizationDelta"]["adaptedForPriorSkills"])
        self.assertTrue(report["timeSensitivityDelta"]["timeSensitive"])
        self.assertEqual(metrics["live_average_generation_latency_ms"], NOT_YET_MEASURED)
        self.assertEqual(metrics["live_successful_generation_rate"], NOT_YET_MEASURED)

        # Verify pairwise evaluator explicitly catches naive truncation (6w where first 4w are identical copy + no new depth)
        naive_short = {
            "weeks": [
                _sample_week(1, "s1", "Skill 1", "T1", "P1"),
                _sample_week(2, "s2", "Skill 2", "T2", "P2"),
            ]
        }
        naive_long = {
            "weeks": [
                _sample_week(1, "s1", "Skill 1", "T1", "P1"),
                _sample_week(2, "s2", "Skill 2", "T2", "P2"),
                _sample_week(3, "s1", "Skill 1", "T1 Review", "P1 Review"),
            ]
        }
        cmp_res = compare_duration_pair(naive_short, naive_long)
        self.assertTrue(cmp_res["prefixTruncationDetected"])
        self.assertEqual(cmp_res["preference"], "longer_lacks_distinct_value")


if __name__ == "__main__":
    unittest.main(verbosity=2)
