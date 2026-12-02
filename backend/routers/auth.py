"""
Session endpoint issuing HMAC-signed learner tokens.
"""

from typing import Optional

from fastapi import APIRouter, Header, Request

from services.auth_service import issue_learner_token, verify_learner_token
from services.rate_limiter import enforce_rate_limit

router = APIRouter(prefix="/api", tags=["session"])


@router.post("/session")
def create_or_verify_session(
    request: Request,
    x_learner_token: Optional[str] = Header(default=None, alias="X-Learner-Token"),
):
    """Return an existing verified learner session or issue a new signed token."""
    existing_id = verify_learner_token(x_learner_token)
    if existing_id:
        return {"learnerId": existing_id, "token": x_learner_token}

    enforce_rate_limit("session", request)
    learner_id, token = issue_learner_token()
    return {"learnerId": learner_id, "token": token}
