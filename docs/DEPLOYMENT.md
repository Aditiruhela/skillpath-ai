# SkillPath — Security, Testing & Deployment Readiness Audit

> Audited strictly from `skillpath_final/` source code, runtime startup checks, database pragmas, and executed test/browser verification runs.

---

## 1. Security & Production Hardening Inventory

### Implemented Controls
- **Server-Signed Learner Tokens ([`auth_service.py`](../backend/services/auth_service.py)):**
  - Format: `lrn_<24-hex>.<64-hex-hmac>` signed with HMAC-SHA256 and verified using `hmac.compare_digest`.
  - **Production Fail-Closed Enforcement (`ENVIRONMENT=production` / `SKILLPATH_ENV=production`):** `validate_auth_config()` runs during FastAPI `lifespan` startup and raises `RuntimeError` if `SKILLPATH_SESSION_SECRET` is missing or shorter than `32` characters. Ephemeral disk secret generation (`backend/data/.session_secret`) is restricted strictly to non-production development.
  - Enforces learner session isolation (`401` invalid/missing token, `403` cross-learner access) across plans, `/api/generate`, resource streams/saves, skill canonicalization, GitHub audits, quizzes, and issue reports.
- **Authenticated & Rate-Limited AI Proxy (`POST /api/generate` in [`main.py`](../backend/main.py)):**
  - Requires `Depends(require_learner_id)` (`X-Learner-Token`) and sliding-window rate limiting (`enforce_rate_limit("generate", ...)`), preventing anonymous callers from exhausting `GEMINI_API_KEY`.
- **Application Rate Limiting ([`rate_limiter.py`](../backend/services/rate_limiter.py)):**
  - Zero-dependency in-process sliding-window limiter (sized for `--workers 1`) keyed by verified `learner_id` (or client IP fallback, honoring `X-Forwarded-For` only when `TRUST_PROXY_HEADERS=true`).
  - Default limits: `session` (`30/min`), `generate` (`10/min`, `30/hr`), `resources` (`12/min`, `40/hr`), `skills` (`20/min`, `60/hr`), `quiz_prepare` (`15/min`, `50/hr`), `audit_submit` (`10/min`, `30/hr`).
  - Exceeded limits raise `AppRateLimitError` → structured HTTP `429` (`error.code = "APP_RATE_LIMITED"`, `retryable = true`, `Retry-After` header), clearly separate from upstream Gemini `QUOTA_EXHAUSTED` / `RATE_LIMITED`.
- **Environment-Validated CORS ([`main.py`](../backend/main.py)):**
  - `parse_allowed_origins()` requires explicit `http(s)://` origins in `ALLOWED_ORIGINS` when `ENVIRONMENT=production`, rejects wildcard `"*"` with `RuntimeError`, strips trailing slashes, sets `allow_credentials=False` (custom header `X-Learner-Token` only), and restricts methods to `GET`, `POST`, `PATCH`, `OPTIONS`.
- **Authoritative Progression & Quiz Privacy ([`roadmap_service.py`](../backend/services/roadmap_service.py), [`audit_service.py`](../backend/services/audit_service.py)):**
  - Step 2 rejects submission without Step 1 (`400`); Step 3 quiz rejects submission without `project_verified == 1 && project_status == 'ACCEPTED'` (`403`); `_sanitize_quiz_for_client()` strips `correctAnswerIndex` until graded.
- **Prompt Injection Defense & Input Validation ([`audit_service.py`](../backend/services/audit_service.py), [`github_service.py`](../backend/services/github_service.py)):**
  - Semantic code reviews wrap untrusted files in randomized `<UNTRUSTED_REPOSITORY_DATA_nonce>` tags and forbid AI passes from overriding critical deterministic failures.
  - Strict GitHub URL validation (`github.com` / `www.github.com` only, no SSRF), XSS escaping via `escapeHtml()`, safe startup/failure logs (no secret values logged), and generic HTTP `500` JSON exception handler preventing traceback leakage.
- **Interrupted Audit Recovery & DB Health ([`audit_service.py`](../backend/services/audit_service.py), [`database.py`](../backend/database.py)):**
  - Startup `reconcile_interrupted_audits()` transitions stale `PENDING`/`AUDITING` rows into `AUDIT_FAILED` (`errorCode: "SERVER_RESTARTED"`) so learners can retry cleanly.
  - `GET /health` runs `check_db_health()` (`SELECT 1;`) and returns `200 {"status": "ok", "database": "ok"}` or `503 {"status": "degraded", "database": "unavailable"}`.
- **Frontend Runtime API Configuration ([`frontend/config.js`](../frontend/config.js), [`apiService.js`](../frontend/js/services/apiService.js)):**
  - Zero production dependency on `127.0.0.1:8000`: `resolveBackendUrl()` checks `window.SKILLPATH_CONFIG.API_BASE_URL` first, auto-selects `http://127.0.0.1:8000` only on `localhost` / `127.0.0.1` / `file:`, and defaults to same-origin `''` otherwise.

### Remaining Security / Product Gaps (`SHOULD FIX`)
1. **`[SHOULD FIX]` Client-Supplied Quiz Refresh Questions (`POST .../quiz/refresh`):** `regenerateWeekAdaptive()` generates replacement questions from client JS via `POST /api/generate` before sending them to `/quiz/refresh`. Moving prompt construction server-side inside `/quiz/refresh` removes client-authored quiz payloads.
2. **`[SHOULD FIX]` Anonymous `localStorage` Sessions Only:** Clearing browser storage or switching devices issues a new `learner_id` and orphans prior saved server roadmaps. Adding user login (OAuth/JWT in `HttpOnly` cookies) is recommended for multi-device continuity.
3. **`[SHOULD FIX]` Tailwind CDN Runtime Script:** [`frontend/index.html`](../frontend/index.html) loads `https://cdn.tailwindcss.com`. While **acceptable temporarily** for a portfolio/demo static deployment, replacing it with a precompiled CSS bundle eliminates CDN compiler warnings and runtime CSS parsing overhead.
4. **`[SHOULD FIX]` Configure `GITHUB_TOKEN` & Backend Plan Deletion (`DELETE /api/plans/{id}`):** Without `GITHUB_TOKEN`, unauthenticated GitHub REST calls share `60 req/hr` per egress IP; adding a read-only PAT raises this to `5,000 req/hr`. Deleting saved plans currently clears only `localStorage`.

---

## 2. Testing Inventory & Verified Checks

### Automated Tests (`backend/tests/`, `unittest`)
1. **[`backend/tests/test_audit_system.py`](../backend/tests/test_audit_system.py) (`8` tests, mocked GitHub/Gemini):**
   - `test_accepted_flow_and_server_unlocking`
   - `test_rejected_flow_and_prompt_injection_resistance`
   - `test_private_or_deleted_repo_handling`
   - `test_github_api_failure_returns_audit_failed_not_rejected`
   - `test_duplicate_concurrent_submission_blocked_and_resubmission_preserves_history`
   - `test_github_url_validation`
   - `test_security_token_isolation_and_locked_week_bypass_prevention`
   - `test_help_report_review_issue_flow`
2. **[`backend/tests/test_resource_pipeline.py`](../backend/tests/test_resource_pipeline.py) (`8` tests, mocked Gemini + FastAPI `TestClient`):**
   - `test_01_cache_hit_and_normalization`
   - `test_02_parallel_concurrency_and_single_flight_dedup`
   - `test_03_partial_failure_isolation_streaming_and_single_week_retry`
   - `test_04_lazy_quiz_explicit_error_and_valid_prep`
   - `test_05_dynamic_ai_skill_canonicalization_cached_and_legacy_compatible`
   - `test_06_gemini_quota_exhausted_no_loop_and_transient_retry`
   - `test_07_production_security_cors_rate_limit_and_db_path`: verifies `401` unauthenticated/forged `/api/generate`, `429 APP_RATE_LIMITED` + `Retry-After` distinct from Gemini `429`, fail-closed `ENVIRONMENT=production` startup checks (`SKILLPATH_SESSION_SECRET`, `ALLOWED_ORIGINS`, strict CORS preflight), `DATABASE_PATH` + `/health` `200`/`503`, and `reconcile_interrupted_audits()`.
   - `test_08_thinking_defaults_and_skip_clean_canonicalize`: verifies Gemini 3 `thinkingLevel: "minimal"` defaults on `generate_structured_json()`, clean stripping on Gemini 2.5 models, and skipping redundant AI canonicalization for clean single-token skills.

### Remaining Test Gaps
- No committed automated Playwright/Vitest DOM test suite inside `skillpath_final/` (`node --check` and headless Chrome CDP checks run cleanly externally).
- Live end-to-end roadmap completion passing Gemini quota remains unverified against the Free Tier key due to upstream `20 req/day` exhaustion.
- No dedicated test yet for `POST /api/plans/{id}/weeks/add`, `POST /api/plans/{id}/weeks/{w}/resources`, `regenerateWeekAdaptive`, or multi-learner load contention.

---

## 3. Production Configuration Reference

### Backend Environment Variables (`backend/.env` / Hosting Secrets)
| Variable | Required in Prod? | Default / Example | Purpose |
| --- | --- | --- | --- |
| `ENVIRONMENT` | **Yes** | `production` (dev default: `development`) | Activates strict fail-closed startup validation (`SKILLPATH_ENV` also accepted). |
| `GEMINI_API_KEY` | **Yes** | Google AI key | Required for roadmap, resume, skill canonicalization, resources, quiz prep, and audit reviews. |
| `GEMINI_MODEL` | Optional | `gemini-3-flash-preview` | Overrides target Gemini `generateContent` model ID. |
| `SKILLPATH_SESSION_SECRET` | **Yes** | `>= 32`-char random secret | Signs `X-Learner-Token` HMACs; startup raises `RuntimeError` if missing/short in prod. |
| `ALLOWED_ORIGINS` | **Yes** | `https://skillpath.example.com` | Comma-separated HTTPS frontend origin(s); `*` is rejected in prod (`allow_credentials=False`). |
| `DATABASE_PATH` | Recommended | `/var/data/skillpath.db` | Overrides default `backend/data/skillpath.db` onto persistent mounted disk (`SKILLPATH_DB_PATH` also honored). |
| `GITHUB_TOKEN` | Recommended | Read-only GitHub PAT | Increases GitHub API quota from `60/hr` per IP to `5,000/hr` for automated audits. |
| `TRUST_PROXY_HEADERS` | Optional | `false` (set `true` behind TLS reverse proxy) | Enables reading client IP from `X-Forwarded-For` for unauthenticated `/api/session` rate limits. |
| `RATE_LIMIT_ENABLED` | Optional | `true` | Enables/disables per-session and per-IP application rate limiting. |
| `RATE_LIMIT_GENERATE_PER_MIN` / `_PER_HOUR` | Optional | `10` / `30` | Caps `POST /api/generate` calls per learner session. |
| `RATE_LIMIT_SESSION_PER_MIN` | Optional | `30` | Caps new token issuance on `POST /api/session` per client IP. |
| `RATE_LIMIT_RESOURCES_PER_MIN` / `RATE_LIMIT_AUDIT_PER_MIN` | Optional | `12` / `10` | Caps `/api/resources/*` and `/project/submit` calls per learner. |
| `LOG_LEVEL` | Optional | `INFO` | Controls Python root logger verbosity (`INFO`, `WARNING`, etc.). |

### Frontend Runtime Configuration ([`frontend/config.js`](../frontend/config.js))
Edit **only** `frontend/config.js` when deploying frontend and backend on separate domains:
```js
window.SKILLPATH_CONFIG = window.SKILLPATH_CONFIG || {
    API_BASE_URL: 'https://your-backend.onrender.com'
};
```
- **Local Development (`localhost`, `127.0.0.1`, `file://`):** Leave `API_BASE_URL: ''`; `resolveBackendUrl()` automatically uses `http://127.0.0.1:8000`.
- **Same-Origin Reverse Proxy (Nginx/Caddy proxying `/api/*` & `/health`):** Leave `API_BASE_URL: ''`; `resolveBackendUrl()` uses relative paths (`''`).

---

## 4. Deployment Readiness Verdict & Remaining External Steps

- **Application Code Readiness:** Core coding security blockers from the initial audit (`localhost` frontend hardcoding, unauthenticated `/api/generate` proxy, absent rate limiting, permissive CORS + credentials, missing startup secret validation, un-reconciled restarts, missing DB health probe) are **fixed**.
- **Required Architectural Constraint:** Production MUST run cleanly as **a single persistent worker**:
  ```bash
  uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1
  ```
  with a persistent volume/disk mounted for `DATABASE_PATH` (because SQLite WAL, L1 caches, single-flight task maps, rate-limit buckets, and `asyncio.create_task` audit jobs are process-local — serverless or `--workers > 1` is unsupported without migrating to PostgreSQL + Redis + worker queue).
- **Remaining External Prerequisites Before Going Live:**
  1. **External Gemini Quota / Billing (`BLOCKER`):** Upgrade the Google AI Studio / Vertex AI project off the exhausted `20 req/day` Free Tier so live roadmap, resource, quiz, and audit semantic calls succeed reliably.
  2. **Hosting Infrastructure Setup:** Provision a persistent single-worker backend host (e.g., Render Web Service + Persistent Disk, Railway Volume, Fly.io single machine, or VPS + Caddy/Nginx TLS) and a static host for `frontend/` (Cloudflare Pages, Netlify, Vercel Static, or Nginx) with HTTPS enforced and `frontend/config.js` / env vars set.
