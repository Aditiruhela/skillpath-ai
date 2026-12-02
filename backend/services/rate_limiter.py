"""
Lightweight per-session and per-IP sliding-window rate limiter for AI and GitHub audit routes.
Zero external dependencies; intended for single-worker FastAPI deployment (`--workers 1`).
"""

import logging
import math
import os
import threading
import time
from collections import defaultdict, deque
from typing import Optional

from fastapi import Request

logger = logging.getLogger("skillpath.ratelimit")

_LOCK = threading.Lock()
_BUCKETS: dict[str, deque[float]] = defaultdict(deque)

# Defaults sized for a resume/demo deployment without blocking normal learner workflows
_DEFAULT_LIMITS: dict[str, tuple[tuple[int, int], ...]] = {
    "session": ((30, 60),),
    "generate": ((10, 60), (30, 3600)),
    "resources": ((12, 60), (40, 3600)),
    "skills": ((20, 60), (60, 3600)),
    "quiz_prepare": ((15, 60), (50, 3600)),
    "audit_submit": ((10, 60), (30, 3600)),
}


class AppRateLimitError(Exception):
    """Raised when an application-level rate limit is exceeded."""

    def __init__(self, retry_after_seconds: int, message: str, scope: str):
        self.retry_after_seconds = max(1, retry_after_seconds)
        self.scope = scope
        super().__init__(message)


def clear_rate_limits() -> None:
    """Clear sliding-window buckets cleanly (primarily for deterministic tests)."""
    with _LOCK:
        _BUCKETS.clear()


def get_rate_limit_config() -> dict[str, tuple[tuple[int, int], ...]]:
    """Return configured rate-limit rules, supporting per-minute overrides via environment variables."""
    gen_min = int(os.getenv("RATE_LIMIT_GENERATE_PER_MIN", "10") or "10")
    gen_hr = int(os.getenv("RATE_LIMIT_GENERATE_PER_HOUR", "30") or "30")
    sess_min = int(os.getenv("RATE_LIMIT_SESSION_PER_MIN", "30") or "30")
    res_min = int(os.getenv("RATE_LIMIT_RESOURCES_PER_MIN", "12") or "12")
    audit_min = int(os.getenv("RATE_LIMIT_AUDIT_PER_MIN", "10") or "10")

    return {
        "session": ((max(1, sess_min), 60),),
        "generate": ((max(1, gen_min), 60), (max(1, gen_hr), 3600)),
        "resources": ((max(1, res_min), 60), (40, 3600)),
        "skills": _DEFAULT_LIMITS["skills"],
        "quiz_prepare": _DEFAULT_LIMITS["quiz_prepare"],
        "audit_submit": ((max(1, audit_min), 60), (30, 3600)),
    }


def _extract_client_ip(request: Optional[Request]) -> str:
    if request is None:
        return "unknown"
    if os.getenv("TRUST_PROXY_HEADERS", "false").strip().lower() == "true":
        xff = request.headers.get("X-Forwarded-For", "").strip()
        if xff:
            return xff.split(",")[0].strip()[:64] or "unknown"
    return (request.client.host if request.client else "unknown")[:64]


def enforce_rate_limit(
    scope: str,
    request: Optional[Request],
    learner_id: Optional[str] = None,
) -> None:
    """Enforce sliding-window rate limits per learner session (fallback IP)."""
    if os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower() == "false":
        return

    rules = get_rate_limit_config().get(scope)
    if not rules:
        return

    subject = learner_id if learner_id else _extract_client_ip(request)
    now = time.monotonic()

    with _LOCK:
        for max_requests, window_seconds in rules:
            bucket_key = f"{scope}:{window_seconds}:{subject}"
            q = _BUCKETS[bucket_key]
            cutoff = now - window_seconds
            while q and q[0] <= cutoff:
                q.popleft()

            if len(q) >= max_requests:
                oldest = q[0]
                retry_after = max(1, math.ceil(window_seconds - (now - oldest)))
                logger.warning(
                    "Application rate limit exceeded: scope=%s window=%ss subject_type=%s",
                    scope,
                    window_seconds,
                    "learner" if learner_id else "ip",
                )
                raise AppRateLimitError(
                    retry_after_seconds=retry_after,
                    message=(
                        f"Too many requests in a short time. Please wait ~{retry_after}s "
                        "before retrying this action."
                    ),
                    scope=scope,
                )

        # Record timestamp only after passing all window checks for this scope
        for _max_requests, window_seconds in rules:
            _BUCKETS[f"{scope}:{window_seconds}:{subject}"].append(now)
