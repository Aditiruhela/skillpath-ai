"""
Fast resource generation routes supporting NDJSON progressive streaming,
concurrent batch fetching, single-week retry, and persistence.
"""

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from database import get_db
from models.schemas import (
    ResourceBatchRequest,
    SaveWeekResourcesRequest,
    SingleResourceRequest,
)
from services.auth_service import require_learner_id
from services.rate_limiter import enforce_rate_limit
from services.resource_service import (
    generate_resources_batch,
    generate_resources_for_week,
    stream_resources_ndjson,
    validate_and_sanitize_resources,
)
from services.roadmap_service import _serialize_plan

router = APIRouter(tags=["resources"])


@router.post("/api/resources/stream")
async def stream_resources_route(
    req: ResourceBatchRequest,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    enforce_rate_limit("resources", request, learner_id=learner_id)
    return StreamingResponse(
        stream_resources_ndjson(req, learner_id=learner_id),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/api/resources/batch")
async def batch_resources_route(
    req: ResourceBatchRequest,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    enforce_rate_limit("resources", request, learner_id=learner_id)
    return await generate_resources_batch(req, learner_id=learner_id)


@router.post("/api/resources/single")
async def single_resource_route(
    req: SingleResourceRequest,
    request: Request,
    learner_id: str = Depends(require_learner_id),
):
    enforce_rate_limit("resources", request, learner_id=learner_id)
    return await generate_resources_for_week(
        target_role=req.targetRole,
        existing_skills=req.existingSkills,
        task=req.task,
        bypass_cache=req.bypassCache,
        plan_id=req.planId,
        learner_id=learner_id,
        hours_per_day=req.hoursPerDay,
        scope_plan=req.scopePlan,
    )


@router.post("/api/plans/{plan_id}/weeks/{week_number}/resources")
def save_week_resources_route(
    plan_id: str,
    week_number: int,
    req: SaveWeekResourcesRequest,
    learner_id: str = Depends(require_learner_id),
):
    import json
    from datetime import datetime, timezone

    cleaned = validate_and_sanitize_resources(req.resources)
    with get_db() as conn:
        plan_row = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if not plan_row:
            raise HTTPException(status_code=404, detail="Roadmap plan not found.")
        if plan_row["learner_id"] != learner_id:
            raise HTTPException(status_code=403, detail="Unauthorized.")

        week_row = conn.execute(
            "SELECT week_number FROM plan_weeks WHERE plan_id = ? AND week_number = ?",
            (plan_id, week_number),
        ).fetchone()
        if not week_row:
            raise HTTPException(status_code=404, detail="Roadmap week not found.")

        conn.execute(
            "UPDATE plan_weeks SET resources_json = ? WHERE plan_id = ? AND week_number = ?",
            (json.dumps(cleaned), plan_id, week_number),
        )
        conn.execute(
            "UPDATE plans SET updated_at = ? WHERE id = ?",
            (datetime.now(timezone.utc).isoformat(), plan_id),
        )
        updated = conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return _serialize_plan(conn, updated)

