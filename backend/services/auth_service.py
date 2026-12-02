"""
Server-signed learner session token management.
Prevents arbitrary client forging of another learner's roadmap state.
"""

import hashlib
import hmac
import logging
import os
import secrets
from pathlib import Path
from typing import Optional

from fastapi import Header, HTTPException

logger = logging.getLogger("skillpath.auth")

_RUNTIME_SECRET_PATH = Path(__file__).resolve().parent.parent / "data" / ".session_secret"


def is_production_env() -> bool:
    """Return True when running under explicit production environment configuration."""
    env = (os.getenv("ENVIRONMENT") or os.getenv("SKILLPATH_ENV") or "development").strip().lower()
    return env == "production"


def validate_auth_config() -> None:
    """Enforce a persistent SKILLPATH_SESSION_SECRET in production."""
    if not is_production_env():
        return
    env_secret = (os.getenv("SKILLPATH_SESSION_SECRET") or "").strip()
    if len(env_secret) < 32:
        raise RuntimeError(
            "SKILLPATH_SESSION_SECRET must be configured as a persistent secret (>= 32 characters) in production."
        )


def _get_signing_secret() -> bytes:
    """Resolve HMAC signing secret from environment (or persistent local file in development only)."""
    env_secret = (os.getenv("SKILLPATH_SESSION_SECRET") or "").strip()
    if env_secret:
        return env_secret.encode("utf-8")

    if is_production_env():
        raise HTTPException(
            status_code=500,
            detail="Server session signing secret is not configured.",
        )

    _RUNTIME_SECRET_PATH.parent.mkdir(parents=True, exist_ok=True)
    if _RUNTIME_SECRET_PATH.exists():
        return _RUNTIME_SECRET_PATH.read_text(encoding="utf-8").strip().encode("utf-8")

    generated = secrets.token_hex(32)
    _RUNTIME_SECRET_PATH.write_text(generated, encoding="utf-8")
    logger.info("Initialized persistent local development session secret.")
    return generated.encode("utf-8")


def issue_learner_token(learner_id: Optional[str] = None) -> tuple[str, str]:
    """Create a signed token `<learner_id>.<signature>` and return (learner_id, token)."""
    lid = learner_id or f"lrn_{secrets.token_hex(12)}"
    sig = hmac.new(_get_signing_secret(), lid.encode("utf-8"), hashlib.sha256).hexdigest()
    return lid, f"{lid}.{sig}"


def verify_learner_token(token: Optional[str]) -> Optional[str]:
    """Verify HMAC signature and return the embedded learner_id, or None if invalid."""
    if not token or "." not in token:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    lid, provided_sig = parts
    if not lid.startswith("lrn_") or len(provided_sig) != 64:
        return None
    expected_sig = hmac.new(_get_signing_secret(), lid.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None
    return lid


def require_learner_id(x_learner_token: Optional[str] = Header(default=None, alias="X-Learner-Token")) -> str:
    """FastAPI dependency enforcing a valid server-signed learner token."""
    lid = verify_learner_token(x_learner_token)
    if not lid:
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid learner session token. Refresh the session and retry.",
        )
    return lid
