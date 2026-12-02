"""
SkillPath AI FastAPI Backend Entrypoint.
Mounts learner session authentication, per-session rate limiting, configurable CORS,
SQLite progression state, automated GitHub auditing, resource streaming, and Gemini routes.
"""

import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from database import check_db_health, init_db
from models.schemas import GenerateRequest
from routers import audits, auth, plans, reports, resources, skills
from services.audit_service import reconcile_interrupted_audits
from services.auth_service import is_production_env, require_learner_id, validate_auth_config
from services.gemini_client import GEMINI_MODEL, GeminiServiceError, generate_content_raw
from services.rate_limiter import AppRateLimitError, enforce_rate_limit

load_dotenv()

_LOG_LEVEL_NAME = (os.getenv("LOG_LEVEL") or "INFO").strip().upper()
logging.basicConfig(
    level=getattr(logging, _LOG_LEVEL_NAME, logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("skillpath.app")

_DEV_DEFAULT_ORIGINS = [
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "null",
]


def parse_allowed_origins() -> list[str]:
    """Parse ALLOWED_ORIGINS safely without combining wildcards with credentials."""
    raw = (os.getenv("ALLOWED_ORIGINS") or "").strip()
    if not raw:
        if is_production_env():
            raise RuntimeError(
                "ALLOWED_ORIGINS must be configured in production (comma-separated HTTPS origin URLs)."
            )
        return list(_DEV_DEFAULT_ORIGINS)

    origins: list[str] = []
    for entry in raw.split(","):
        cleaned = entry.strip().rstrip("/")
        if not cleaned:
            continue
        if cleaned == "*":
            if is_production_env():
                raise RuntimeError(
                    "Wildcard '*' is not allowed in ALLOWED_ORIGINS when ENVIRONMENT=production."
                )
            continue
        if cleaned.startswith(("http://", "https://")) or (not is_production_env() and cleaned == "null"):
            if cleaned not in origins:
                origins.append(cleaned)
        else:
            logger.warning("Ignoring invalid origin entry in ALLOWED_ORIGINS.")

    if is_production_env() and not origins:
        raise RuntimeError(
            "ALLOWED_ORIGINS did not contain any valid http(s):// origins for production."
        )
    return origins or list(_DEV_DEFAULT_ORIGINS)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_auth_config()
    init_db()
    reconcile_interrupted_audits()

    logger.info(
        "SkillPath backend started: env=%s workers=1 gemini_model=%s gemini_key=%s github_token=%s session_secret_env=%s",
        "production" if is_production_env() else "development",
        os.getenv("GEMINI_MODEL", GEMINI_MODEL),
        bool((os.getenv("GEMINI_API_KEY") or "").strip()),
        bool((os.getenv("GITHUB_TOKEN") or "").strip()),
        bool((os.getenv("SKILLPATH_SESSION_SECRET") or "").strip()),
    )
    yield


def create_app() -> FastAPI:
    """Construct the FastAPI application with validated CORS, routers, and handlers."""
    allowed_origins = parse_allowed_origins()
    application = FastAPI(title="SkillPath AI Backend", lifespan=lifespan)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        allow_headers=["Content-Type", "X-Learner-Token"],
    )

    @application.exception_handler(AppRateLimitError)
    async def rate_limit_exception_handler(_request: Request, exc: AppRateLimitError):
        return JSONResponse(
            status_code=429,
            content={
                "detail": str(exc),
                "error": {
                    "code": "APP_RATE_LIMITED",
                    "message": str(exc),
                    "retryable": True,
                    "retryAfterSeconds": exc.retry_after_seconds,
                    "quotaScope": "application_rate_limit",
                },
            },
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, exc: Exception):
        logger.exception("Unhandled backend exception: %s", type(exc).__name__)
        return JSONResponse(
            status_code=500,
            content={"detail": "An internal server error occurred. Please try again."},
        )

    application.include_router(auth.router)
    application.include_router(plans.router)
    application.include_router(audits.router)
    application.include_router(reports.router)
    application.include_router(resources.router)
    application.include_router(skills.router)

    @application.get("/health")
    def health():
        if not check_db_health():
            return JSONResponse(status_code=503, content={"status": "degraded", "database": "unavailable"})
        return {"status": "ok", "database": "ok"}

    @application.post("/api/generate")
    async def generate(
        req: GenerateRequest,
        request: Request,
        learner_id: str = Depends(require_learner_id),
    ):
        enforce_rate_limit("generate", request, learner_id=learner_id)
        try:
            return await generate_content_raw(req.payload, req.systemInstruction)
        except GeminiServiceError as exc:
            headers = {"Retry-After": str(exc.retry_after_seconds)} if exc.retry_after_seconds else {}
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "detail": str(exc),
                    "error": {
                        "code": exc.code,
                        "message": str(exc),
                        "retryable": exc.retryable,
                        "retryAfterSeconds": exc.retry_after_seconds,
                        "quotaScope": exc.quota_scope,
                    },
                },
                headers=headers,
            )

    return application


app = create_app()
