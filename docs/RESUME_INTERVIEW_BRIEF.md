# SkillPath — Resume Project Brief & Interview Prep

> Every claim, bullet, architecture point, and answer below is grounded strictly in `skillpath_final/`. Any metric not currently benchmarked in code/tests is explicitly labeled **`needs measurement`**.

---

## 1. Resume Project Brief

- **Project Title:** SkillPath — AI Career Roadmap Companion & Automated GitHub Project Auditor
- **One-Line Description:** Full-stack personalized learning platform that builds dynamic skill-gap curricula and enforces server-side roadmap progression via automated GitHub code verification and checkpoint quizzes.
- **Verified Tech Stack:** FastAPI, Python (`asyncio`, `sqlite3` WAL, HTTPX, Pydantic), Modular Vanilla JS (ES6+), Tailwind CSS, Custom CSS Tokens, PDF.js, Google Gemini API (`gemini-3-flash-preview`), GitHub REST API (`v3`), HMAC-SHA256 Token Auth, `unittest`.

### Resume Bullets (3-Bullet Concise Version)
- Engineered a FastAPI + SQLite career learning platform with **server-enforced progression gates** where module unlocking requires completing resources, passing an automated **GitHub repository code audit** ($\ge 70\%$ score, zero critical failures), and scoring $\ge 8/10$ on dynamically generated technical quizzes.
- Designed a **dictionary-free structured skill & dynamic rubric system** (`{ id, name, normalizedKey, aliases }` + cached AI canonicalization and `projectSpec`-driven rubric synthesis) that handles arbitrary unseen technologies cleanly without hardcoded taxonomies, paired with boundary-safe live gap filtering (`"Hide skills I already know"`).
- Built a concurrent **NDJSON resource-streaming pipeline** with 24h L1/L2 SQLite caching, per-event-loop `asyncio.Semaphore(3)` concurrency bounds, single-flight request deduplication, per-week error isolation, and smart `429` quota classification (`QUOTA_EXHAUSTED` non-retry vs transient `RetryInfo` backoff).

### Resume Bullets (5-Bullet Extended Version)
- Architected a decoupled modular frontend (**15** ES6 JS modules, client-side **PDF.js** resume parsing, Light/Dark CSS token design system) synced against an authoritative **FastAPI** backend (**22** HTTP endpoints across **6** routers) and a **6-table WAL-mode SQLite** database.
- Built an asynchronous **Hybrid GitHub Project Auditor** (`PENDING` → `AUDITING` → verdict) combining prioritized GitHub REST tree/blob inspection (up to `26` files), static code/dependency/error-handling/boilerplate analysis, and nonce-isolated Gemini semantic verification hardened against repository prompt injection.
- Eliminated skill-flattening bugs and static keyword dictionaries by propagating lossless structured skills end-to-end, backed by cached SQLite AI canonicalization (`skill_canonical_cache`) and `localStorage`/SQLite-synced `"Hide skills I already know"` state with sequence guards against out-of-order responses.
- Optimized multi-week resource loading using `asyncio.as_completed()` NDJSON streaming, L1/L2 24h caching (`resource_cache`), single-flight deduplication across concurrent tasks, and lazy per-week quiz preparation (`correctAnswerIndex` stripped until graded).
- Resolved upstream Gemini `429` retry amplification (**4** frontend retries × **2** backend retries per click → strictly **`1`** `/api/generate` call) by parsing `QuotaFailure`/`RetryInfo` payloads into structured retryable vs quota-exhausted responses, backed by **15** mocked unit/integration tests and headless Chrome E2E verification.

### Key Engineering Challenges Solved
1. **Preventing Client-Side Bypass & Answer Leakage:** Moving progression trust off `localStorage` onto SQLite (`roadmap_service.py` + `audit_service.py`), stripping `correctAnswerIndex` before submission, and issuing zero-friction HMAC-signed `X-Learner-Token` sessions.
2. **Fixing `"html css"` Flattening & Eliminating Static Dictionaries:** Replacing fragile hardcoded alias dictionaries and heuristic space-splitting with lossless deterministic keys (`normalizeSkillKey`), delimiter-strict parsing (`parseSkillList`), runtime AI canonicalization (`canonicalize_skills_async`), and boundary-safe plan-to-gap matching (`_textContainsBoundedSkillKey`).
3. **Hardening GitHub Audits Against Shallow Keyword Gaming & Prompt Injection:** Checking non-trivial source code LOC, `TODO`/placeholder density, starter-boilerplate signatures, manifest dependencies, and isolating untrusted repo source inside per-request cryptographic XML boundaries while forbidding AI semantic passes from overriding critical deterministic failures.
4. **Stopping `429` Retry Amplification & Removing Silent Synthetic Fallbacks:** Tracing browser-to-Gemini traffic logs (`4x2 = 8` calls), eliminating unbounded `429` retry loops in `fetchWithBackoff`, classifying daily `RESOURCE_EXHAUSTED` limits explicitly in `gemini_client.py`, and replacing misleading fake fallback roadmaps/quizzes with structured errors and selective Retry buttons.

### Interesting Technical Decisions
- **SQLite WAL + Synchronous/Async Modular Services:** Simple local deployment without external DB infra while enforcing foreign keys and concurrent reads; clearly bounded to `--workers 1` before scaling to Postgres/Redis.
- **`projectSpec` Persistence on Plan Creation:** Generating audit criteria *during* roadmap generation and storing `rubric_json` in `plan_weeks` so every project check stays tied directly to its assignment, with AI & generic extractors as layered fallbacks.
- **No Frontend Build Pipeline:** Plain ordered ES6 scripts work under `http.server`, VS Code Live Server, and `file://` without npm/bundler setup.

### Verifiable Metrics vs. Unmeasured Metrics
- **Directly Verifiable from Repo & Tests:**
  - `22` FastAPI application operations (`6` routers + `main.py` routes), `6` SQLite tables, `3` indexes.
  - `15` backend unit/integration tests (mocked GitHub/Gemini + FastAPI `TestClient` production checks); `7` frontend skill-utility test groups (`test_skill_utils.js`).
  - `POST /api/generate` HTTP requests per click reduced from `4` (`fetchWithBackoff` 3+1) to `1` (`fetchOnce`).
  - Concurrent resource LLM calls bounded at `asyncio.Semaphore(3)`, cache TTL `24h`, GitHub file inspection cap `26` files (`<= 45 KB` each).
- **Unmeasured (`needs measurement`):**
  - End-to-end live latency speedup (NDJSON streaming vs blocking batch): `needs measurement`.
  - Production cache hit rate (`resource_cache` / `skill_canonical_cache`): `needs measurement`.
  - GitHub audit precision/recall across real student repositories: `needs measurement`.
  - Real user completion/retention conversion: `needs measurement`.

---

## 2. Technical Interview Questions & Repository-Grounded Answers

### Q1. Why did you build SkillPath, and what problem does it solve?
Most AI roadmap generators just dump static checklists or trust a user clicking "Done" without verifying work. SkillPath connects personalized curriculum planning directly to execution: it derives a roadmap strictly for *missing* skill gaps (skipping known skills), streams curated resources progressively, and gates each week behind an **automated GitHub code audit** and a **server-graded 10-question quiz** ($\ge 8/10$).

### Q2. Walk me through the high-level architecture.
The frontend is modular Vanilla JS (`15` scripts in `frontend/`), using PDF.js locally to parse resumes without uploading binary PDFs. It communicates over JSON/NDJSON with a FastAPI backend (`backend/main.py` + `6` routers), which coordinates four core pipelines—AI skill canonicalization, NDJSON resource streaming, SQLite-authoritative roadmap progression/quizzes, and asynchronous background GitHub project audits—backed by a `6`-table WAL-mode SQLite database, Google Gemini API (`gemini-3-flash-preview`), and GitHub REST API (`v3`).

### Q3. Why choose FastAPI?
FastAPI gives native `async`/`await` support (critical for calling external Gemini and GitHub REST APIs concurrently via `httpx.AsyncClient` and `asyncio.as_completed()` NDJSON streaming), clean dependency injection (`Depends(require_learner_id)` for auth enforcement on every protected route), strict Pydantic v2 schema validation (`models/schemas.py`), and automatic OpenAPI specs.

### Q4. Why SQLite instead of PostgreSQL initially, and what changes at 100k users?
SQLite (`WAL` mode + `PRAGMA foreign_keys = ON`) keeps local setup and testing frictionless—zero external DB server required—while preserving full ACID relational integrity across `plans`, `plan_weeks`, `project_submissions`, and 24h caches. At **100k users**, SQLite's single-writer lock and single-process in-memory maps (`_MEMORY_CACHE`, `_INFLIGHT_*`, `_BACKGROUND_TASKS`) become bottlenecks. I would migrate to **PostgreSQL** (connection pooled), **Redis** for distributed caching and single-flight/rate-limiting locks, and a persistent worker queue (e.g., **ARQ/Celery**) for background GitHub audits across horizontally scaled API replicas.

### Q5. Why Gemini (`gemini-3-flash-preview`), and why separate `responseSchema` calls?
Every LLM integration (`roadmapService.js`, `resumeService.js`, `resource_service.py`, `skill_service.py`, `roadmap_service.py` quiz prep, `rubric_service.py`, `audit_service.py`) uses `responseMimeType: "application/json"` with strict `responseSchema`. Structured JSON schemas guarantee machine-parseable fields (like structured skill `{ id, name, aliases }`, `projectSpec` with code `signals`, and quiz options) instead of brittle regex scraping of markdown responses.

### Q6. How does your Skill Gap Analysis work, and how do you handle completely unknown or newly released skills?
Instead of maintaining a static taxonomy of known skills (which always breaks on unseen tools or versions), [`skillUtils.js`](../frontend/js/utils/skillUtils.js) and [`skill_service.py`](../backend/services/skill_service.py) separate syntactic formatting from semantic meaning:
1. Syntactic keys (`normalizeSkillKey`) perform lossless deterministic cleanup—collapsing whitespace, casefolding, trimming outer punctuation, and preserving internal `+`, `#`, `.`, `/`, `-`, spaces, and versions (`LangX++ v2.4`, `C# / .NET 9`). Lists split *only* on explicit list delimiters (`, ; | \n`), never guessing whitespace splits so `"Quantum Mesh Routing"` stays intact.
2. When inputs pack multiple terms without punctuation or use potential aliases relative to target gaps, `POST /api/skills/canonicalize` resolves semantic structure dynamically via Gemini (cached 24h in SQLite `skill_canonical_cache`) and passes `canonicalAliasMap` to `analyzeSkillMatrix()`.
3. Toggling `"Hide skills I already know"` executes `analyzeSkillMatrix()` 100% locally in `<1ms` (while persisting to SQLite with sequence-number protection `_hideKnownToggleSeq` against stale responses) and uses boundary-safe matching (`_textContainsBoundedSkillKey`) for legacy plans without `focusSkills`.

### Q7. How are AI hallucinations, malformed outputs, and API failures handled?
First, we **eliminated all fake/synthetic fallbacks** (`generateFallbackPlan`, template quiz generators, heuristic keyword resume mocks) so failures never impersonate real AI output. Second, validators inspect AI responses before accepting them (`validate_and_sanitize_resources` rejects placeholder/duplicate resources; `prepare_week_quiz` validates options and raises `503` if empty). Third, [`gemini_client.py`](../backend/services/gemini_client.py) classifies `429` errors into `QUOTA_EXHAUSTED` (daily/project limit—no retry loop, clear error + `#planRetryBtn` hidden) vs transient `RATE_LIMITED` (at most 1 bounded `<=5s` backoff retry). On partial resource streams, each week isolates its own `resourceError` with an individual `Retry Resources` button.

### Q8. Explain the `429` debugging case you fixed in this repo.
Users saw opaque `Backend Error: 429` messages while quota vanished rapidly. Tracing the pipeline revealed two issues: (1) Google's free-tier key had hit its `20 requests/day` limit (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`, `retryDelay: 5255s`), and (2) `fetchWithBackoff` in `apiService.js` had a `for (i < 3)` loop plus an unconditional trailing `fetch()`, generating **4** `/api/generate` calls per click, each retried twice inside `gemini_client.py` (**8** Gemini calls/click!). Replacing `fetchWithBackoff` with single-call `fetchOnce`, parsing `QuotaFailure`/`RetryInfo` inside `gemini_client.py`, and disabling retries on `QUOTA_EXHAUSTED` cut `/api/generate` requests per click from `4` down to strictly **`1`**, surfacing a clear diagnostic error instead of `Backend Error: 429`.

### Q9. How does the Automated GitHub Project Audit work end-to-end, and how do you stop students from cheating with prompt injection or empty starter repos?
When a student submits a GitHub URL (after completing Step 1), `create_submission_job` canonicalizes the URL, blocks duplicate concurrent runs (`409`), creates a `PENDING` DB row with a snapshot of the week's rubric, and spawns `execute_audit_job` asynchronously (`65s` timeout):
1. `github_service.py` validates public visibility, fetches default branch & commit SHA, retrieves the recursive file tree, and scores/fetches up to `26` key source/manifest files (`<= 45 KB`, skipping `node_modules/`, binaries, lockfiles).
2. `repo_analyzer.py` computes stripped non-trivial code line counts, parses real manifest dependencies (`package.json`, `requirements.txt`, `pyproject.toml`, `pom.xml`), checks error-handling constructs, detects boilerplate starter markers (Vite/CRA/Next defaults) & excessive `TODO`/`NotImplementedError` stubs, and matches code signals against the project's dynamic rubric (`projectSpec` persisted at plan generation, AI rubric generator, or generic keyword extractor—zero domain branches).
3. `audit_service.py` runs deterministic checks first, then sends truncated source inside `<UNTRUSTED_REPOSITORY_DATA_nonce>` XML tags to Gemini (stripping matching tag strings from repo files so student READMEs/comments cannot break out of the sandbox). Critically, if **any critical deterministic check fails** (`non_empty_codebase`, `no_boilerplate_only`, `technology_requirement`, critical features), `_combine_audit_verdict` rejects any AI semantic pass (`hard_det_fail`). Finally, only `ACCEPTED` ($\ge 70\%$ weighted score and `0` critical fails) sets `project_verified = 1` to unlock the quiz. Infrastructure issues (GitHub rate limit/timeout) record `AUDIT_FAILED` separately from `CHANGES_REQUIRED`.

### Q10. How does your caching strategy prevent stale or redundant AI work?
Three levels:
- **Client In-Memory Cache (`_clientResourceCache`) & `localStorage` (`skillpath_active_plan`):** Instant reuse when switching tabs or revisiting plans.
- **Server L1 In-Memory + L2 SQLite Caches (`24h` TTL):** Keyed via normalized SHA-256 hashes (`build_resource_cache_key` on `{ role, sorted normalized skills, topic, difficulty }`, `_cache_key_for_request` on `{ role, raw, targets }`) so identical requests across learners hit SQLite (`resource_cache`, `skill_canonical_cache`) without paying Gemini latency or quota.
- **In-Flight Task Deduplication (`asyncio.shield`):** Concurrent requests sharing the same `(event_loop_id, key)` await one underlying task (`_INFLIGHT_RESOURCE_TASKS`, `_INFLIGHT_CANONICAL_TASKS`, `_INFLIGHT_QUIZ_PREP`), plus `bypassCache: true` when a user explicitly clicks `Retry Resources`.

### Q11. What security protections are implemented, and what would you harden next at larger scale?
Implemented controls include:
1. **`POST /api/generate` token auth & sliding-window rate limiting:** Enforces `Depends(require_learner_id)` + `enforce_rate_limit` (`rate_limiter.py`) across AI/audit endpoints, plus fail-closed startup checks requiring persistent `SKILLPATH_SESSION_SECRET` (`>= 32` chars) and explicit `ALLOWED_ORIGINS` (`allow_credentials=False`) when `ENVIRONMENT=production`.
2. **Next-stage hardening for broader scale:**
   - Replace anonymous `localStorage` tokens with user accounts (`OAuth`/JWT in `HttpOnly` cookies).
   - Move `regenerateWeekAdaptive()` prompt assembly onto the backend inside `/quiz/refresh`.
   - Replace runtime Tailwind CDN with precompiled CSS and move rate limits/caches/jobs to Redis + Postgres + worker queue.

### Q12. What was the hardest engineering problem you solved in this project?
Bridging unreliable non-deterministic LLMs cleanly with **authoritative state integrity**: making unknown/unseen skills flow cleanly without hardcoded domain trees (`html css` → `{ id, name }`), streaming multi-week resources fast without blocking sibling weeks or leaking fake placeholders on errors, enforcing deterministic anti-cheat/prompt-injection barriers inside GitHub audits, and catching the double-loop `429` amplification where frontend retries + backend retries compounded a 20/day free-tier cap.
