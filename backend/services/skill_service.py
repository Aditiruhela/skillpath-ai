"""
Structured skill representation, generic format normalization,
and cached AI-backed semantic canonicalization (with zero static skill dictionaries).
"""

import asyncio
import hashlib
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from database import get_db
from services.gemini_client import GeminiServiceError, generate_structured_json

SKILL_CACHE_TTL_SECONDS = 24 * 60 * 60

_MEMORY_SKILL_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_INFLIGHT_CANONICAL_TASKS: dict[tuple[int, str], asyncio.Task] = {}

_CANONICALIZE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "entries": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "original": {"type": "STRING"},
                    "skills": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "id": {"type": "STRING"},
                                "name": {"type": "STRING"},
                                "aliases": {"type": "ARRAY", "items": {"type": "STRING"}},
                            },
                            "required": ["id", "name"],
                        },
                    },
                },
                "required": ["original", "skills"],
            },
        }
    },
    "required": ["entries"],
}


def clear_skill_runtime_state() -> None:
    _MEMORY_SKILL_CACHE.clear()
    _INFLIGHT_CANONICAL_TASKS.clear()


def normalize_skill_key(raw: Any) -> str:
    """
    Generic deterministic formatting key for equality & deduplication.
    Preserves meaningful symbols (+, #, ., /, -, digits) without domain dictionaries.
    """
    text = str(raw or "")
    text = re.sub(r"[\u200B-\u200D\uFEFF]", "", text)
    text = " ".join(text.strip().split()).lower()
    if not text:
        return ""
    text = re.sub(r"\s*([/\-])\s*", r"\1", text)
    text = text.strip(",;:|()[]{}\"'`")
    return text.strip()


def to_structured_skill(raw_item: Any) -> Optional[dict[str, Any]]:
    """Normalize a string or structured skill dict into `{id, name, normalizedKey, aliases}`."""
    if isinstance(raw_item, dict):
        display_name = " ".join(str(raw_item.get("name") or raw_item.get("label") or raw_item.get("id") or "").split())
        if not display_name:
            return None
        key = normalize_skill_key(raw_item.get("normalizedKey") or display_name)
        raw_id = normalize_skill_key(raw_item.get("id") or "") or key
        aliases = [
            normalize_skill_key(a)
            for a in (raw_item.get("aliases") or [])
            if normalize_skill_key(a)
        ]
        return {
            "id": raw_id,
            "name": display_name[:120],
            "normalizedKey": key,
            "aliases": list(dict.fromkeys(aliases)),
        }

    if not raw_item or not isinstance(raw_item, str):
        return None
    display_name = " ".join(re.sub(r"[\u200B-\u200D\uFEFF]", "", raw_item).strip().split())
    display_name = display_name.strip(",;:|").strip()
    if not display_name:
        return None
    key = normalize_skill_key(display_name)
    if not key:
        return None
    return {
        "id": key,
        "name": display_name[:120],
        "normalizedKey": key,
        "aliases": [],
    }


def normalize_structured_skill_list(raw_list: Any) -> list[dict[str, Any]]:
    """
    Deduplicate structured or legacy string skills preserving order.
    Splits legacy delimited strings ONLY on explicit list delimiters (, ; | newline),
    never guessing whitespace splits.
    """
    items = raw_list if isinstance(raw_list, list) else ([raw_list] if raw_list is not None else [])
    out: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def _push(candidate: Any) -> None:
        item = to_structured_skill(candidate)
        if not item:
            return
        dedup = item["id"] or item["normalizedKey"]
        if dedup in seen_ids:
            return
        seen_ids.add(dedup)
        out.append(item)

    for entry in items:
        if isinstance(entry, dict):
            _push(entry)
        elif isinstance(entry, str):
            for chunk in re.split(r"[,;|\n]+", entry):
                chunk = chunk.strip()
                if chunk:
                    _push(chunk)

    return out


def skill_display_names(skill_items: list[Any]) -> list[str]:
    """Return display names from structured or legacy skill values."""
    return [item["name"] for item in normalize_structured_skill_list(skill_items)]


def _cache_key_for_request(
    raw_skills: list[dict[str, Any]],
    target_skills: list[dict[str, Any]],
    target_role: str,
) -> str:
    payload = {
        "role": normalize_skill_key(target_role),
        "raw": sorted(s["normalizedKey"] for s in raw_skills),
        "targets": sorted(s["normalizedKey"] for s in target_skills),
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()[:24]
    return f"skillcanon_{digest}"


def _read_skill_cache(cache_key: str) -> Optional[dict[str, Any]]:
    now_epoch = time.time()
    mem = _MEMORY_SKILL_CACHE.get(cache_key)
    if mem is not None:
        exp, data = mem
        if exp > now_epoch:
            return dict(data)
        _MEMORY_SKILL_CACHE.pop(cache_key, None)

    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        row = conn.execute(
            "SELECT result_json, expires_at FROM skill_canonical_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= now_iso:
            conn.execute("DELETE FROM skill_canonical_cache WHERE cache_key = ?", (cache_key,))
            return None
        try:
            parsed = json.loads(row["result_json"])
        except ValueError:
            return None
        _MEMORY_SKILL_CACHE[cache_key] = (now_epoch + SKILL_CACHE_TTL_SECONDS, parsed)
        return dict(parsed)


def _write_skill_cache(cache_key: str, payload: dict[str, Any], result: dict[str, Any]) -> None:
    now = datetime.now(timezone.utc)
    expires = now + timedelta(seconds=SKILL_CACHE_TTL_SECONDS)
    _MEMORY_SKILL_CACHE[cache_key] = (time.time() + SKILL_CACHE_TTL_SECONDS, dict(result))
    with get_db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO skill_canonical_cache (
                cache_key, payload_json, result_json, created_at, expires_at
            ) VALUES (?, ?, ?, ?, ?)
            """,
            (cache_key, json.dumps(payload), json.dumps(result), now.isoformat(), expires.isoformat()),
        )


def _needs_semantic_resolution(
    raw_items: list[dict[str, Any]],
    target_items: list[dict[str, Any]],
) -> bool:
    """
    Invoke AI canonicalization only for entries that could genuinely contain
    space-packed multiple skills not already matching an exact target skill.
    Single-token clean skills (e.g. 'Python', 'SQL') do not burn an extra AI round-trip.
    """
    if not raw_items:
        return False
    target_keys = {t["id"] for t in target_items} | {t["normalizedKey"] for t in target_items}
    for s in raw_items:
        key = s["normalizedKey"]
        if " " in key and key not in target_keys:
            return True
    return False


async def canonicalize_skills_async(
    raw_skills: list[Any],
    target_skills: Optional[list[Any]] = None,
    target_role: str = "",
) -> dict[str, Any]:
    """
    Resolve packed strings and semantic skill aliases dynamically using Gemini (batched + cached).
    Returns structured `{id, name, normalizedKey, aliases}` items and an `aliasGroups` mapping.
    """
    structured_raw = normalize_structured_skill_list(raw_skills)
    structured_targets = normalize_structured_skill_list(target_skills or [])

    if not structured_raw:
        return {"skills": [], "aliasGroups": {}, "cached": False, "aiResolved": False}

    cache_key = _cache_key_for_request(structured_raw, structured_targets, target_role)
    cached_res = _read_skill_cache(cache_key)
    if cached_res is not None:
        return {**cached_res, "cached": True}

    if not _needs_semantic_resolution(structured_raw, structured_targets) or not os.getenv("GEMINI_API_KEY"):
        return {
            "skills": structured_raw,
            "aliasGroups": {},
            "cached": False,
            "aiResolved": False,
        }

    loop = asyncio.get_running_loop()
    inflight_key = (id(loop), cache_key)

    async def _run_ai_canonicalization() -> dict[str, Any]:
        raw_names = [s["name"] for s in structured_raw]
        target_names = [t["name"] for t in structured_targets]

        system_instruction = (
            "You normalize arbitrary technical or non-technical skill entries into clean structured skills.\n"
            "Rules:\n"
            "1. If a single entry packs multiple distinct skills without punctuation (e.g. two separate technologies typed with a space), "
            "split it into separate skill objects. NEVER split legitimate multi-word skills (such as 'Machine Learning' or 'System Design').\n"
            "2. Assign a stable lowercase `id` (slug-like normalized string) and readable `name` for each skill.\n"
            "3. If a skill is semantically equivalent to one of the Target Context Skills (for example abbreviation, version tag, or alternate spelling), "
            "align its `id` and `name` with the matching target concept and include the original wording in `aliases`.\n"
            "4. Support any unknown, brand-new, or non-programming skill dynamically."
        )
        prompt = (
            f'Target Role Context: "{target_role or "General"}"\n'
            f"Target Context Skills: {json.dumps(target_names)}\n"
            f"Raw Input Skill Entries: {json.dumps(raw_names)}\n\n"
            "Return structured normalized entries preserving one logical skill per object."
        )

        try:
            data = await generate_structured_json(
                prompt=prompt,
                response_schema=_CANONICALIZE_SCHEMA,
                system_instruction=system_instruction,
                timeout_seconds=18.0,
            )
            flat_skills: list[dict[str, Any]] = []
            seen: set[str] = set()
            alias_groups: dict[str, list[dict[str, Any]]] = {}

            for entry in data.get("entries") or []:
                orig = normalize_skill_key(entry.get("original") or "")
                resolved_items: list[dict[str, Any]] = []
                for sk in entry.get("skills") or []:
                    norm_sk = to_structured_skill({
                        "id": sk.get("id"),
                        "name": sk.get("name"),
                        "aliases": [*(sk.get("aliases") or []), orig] if orig else (sk.get("aliases") or []),
                    })
                    if norm_sk:
                        resolved_items.append(norm_sk)
                        dedup_key = norm_sk["id"] or norm_sk["normalizedKey"]
                        if dedup_key not in seen:
                            seen.add(dedup_key)
                            flat_skills.append(norm_sk)
                if orig and resolved_items:
                    alias_groups[orig] = resolved_items

            if flat_skills:
                res = {
                    "skills": flat_skills,
                    "aliasGroups": alias_groups,
                    "aiResolved": True,
                }
                _write_skill_cache(
                    cache_key,
                    {"raw": raw_names, "targets": target_names, "role": target_role},
                    res,
                )
                return {**res, "cached": False}
        except (GeminiServiceError, Exception):
            pass

        return {
            "skills": structured_raw,
            "aliasGroups": {},
            "cached": False,
            "aiResolved": False,
        }

    if inflight_key in _INFLIGHT_CANONICAL_TASKS:
        return await asyncio.shield(_INFLIGHT_CANONICAL_TASKS[inflight_key])

    task = asyncio.create_task(_run_ai_canonicalization())
    _INFLIGHT_CANONICAL_TASKS[inflight_key] = task

    def _cleanup(_t, k=inflight_key):
        if _INFLIGHT_CANONICAL_TASKS.get(k) is _t:
            _INFLIGHT_CANONICAL_TASKS.pop(k, None)

    task.add_done_callback(_cleanup)
    return await asyncio.shield(task)
