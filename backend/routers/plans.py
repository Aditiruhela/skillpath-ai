"""
Authoritative roadmap progression routes: registration, retrieval, resource completion,
skill week additions, and server-side quiz grading/week unlocking.
"""

from fastapi import APIRouter, Depends, Request

from models.schemas import (
    AddWeekSkillRequest,
    HideKnownRequest,
    QuizRefreshRequest,
    QuizSubmitRequest,
    RegisterPlanRequest,
    ResourceStateUpdateRequest,
)
from services.auth_service import require_learner_id
from services.rate_limiter import enforce_rate_limit
from services.roadmap_service import (
    add_skill_week,
    get_plan_for_learner,
    list_plans_for_learner,
    prepare_week_quiz,
    refresh_week_quiz,
    register_plan,
    submit_week_quiz,
    update_hide_known,
    update_week_resource_state,
)

router = APIRouter(prefix="/api/plans", tags=["plans"])


@router.post("/register")
def register_plan_route(
    req: RegisterPlanRequest,
    learner_id: str = Depends(require_learner_id),
):
    return register_plan(learner_id, req)


@router.get("")
def list_plans_route(learner_id: str = Depends(require_learner_id)):
    return {"plans": list_plans_for_learner(learner_id)}


@router.get("/{plan_id}")
def get_plan_route(
    plan_id: str,
    learner_id: str = Depends(require_learner_id),
):
    return get_plan_for_learner(plan_id, learner_id)


@router.patch("/{plan_id}/hide-known")
def update_hide_known_route(
    plan_id: str,
    req: HideKnownRequest,
    learner_id: str = Depends(require_learner_id),
):
    return update_hide_known(plan_id, learner_id, req.hideKnown)


@router.post("/{plan_id}/weeks/add")
def add_skill_week_route(
    plan_id: str,
    req: AddWeekSkillRequest,
    learner_id: str = Depends(require_learner_id),
):
    return add_skill_week(plan_id, learner_id, req)


@router.post("/{plan_id}/weeks/{week_number}/resource")
def update_week_resource_route(
    plan_id: str,
    week_number: int,
    req: ResourceStateUpdateRequest,
    learner_id: str = Depends(require_learner_id),
):
    return update_week_resource_state(plan_id, week_number, learner_id, req)


@router.post("/{plan_id}/weeks/{week_number}/quiz/prepare")
async def prepare_quiz_route(
    plan_id: str,
    week_number: int,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    enforce_rate_limit("quiz_prepare", request, learner_id=learner_id)
    return await prepare_week_quiz(plan_id, week_number, learner_id)


@router.post("/{plan_id}/weeks/{week_number}/quiz/submit")
def submit_quiz_route(
    plan_id: str,
    week_number: int,
    req: QuizSubmitRequest,
    learner_id: str = Depends(require_learner_id),
):
    return submit_week_quiz(plan_id, week_number, learner_id, req.userAnswers)


@router.post("/{plan_id}/weeks/{week_number}/quiz/refresh")
def refresh_quiz_route(
    plan_id: str,
    week_number: int,
    req: QuizRefreshRequest,
    learner_id: str = Depends(require_learner_id),
):
    return refresh_week_quiz(plan_id, week_number, learner_id, req.questions)
