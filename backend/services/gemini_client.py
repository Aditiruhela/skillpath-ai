"""
Shared Gemini API client reused by both content generation endpoints
and the hybrid semantic repository evaluator.
"""

import asyncio
import json
import logging
import math
import os
import re
from typing import Any, Optional

import httpx

logger = logging.getLogger("skillpath.gemini")

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3-flash-preview")


class GeminiServiceError(Exception):
    """Raised when the upstream Gemini API request fails or returns malformed data."""

    def __init__(
        self,
        status_code: int,
        message: str,
        *,
        code: str = "AI_ERROR",
        retryable: bool = False,
        retry_after_seconds: Optional[int] = None,
        quota_scope: Optional[str] = None,
    ):
        self.status_code = status_code
        self.code = code
        self.retryable = retryable
        self.retry_after_seconds = retry_after_seconds
        self.quota_scope = quota_scope
        super().__init__(message)


def _format_wait_duration(seconds: int) -> str:
    if seconds >= 3600:
        hours = seconds // 3600
        mins = (seconds % 3600) // 60
        return f"~{hours}h {mins}m" if mins else f"~{hours}h"
    if seconds >= 60:
        mins = math.ceil(seconds / 60)
        return f"~{mins}m"
    return f"~{max(1, seconds)}s"


def _parse_retry_after_seconds(raw_delay: Any, headers: httpx.Headers) -> Optional[int]:
    if isinstance(raw_delay, str):
        m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*s\s*$", raw_delay, re.IGNORECASE)
        if m:
            return max(1, math.ceil(float(m.group(1))))
    header_val = headers.get("Retry-After")
    if header_val and header_val.strip().isdigit():
        return max(1, int(header_val.strip()))
    return None


def _build_gemini_http_error(res: httpx.Response, model: str) -> GeminiServiceError:
    status = res.status_code
    err_obj: dict[str, Any] = {}
    try:
        payload = res.json()
        if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
            err_obj = payload["error"]
    except ValueError:
        err_obj = {}

    raw_msg = str(err_obj.get("message") or "")
    details = err_obj.get("details") if isinstance(err_obj.get("details"), list) else []

    retry_delay_raw = None
    violations: list[dict[str, Any]] = []
    for item in details:
        if not isinstance(item, dict):
            continue
        dtype = str(item.get("@type") or "")
        if "RetryInfo" in dtype and item.get("retryDelay"):
            retry_delay_raw = item.get("retryDelay")
        if "QuotaFailure" in dtype and isinstance(item.get("violations"), list):
            violations.extend(v for v in item["violations"] if isinstance(v, dict))

    retry_after = _parse_retry_after_seconds(retry_delay_raw, res.headers)

    if status == 429:
        first_v = violations[0] if violations else {}
        quota_id = str(first_v.get("quotaId") or "")
        quota_metric = str(first_v.get("quotaMetric") or "")
        quota_desc = str(first_v.get("description") or "")
        quota_value = str(first_v.get("quotaValue") or "")

        combined_hint = f"{quota_id} {quota_metric} {quota_desc} {raw_msg}".lower()
        is_zero_limit = quota_value == "0" or "limit: 0" in combined_hint
        is_daily_limit = (
            "perday" in quota_id.lower()
            or "requests per day" in combined_hint
            or "free_tier_requests" in quota_metric.lower()
            or (retry_after is not None and retry_after >= 120)
        )

        if is_zero_limit:
            return GeminiServiceError(
                429,
                f"The configured Gemini project has no usable quota for model '{model}'. Check Google AI Studio billing or quota settings.",
                code="QUOTA_EXHAUSTED",
                retryable=False,
                retry_after_seconds=retry_after,
                quota_scope="project",
            )
        if is_daily_limit:
            limit_note = f" ({quota_value}/day)" if quota_value else ""
            wait_note = f" Quota resets in {_format_wait_duration(retry_after)}." if retry_after else ""
            return GeminiServiceError(
                429,
                f"Gemini API daily quota{limit_note} exhausted for model '{model}'.{wait_note} Retry after quota reset or update API billing/project quota.",
                code="QUOTA_EXHAUSTED",
                retryable=False,
                retry_after_seconds=retry_after,
                quota_scope="daily",
            )
        wait_note = f" Please wait {_format_wait_duration(retry_after)} and retry." if retry_after else " Please wait a moment and retry."
        return GeminiServiceError(
            429,
            f"Gemini API temporary rate limit reached for model '{model}'.{wait_note}",
            code="RATE_LIMITED",
            retryable=True,
            retry_after_seconds=retry_after,
            quota_scope="rate_limit",
        )

    if status in (401, 403):
        return GeminiServiceError(
            status,
            "Gemini API authentication or project permission failed. Verify GEMINI_API_KEY and project access.",
            code="AUTH_FAILED",
            retryable=False,
        )
    if status == 404:
        return GeminiServiceError(
            404,
            f"Configured Gemini model '{model}' was not found or is unavailable for this API key.",
            code="MODEL_NOT_FOUND",
            retryable=False,
        )
    if status == 503:
        return GeminiServiceError(
            503,
            "Gemini AI service is temporarily overloaded. Please retry shortly.",
            code="SERVICE_UNAVAILABLE",
            retryable=True,
            retry_after_seconds=retry_after,
        )
    return GeminiServiceError(
        status,
        f"AI service returned HTTP {status}. Please try again.",
        code=f"HTTP_{status}",
        retryable=status >= 500,
        retry_after_seconds=retry_after,
    )


def _apply_model_generation_defaults(
    body: dict[str, Any],
    model: str,
    default_thinking_level: Optional[str] = None,
) -> dict[str, Any]:
    """
    Normalize generationConfig safely per target model:
    - For Gemini 3 preview/flash models, apply default thinkingConfig when requested
      (e.g. 'minimal' for fast structured JSON calls) so deep default reasoning does not stall latency.
    - For non-Gemini-3 models, strip unsupported Gemini 3 thinkingConfig keys.
    """
    updated = dict(body)
    gen_cfg = updated.get("generationConfig")
    cfg = dict(gen_cfg) if isinstance(gen_cfg, dict) else {}

    if "gemini-3" in (model or "").lower():
        if default_thinking_level and "thinkingConfig" not in cfg:
            cfg["thinkingConfig"] = {"thinkingLevel": default_thinking_level}
    else:
        cfg.pop("thinkingConfig", None)

    if cfg or "generationConfig" in updated:
        updated["generationConfig"] = cfg
    return updated


async def generate_content_raw(
    payload: dict[str, Any],
    system_instruction: Optional[str] = None,
    timeout_seconds: float = 120.0,
) -> dict[str, Any]:
    """Forward a structured Gemini generateContent payload using the server API key."""
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        raise GeminiServiceError(
            500,
            "Gemini API key is not configured on the server.",
            code="MISSING_API_KEY",
            retryable=False,
        )

    model = os.getenv("GEMINI_MODEL", GEMINI_MODEL)
    body = _apply_model_generation_defaults(dict(payload), model)
    if system_instruction:
        body["systemInstruction"] = {"parts": [{"text": system_instruction}]}

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    # Perform at most one bounded retry for brief transient capacity spikes (never for daily/project quota exhaustion)
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds) as client:
                res = await client.post(url, json=body, headers={"x-goog-api-key": key})
        except httpx.TimeoutException as exc:
            raise GeminiServiceError(504, "AI request timed out. Please retry.", code="TIMEOUT", retryable=True) from exc
        except httpx.RequestError as exc:
            raise GeminiServiceError(502, "Unable to reach AI service.", code="NETWORK_ERROR", retryable=True) from exc

        if res.status_code == 200:
            try:
                return res.json()
            except ValueError as exc:
                raise GeminiServiceError(502, "Malformed JSON returned by AI service.", code="BAD_RESPONSE", retryable=True) from exc

        err = _build_gemini_http_error(res, model)
        can_retry_once = (
            attempt == 0
            and err.retryable
            and (err.retry_after_seconds is None or err.retry_after_seconds <= 5)
        )
        if can_retry_once:
            logger.warning(
                "Transient Gemini error (%s %s), retrying once after bounded backoff",
                err.status_code,
                err.code,
            )
            await asyncio.sleep(min(5.0, max(1.0, float(err.retry_after_seconds or 1.5))))
            continue

        logger.warning(
            "Gemini API request failed: status=%s code=%s scope=%s retry_after=%s",
            err.status_code,
            err.code,
            err.quota_scope,
            err.retry_after_seconds,
        )
        raise err

    raise GeminiServiceError(503, "Gemini API temporarily unavailable.", code="SERVICE_UNAVAILABLE", retryable=True)


async def generate_structured_json(
    prompt: str,
    response_schema: dict[str, Any],
    system_instruction: str,
    timeout_seconds: float = 35.0,
) -> dict[str, Any]:
    """Invoke Gemini expecting a JSON object conforming to response_schema."""
    model = os.getenv("GEMINI_MODEL", GEMINI_MODEL)
    payload = _apply_model_generation_defaults(
        {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseSchema": response_schema,
                "temperature": 0.1,
            },
        },
        model,
        default_thinking_level="minimal",
    )
    raw = await generate_content_raw(
        payload=payload,
        system_instruction=system_instruction,
        timeout_seconds=timeout_seconds,
    )
    text = raw.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text")
    if not text:
        raise GeminiServiceError(502, "Empty response from AI evaluator.")
    try:
        return json.loads(text)
    except ValueError as exc:
        raise GeminiServiceError(502, "AI evaluator returned invalid JSON.") from exc
