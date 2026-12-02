"""
Skill canonicalization API routes backed by cached AI resolution.
"""

from fastapi import APIRouter, Depends, Request

from models.schemas import SkillCanonicalizeRequest
from services.auth_service import require_learner_id
from services.rate_limiter import enforce_rate_limit
from services.skill_service import canonicalize_skills_async

router = APIRouter(prefix="/api/skills", tags=["skills"])


@router.post("/canonicalize")
async def canonicalize_skills_route(
    req: SkillCanonicalizeRequest,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    enforce_rate_limit("skills", request, learner_id=learner_id)
    return await canonicalize_skills_async(
        raw_skills=req.rawSkills,
        target_skills=req.targetSkills,
        target_role=req.targetRole,
    )
