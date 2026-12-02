"""
Help / Report Review Issue routes.
"""

from typing import Optional

from fastapi import APIRouter, Depends, Query

from models.schemas import ReviewIssueReportRequest
from services.auth_service import require_learner_id
from services.report_service import create_review_issue_report, list_reports_for_learner

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.post("")
def submit_review_issue_report_route(
    req: ReviewIssueReportRequest,
    learner_id: str = Depends(require_learner_id),
):
    report = create_review_issue_report(learner_id, req)
    return {"report": report}


@router.get("")
def list_review_issue_reports_route(
    planId: Optional[str] = Query(default=None),
    learner_id: str = Depends(require_learner_id),
):
    return {"reports": list_reports_for_learner(learner_id, planId)}
