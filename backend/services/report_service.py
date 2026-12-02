"""
Help / Report Review Issue persistence service.
Allows learners to flag automated audit verdicts for review with full traceability.
"""

import re
import secrets
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import HTTPException

from database import get_db
from models.schemas import ReviewIssueReportRequest


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sanitize_explanation(raw: str) -> str:
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", raw or "").strip()
    if len(cleaned) < 10:
        raise HTTPException(
            status_code=400,
            detail="Please provide at least 10 characters explaining why your project meets the requirements.",
        )
    return cleaned[:2000]


def _serialize_report(row) -> dict[str, Any]:
    return {
        "reportId": row["id"],
        "planId": row["plan_id"],
        "weekNumber": row["week_number"],
        "projectTitle": row["project_title"],
        "submissionId": row["submission_id"],
        "repoUrl": row["repo_url"],
        "auditStatus": row["audit_status"],
        "auditSummary": row["audit_summary"],
        "explanation": row["explanation"],
        "status": row["status"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def create_review_issue_report(learner_id: str, req: ReviewIssueReportRequest) -> dict[str, Any]:
    """Validate and persist a Help / Report Review Issue ticket tied to an audit."""
    explanation = _sanitize_explanation(req.explanation)

    with get_db() as conn:
        plan_row = conn.execute("SELECT learner_id FROM plans WHERE id = ?", (req.planId,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT * FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (req.planId, req.weekNumber),
        ).fetchone()
        if not week_row:
            raise HTTPException(status_code=404, detail="Roadmap week not found.")

        sub_row = None
        if req.submissionId:
            sub_row = conn.execute(
                "SELECT * FROM project_submissions WHERE id = ? AND plan_id = ? AND week_number = ?",
                (req.submissionId, req.planId, req.weekNumber),
            ).fetchone()
        if not sub_row:
            sub_row = conn.execute(
                """
                SELECT * FROM project_submissions
                WHERE plan_id = ? AND week_number = ?
                ORDER BY attempt_number DESC LIMIT 1
                """,
                (req.planId, req.weekNumber),
            ).fetchone()

        if not sub_row:
            raise HTTPException(
                status_code=400,
                detail="Please submit a GitHub repository for review before reporting an audit issue.",
            )

        report_id = f"rep_{secrets.token_hex(8)}"
        now_iso = _utc_now_iso()

        conn.execute(
            """
            INSERT INTO review_issue_reports (
                id, learner_id, plan_id, week_number, project_title,
                submission_id, repo_url, audit_status, audit_summary,
                explanation, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
            """,
            (
                report_id,
                learner_id,
                req.planId,
                req.weekNumber,
                week_row["title"],
                sub_row["id"],
                sub_row["repo_url"],
                sub_row["status"],
                sub_row["feedback"],
                explanation,
                now_iso,
                now_iso,
            ),
        )

        created = conn.execute("SELECT * FROM review_issue_reports WHERE id = ?", (report_id,)).fetchone()
        return _serialize_report(created)


def list_reports_for_learner(learner_id: str, plan_id: Optional[str] = None) -> list[dict[str, Any]]:
    with get_db() as conn:
        if plan_id:
            rows = conn.execute(
                """
                SELECT * FROM review_issue_reports
                WHERE learner_id = ? AND plan_id = ?
                ORDER BY created_at DESC
                """,
                (learner_id, plan_id),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM review_issue_reports
                WHERE learner_id = ?
                ORDER BY created_at DESC
                """,
                (learner_id,),
            ).fetchall()
        return [_serialize_report(r) for r in rows]
