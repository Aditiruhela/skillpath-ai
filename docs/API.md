# SkillPath — API Documentation

> Complete specification derived from `skillpath_final/backend/main.py`, `routers/`, `models/schemas.py`, and `services/` (`22` total application operations across `21` unique path patterns).

- **Default Base URL:** Configured via [`frontend/config.js`](../frontend/config.js) and resolved in [`apiService.js`](../frontend/js/services/apiService.js) (`http://127.0.0.1:8000` on local origins, configured `API_BASE_URL` in production, or same-origin relative fallback `''`).
- **Authentication Header:** Endpoints marked **Auth: `X-Learner-Token`** enforce `require_learner_id` (`auth_service.py`), expecting an HMAC-SHA256 signed token `<lrn_hex>.<sha256_hex>` issued by `POST /api/session`.
  - Missing or forged tokens return **`401 Unauthorized`**.
  - Accessing or modifying another learner's resource returns **`403 Forbidden`**.
- **Application Rate Limiting (`rate_limiter.py`):** Expensive routes (`session`, `generate`, `resources`, `skills`, `quiz_prepare`, `audit_submit`) enforce per-session/per-IP sliding windows, returning structured HTTP **`429`** (`error.code = "APP_RATE_LIMITED"`, `retryable: true`, `Retry-After` header).

---

## 1. System & Direct Gemini Proxy (`backend/main.py`)

### `GET /health`
- **Purpose:** Readiness/health probe verifying backend startup and SQLite database reachability (`check_db_health()`).
- **Auth:** None.
- **Request:** None.
- **Response (`200 OK`):**
  ```json
  { "status": "ok", "database": "ok" }
  ```
- **Errors:** Returns **`503 Service Unavailable`** (`{ "status": "degraded", "database": "unavailable" }`) if SQLite cannot execute `SELECT 1;`.

### `POST /api/generate`
- **Purpose:** Stateless Gemini `generateContent` proxy used by the frontend for AI roadmap skeleton generation, resume analysis, and adaptive quiz replacement questions.
- **Auth:** **`X-Learner-Token` (required)** via `Depends(require_learner_id)`, plus rate limited (`generate` scope: default `10/min`, `30/hr`).
- **Request (`GenerateRequest`):**
  ```json
  {
    "payload": { "contents": [...], "generationConfig": {...} },
    "systemInstruction": "Optional system instruction string"
  }
  ```
- **Response (`200 OK`):** Raw JSON response returned by Gemini API (`candidates[0].content.parts[0].text`, etc.).
- **Service Called:** `gemini_client.generate_content_raw()`
- **Error Conditions (structured `JSONResponse`):**
  - `401`: Missing or invalid `X-Learner-Token`.
  - `429` (`code: "APP_RATE_LIMITED"`, `retryable: true`, `quotaScope: "application_rate_limit"`): Per-session application rate limit exceeded; includes `Retry-After`.
  - `429` (`code: "QUOTA_EXHAUSTED"`, `retryable: false`, `quotaScope: "daily" | "project"`): Daily/project Gemini quota exhausted; includes `Retry-After` header if provided by Gemini. Zero tight retries.
  - `429` (`code: "RATE_LIMITED"`, `retryable: true`, `quotaScope: "rate_limit"`): Temporary RPM/TPM spike after bounded retry.
  - `401` / `403` (`code: "AUTH_FAILED"`, `retryable: false`): Gemini key/project permission failed.
  - `404` (`code: "MODEL_NOT_FOUND"`, `retryable: false`): Configured model unavailable.
  - `500` (`code: "MISSING_API_KEY"`): Server missing `GEMINI_API_KEY`.
  - `502` / `503` / `504`: Network unreachable, service unavailable, malformed response, or timeout (`120s`).
  - Example error body:
    ```json
    {
      "detail": "Gemini API daily quota (20/day) exhausted for model 'gemini-3-flash-preview'...",
      "error": {
        "code": "QUOTA_EXHAUSTED",
        "message": "...",
        "retryable": false,
        "retryAfterSeconds": 5034,
        "quotaScope": "daily"
      }
    }
    ```

---

## 2. Session & Dynamic Skills (`routers/auth.py`, `routers/skills.py`)

### `POST /api/session`
- **Purpose:** Validate an existing `X-Learner-Token` or issue a new signed learner session token.
- **Auth:** Optional `X-Learner-Token` request header.
- **Request:** Empty body.
- **Response (`200 OK`):**
  ```json
  { "learnerId": "lrn_a1b2...", "token": "lrn_a1b2....<64-hex-hmac>" }
  ```
- **Service Called:** `auth_service.verify_learner_token()`, `auth_service.issue_learner_token()`.
- **Error Conditions:** Invalid/expired token header is safely ignored and replaced with a newly minted token.

### `POST /api/skills/canonicalize`
- **Purpose:** Dynamically split packed skill inputs and resolve semantic aliases against target role/context skills using Gemini with 24h persistent caching and in-flight deduplication.
- **Auth:** `X-Learner-Token` (required).
- **Request (`SkillCanonicalizeRequest`):**
  ```json
  {
    "rawSkills": ["LangX++ v2.4", "Quantum Mesh Routing"],
    "targetSkills": ["Zyphoria-SDK"],
    "targetRole": "Quantum Telemetry Architect"
  }
  ```
  (`rawSkills`, `targetSkills` max `100` items; `targetRole` max `150` chars.)
- **Response (`200 OK`):**
  ```json
  {
    "skills": [{ "id": "...", "name": "...", "normalizedKey": "...", "aliases": [] }],
    "aliasGroups": {},
    "cached": false,
    "aiResolved": true
  }
  ```
- **Service Called:** `skill_service.canonicalize_skills_async()`.
- **Error Conditions:** `401` invalid token; `422` schema error; if Gemini fails or key is missing, gracefully returns normalized `structured_raw` with `"aiResolved": false`.

---

## 3. Roadmaps, Progression & Quizzes (`routers/plans.py`)

All routes under `/api/plans` require **`X-Learner-Token`** (`401` if invalid) and plan ownership (`404` if plan/week not found, `403` if owned by another `learner_id`).

### `POST /api/plans/register`
- **Purpose:** Validate structural/duration invariants, register a generated roadmap in SQLite (with `scopePlan` & `hoursPerDay`), build initial per-week project audit rubrics (`projectSpec` or generic extractor), and enforce Week 1 `unlocked = true` while Weeks `2..N` stay locked. Idempotent if matching `id` already belongs to the learner.
- **Request (`RegisterPlanRequest`):**
  - `id` (optional `plan_*`), `targetRole` (`1..150` chars), `planTrack`, `summary`, `existingSkills` (`List[Any]`), `missingSkills` (`List[Any]`), `hideKnown` (`bool|null`), `requestedDurationWeeks` (`int|null`, `1..24`), `hoursPerDay` (`float|null`, `0.5..16.0`), `totalBudgetHours` (`float|null`), `scopePlan` (`dict|null`), `createdAt`, `weeks` (`1..24` items of `PlanWeekInput` requiring `weekNumber 1..24`, `title`, `miniProject`, optional `depthLevel`, `prerequisiteSkills[]`, `projectSpec`, `focusSkills`, `learningObjectives`, `resources`, `quiz`).
- **Response (`200 OK`):** Full authoritative plan object (`id`, `targetRole`, `planTrack`, `summary`, `existingSkills`, `missingSkills`, `totalWeeks`, `hideKnown`, optional `hoursPerDay`/`totalBudgetHours`/`learningBudget`/`scopePlan`, `createdAt`, `progress`, `weeks[]` with `depthLevel`, `prerequisiteSkills`, `rubricSummary` and sanitized `quiz`).
- **Service Called:** `roadmap_service.register_plan()`, `roadmap_validator.validate_roadmap_structure()`.
- **Errors:** `401`, `422` schema or structural invariant error (duration mismatch, empty week, duplicate topics).

### `GET /api/plans`
- **Purpose:** List all plans owned by the authenticated learner ordered by `updated_at DESC`.
- **Response (`200 OK`):** `{ "plans": [ ...serializedPlan ] }`
- **Service Called:** `roadmap_service.list_plans_for_learner()`.

### `GET /api/plans/{plan_id}`
- **Purpose:** Fetch authoritative state for a single plan (used on page reload and after audit completion).
- **Response (`200 OK`):** Serialized plan JSON.
- **Service Called:** `roadmap_service.get_plan_for_learner()`.
- **Errors:** `401`, `403`, `404`.

### `PATCH /api/plans/{plan_id}/hide-known`
- **Purpose:** Persist the learner's `"Hide skills I already know"` checkbox state on the plan record.
- **Request (`HideKnownRequest`):** `{ "hideKnown": true }`
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `roadmap_service.update_hide_known()`.
- **Errors:** `401`, `403`, `404`.

### `POST /api/plans/{plan_id}/weeks/add`
- **Purpose:** Append a new skill module week dynamically (`Mastery in <skillName>`) with a generated project rubric; unlocked immediately only if all prior weeks already passed quizzes.
- **Request (`AddWeekSkillRequest`):** `{ "skillName": "GraphQL", "questions": null }` (`1..120` chars).
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `roadmap_service.add_skill_week()`.
- **Errors:** `401`, `403`, `404`, `422`.

### `POST /api/plans/{plan_id}/weeks/{week_number}/resource`
- **Purpose:** Update Step 1 resource state (`resourceCompleted`, `selectedResourceIndex`, `objectivesCompleted`) for an unlocked week.
- **Request (`ResourceStateUpdateRequest`):**
  ```json
  { "completed": true, "selectedResourceIndex": 1, "objectivesCompleted": [true, false, false] }
  ```
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `roadmap_service.update_week_resource_state()`.
- **Errors:** `401`, `403` (wrong learner OR week still locked), `404` (plan or week missing).

### `POST /api/plans/{plan_id}/weeks/{week_number}/quiz/prepare`
- **Purpose:** Lazily generate and store up to 10 scenario-based MCQs via Gemini (`_QUIZ_PREP_SCHEMA`) if the week currently has no questions. Deduplicated per `(loop, plan_id, week_number)`.
- **Request:** Empty body.
- **Response (`200 OK`):** Serialized plan JSON (`correctAnswerIndex` stripped until quiz submission).
- **Service Called:** `roadmap_service.prepare_week_quiz()`.
- **Errors:** `401`, `403`, `404`, `503` (explicit failure when Gemini fails or returns zero valid questions).

### `POST /api/plans/{plan_id}/weeks/{week_number}/quiz/submit`
- **Purpose:** Server-side grading of Step 3 checkpoint quiz. Requires `unlocked == true` and `project_verified == true && project_status == 'ACCEPTED'`. Unlocks `week_number + 1` on `score >= 8`. Reveals `correctAnswerIndex`, `explanation`, and `wasCorrect` afterward.
- **Request (`QuizSubmitRequest`):** `{ "userAnswers": [0, 2, 1, ...] }` (`1..25` ints).
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `roadmap_service.submit_week_quiz()`.
- **Errors:** `400` (wrong answer count or invalid option index), `401`, `403` (locked week OR project not verified), `404`.

### `POST /api/plans/{plan_id}/weeks/{week_number}/quiz/refresh`
- **Purpose:** Save refreshed adaptive retry quiz questions for an unlocked, project-verified, non-passed week and reset `quizScore`/`quizPassed`/`userAnswers`.
- **Request (`QuizRefreshRequest`):** `{ "questions": [ { "question": "...", "options": [...], "correctAnswerIndex": 0, "explanation": "..." } ] }` (`1..25` items).
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `roadmap_service.refresh_week_quiz()`.
- **Errors:** `400` (quiz already passed), `401`, `403` (not unlocked or project not verified), `404`.

---

## 4. Curated Resources (`routers/resources.py`)

All routes under `/api/resources` and week resource saving require **`X-Learner-Token`**.

### `POST /api/resources/stream`
- **Purpose:** Stream curated learning resources per week incrementally as `application/x-ndjson` lines (`\n`-delimited JSON objects) via `asyncio.as_completed()`. Cache/dedup/Semaphore(3)-controlled with isolated per-week errors.
- **Request (`ResourceBatchRequest`):**
  ```json
  {
    "planId": "plan_123",
    "targetRole": "Backend Developer",
    "existingSkills": ["Python"],
    "hoursPerDay": 2.0,
    "scopePlan": { "achievableOutcome": "...", "deferredTopics": ["..."] },
    "bypassCache": false,
    "tasks": [{ "weekNumber": 1, "title": "...", "focusSkills": [...], "difficulty": "Intermediate", "learningObjectives": [...] }]
  }
  ```
- **Response (`200 OK`, `application/x-ndjson`):** One JSON object per completed week (`status: "ready"` with `resources[]` or `status: "error"` with `errorCode`, `error`, `retryable`). Also persists ready week resources into `plan_weeks.resources_json` if authorized.
- **Service Called:** `resource_service.stream_resources_ndjson()`.
- **Errors:** `401`, `422` (individual week failures emit error NDJSON chunks rather than aborting sibling weeks).

### `POST /api/resources/batch`
- **Purpose:** Non-streaming fallback endpoint executing the same deduplicated bounded batch resource fetch and returning sorted JSON results.
- **Request:** `ResourceBatchRequest`.
- **Response (`200 OK`):** `{ "results": [...], "completed": 3, "failed": 0 }`
- **Service Called:** `resource_service.generate_resources_batch()`.

### `POST /api/resources/single`
- **Purpose:** Fetch or retry curated resources for a single week (`bypassCache: true` supported by frontend retry).
- **Request (`SingleResourceRequest`):** `{ "planId": "...", "targetRole": "...", "existingSkills": [...], "task": ResourceWeekTask, "bypassCache": true }`
- **Response (`200 OK`):** Single week result object (`weekNumber`, `status`, `cached`, `deduplicated`, `cacheKey`, `latencyMs`, `resources` or error fields).
- **Service Called:** `resource_service.generate_resources_for_week()`.

### `POST /api/plans/{plan_id}/weeks/{week_number}/resources`
- **Purpose:** Validate and persist resources explicitly onto a specific plan week in SQLite.
- **Request (`SaveWeekResourcesRequest`):** `{ "resources": [ { "platform": "...", "recommendedTopic": "...", "type": "...", "isPaid": false } ] }` (`1..10` items).
- **Response (`200 OK`):** Updated serialized plan JSON.
- **Service Called:** `resource_service.validate_and_sanitize_resources()`, `roadmap_service._serialize_plan()`.
- **Errors:** `400`/`422` validation/quality error, `401`, `403`, `404`.

---

## 5. GitHub Project Audits & Issue Reports (`routers/audits.py`, `routers/reports.py`)

All audit and report routes require **`X-Learner-Token`** and resource ownership.

### `POST /api/plans/{plan_id}/weeks/{week_number}/project/submit`
- **Purpose:** Validate public GitHub URL, prevent duplicate concurrent audits, create a `PENDING` `project_submissions` record, and schedule asynchronous audit execution (`asyncio.create_task`).
- **Request (`ProjectSubmitRequest`):** `{ "repoUrl": "https://github.com/owner/repo" }` (`10..500` chars).
- **Response (`200 OK`):** `{ "submission": { "submissionId": "sub_...", "status": "PENDING", "attemptNumber": 1, "submittedAt": "...", ... } }`
- **Service Called:** `audit_service.create_submission_job()`.
- **Errors:** `400` (invalid GitHub URL OR Step 1 not completed), `401`, `403` (unauthorized OR week locked), `404`, `409` (active `PENDING`/`AUDITING` audit already in progress).

### `GET /api/plans/{plan_id}/weeks/{week_number}/project/submissions`
- **Purpose:** Retrieve full audit attempt history (`attemptNumber DESC`) for a week.
- **Response (`200 OK`):** `{ "submissions": [ ...serializedSubmission ] }`
- **Service Called:** `audit_service.get_submission_history_for_week()`.
- **Errors:** `401`, `403`, `404`.

### `GET /api/submissions/{submission_id}`
- **Purpose:** Poll live audit status (`PENDING`, `AUDITING`, `ACCEPTED`, `CHANGES_REQUIRED`, `AUDIT_FAILED`), score, commit SHA, detailed per-check PASS/FAIL evidence, and recommended fixes.
- **Response (`200 OK`):** `{ "submission": { ...serializedSubmission } }`
- **Service Called:** `audit_service.get_submission_for_learner()`.
- **Errors:** `401`, `403` (submission belongs to another learner), `404`.

### `POST /api/reports`
- **Purpose:** Submit a **Need Help? / Report Review Issue** dispute ticket linked to an existing submission on a project week.
- **Request (`ReviewIssueReportRequest`):**
  ```json
  { "planId": "plan_...", "weekNumber": 1, "submissionId": "sub_...", "explanation": "..." }
  ```
  (`explanation` min `10` chars after control-char stripping, max `2000` chars.)
- **Response (`200 OK`):** `{ "report": { "reportId": "rep_...", "status": "OPEN", "auditStatus": "...", ... } }`
- **Service Called:** `report_service.create_review_issue_report()`.
- **Errors:** `400` (`<10` char explanation OR no prior project submission exists), `401`, `403`, `404`, `422`.

### `GET /api/reports`
- **Purpose:** List review issue reports submitted by the authenticated learner (optionally filtered by `?planId=...`).
- **Response (`200 OK`):** `{ "reports": [ ...serializedReport ] }`
- **Service Called:** `report_service.list_reports_for_learner()`.
