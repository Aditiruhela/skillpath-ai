# SkillPath — Complete Technical Architecture

> Grounded directly in the verified `skillpath_final/` codebase (`frontend/` and `backend/`).

---

## 1. End-to-End System Architecture

```mermaid
flowchart TD
    User["Learner Browser (HTML/CSS/Vanilla JS + PDF.js)"]
    LS["Browser localStorage (token, active/saved plans, hideKnown, theme, streak, notes)"]
    FE["Static Frontend (skillpath_final/frontend/)"]
    BE["FastAPI Backend (backend/main.py on :8000)"]
    Auth["auth_service.py (HMAC-SHA256 X-Learner-Token)"]
    Skill["skill_service.py (Format Key + Cached AI Canonicalizer)"]
    Roadmap["roadmap_service.py (Server Lock/Unlock State & Quiz Grader)"]
    Res["resource_service.py (L1/L2 Cache, Dedup, Semaphore(3), NDJSON)"]
    Audit["audit_service.py + repo_analyzer.py + rubric_service.py"]
    Report["report_service.py"]
    GeminiSvc["gemini_client.py (gemini-3-flash-preview, Structured JSON & 429 Classifier)"]
    GitHubSvc["github_service.py (URL Validator + REST Tree/Blob Fetcher)"]
    SQLite[("SQLite DB (backend/data/skillpath.db, WAL Mode)")]
    GeminiAPI(("Google Gemini API v1beta"))
    GitHubAPI(("GitHub REST API v3"))

    User -->|"Upload PDF/TXT or Type Role & Skills"| FE
    FE <-->|"Read/Write Cache & UI State"| LS
    FE -->|"POST /api/session"| BE
    BE --> Auth -->|"Verify/Issue signed lrn token"| FE

    FE -->|"POST /api/skills/canonicalize"| BE --> Skill -->|"Cache miss -> AI"| GeminiSvc --> GeminiAPI
    Skill <--> SQLite

    FE -->|"POST /api/generate (1 call/submit)"| BE --> GeminiSvc --> GeminiAPI
    FE -->|"POST /api/plans/register"| BE --> Roadmap --> SQLite

    FE -->|"POST /api/resources/stream (NDJSON)"| BE --> Res
    Res <-->|"24h L2 Cache + Persist Week Resources"| SQLite
    Res -->|"Cache miss -> Concurrent <=3"| GeminiSvc

    FE -->|"POST /project/submit & GET /submissions/{id}"| BE --> Audit
    Audit -->|"Async Task"| GitHubSvc --> GitHubAPI
    Audit -->|"Optional Semantic Review (Nonce XML)"| GeminiSvc
    Audit <-->|"Submissions & Authoritative Unlocks"| SQLite

    FE -->|"POST /quiz/submit & /api/reports"| BE --> Roadmap & Report --> SQLite
```

---

## 2. Technology Inventory (Verified Usage Only)

### Frontend (`skillpath_final/frontend/`)
| Technology / Library | Where Used | Responsibility / Why Used | Relevant Files |
| --- | --- | --- | --- |
| **HTML5** | Page structure & semantic modals | Single-page learning companion layout (`#dailyStudyHours`, `#planScopeBanner`, modals) | [`frontend/index.html`](../frontend/index.html) |
| **Tailwind CSS (CDN `cdn.tailwindcss.com`)** | Utility layout & dark mode (`darkMode: 'class'`) | Rapid responsive utilities with custom `brand` violet palette | [`frontend/index.html`](../frontend/index.html) |
| **Custom CSS Design System** | Theme CSS variables (`--sp-*`), cards, animations | Light-first UI (`#faf8ff`) & dark mode (`#0f0d1a`), skeletons, sidebar, accordion styles | [`frontend/style.css`](../frontend/style.css) |
| **Modular Vanilla JS (ES6+, Global Browser Scripts)** | Components, services, utilities | Zero-bundler DOM rendering and HTTP communication compatible with both HTTP servers and `file://` | [`frontend/script.js`](../frontend/script.js), [`frontend/js/`](../frontend/js/) |
| **PDF.js (`v3.11.174` CDN)** | Client-side PDF parsing | Extracts text from uploaded `.pdf` resumes entirely inside the browser (`pdfjsLib.getDocument`) before sending text to AI | [`frontend/index.html`](../frontend/index.html), [`frontend/js/services/resumeService.js`](../frontend/js/services/resumeService.js) |
| **Font Awesome (`v6.4.0` CDN)** | UI icons | Icons for roadmap status locks, checks, spinners, platforms | [`frontend/index.html`](../frontend/index.html) |
| **Google Fonts (`Inter`, `Plus Jakarta Sans`)** | Typography | Readable display/body fonts | [`frontend/index.html`](../frontend/index.html) |
| **Web `fetch` + Streams (`ReadableStream` + `TextDecoder`)** | Backend HTTP + NDJSON resource streaming | Reads progressive `application/x-ndjson` resource chunks incrementally | [`frontend/js/services/apiService.js`](../frontend/js/services/apiService.js), [`frontend/js/services/resourceService.js`](../frontend/js/services/resourceService.js) |
| **Browser `localStorage`** | Client persistence & offline state | Stores learner token, active/saved plans, theme, streak, notes, `hideKnown` preference | [`frontend/js/utils/storage.js`](../frontend/js/utils/storage.js), [`frontend/js/utils/skillUtils.js`](../frontend/js/utils/skillUtils.js) |

### Backend (`skillpath_final/backend/`)
| Technology / Package | Where Used | Responsibility / Why Used | Relevant Files |
| --- | --- | --- | --- |
| **Python (`3.11`–`3.14` tested on `3.14.2`)** | Entire backend runtime | Server logic, asyncio orchestration, tests | [`backend/`](../backend/) |
| **FastAPI (`fastapi==0.162.0` in active `.venv`)** | HTTP API & OpenAPI routing | Dependency injection (`Depends(require_learner_id)`), CORS middleware, `StreamingResponse`, JSON responses | [`backend/main.py`](../backend/main.py), [`backend/routers/`](../backend/routers/) |
| **Uvicorn (`uvicorn==0.54.0`)** | ASGI web server | Runs FastAPI locally (`uvicorn main:app --host 127.0.0.1 --port 8000`) | [`backend/requirements.txt`](../backend/requirements.txt) |
| **Pydantic (`v2`, `pydantic==2.14.2`)** | Request validation | Field constraints (`min_length`, `max_length`, `ge/le`) across all POST/PATCH endpoints | [`backend/models/schemas.py`](../backend/models/schemas.py) |
| **HTTPX (`httpx==0.28.1`)** | Async outbound HTTP client | Non-blocking calls to Gemini `v1beta` REST API and GitHub REST API (`api.github.com`) | [`backend/services/gemini_client.py`](../backend/services/gemini_client.py), [`backend/services/github_service.py`](../backend/services/github_service.py) |
| **Python `sqlite3` (stdlib)** | Relational persistence + cache | WAL-mode DB with `PRAGMA foreign_keys = ON` (`6` tables, JSON columns + indexes) | [`backend/database.py`](../backend/database.py) |
| **python-dotenv (`python-dotenv==1.2.4`)** | Environment loading | Loads `GEMINI_API_KEY`, optional `GITHUB_TOKEN`, `GEMINI_MODEL` from `.env` | [`backend/main.py`](../backend/main.py) |
| **Python `asyncio`, `hmac`, `hashlib`, `secrets`, `unittest`** | Concurrency, auth signing, tests | Background audit tasks, bounded semaphores, single-flight tasks, HMAC tokens, 22 automated unit/integration tests & offline eval harness | [`backend/services/`](../backend/services/), [`backend/tests/`](../backend/tests/), [`backend/evals/`](../backend/evals/) |

---

## 3. Frontend Architecture (`skillpath_final/frontend/`)

### Design Pattern & Loading Model
- **No build step / no framework runtime:** Uses plain script tags in strict dependency order (`config.js` → `catalog.js` → `storage.js` → `skillUtils.js` → `helpers.js` → services → components → `script.js`), exporting UI callbacks onto `window` inside `registerGlobalHandlers()` so inline `onclick` / `onchange` / `onsubmit` HTML attributes work cleanly.
- **CSS Architecture (`style.css`):** Tokenized `:root` light theme (`--sp-primary: #7c3aed`, `--sp-background: #faf8ff`, `--sp-surface: #ffffff`) overridden by `html.dark` (`--sp-background: #0f0d1a`, `--sp-surface: #181426`). Includes custom scrollbars, sticky `.site-navbar`, `.sp-card` hover elevations, shimmer `.skeleton` cards, locked/active/mastered week card borders, responsive `.touch-target` rules, and `prefers-reduced-motion` fallbacks.
- **Dual State Synchronization (`storage.js` + `roadmapService.js`):**
  - Browser holds `currentPlan`, `extractedResumeSkills`, `activeAuditPollers`, `expandedAuditDetails`, `resubmitFormOpenWeeks`, `pendingAuditSubmitLocks`, plus `localStorage` keys (`CONFIG.STORAGE_KEYS`).
  - Backend SQLite is treated as authoritative via [`mergeAuthoritativeServerPlan`](../frontend/js/services/roadmapService.js#L184): whenever `registerPlanOnBackend`, `fetchAuthoritativePlan`, quiz submit, or audit completion returns, server progression state (`unlocked`, `resourceCompleted`, `projectStatus`, `projectVerified`, `quizPassed`, `quizScore`, `rubricSummary`, `latestSubmission`, `submissionHistory`) overwrites local flags while preserving local transient UI states (`expanded`, `resourceLoading`, `resourceError`, `quizLoading`, `canonicalAliasMap`).

### Important Frontend Modules
- **`index.html` & `script.js`:** Entry HTML & `DOMContentLoaded` bootstrapper (theme init, catalog UI sections, `ensureLearnerSession`, `loadActivePlanFromStorage`, input/Enter chip bindings, intersection-observer counters/scroll reveals).
- **`js/data/catalog.js`:** Pure UI preset data (`ROLE_CATALOG`, `ROLE_PRESETS`, `LEARNING_PATHS`, `SKILL_EXPLORATION_CATEGORIES`, `SAMPLE_PROJECTS`, `CURATED_RESOURCES`, `SIDEBAR_TABS`, `LOADING_STEPS`). Explicitly UI preset data—not used as a closed taxonomy restricting skill matching.
- **`js/utils/skillUtils.js`:** Zero-dictionary deterministic skill normalizer, parser, matcher, and matrix analyzer (`SkillUtils` + global exports + CommonJS export for Node testing).
- **`js/utils/storage.js`:** `CONFIG`, safe JSON `Storage` wrapper, global mutable state, and `ActivityTracker` (real date-based streak tracking in `localStorage`).
- **`js/utils/helpers.js`:** XSS-safe `escapeHtml()`, `findRoleInCatalog()`, `computeSkillGapsForRole()`, search URL builder `getValidResourceUrl()`, Fisher-Yates `shuffleArray()`, `shuffleQuestionOptions()`, and `showToast()`.
- **`js/services/apiService.js`:** `resolveBackendUrl()` (`config.js` override, local auto-detect, or relative same-origin fallback), `ensureLearnerSession()`, `apiRequest()` (auto-retries `401` once with refreshed session token), single-attempt `fetchOnce()`, and authenticated `callGeminiApi()` with structured error parsing.
- **`js/services/roadmapService.js`:** `canonicalizeSkillsOnBackend()`, Gemini roadmap skeleton generation (`fetchStudyPlanFromGemini` returning structured skills + `projectSpec`), authoritative backend API wrappers, `hydratePlanFromServer()`, and `exportPlanMarkdown()`.
- **`js/services/resourceService.js`:** Client memory cache (`_clientResourceCache`), plan/week/quiz single-flight maps (`_inflightResourceStreams`, `_inflightWeekResourceRetries`, `_inflightQuizPrepMap`), progressive NDJSON stream reader with `/api/resources/batch` fallback, single-week retry (`retryWeekResources`), and lazy quiz loader (`prepareWeekQuizIfNeeded`, `retryWeekQuiz`).
- **`js/services/resumeService.js`:** Drag-and-drop & file picker handler for `.pdf`/`.txt`, multi-page parallel PDF text extraction via PDF.js, AI resume analysis via `callGeminiApi`, explicit error + `Retry Analysis` banner, and editable skill badges.
- **`js/components/StudyPlanner.js`:** Workspace sidebar tabs, Manual/Resume mode tabs, role preset loader, manual chip editors (`syncManualChipsFromInputs`, `removeManualSkillChip`), multi-step loading animation, `_activePlanSubmitPromise` double-submit lock, and `#planErrorContainer` (`#planRetryBtn` visibility driven by `error.retryable`).
- **`js/components/RoadmapView.js`:** Live `Skill Gap Analysis` panel, `toggleHideKnown()` with stale-response sequence protection (`_hideKnownToggleSeq`), `+ Add` missing skill weeks, accordion Week Cards (Step 1 Resource Picker, Step 2 GitHub URL validator/submitter/poller & audit report drawer, Step 3 Quiz UI & `regenerateWeekAdaptive()`), and overall progress metrics.
- **`js/components/Modals.js`:** `How to Use`, `Saved Plans` modal (LocalStorage list + server hydration on load), and `Need Help? / Report Review Issue` modal (`POST/GET /api/reports`).
- **`js/components/LearningPaths.js`, `SkillExploration.js`, `Navbar.js`:** Section renderers, smooth scroll/popovers/mobile menu, and `updateLearningMotivationUI()` hero progress ring sync.

---

## 4. Backend Architecture (`skillpath_final/backend/`)

### Request Flow Overview
1. **`main.py`:** Loads `.env` (`load_dotenv()`), builds `FastAPI` via `create_app()` with validated `ALLOWED_ORIGINS` CORS (`allow_credentials=False`), runs `validate_auth_config()`, `init_db()`, and `reconcile_interrupted_audits()` on lifespan startup, mounts 6 modular routers (`auth`, `plans`, `audits`, `reports`, `resources`, `skills`), handles `AppRateLimitError` + global `500` JSON errors cleanly, and exposes DB-probed `/health` plus authenticated `/api/generate` (`Depends(require_learner_id)` + rate limiting).
2. **`database.py`:** Resolves `DATABASE_PATH`, `SKILLPATH_DB_PATH`, or `DEFAULT_DB_PATH` (`backend/data/skillpath.db`), manages per-call SQLite connections (`PRAGMA foreign_keys = ON`, `WAL`, `synchronous = NORMAL`, `busy_timeout = 15000`), exposes `check_db_health()`, and initializes all 6 tables + 3 indexes.
3. **`models/schemas.py`:** Defines 13 Pydantic models enforcing field bounds (`weeks` `1..24`, `repoUrl` `10..500`, `explanation` `10..2000`, `List[Any]` on skill arrays for structured-object + legacy-string compatibility).
4. **Routers (`routers/`):** Thin FastAPI route modules extracting path/body params and injecting `learner_id = Depends(require_learner_id)` plus `enforce_rate_limit()`:
   - `auth.py`, `plans.py`, `audits.py`, `reports.py`, `resources.py`, `skills.py`.
5. **Services (`services/`):**
   - `auth_service.py`: Production env enforcement (`is_production_env`, `validate_auth_config`), HMAC secret resolution (`SKILLPATH_SESSION_SECRET` or dev-only `data/.session_secret`), `issue_learner_token()`, constant-time `hmac.compare_digest` verification.
   - `rate_limiter.py`: Zero-dependency sliding-window rate limiter (`enforce_rate_limit`, `AppRateLimitError`) per verified learner session or IP (`TRUST_PROXY_HEADERS`) for single-worker deployments.
   - `gemini_client.py`: Shared async Gemini `generateContent` HTTPX client, structured error classifier, bounded transient retry (`attempt == 0` when `retryable and retry_after <= 5s`), and JSON parser (`generate_structured_json`).
   - `skill_service.py`: Python-side deterministic `normalize_skill_key`, `normalize_structured_skill_list`, L1/L2 cached AI `canonicalize_skills_async`, and per-loop single-flight dedup.
   - `roadmap_service.py`: Authoritative SQLite progression engine (`register_plan`, `update_week_resource_state`, `update_hide_known`, `add_skill_week`, `prepare_week_quiz`, `submit_week_quiz`, `refresh_week_quiz`, `_sanitize_quiz_for_client`).
   - `resource_service.py`: L1/L2 cached, single-flight deduplicated, `Semaphore(3)`-bounded, NDJSON-streaming curriculum resource service (`validate_and_sanitize_resources`).
   - `rubric_service.py`: Dynamic rubric synthesizer (`project_spec` → AI rubric generator `build_project_rubric_async` → deterministic `generic_spec_extractor` fallback).
   - `github_service.py`: Strict URL canonicalizer (`parse_and_validate_github_url`) and prioritized GitHub REST tree/blob fetcher (`MAX_FILES_TO_FETCH = 26`).
   - `repo_analyzer.py`: Static analyzer extracting file extensions, `package.json`/`requirements.txt`/`pyproject.toml`/`pom.xml` dependencies, error-handling constructs, boilerplate/placeholder markers, non-trivial line counts, and feature signals.
   - `audit_service.py`: Orchestrates `PENDING` → `AUDITING` async background tasks, deterministic checks, prompt-injection-hardened Gemini review, weighted verdict computation (`ACCEPTED`, `CHANGES_REQUIRED`, `AUDIT_FAILED`), and authoritative unlock persistence.
   - `report_service.py`: Control-character sanitization & persistence for learner review-issue tickets tied to audit attempts.

---

## 5. Dynamic Skill System (`skillUtils.js` & `skill_service.py`)

### Why No Static Dictionary Is Needed
Previously, matching relied on fixed lookup tables (`CANONICAL_LABELS`, `SKILL_ALIASES`, etc.), which failed on unseen tools, versions, punctuation, or domain terminology. Both frontend [`skillUtils.js`](../frontend/js/utils/skillUtils.js) and backend [`skill_service.py`](../backend/services/skill_service.py) now separate **deterministic syntactic formatting** from **structured semantic identity**:

1. **Structured Skill Representation:**
   Every skill item conforms to:
   ```json
   {
     "id": "langx++ v2.4",
     "name": "LangX++ v2.4",
     "label": "LangX++ v2.4",
     "normalizedKey": "langx++ v2.4",
     "aliases": []
   }
   ```
   *(Frontend emits `{ id, name, label, normalizedKey, aliases }`; backend persists `{ id, name, normalizedKey, aliases }`.)*
2. **Lossless Deterministic Formatting (`normalizeSkillKey`):**
   - Strips zero-width characters, collapses repeated whitespace (`\s+` → `' '`), casefolds to lowercase, trims spacing around `/` and `-` (`"Cryo Control / Telemetry"` → `"cryo control/telemetry"`), strips outer wrappers/punctuation (`,;:|()[]{}"'` etc.), and **preserves internal symbols/versions** (`+`, `#`, `.`, `/`, `-`, numbers).
   - `C++`, `C#`, `.NET 9`, `LangX++ v2.4`, and `Cryo Control / Telemetry` stay distinct without needing dictionary entries.
3. **List Splitting Without Guessing Spaces (`parseSkillList`):**
   - Splits raw text **only** on explicit list delimiters (`,`, `;`, `|`, `\n`). Never guesses whitespace splitting, so multi-word skills like `"Quantum Mesh Routing"` or `"Machine Learning"` stay single objects unless explicit structured data or AI canonicalization separates packed items.
4. **Boundary-Safe Plan Mapping (`_textContainsBoundedSkillKey`):**
   - Checks week `focusSkills` via `skillsMatch` first; if `focusSkills` is empty (legacy roadmaps), checks `week.title` with regex boundary guards `(?:^|[^a-z0-9#+.])<key>(?:$|[^a-z0-9#+.])` instead of naive substring `.includes()` (so `C` never falsely matches `CSS` or `Docker`).
5. **Runtime AI Canonicalization & Aliases (`POST /api/skills/canonicalize`):**
   - When `_needs_semantic_resolution` detects space-joined multi-word inputs not matching target keys or target skills that might share acronyms/synonyms with existing skills, `canonicalize_skills_async` calls Gemini once (`_CANONICALIZE_SCHEMA`), caches the `aliasGroups` result for 24h in SQLite `skill_canonical_cache`, and passes `canonicalAliasMap` to `analyzeSkillMatrix()` for instant (<1 ms) checkbox toggling.
6. **"Hide skills I already know" Matrix Filtering (`analyzeSkillMatrix` + `toggleHideKnown`):**
   - Filters `missingRaw` against `coveredSkills` using `skillsMatch()` (`id`, `normalizedKey`, `aliases`, `canonicalAliasMap`) so a skill never appears in both `Covered Skills` and `Required Skill Gaps`.
   - When checked: hides `coveredSkillsList`, displays `#hiddenCoveredBanner` (`"N covered skills hidden"`), hides weeks where `isWeekCoveredBySkills()` is true, and prevents out-of-order backend sync responses from reverting newer clicks via monotonic sequence counter `_hideKnownToggleSeq`.

---

## 6. Performance & Reliability Measures (Implemented in Code)

- **Multi-Layer Caching:** Resource generation checks L1 in-memory `_MEMORY_CACHE` then L2 SQLite `resource_cache` (24h TTL), plus client-side `_clientResourceCache`. Skill canonicalization uses `_MEMORY_SKILL_CACHE` + SQLite `skill_canonical_cache` (24h TTL). Dynamic rubrics use `_RUBRIC_MEMORY_CACHE`.
- **Single-Flight Request Deduplication:** Concurrent requests on the same event loop share one `asyncio.Task` via `_INFLIGHT_RESOURCE_TASKS`, `_INFLIGHT_CANONICAL_TASKS`, and `_INFLIGHT_QUIZ_PREP`; frontend guards duplicate streams (`_inflightResourceStreams`), retries (`_inflightWeekResourceRetries`), quiz prep (`_inflightQuizPrepMap`), roadmap submits (`_activePlanSubmitPromise`), and audit clicks (`pendingAuditSubmitLocks` + server `409` guard).
- **Controlled Concurrency & Progressive Streaming:** Weekly resources run concurrently bounded by `asyncio.Semaphore(3)` per event loop and yield immediately via `asyncio.as_completed` NDJSON streaming instead of blocking until the slowest week finishes.
- **Lazy Computation:** Quizzes are excluded from the initial roadmap prompt and generated lazily per week via `/quiz/prepare`; GitHub audit execution runs asynchronously in background `asyncio.create_task` while returning `PENDING` immediately.
- **No-Loop Quota Handling:** Non-retryable `429 QUOTA_EXHAUSTED` fails in 1 backend Gemini call with structured JSON guidance rather than tight client/server retry loops.
- **Persistence & Recovery:** SQLite WAL mode (`timeout=15`), `hydratePlanFromServer` (`localStorage` + auto-register on `404`), and `resumeActiveAuditPollers()` across browser reloads.

*(Note: No automated latency/throughput benchmark suite is currently checked in; timing measurements are reported only for unit tests.)*

---

## 7. Complete File-by-File Map

### Frontend (`skillpath_final/frontend/`)
| Path | Responsibility | Key Functions / Exports | Internal Dependencies |
| --- | --- | --- | --- |
| `config.js` | Centralized runtime frontend API base URL configuration (`window.SKILLPATH_CONFIG.API_BASE_URL`) | `window.SKILLPATH_CONFIG` | None |
| `index.html` | Root SPA HTML, Tailwind/PDF.js/FA CDNs, modals, script tags | DOM IDs (`studyPlanForm`, `planErrorContainer`, `planOutputContainer`) | `config.js`, `style.css`, all JS modules |
| `style.css` | Light/Dark CSS custom properties, layouts, skeletons, animations | `--sp-*` tokens, `.sp-card`, `.site-navbar`, `.week-card-*` | Google Fonts (`Inter`, `Plus Jakarta Sans`) |
| `script.js` | Bootstrapping, theme toggle, observers, global `window` exports | `initTheme`, `toggleTheme`, `bindPlannerInputListeners`, `registerGlobalHandlers` | All JS utilities, services, components |
| `assets/images/student-learning-hero.jpg` | Hero section illustration asset | Static image | `index.html` |
| `js/data/catalog.js` | Static UI presets & showcase cards | `ROLE_CATALOG`, `ROLE_PRESETS`, `LEARNING_PATHS`, `SKILL_EXPLORATION_CATEGORIES`, `SAMPLE_PROJECTS`, `CURATED_RESOURCES`, `SIDEBAR_TABS`, `LOADING_STEPS` | None |
| `js/utils/storage.js` | Config constants, safe `localStorage`, state globals, streak tracker | `CONFIG`, `Storage`, `ActivityTracker`, `currentPlan`, `extractedResumeSkills` | None |
| `js/utils/skillUtils.js` | Generic skill key normalization, structured parsing, matching, gap matrix | `normalizeSkillKey`, `toStructuredSkill`, `parseSkillList`, `skillsMatch`, `isSkillInPlanWeeks`, `isWeekCoveredBySkills`, `analyzeSkillMatrix`, `getHideKnownPreference`, `setHideKnownPreference` | Optional `Storage`/`CONFIG` |
| `js/utils/helpers.js` | HTML escaping, catalog gap lookup, external search URLs, quiz shuffler, toasts | `escapeHtml`, `findRoleInCatalog`, `computeSkillGapsForRole`, `getValidResourceUrl`, `shuffleArray`, `shuffleQuestionOptions`, `showToast` | `catalog.js`, `skillUtils.js` |
| `js/services/apiService.js` | Dynamic backend URL resolver, session token management, `/api/generate` error parser | `resolveBackendUrl`, `BACKEND_URL`, `ensureLearnerSession`, `apiRequest`, `fetchOnce`, `callGeminiApi` | `config.js`, `storage.js` |
| `js/services/resourceService.js` | Progressive NDJSON resource streamer, client cache, per-week retry, quiz prep | `buildClientResourceKey`, `streamResourcesForPlan`, `retryWeekResources`, `prepareWeekQuizIfNeeded`, `retryWeekQuiz` | `apiService.js`, `storage.js`, `helpers.js` |
| `js/services/resumeService.js` | PDF/TXT extraction via PDF.js, AI resume matcher, extracted skill chip CRUD | `processUploadedFile`, `analyzeResumeWithAI`, `applyResumeAnalysisResults`, `addExtractedResumeSkill`, `removeExtractedResumeSkill`, `syncEditedResumeSkills` | `apiService.js`, `skillUtils.js`, `helpers.js`, `StudyPlanner.js` |
| `js/services/roadmapService.js` | Gemini roadmap schema prompt, canonicalize call, authoritative plan sync, MD export | `canonicalizeSkillsOnBackend`, `fetchStudyPlanFromGemini`, `mergeAuthoritativeServerPlan`, `registerPlanOnBackend`, `fetchAuthoritativePlan`, `hydratePlanFromServer`, `loadActivePlanFromStorage`, `exportPlanMarkdown` | `apiService.js`, `skillUtils.js`, `storage.js` |
| `js/components/Navbar.js` | Scroll-reactive navbar, popovers, mobile drawer, focus helpers | `initNavbarInteractions`, `toggleMobileMenu`, `toggleNavPopover`, `focusPlannerSearch`, `scrollToSection`, `scrollToPlanner` | `StudyPlanner.js` |
| `js/components/LearningPaths.js` | Horizontal learning path cards carousel | `renderLearningPathsSection`, `selectLearningPath`, `scrollLearningPaths` | `catalog.js`, `StudyPlanner.js` |
| `js/components/SkillExploration.js` | Skill library grid, project cards, resource filter tabs, motivation/ring sync | `renderSkillExplorationSection`, `addExploredSkillToPlanner`, `renderProjectsSection`, `startProjectTrack`, `filterResourcesByCategory`, `updateLearningMotivationUI` | `catalog.js`, `skillUtils.js`, `storage.js` |
| `js/components/StudyPlanner.js` | Sidebar tab workspace, presets, manual skill chips, form submit & error panel | `renderPlannerSidebar`, `selectPlannerTab`, `switchInputTab`, `applyRolePreset`, `syncManualChipsFromInputs`, `handleFormSubmit`, `retryLastRoadmapGeneration` | Services, `skillUtils.js`, `RoadmapView.js` |
| `js/components/RoadmapView.js` | Skill Gap panel, Week Cards (3 gated steps), GitHub audit poller, quiz & adaptive retry | `validateGitHubUrlClient`, `renderStudyPlan`, `renderGapAnalysisPanel`, `toggleHideKnown`, `renderAuditStatusSection`, `renderWeekCards`, `toggleResourceCompleted`, `submitProjectForAudit`, `pollSubmissionUntilComplete`, `handleQuizSubmit`, `regenerateWeekAdaptive` | Services, `skillUtils.js`, `helpers.js` |
| `js/components/Modals.js` | How-to-use, Saved Plans CRUD (localStorage load/delete), Report Issue modal | `toggleHowToUseModal`, `toggleSavedPlansModal`, `loadSavedPlanById`, `deleteSavedPlanById`, `openReportIssueModal`, `submitReviewIssueReport` | `roadmapService.js`, `resourceService.js`, `helpers.js` |

### Backend (`skillpath_final/backend/`)
| Path | Responsibility | Key Functions / Classes | Internal Dependencies |
| --- | --- | --- | --- |
| `main.py` | FastAPI app factory, lifespan validation/init/audit recovery, CORS, `/health`, authenticated `/api/generate` | `create_app`, `parse_allowed_origins`, `app`, `lifespan`, `health`, `generate` | `database.py`, `models/schemas.py`, `routers/*`, `services/audit_service.py`, `services/auth_service.py`, `services/gemini_client.py`, `services/rate_limiter.py` |
| `database.py` | SQLite connection factory (`DATABASE_PATH` / `SKILLPATH_DB_PATH`, WAL, FKs), health probe, DDL for 6 tables | `get_db_path`, `get_db`, `check_db_health`, `init_db` | `sqlite3` (stdlib) |
| `models/schemas.py` | Pydantic validation models across all routes | `GenerateRequest`, `RegisterPlanRequest`, `PlanWeekInput`, `SkillCanonicalizeRequest`, `ResourceBatchRequest`, `ProjectSubmitRequest`, `QuizSubmitRequest`, `ReviewIssueReportRequest` | `pydantic` |
| `routers/auth.py` | Session token issuance/validation route | `create_or_verify_session` | `services/auth_service.py` |
| `routers/skills.py` | Cached AI skill canonicalization route | `canonicalize_skills_route` | `schemas.py`, `auth_service.py`, `skill_service.py` |
| `routers/plans.py` | Roadmap registration, retrieval, hide-known, week add, resource, quiz routes | 9 plan route handlers | `schemas.py`, `auth_service.py`, `roadmap_service.py` |
| `routers/resources.py` | NDJSON stream, batch, single retry, and save-resources routes | `stream_resources_route`, `batch_resources_route`, `single_resource_route`, `save_week_resources_route` | `database.py`, `schemas.py`, `auth_service.py`, `resource_service.py`, `roadmap_service.py` |
| `routers/audits.py` | GitHub submission, history, and polling status routes | `submit_project_for_audit_route`, `get_week_submissions_route`, `get_submission_status_route` | `schemas.py`, `auth_service.py`, `audit_service.py` |
| `routers/reports.py` | Review issue report creation and listing routes | `submit_review_issue_report_route`, `list_review_issue_reports_route` | `schemas.py`, `auth_service.py`, `report_service.py` |
| `services/auth_service.py` | HMAC-SHA256 learner token issuance & production secret validation | `is_production_env`, `validate_auth_config`, `issue_learner_token`, `verify_learner_token`, `require_learner_id` | `fastapi`, `backend/data/.session_secret` (dev only) |
| `services/rate_limiter.py` | Per-session/IP sliding-window abuse limiter (`--workers 1`) | `enforce_rate_limit`, `AppRateLimitError`, `get_rate_limit_config`, `clear_rate_limits` | `fastapi`, `threading` |
| `services/gemini_client.py` | Shared Gemini HTTPX client, quota/rate-limit classifier, bounded retry, structured JSON | `GeminiServiceError`, `generate_content_raw`, `generate_structured_json` | `httpx` |
| `services/skill_service.py` | Generic formatting key, structured list normalization, cached AI canonicalizer | `normalize_skill_key`, `to_structured_skill`, `normalize_structured_skill_list`, `skill_display_names`, `canonicalize_skills_async` | `database.py`, `gemini_client.py` |
| `services/rubric_service.py` | Project-spec / AI / generic dynamic rubric generator (no domain hardcoding) | `build_project_rubric`, `build_project_rubric_async` | `gemini_client.py` |
| `services/github_service.py` | Strict GitHub URL parser & REST metadata/commit/tree/blob fetcher | `parse_and_validate_github_url`, `fetch_repository_snapshot`, `GitHubValidationError`, `GitHubRepositoryIssue`, `GitHubInfrastructureError` | `httpx` |
| `services/repo_analyzer.py` | Static repository analyzer (dependencies, error handling, boilerplate, placeholders, signals) | `RepoAnalysisSummary`, `analyze_repository_snapshot` | `github_service.py` |
| `services/audit_service.py` | Async hybrid GitHub auditor, deterministic checks, prompt-injection-hardened AI review, startup recovery | `create_submission_job`, `reconcile_interrupted_audits`, `execute_audit_job`, `get_submission_for_learner`, `get_submission_history_for_week` | `database.py`, `gemini_client.py`, `github_service.py`, `repo_analyzer.py`, `rubric_service.py`, `skill_service.py` |
| `services/roadmap_service.py` | Server progression state, structural validation gate, quiz sanitization/grading, scoped lazy AI quiz prep | `register_plan`, `update_week_resource_state`, `update_hide_known`, `add_skill_week`, `submit_week_quiz`, `prepare_week_quiz`, `refresh_week_quiz` | `database.py`, `schemas.py`, `audit_service.py`, `gemini_client.py`, `roadmap_validator.py`, `rubric_service.py`, `skill_service.py` |
| `services/roadmap_validator.py` | Learning budget math (`duration * hours_per_day * 7`), `scopePlan` sanitization, domain-agnostic structural & dependency validation | `compute_learning_budget`, `sanitize_scope_plan`, `validate_roadmap_structure` | `services/skill_service.py` |
| `services/resource_service.py` | Cached, deduplicated, Semaphore-bounded, scope-aware NDJSON resource pipeline | `build_resource_cache_key`, `validate_and_sanitize_resources`, `generate_resources_for_week`, `generate_resources_batch`, `stream_resources_ndjson` | `database.py`, `schemas.py`, `gemini_client.py`, `skill_service.py` |
| `services/report_service.py` | Audit review-issue validation and persistence | `create_review_issue_report`, `list_reports_for_learner` | `database.py`, `schemas.py` |
| `tests/test_audit_system.py` | 8 tests covering accepted/rejected/injected/private/failed audits, dup block, auth, reports | `AutomatedGitHubAuditTests` | FastAPI `TestClient`, mocked GitHub/Gemini |
| `tests/test_resource_pipeline.py` | 8 tests covering cache, concurrency, partial failures, lazy quiz, skill canon, 429 no-loop, prod security/CORS/rate limits/DB/restart recovery | `ResourceAndDynamicSkillTests` | FastAPI `TestClient`, mocked Gemini HTTPX |
| `tests/test_duration_planning.py` | 6 deterministic tests covering learning budget bounds, 422 validation, SQLite legacy migration, unseen skills, downstream scope exclusion, and offline eval suite | `DurationScopePlanningTests` | FastAPI `TestClient`, `roadmap_validator.py`, `evals/roadmap_eval.py` |
| `evals/roadmap_eval.py` | 9-dimension & pairwise duration evaluator (`4W vs 5W`, `5W vs 6W`, `4W vs 6W`), offline fixture runner + disk-cached opt-in live runner | `run_offline_evaluation`, `run_live_evaluation`, `score_single_roadmap`, `compare_duration_pair` | `roadmap_validator.py`, `gemini_client.py`, `skill_service.py` |
| `requirements.txt` | Minimal top-level Python dependencies (`fastapi`, `uvicorn`, `python-dotenv`, `httpx`, `pydantic`) | Dependency manifest | None |
