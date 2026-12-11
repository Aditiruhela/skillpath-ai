"""
Fast, cached, deduplicated, and concurrency-controlled learning resource generation service.

Design guarantees:
- Normalizes cache keys on (targetRole, focusSkills, topic, difficulty)
- L1 in-memory TTL cache + L2 SQLite persistent cache (24h TTL)
- Single-flight deduplication so identical concurrent requests share one LLM call
- Controlled concurrency bounded per event loop via asyncio.Semaphore(4)
- Isolated per-week error handling so one failure never aborts the whole roadmap
- Streaming NDJSON iterator via asyncio.as_completed() for immediate progressive UI updates
"""

import asyncio
import hashlib
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncGenerator, Optional
from weakref import WeakKeyDictionary

from database import get_db
from models.schemas import ResourceBatchRequest, ResourceWeekTask
from services.gemini_client import GeminiServiceError, generate_structured_json
from services.skill_service import skill_display_names

logger = logging.getLogger("skillpath.resources")

MAX_CONCURRENT_RESOURCE_CALLS = 3
RESOURCE_REQUEST_TIMEOUT_SECONDS = 30.0
RESOURCE_CACHE_TTL_SECONDS = 24 * 60 * 60

_PLACEHOLDER_MARKERS = {"todo", "tbd", "placeholder", "n/a", "none", "coming soon", "example topic"}

# L1 in-memory cache: key -> (expires_epoch_seconds, resources_list)
_MEMORY_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}

# Per-event-loop bounded semaphore & single-flight map to remain safe across async test loops
_LOOP_SEMAPHORES: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()
_INFLIGHT_RESOURCE_TASKS: dict[tuple[int, str], asyncio.Task] = {}


class ResourceGenerationError(Exception):
    """Raised when resource generation returns invalid output or fails upstream."""

    def __init__(self, code: str, message: str, retryable: bool = True):
        self.code = code
        self.message = message
        self.retryable = retryable
        super().__init__(message)


def _get_loop_semaphore() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    sem = _LOOP_SEMAPHORES.get(loop)
    if sem is None:
        sem = asyncio.Semaphore(MAX_CONCURRENT_RESOURCE_CALLS)
        _LOOP_SEMAPHORES[loop] = sem
    return sem


def clear_resource_runtime_state() -> None:
    """Reset in-memory caches and in-flight tracking (useful for deterministic tests)."""
    _MEMORY_CACHE.clear()
    _INFLIGHT_RESOURCE_TASKS.clear()


def _normalize_text(value: str) -> str:
    return " ".join(str(value or "").strip().lower().split())


def build_resource_cache_key(
    target_role: str,
    focus_skills: list[Any],
    topic: str,
    difficulty: str = "Intermediate",
    hours_per_day: Optional[float] = None,
    scope_plan: Optional[dict[str, Any]] = None,
) -> str:
    """Create a deterministic normalized cache key for a resource lookup context."""
    skill_strs = skill_display_names(focus_skills or [])
    normalized_skills = sorted({_normalize_text(s) for s in skill_strs if _normalize_text(s)})
    canonical_payload: dict[str, Any] = {
        "role": _normalize_text(target_role),
        "skills": normalized_skills,
        "topic": _normalize_text(topic),
        "difficulty": _normalize_text(difficulty or "Intermediate"),
    }
    if hours_per_day is not None:
        canonical_payload["hoursPerDay"] = round(float(hours_per_day), 2)
    if isinstance(scope_plan, dict) and scope_plan:
        deferred = sorted(
            {_normalize_text(str(d)) for d in (scope_plan.get("deferredTopics") or []) if _normalize_text(str(d))}
        )
        outcome = _normalize_text(str(scope_plan.get("achievableOutcome") or ""))[:140]
        if deferred or outcome:
            canonical_payload["scope"] = {
                "deferred": deferred,
                "outcome": outcome,
            }
    digest = hashlib.sha256(json.dumps(canonical_payload, sort_keys=True).encode("utf-8")).hexdigest()[:24]
    return f"rescache_{digest}"


def _read_cached_resources(cache_key: str) -> Optional[list[dict[str, Any]]]:
    now_epoch = time.time()
    mem_entry = _MEMORY_CACHE.get(cache_key)
    if mem_entry is not None:
        exp_epoch, data = mem_entry
        if exp_epoch > now_epoch:
            return [dict(item) for item in data]
        _MEMORY_CACHE.pop(cache_key, None)

    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        row = conn.execute(
            "SELECT resources_json, expires_at FROM resource_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= now_iso:
            conn.execute("DELETE FROM resource_cache WHERE cache_key = ?", (cache_key,))
            return None
        try:
            parsed = json.loads(row["resources_json"])
        except ValueError:
            return None
        if not isinstance(parsed, list) or not parsed:
            return None
        _MEMORY_CACHE[cache_key] = (now_epoch + RESOURCE_CACHE_TTL_SECONDS, parsed)
        return [dict(item) for item in parsed]


def _write_cached_resources(
    cache_key: str,
    topic: str,
    focus_skills: list[str],
    target_role: str,
    difficulty: str,
    resources: list[dict[str, Any]],
) -> None:
    now = datetime.now(timezone.utc)
    expires = now + timedelta(seconds=RESOURCE_CACHE_TTL_SECONDS)
    _MEMORY_CACHE[cache_key] = (time.time() + RESOURCE_CACHE_TTL_SECONDS, [dict(r) for r in resources])

    with get_db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO resource_cache (
                cache_key, topic, skill_context, role, difficulty,
                resources_json, created_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cache_key,
                topic[:300],
                json.dumps(focus_skills),
                target_role[:150],
                difficulty[:60],
                json.dumps(resources),
                now.isoformat(),
                expires.isoformat(),
            ),
        )


def validate_and_sanitize_resources(raw_items: Any) -> list[dict[str, Any]]:
    """
    Strictly verify resource quality and structure.
    Rejects empty, malformed, or placeholder outputs instead of silently passing low-quality data.
    """
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise ResourceGenerationError("MALFORMED_RESPONSE", "AI returned no valid learning resources.")

    cleaned: list[dict[str, Any]] = []
    seen_topics: set[str] = set()

    for entry in raw_items[:5]:
        if not isinstance(entry, dict):
            continue
        platform = " ".join(str(entry.get("platform") or "").split())
        topic = " ".join(str(entry.get("recommendedTopic") or "").split())
        res_type = " ".join(str(entry.get("type") or "Course").split()) or "Course"
        difficulty = " ".join(str(entry.get("difficulty") or "Intermediate").split()) or "Intermediate"
        duration = " ".join(str(entry.get("estimatedDuration") or "2-4 hrs").split()) or "2-4 hrs"
        is_paid = bool(entry.get("isPaid", False))

        if len(platform) < 2 or len(topic) < 4:
            continue
        if platform.lower() in _PLACEHOLDER_MARKERS or topic.lower() in _PLACEHOLDER_MARKERS:
            continue
        dedup_key = f"{platform.lower()}::{topic.lower()}"
        if dedup_key in seen_topics:
            continue
        seen_topics.add(dedup_key)

        cleaned.append({
            "platform": platform[:80],
            "recommendedTopic": topic[:180],
            "type": res_type[:50],
            "isPaid": is_paid,
            "difficulty": difficulty[:40],
            "estimatedDuration": duration[:40],
        })

    if not cleaned:
        raise ResourceGenerationError(
            "LOW_QUALITY_RESPONSE",
            "Generated resources did not pass quality validation.",
        )

    return cleaned


_RESOURCE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "resources": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "platform": {"type": "STRING"},
                    "recommendedTopic": {"type": "STRING"},
                    "type": {"type": "STRING"},
                    "isPaid": {"type": "BOOLEAN"},
                    "difficulty": {"type": "STRING"},
                    "estimatedDuration": {"type": "STRING"},
                },
                "required": ["platform", "recommendedTopic", "type", "isPaid"],
            },
        }
    },
    "required": ["resources"],
}


async def _fetch_resources_from_llm(
    target_role: str,
    existing_skills: list[str],
    task: ResourceWeekTask,
    hours_per_day: Optional[float] = None,
    scope_plan: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    skill_names = skill_display_names(task.focusSkills)
    known_names = skill_display_names(existing_skills)
    skills_str = ", ".join(skill_names) if skill_names else task.title
    known_str = ", ".join(known_names) if known_names else "None"
    objectives_str = "; ".join(task.learningObjectives[:3]) if task.learningObjectives else task.title

    scope_notes: list[str] = []
    if hours_per_day is not None:
        scope_notes.append(
            f"Study Time Budget: ~{round(float(hours_per_day), 2)} hours/day (~{round(float(hours_per_day) * 7.0, 1)} hours/week)"
        )
    if isinstance(scope_plan, dict):
        outcome = str(scope_plan.get("achievableOutcome") or "").strip()
        if outcome:
            scope_notes.append(f"Scoped Roadmap Outcome: {outcome[:240]}")
        deferred = [str(d).strip() for d in (scope_plan.get("deferredTopics") or []) if str(d).strip()]
        if deferred:
            scope_notes.append(
                f"Deferred / Out-of-Scope Topics (DO NOT select resources for these): {', '.join(deferred[:10])}"
            )
    scope_block = ("\n" + "\n".join(scope_notes) + "\n\n") if scope_notes else "\n\n"

    system_instruction = (
        "You are an expert technical curriculum researcher. Return 3 high-quality, reputable, "
        "and relevant learning resources tailored to the skill, topic, difficulty level, and "
        "learning objectives. Maintain equally high resource quality regardless of roadmap length—"
        "adapt breadth to the scoped module and avoid recommending deferred advanced topics. "
        "Choose whichever real, authoritative sources and formats best fit "
        "this specific topic—do not force any predetermined platform list or use placeholders."
    )
    prompt = (
        f'Target Career Role: "{target_role}"\n'
        f'Module Topic (Week {task.weekNumber}): "{task.title}"\n'
        f'Focus Skills: [{skills_str}]\n'
        f'Difficulty Level: {task.difficulty}\n'
        f'Learner Already Knows (skip basics of these): [{known_str}]\n'
        f'Learning Goals: {objectives_str}'
        f'{scope_block}'
        "Return 3 curated learning resources mixing formats (e.g. documentation, video walkthrough, "
        "interactive guide, or course) with accurate searchable titles."
    )

    data = await generate_structured_json(
        prompt=prompt,
        response_schema=_RESOURCE_SCHEMA,
        system_instruction=system_instruction,
        timeout_seconds=RESOURCE_REQUEST_TIMEOUT_SECONDS,
    )
    return validate_and_sanitize_resources(data.get("resources"))


async def _run_controlled_resource_fetch(
    cache_key: str,
    target_role: str,
    existing_skills: list[str],
    task: ResourceWeekTask,
    hours_per_day: Optional[float] = None,
    scope_plan: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    sem = _get_loop_semaphore()
    async with sem:
        resources = await _fetch_resources_from_llm(
            target_role,
            existing_skills,
            task,
            hours_per_day=hours_per_day,
            scope_plan=scope_plan,
        )
        _write_cached_resources(
            cache_key=cache_key,
            topic=task.title,
            focus_skills=task.focusSkills,
            target_role=target_role,
            difficulty=task.difficulty,
            resources=resources,
        )
        return resources


def _persist_week_resources_if_authorized(
    plan_id: Optional[str],
    learner_id: Optional[str],
    week_number: int,
    resources: list[dict[str, Any]],
) -> None:
    if not plan_id or not learner_id or not resources:
        return
    try:
        with get_db() as conn:
            plan_row = conn.execute(
                "SELECT learner_id FROM plans WHERE id = ?",
                (plan_id,),
            ).fetchone()
            if not plan_row or plan_row["learner_id"] != learner_id:
                return
            conn.execute(
                """
                UPDATE plan_weeks
                SET resources_json = ?
                WHERE plan_id = ? AND week_number = ?
                """,
                (json.dumps(resources), plan_id, week_number),
            )
            conn.execute(
                "UPDATE plans SET updated_at = ? WHERE id = ?",
                (datetime.now(timezone.utc).isoformat(), plan_id),
            )
    except Exception as exc:
        logger.warning("Could not persist streamed resources for %s W%s: %s", plan_id, week_number, exc)


async def generate_resources_for_week(
    target_role: str,
    existing_skills: list[str],
    task: ResourceWeekTask,
    bypass_cache: bool = False,
    plan_id: Optional[str] = None,
    learner_id: Optional[str] = None,
    hours_per_day: Optional[float] = None,
    scope_plan: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """
    Resolve resources for a single week with caching, single-flight deduplication,
    bounded concurrency, strict validation, and isolated error handling.
    """
    started = time.perf_counter()
    cache_key = build_resource_cache_key(
        target_role=target_role,
        focus_skills=task.focusSkills or [task.title],
        topic=task.title,
        difficulty=task.difficulty,
        hours_per_day=hours_per_day,
        scope_plan=scope_plan,
    )

    if not bypass_cache:
        cached = _read_cached_resources(cache_key)
        if cached is not None:
            _persist_week_resources_if_authorized(plan_id, learner_id, task.weekNumber, cached)
            return {
                "weekNumber": task.weekNumber,
                "status": "ready",
                "cached": True,
                "cacheKey": cache_key,
                "latencyMs": round((time.perf_counter() - started) * 1000, 1),
                "resources": cached,
            }

    loop = asyncio.get_running_loop()
    inflight_key = (id(loop), cache_key)
    deduplicated = False

    try:
        if not bypass_cache and inflight_key in _INFLIGHT_RESOURCE_TASKS:
            shared_task = _INFLIGHT_RESOURCE_TASKS[inflight_key]
            deduplicated = True
        else:
            coro = _run_controlled_resource_fetch(
                cache_key=cache_key,
                target_role=target_role,
                existing_skills=existing_skills,
                task=task,
                hours_per_day=hours_per_day,
                scope_plan=scope_plan,
            )
            shared_task = asyncio.create_task(coro)
            if not bypass_cache:
                _INFLIGHT_RESOURCE_TASKS[inflight_key] = shared_task

                def _cleanup(_t, k=inflight_key):
                    if _INFLIGHT_RESOURCE_TASKS.get(k) is _t:
                        _INFLIGHT_RESOURCE_TASKS.pop(k, None)

                shared_task.add_done_callback(_cleanup)

        resources = await asyncio.shield(shared_task)
        _persist_week_resources_if_authorized(plan_id, learner_id, task.weekNumber, resources)
        return {
            "weekNumber": task.weekNumber,
            "status": "ready",
            "cached": False,
            "deduplicated": deduplicated,
            "cacheKey": cache_key,
            "latencyMs": round((time.perf_counter() - started) * 1000, 1),
            "resources": [dict(r) for r in resources],
        }
    except asyncio.TimeoutError:
        return {
            "weekNumber": task.weekNumber,
            "status": "error",
            "errorCode": "TIMEOUT",
            "error": "Resource lookup timed out. Click Retry to fetch resources for this week.",
            "retryable": True,
            "cacheKey": cache_key,
            "latencyMs": round((time.perf_counter() - started) * 1000, 1),
            "resources": [],
        }
    except GeminiServiceError as exc:
        code = "TIMEOUT" if exc.status_code == 504 else "AI_UNAVAILABLE"
        return {
            "weekNumber": task.weekNumber,
            "status": "error",
            "errorCode": code,
            "error": str(exc),
            "retryable": True,
            "cacheKey": cache_key,
            "latencyMs": round((time.perf_counter() - started) * 1000, 1),
            "resources": [],
        }
    except ResourceGenerationError as exc:
        return {
            "weekNumber": task.weekNumber,
            "status": "error",
            "errorCode": exc.code,
            "error": exc.message,
            "retryable": exc.retryable,
            "cacheKey": cache_key,
            "latencyMs": round((time.perf_counter() - started) * 1000, 1),
            "resources": [],
        }
    except Exception as exc:
        logger.warning("Unexpected resource error W%s: %s", task.weekNumber, exc)
        return {
            "weekNumber": task.weekNumber,
            "status": "error",
            "errorCode": "INTERNAL_ERROR",
            "error": "Could not load curated resources right now. Please retry.",
            "retryable": True,
            "cacheKey": cache_key,
            "latencyMs": round((time.perf_counter() - started) * 1000, 1),
            "resources": [],
        }


def _deduplicate_week_tasks(tasks: list[ResourceWeekTask]) -> list[ResourceWeekTask]:
    unique: list[ResourceWeekTask] = []
    seen_weeks: set[int] = set()
    for t in tasks:
        if t.weekNumber in seen_weeks:
            continue
        seen_weeks.add(t.weekNumber)
        unique.append(t)
    return unique


async def generate_resources_batch(
    req: ResourceBatchRequest,
    learner_id: Optional[str] = None,
) -> dict[str, Any]:
    """Execute independent week resource fetches concurrently bounded by Semaphore."""
    tasks = _deduplicate_week_tasks(req.tasks)
    coros = [
        generate_resources_for_week(
            target_role=req.targetRole,
            existing_skills=req.existingSkills,
            task=t,
            bypass_cache=req.bypassCache,
            plan_id=req.planId,
            learner_id=learner_id,
            hours_per_day=req.hoursPerDay,
            scope_plan=req.scopePlan,
        )
        for t in tasks
    ]
    results = await asyncio.gather(*coros)
    results_sorted = sorted(results, key=lambda r: r["weekNumber"])
    completed = sum(1 for r in results_sorted if r["status"] == "ready")
    failed = len(results_sorted) - completed
    return {
        "results": results_sorted,
        "completed": completed,
        "failed": failed,
    }


async def stream_resources_ndjson(
    req: ResourceBatchRequest,
    learner_id: Optional[str] = None,
) -> AsyncGenerator[str, None]:
    """
    Yield each week's resource result as NDJSON the instant it finishes,
    so the UI stops waiting for slow sibling weeks.
    """
    tasks = _deduplicate_week_tasks(req.tasks)
    running = [
        asyncio.create_task(
            generate_resources_for_week(
                target_role=req.targetRole,
                existing_skills=req.existingSkills,
                task=t,
                bypass_cache=req.bypassCache,
                plan_id=req.planId,
                learner_id=learner_id,
                hours_per_day=req.hoursPerDay,
                scope_plan=req.scopePlan,
            )
        )
        for t in tasks
    ]
    for done_future in asyncio.as_completed(running):
        result = await done_future
        yield json.dumps(result) + "\n"

