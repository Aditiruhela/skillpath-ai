"""
GitHub project submission and automated audit status/history routes.
"""

from fastapi import APIRouter, Depends, Request

from models.schemas import ProjectSubmitRequest
from services.audit_service import (
    create_submission_job,
    get_submission_for_learner,
    get_submission_history_for_week,
)
from services.auth_service import require_learner_id
from services.rate_limiter import enforce_rate_limit

router = APIRouter(prefix="/api", tags=["audits"])


@router.post("/plans/{plan_id}/weeks/{week_number}/project/submit")
async def submit_project_for_audit_route(
    plan_id: str,
    week_number: int,
    req: ProjectSubmitRequest,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    """Submit or resubmit a GitHub repository URL and start an automated backend audit."""
    enforce_rate_limit("audit_submit", request, learner_id=learner_id)
    submission = create_submission_job(
        plan_id=plan_id,
        week_number=week_number,
        learner_id=learner_id,
        raw_repo_url=req.repoUrl,
        schedule_background=True,
    )
    return {"submission": submission}


@router.get("/plans/{plan_id}/weeks/{week_number}/project/submissions")
def get_week_submissions_route(
    plan_id: str,
    week_number: int,
    learner_id: str = Depends(require_learner_id),
):
    """Return full audit attempt history for a specific project week."""
    history = get_submission_history_for_week(plan_id, week_number, learner_id)
    return {"submissions": history}


@router.get("/submissions/{submission_id}")
def get_submission_status_route(
    submission_id: str,
    learner_id: str = Depends(require_learner_id),
):
    """Poll the live audit status and detailed rubric findings for a submission."""
    return {"submission": get_submission_for_learner(submission_id, learner_id)}
