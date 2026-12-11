"""
Authoritative server-side roadmap state, progression locking, and quiz grading service.
All lock/unlock and verification transitions happen exclusively on the backend.
"""

import asyncio
import json
import secrets
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException

from database import get_db
from models.schemas import (
    AddWeekSkillRequest,
    RegisterPlanRequest,
    ResourceStateUpdateRequest,
)
from services.audit_service import _serialize_submission
from services.gemini_client import GeminiServiceError, generate_structured_json
from services.roadmap_validator import compute_learning_budget, sanitize_scope_plan, validate_roadmap_structure
from services.rubric_service import build_project_rubric
from services.skill_service import normalize_structured_skill_list, skill_display_names


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sanitize_quiz_for_client(quiz_dict: dict[str, Any], quiz_submitted: bool) -> dict[str, Any]:
    """Strip correctAnswerIndex before quiz submission so answers are never leaked to the browser."""
    questions = quiz_dict.get("questions", [])
    sanitized = []
    for q in questions:
        item = {
            "question": q.get("question", ""),
            "options": q.get("options", []),
        }
        if quiz_submitted:
            item["correctAnswerIndex"] = q.get("correctAnswerIndex")
            item["explanation"] = q.get("explanation", "")
            item["wasCorrect"] = bool(q.get("wasCorrect", False))
        sanitized.append(item)
    return {"questions": sanitized}


def _serialize_plan(conn, plan_row) -> dict[str, Any]:
    week_rows = conn.execute(
        "SELECT * FROM plan_weeks WHERE plan_id = ? ORDER BY week_number ASC",
        (plan_row["id"],),
    ).fetchall()

    weeks_out = []
    verified_projects = 0
    passed_quizzes = 0

    for w in week_rows:
        quiz_data = json.loads(w["quiz_json"])
        user_answers = json.loads(w["user_answers_json"])
        quiz_submitted = w["quiz_score"] is not None
        if w["project_verified"]:
            verified_projects += 1
        if w["quiz_passed"]:
            passed_quizzes += 1

        submissions = conn.execute(
            """
            SELECT * FROM project_submissions
            WHERE plan_id = ? AND week_number = ?
            ORDER BY attempt_number DESC LIMIT 10
            """,
            (plan_row["id"], w["week_number"]),
        ).fetchall()

        latest_sub = _serialize_submission(submissions[0]) if submissions else None
        history = [
            {
                "submissionId": s["id"],
                "attemptNumber": s["attempt_number"],
                "repoUrl": s["repo_url"],
                "commitSha": s["commit_sha"],
                "status": s["status"],
                "score": s["score"],
                "submittedAt": s["submitted_at"],
                "auditCompletedAt": s["audit_completed_at"],
                "feedback": s["feedback"],
            }
            for s in submissions
        ]

        rubric = json.loads(w["rubric_json"])
        week_keys = set(w.keys())
        prereq_skills = (
            json.loads(w["prerequisite_skills_json"])
            if "prerequisite_skills_json" in week_keys and w["prerequisite_skills_json"]
            else []
        )
        depth_level = (w["depth_level"] if "depth_level" in week_keys else "") or ""

        weeks_out.append({
            "weekNumber": w["week_number"],
            "focusSkills": normalize_structured_skill_list(json.loads(w["focus_skills_json"])),
            "title": w["title"],
            "description": w["description"],
            "depthLevel": depth_level,
            "prerequisiteSkills": prereq_skills if isinstance(prereq_skills, list) else [],
            "learningObjectives": json.loads(w["learning_objectives_json"]),
            "objectivesCompleted": json.loads(w["objectives_completed_json"]),
            "resources": json.loads(w["resources_json"]),
            "selectedResourceIndex": w["selected_resource_index"],
            "estimatedHours": w["estimated_hours"],
            "miniProject": w["mini_project"],
            "rubricSummary": {
                "domain": rubric.get("domain"),
                "requiredTechnologies": rubric.get("requiredTechnologies", []),
                "functionalExpectations": rubric.get("functionalExpectations", []),
                "requiredFeatures": [f.get("title") for f in rubric.get("requiredFeatures", [])],
            },
            "unlocked": bool(w["unlocked"]),
            "resourceCompleted": bool(w["resource_completed"]),
            "projectStatus": w["project_status"],
            "projectVerified": bool(w["project_verified"]),
            "miniProjectSubmitted": bool(w["project_verified"]),
            "miniProjectSubmission": latest_sub["repoUrl"] if latest_sub else "",
            "latestSubmission": latest_sub,
            "submissionHistory": history,
            "quizPassed": bool(w["quiz_passed"]),
            "quizScore": w["quiz_score"],
            "userAnswers": user_answers,
            "quiz": _sanitize_quiz_for_client(quiz_data, quiz_submitted),
        })

    total_weeks = len(weeks_out)
    # Each week earns 50% upon GitHub project verification and 100% upon passing quiz
    progress_units = sum(
        (0.5 if w["projectVerified"] else 0.0) + (0.5 if w["quizPassed"] else 0.0)
        for w in weeks_out
    )
    progress_percent = round((progress_units / total_weeks) * 100) if total_weeks > 0 else 0

    plan_keys = set(plan_row.keys())
    hours_per_day = plan_row["hours_per_day"] if "hours_per_day" in plan_keys else None
    total_budget_hours = plan_row["total_budget_hours"] if "total_budget_hours" in plan_keys else None
    raw_scope = (
        json.loads(plan_row["scope_plan_json"])
        if "scope_plan_json" in plan_keys and plan_row["scope_plan_json"]
        else {}
    )
    scope_plan = (
        sanitize_scope_plan(
            raw_scope,
            target_role=plan_row["target_role"],
            duration_weeks=total_weeks or None,
            hours_per_day=hours_per_day,
            total_budget_hours=total_budget_hours,
        )
        if (isinstance(raw_scope, dict) and raw_scope) or hours_per_day is not None
        else {}
    )
    learning_budget = (
        compute_learning_budget(total_weeks, hours_per_day)
        if hours_per_day is not None and total_weeks > 0
        else None
    )

    out = {
        "id": plan_row["id"],
        "targetRole": plan_row["target_role"],
        "planTrack": plan_row["plan_track"],
        "summary": plan_row["summary"],
        "existingSkills": normalize_structured_skill_list(json.loads(plan_row["existing_skills_json"])),
        "missingSkills": normalize_structured_skill_list(json.loads(plan_row["missing_skills_json"])),
        "totalWeeks": total_weeks,
        "hideKnown": bool(plan_row["hide_known"]),
        "createdAt": plan_row["created_at"],
        "progress": {
            "percent": progress_percent,
            "verifiedProjects": verified_projects,
            "passedQuizzes": passed_quizzes,
            "totalWeeks": total_weeks,
        },
        "weeks": weeks_out,
    }
    if hours_per_day is not None:
        out["hoursPerDay"] = hours_per_day
    if total_budget_hours is not None:
        out["totalBudgetHours"] = total_budget_hours
    elif learning_budget:
        out["totalBudgetHours"] = learning_budget["totalBudgetHours"]
    if learning_budget:
        out["learningBudget"] = learning_budget
    if scope_plan:
        out["scopePlan"] = scope_plan
    return out


def register_plan(learner_id: str, req: RegisterPlanRequest) -> dict[str, Any]:
    """
    Register a new roadmap in SQLite with server-generated rubrics and strict
    initial locking (only Week 1 unlocked, all project verifications NOT_SUBMITTED).
    If the plan already exists for this learner, returns the authoritative stored state.
    """
    now_iso = _utc_now_iso()
    plan_id = req.id if req.id and req.id.startswith("plan_") else f"plan_{secrets.token_hex(8)}"

    with get_db() as conn:
        existing = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if existing:
            if existing["learner_id"] != learner_id:
                plan_id = f"plan_{secrets.token_hex(8)}"
            else:
                return _serialize_plan(conn, existing)

        structured_existing = normalize_structured_skill_list(req.existingSkills)
        structured_missing = normalize_structured_skill_list(req.missingSkills)
        eff_weeks = req.requestedDurationWeeks or len(req.weeks)
        budget_info = (
            compute_learning_budget(eff_weeks, req.hoursPerDay)
            if req.hoursPerDay is not None and eff_weeks >= 1
            else {}
        )
        eff_total_budget = (
            req.totalBudgetHours
            if req.totalBudgetHours is not None
            else budget_info.get("totalBudgetHours")
        )
        scope_plan = (
            sanitize_scope_plan(
                req.scopePlan,
                target_role=req.targetRole,
                duration_weeks=eff_weeks,
                hours_per_day=req.hoursPerDay,
                total_budget_hours=eff_total_budget,
            )
            if (req.scopePlan or req.hoursPerDay is not None)
            else {}
        )

        validation_payload = {
            "targetRole": req.targetRole,
            "summary": req.summary,
            "requestedDurationWeeks": req.requestedDurationWeeks,
            "hoursPerDay": req.hoursPerDay,
            "scopePlan": scope_plan,
            "existingSkills": structured_existing,
            "weeks": [w.model_dump() for w in req.weeks],
        }
        validation = validate_roadmap_structure(
            validation_payload,
            requested_weeks=req.requestedDurationWeeks,
            expected_existing=structured_existing,
            hours_per_day=req.hoursPerDay,
            strict_duration=bool(isinstance(req.scopePlan, dict) and req.scopePlan),
        )
        if not validation["valid"]:
            raise HTTPException(
                status_code=422,
                detail="; ".join(validation["errors"][:3]) or "Generated roadmap failed structural validation.",
            )

        created_at = req.createdAt or datetime.now(timezone.utc).strftime("%b %d, %Y")
        conn.execute(
            """
            INSERT INTO plans (
                id, learner_id, target_role, plan_track, summary,
                existing_skills_json, missing_skills_json, total_weeks,
                hide_known, hours_per_day, total_budget_hours, scope_plan_json,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                plan_id,
                learner_id,
                req.targetRole,
                req.planTrack or "Personalized Skill-Gap Track",
                req.summary,
                json.dumps(structured_existing),
                json.dumps(structured_missing),
                len(req.weeks),
                1 if req.hideKnown else 0,
                req.hoursPerDay,
                eff_total_budget,
                json.dumps(scope_plan),
                created_at,
                now_iso,
            ),
        )

        sorted_weeks = sorted(req.weeks, key=lambda w: w.weekNumber)
        for idx, w in enumerate(sorted_weeks):
            week_num = idx + 1
            structured_focus = normalize_structured_skill_list(w.focusSkills)
            focus_names = skill_display_names(structured_focus)
            rubric = build_project_rubric(
                target_role=req.targetRole,
                week_title=w.title,
                focus_skills=focus_names,
                mini_project=w.miniProject,
                learning_objectives=w.learningObjectives,
                project_spec=w.projectSpec,
            )
            questions = (w.quiz or {}).get("questions", [])
            obj_len = len(w.learningObjectives) if w.learningObjectives else 3
            prereq_list = [str(p).strip() for p in (w.prerequisiteSkills or []) if str(p).strip()][:10]

            conn.execute(
                """
                INSERT INTO plan_weeks (
                    plan_id, week_number, title, description, focus_skills_json,
                    learning_objectives_json, objectives_completed_json, resources_json,
                    selected_resource_index, estimated_hours, mini_project, rubric_json,
                    depth_level, prerequisite_skills_json,
                    unlocked, resource_completed, project_status, project_verified,
                    quiz_json, quiz_passed, quiz_score, user_answers_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, 'NOT_SUBMITTED', 0, ?, 0, NULL, ?)
                """,
                (
                    plan_id,
                    week_num,
                    w.title,
                    w.description,
                    json.dumps(structured_focus),
                    json.dumps(w.learningObjectives),
                    json.dumps([False] * obj_len),
                    json.dumps(w.resources),
                    w.estimatedHours,
                    w.miniProject,
                    json.dumps(rubric),
                    (w.depthLevel or "").strip()[:60],
                    json.dumps(prereq_list),
                    1 if week_num == 1 else 0,
                    json.dumps({"questions": questions}),
                    json.dumps([-1] * max(len(questions), 10)),
                ),
            )

        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, plan_row)


def get_plan_for_learner(plan_id: str, learner_id: str) -> dict[str, Any]:
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized access to roadmap.")
        return _serialize_plan(conn, plan_row)


def list_plans_for_learner(learner_id: str) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM plans WHERE learner_id = ? ORDER BY updated_at DESC",
            (learner_id,),
        ).fetchall()
        return [_serialize_plan(conn, r) for r in rows]


def update_week_resource_state(
    plan_id: str,
    week_number: int,
    learner_id: str,
    req: ResourceStateUpdateRequest,
) -> dict[str, Any]:
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT * FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (plan_id, week_number),
        ).fetchone()
        if not week_row:
            raise HTTPException(status_code=404, detail="Roadmap week not found.")
        if not week_row["unlocked"]:
            raise HTTPException(status_code=403, detail="This week is locked until the previous week is completed.")

        updates = []
        params: list[Any] = []
        if req.completed is not None:
            updates.append("resource_completed = ?")
            params.append(1 if req.completed else 0)
        if req.selectedResourceIndex is not None:
            updates.append("selected_resource_index = ?")
            params.append(req.selectedResourceIndex)
        if req.objectivesCompleted is not None:
            updates.append("objectives_completed_json = ?")
            params.append(json.dumps(req.objectivesCompleted))

        if updates:
            params.extend([plan_id, week_number])
            conn.execute(
                f"UPDATE plan_weeks SET {', '.join(updates)} WHERE plan_id = ? AND week_number = ?",
                params,
            )
            conn.execute("UPDATE plans SET updated_at = ? WHERE id = ?", (_utc_now_iso(), plan_id))

        return _serialize_plan(conn, plan_row)


def update_hide_known(plan_id: str, learner_id: str, hide_known: bool) -> dict[str, Any]:
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")
        conn.execute(
            "UPDATE plans SET hide_known = ?, updated_at = ? WHERE id = ?",
            (1 if hide_known else 0, _utc_now_iso(), plan_id),
        )
        updated = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, updated)


def add_skill_week(plan_id: str, learner_id: str, req: AddWeekSkillRequest) -> dict[str, Any]:
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        weeks = conn.execute(
            "SELECT week_number, quiz_passed FROM plan_weeks WHERE plan_id = ? ORDER BY week_number ASC",
            (plan_id,),
        ).fetchall()
        new_week_num = len(weeks) + 1
        all_prev_passed = all(bool(w["quiz_passed"]) for w in weeks)

        skill = req.skillName.strip()
        title = f"Mastery in {skill}"
        mini_project = f"Applied Implementation: Build a modular project demonstrating {skill} with error handling and README documentation."
        objectives = [
            f"Understand core principles of {skill}",
            f"Apply {skill} in practical implementation patterns",
            f"Verify competency through project execution and evaluation",
        ]
        # Resources and quiz questions are populated dynamically via resource/quiz services
        resources: list[dict[str, Any]] = []
        structured_focus = normalize_structured_skill_list([skill])
        focus_names = skill_display_names(structured_focus)
        rubric = build_project_rubric(
            target_role=plan_row["target_role"],
            week_title=title,
            focus_skills=focus_names,
            mini_project=mini_project,
            learning_objectives=objectives,
        )
        questions = req.questions or []

        conn.execute(
            """
            INSERT INTO plan_weeks (
                plan_id, week_number, title, description, focus_skills_json,
                learning_objectives_json, objectives_completed_json, resources_json,
                selected_resource_index, estimated_hours, mini_project, rubric_json,
                unlocked, resource_completed, project_status, project_verified,
                quiz_json, quiz_passed, quiz_score, user_answers_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '6-8 hrs/week', ?, ?, ?, 0, 'NOT_SUBMITTED', 0, ?, 0, NULL, ?)
            """,
            (
                plan_id,
                new_week_num,
                title,
                f"Dedicated deep dive into fundamental mechanics, architectural patterns, and practical standards for {skill}.",
                json.dumps(structured_focus),
                json.dumps(objectives),
                json.dumps([False, False, False]),
                json.dumps(resources),
                mini_project,
                json.dumps(rubric),
                1 if all_prev_passed else 0,
                json.dumps({"questions": questions}),
                json.dumps([-1] * max(len(questions), 10)),
            ),
        )
        conn.execute(
            "UPDATE plans SET total_weeks = ?, updated_at = ? WHERE id = ?",
            (new_week_num, _utc_now_iso(), plan_id),
        )
        updated = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, updated)


def submit_week_quiz(
    plan_id: str,
    week_number: int,
    learner_id: str,
    user_answers: list[int],
) -> dict[str, Any]:
    """
    Grade quiz strictly on the backend ONLY after the GitHub project has been
    verified (ACCEPTED) by the automated auditor. Unlocks week_number + 1 on >= 8/10.
    """
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT * FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (plan_id, week_number),
        ).fetchone()
        if not week_row:
            raise HTTPException(status_code=404, detail="Roadmap week not found.")
        if not week_row["unlocked"]:
            raise HTTPException(status_code=403, detail="This week is locked.")
        if not week_row["project_verified"] or week_row["project_status"] != "ACCEPTED":
            raise HTTPException(
                status_code=403,
                detail="Your GitHub project must pass automated verification before taking this quiz.",
            )

        quiz_data = json.loads(week_row["quiz_json"])
        questions = quiz_data.get("questions", [])
        if len(user_answers) != len(questions):
            raise HTTPException(status_code=400, detail=f"Please answer all {len(questions)} questions.")
        if any(ans < 0 or ans >= len(questions[idx].get("options", [])) for idx, ans in enumerate(user_answers)):
            raise HTTPException(status_code=400, detail="All questions must have a valid selected option.")

        score = 0
        for idx, q in enumerate(questions):
            is_correct = user_answers[idx] == int(q.get("correctAnswerIndex", -1))
            q["wasCorrect"] = is_correct
            if is_correct:
                score += 1

        passed = score >= 8
        conn.execute(
            """
            UPDATE plan_weeks
            SET quiz_json = ?, quiz_score = ?, quiz_passed = ?, user_answers_json = ?
            WHERE plan_id = ? AND week_number = ?
            """,
            (
                json.dumps({"questions": questions}),
                score,
                1 if passed else 0,
                json.dumps(user_answers),
                plan_id,
                week_number,
            ),
        )

        if passed:
            conn.execute(
                "UPDATE plan_weeks SET unlocked = 1 WHERE plan_id = ? AND week_number = ?",
                (plan_id, week_number + 1),
            )

        conn.execute("UPDATE plans SET updated_at = ? WHERE id = ?", (_utc_now_iso(), plan_id))
        updated = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, updated)


_QUIZ_PREP_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "questions": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "question": {"type": "STRING"},
                    "options": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "correctAnswerIndex": {"type": "NUMBER"},
                    "explanation": {"type": "STRING"},
                },
                "required": ["question", "options", "correctAnswerIndex", "explanation"],
            },
        }
    },
    "required": ["questions"],
}

_INFLIGHT_QUIZ_PREP: dict[tuple[int, str, int], asyncio.Task] = {}


async def prepare_week_quiz(
    plan_id: str,
    week_number: int,
    learner_id: str,
) -> dict[str, Any]:
    """
    Lazily prepare a week's 10-question checkpoint quiz using Gemini so initial
    roadmap generation doesn't block on generating all weeks' MCQs upfront.
    Idempotent & deduplicated per (loop, plan_id, week_number); raises explicit 503 on failure.
    """
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT * FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (plan_id, week_number),
        ).fetchone()
        if not week_row:
            raise HTTPException(status_code=404, detail="Roadmap week not found.")

        existing_questions = json.loads(week_row["quiz_json"]).get("questions", [])
        if len(existing_questions) >= 1:
            return _serialize_plan(conn, plan_row)

        target_role = plan_row["target_role"]
        week_title = week_row["title"]
        focus_skills = skill_display_names(json.loads(week_row["focus_skills_json"]))
        objectives = json.loads(week_row["learning_objectives_json"])
        plan_keys = set(plan_row.keys())
        week_keys = set(week_row.keys())
        raw_scope = (
            json.loads(plan_row["scope_plan_json"])
            if "scope_plan_json" in plan_keys and plan_row["scope_plan_json"]
            else {}
        )
        deferred_topics = (raw_scope.get("deferredTopics") or []) if isinstance(raw_scope, dict) else []
        achievable_outcome = str(raw_scope.get("achievableOutcome") or "") if isinstance(raw_scope, dict) else ""
        depth_level = (week_row["depth_level"] if "depth_level" in week_keys else "") or ""

    loop = asyncio.get_running_loop()
    inflight_key = (id(loop), plan_id, week_number)

    async def _generate_and_save() -> list[dict[str, Any]]:
        topic_label = ", ".join(focus_skills) if focus_skills else week_title
        scope_clauses: list[str] = []
        if depth_level:
            scope_clauses.append(f"Target Week Depth: {depth_level}")
        if achievable_outcome:
            scope_clauses.append(f"Roadmap Achievable Outcome: {achievable_outcome}")
        if deferred_topics:
            scope_clauses.append(
                f"Deferred / Out-of-Scope Topics (DO NOT test these): {', '.join(str(d) for d in deferred_topics[:10])}"
            )
        scope_block = ("\n" + "\n".join(scope_clauses) + "\n") if scope_clauses else "\n"

        prompt = (
            f'Generate exactly 10 technical interview-grade multiple-choice questions for role "{target_role}".\n'
            f'Module Topic (Week {week_number}): "{week_title}" (Skills: {topic_label}).\n'
            f'Objectives: {"; ".join(objectives[:3])}.{scope_block}'
            "Assess ONLY concepts taught in this scoped module and its objectives. "
            "Each question must be scenario-based with 4 distinct plausible options, a 0-based "
            "correctAnswerIndex (0-3), and a concise technical explanation."
        )
        system_instruction = (
            "You are a senior technical interviewer designing accurate, practical 10-question quizzes. "
            "Every question must test real applied understanding cleanly without generic templates."
        )

        validated: list[dict[str, Any]] = []
        try:
            raw = await generate_structured_json(
                prompt=prompt,
                response_schema=_QUIZ_PREP_SCHEMA,
                system_instruction=system_instruction,
                timeout_seconds=40.0,
            )
            for q in (raw.get("questions") or [])[:10]:
                opts = q.get("options") if isinstance(q, dict) else None
                idx = int(q.get("correctAnswerIndex", 0)) if isinstance(q, dict) else 0
                if isinstance(opts, list) and len(opts) >= 2 and q.get("question"):
                    safe_idx = idx if 0 <= idx < len(opts) else 0
                    validated.append({
                        "question": str(q["question"]).strip(),
                        "options": [str(o).strip() for o in opts[:4]],
                        "correctAnswerIndex": safe_idx,
                        "explanation": str(q.get("explanation") or "").strip(),
                    })
        except GeminiServiceError as exc:
            status_code = exc.status_code if exc.status_code in (429, 502, 503, 504) else 503
            raise HTTPException(status_code=status_code, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail="Quiz generation temporarily unavailable. Please retry.") from exc

        if len(validated) < 1:
            raise HTTPException(status_code=503, detail="AI returned no valid quiz questions. Please retry.")

        with get_db() as conn:
            current_week = conn.execute(
                "SELECT quiz_json FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
                (plan_id, week_number),
            ).fetchone()
            already = json.loads(current_week["quiz_json"]).get("questions", []) if current_week else []
            if not already:
                conn.execute(
                    """
                    UPDATE plan_weeks
                    SET quiz_json = ?, user_answers_json = ?
                    WHERE plan_id = ? AND week_number = ?
                    """,
                    (
                        json.dumps({"questions": validated}),
                        json.dumps([-1] * len(validated)),
                        plan_id,
                        week_number,
                    ),
                )
                conn.execute("UPDATE plans SET updated_at = ? WHERE id = ?", (_utc_now_iso(), plan_id))

        return validated

    if inflight_key in _INFLIGHT_QUIZ_PREP:
        await asyncio.shield(_INFLIGHT_QUIZ_PREP[inflight_key])
    else:
        task = asyncio.create_task(_generate_and_save())
        _INFLIGHT_QUIZ_PREP[inflight_key] = task

        def _cleanup(_t, k=inflight_key):
            if _INFLIGHT_QUIZ_PREP.get(k) is _t:
                _INFLIGHT_QUIZ_PREP.pop(k, None)

        task.add_done_callback(_cleanup)
        await asyncio.shield(task)

    return get_plan_for_learner(plan_id, learner_id)


def refresh_week_quiz(
    plan_id: str,
    week_number: int,
    learner_id: str,
    questions: list[dict[str, Any]],
) -> dict[str, Any]:
    """Store adaptive retry quiz questions for an unpassed, project-verified week."""
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT * FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (plan_id, week_number),
        ).fetchone()
        if not week_row or not week_row["unlocked"] or not week_row["project_verified"]:
            raise HTTPException(status_code=403, detail="Week must be unlocked and project-verified to retry quiz.")
        if week_row["quiz_passed"]:
            raise HTTPException(status_code=400, detail="Quiz is already passed.")

        conn.execute(
            """
            UPDATE plan_weeks
            SET quiz_json = ?, quiz_score = NULL, quiz_passed = 0, user_answers_json = ?
            WHERE plan_id = ? AND week_number = ?
            """,
            (
                json.dumps({"questions": questions}),
                json.dumps([-1] * len(questions)),
                plan_id,
                week_number,
            ),
        )
        conn.execute("UPDATE plans SET updated_at = ? WHERE id = ?", (_utc_now_iso(), plan_id))
        updated = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, updated)

