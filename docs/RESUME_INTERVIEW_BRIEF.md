# SkillPath — Resume Project Brief & Interview Prep

> Every claim, bullet, architecture point, and answer below is grounded strictly in `skillpath_final/`. Any metric not currently benchmarked in code/tests is explicitly labeled **`needs measurement`**.

---

## 1. Resume Project Brief

- **Project Title:** SkillPath — AI Career Roadmap Companion & Automated GitHub Project Auditor
- **One-Line Description:** Full-stack personalized learning platform that builds dynamic skill-gap curricula and enforces server-side roadmap progression via automated GitHub code verification and checkpoint quizzes.
- **Verified Tech Stack:** FastAPI, Python (`asyncio`, `sqlite3` WAL, HTTPX, Pydantic), Modular Vanilla JS (ES6+), Tailwind CSS, Custom CSS Tokens, PDF.js, Google Gemini API (`gemini-3-flash-preview`), GitHub REST API (`v3`), HMAC-SHA256 Token Auth, `unittest`.

### Resume Bullets (3-Bullet Concise Version)
- Engineered a FastAPI + SQLite career learning platform with **duration- and time-budget-aware dynamic scope planning** (`duration × daily study hours`, `scopePlan` + `422` invariant validator) and **server-enforced progression gates** requiring resource completion, automated **GitHub repository code verification** ($\ge 70\%$ score, zero critical failures), and $\ge 8/10$ checkpoint quizzes.
- Designed a **dictionary-free structured skill & dynamic rubric system** (`{ id, name, normalizedKey, aliases }` + cached AI canonicalization and `projectSpec`/scope-aligned rubric synthesis) that handles arbitrary unseen technologies cleanly without hardcoded taxonomies, paired with boundary-safe live gap filtering (`"Hide skills I already know"`).
- Built a concurrent **NDJSON resource-streaming pipeline** with 24h L1/L2 SQLite caching, per-event-loop `asyncio.Semaphore(3)` concurrency bounds, single-flight request deduplication, per-week error isolation, and smart `429` quota classification (`QUOTA_EXHAUSTED` non-retry vs transient `RetryInfo` backoff).

### Resume Bullets (5-Bullet Extended Version)
- Architected a decoupled modular frontend (**15** ES6 JS modules, client-side **PDF.js** resume parsing, Light/Dark CSS token design system) synced against an authoritative **FastAPI** backend (**22** HTTP endpoints across **6** routers) and a backward-migrated **6-table WAL-mode SQLite** database.
- Upgraded roadmap generation to perform single-call **dynamic scope compression** (`scopePlan` generated before `weeks[]` in `responseSchema` without adding extra Gemini calls), enforcing dependency ordering, `deferredTopics` exclusion across downstream quizzes/resources/audits, programmatic `422` validation, and a `9`-dimension pairwise offline + disk-cached evaluation harness (`4W vs 5W vs 6W`).
- Built an asynchronous **Hybrid GitHub Project Auditor** (`PENDING` → `AUDITING` → verdict) combining prioritized GitHub REST tree/blob inspection (up to `26` files), static code/dependency/error-handling/boilerplate analysis, and nonce-isolated Gemini semantic verification hardened against repository prompt injection.
- Eliminated skill-flattening bugs and static keyword dictionaries by propagating lossless structured skills end-to-end, backed by cached SQLite AI canonicalization (`skill_canonical_cache`) and `localStorage`/SQLite-synced `"Hide skills I already know"` state with sequence guards against out-of-order responses.
- Resolved upstream Gemini `429` retry amplification (**4** frontend retries × **2** backend retries per click → strictly **`1`** `/api/generate` call) by parsing `QuotaFailure`/`RetryInfo` payloads into structured retryable vs quota-exhausted responses, backed by **22** backend unit/integration tests and headless Chrome E2E verification.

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
  - `22` FastAPI application operations (`6` routers + `main.py` routes), `6` SQLite tables (with non-destructive `ALTER TABLE` column migrations preserving existing plans), `3` indexes.
  - `22` backend unit/integration tests (`8` audit + `8` resource/security + `6` duration-planning/eval tests); `7` frontend skill-utility test groups (`test_skill_utils.js`).
  - Offline evaluation suite (`backend/evals/roadmap_eval.py --mode offline`): `15` evaluated fixture plans across `7` scenarios and `12` pairwise duration comparisons scoring `1.0` `schema_valid_rate`, `1.0` `duration_compliance_rate`, `0.0` `duplicate_topic_rate`, `1.0` `project_alignment_rate`, `0.0` `prerequisite_order_violation_rate`, `1.0` `pairwise_duration_value_rate`, `0.857` prior-skill focus delta, and explicit truncation detection on synthetic baselines (`0` Gemini calls).
  - `POST /api/generate` HTTP requests per click reduced from `4` (`fetchWithBackoff` 3+1) to `1` (`fetchOnce`); zero extra Gemini calls added for `scopePlan` planning.
  - Concurrent resource LLM calls bounded at `asyncio.Semaphore(3)`, cache TTL `24h`, GitHub file inspection cap `26` files (`<= 45 KB` each).
- **Unmeasured (`NOT YET MEASURED` / `needs measurement`):**
  - Live multi-duration pairwise quality scores (`4W vs 5W vs 6W`), `live_successful_generation_rate`, and `live_average_generation_latency_ms` on fresh quota: `NOT YET MEASURED`.
  - Production cache hit rate (`resource_cache` / `skill_canonical_cache`) & `live_resource_success_rate`: `NOT YET MEASURED`.
  - GitHub audit precision/recall across real student repositories: `NOT YET MEASURED`.
  - Real user completion/retention conversion: `NOT YET MEASURED`.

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
Bridging unreliable non-deterministic LLMs cleanly with **authoritative state integrity**: making unknown/unseen skills flow cleanly without hardcoded domain trees (`html css` → `{ id, name }`), compressing broad targets dynamically against `duration × hours_per_day` via `scopePlan`-first schemas and downstream exclusion (`deferredTopics`) instead of padding or fake mastery, streaming multi-week resources fast without leaking fake placeholders, enforcing deterministic anti-cheat barriers inside GitHub audits, and stopping `429` retry amplification.

---

## 3. Duration-Aware Dynamic Scope Planning: Deep-Dive Interview Q&A

### Q13. What happens if someone selects 4 weeks for something that normally takes years to learn?
**Actual Implemented Behavior:** SkillPath explicitly separates roadmap duration from complete domain mastery. Both [`roadmapService.js`](../frontend/js/services/roadmapService.js) and [`roadmap_validator.py`](../backend/services/roadmap_validator.py) treat `durationWeeks × (hoursPerDay × 7)` as a hard planning budget (`totalBudgetHours`). Inside the single `POST /api/generate` structured call, Gemini populates `scopePlan` **before** `weeks[]`: evaluating `breadthAssessment`, `dependencyOrder`, prioritizing prerequisites → core foundations → a realistic milestone inside `includedScope`, listing excess/advanced subjects explicitly inside `deferredTopics`, and setting an honest `"By the end of this roadmap, you should be able to ..."` outcome rendered in `#planScopeBanner`. Downstream resource prompts, quiz preparation, dynamic rubrics, and repo semantic review all receive `deferredTopics` with explicit exclusion instructions, and `validate_roadmap_structure` warns whenever a tight budget (`<= 45h`) overclaims `"complete mastery"`.

### Q14. Why not hardcode curricula per domain or role?
Hardcoded domain dictionaries fail immediately whenever a learner targets emerging frameworks, niche interdisciplinary skills, or non-programming workflows—and require code edits for every new technology. By separating deterministic formatting (`skillUtils.js` / `skill_service.py`) and structural graph/budget validation (`roadmap_validator.py`) from dynamic LLM scope reasoning (`scopePlan`), SkillPath supports arbitrary unseen targets (`"ChronoMesh v4 Coordinator"`, `"Bio-Polymer Acoustic Synthesis"`, `"Supply Chain Risk Analytics"`) with **zero source-code changes**.

### Q15. How do 4-, 5-, and 6-week roadmaps differ without simple truncation or filler?
Putting `scopePlan` before `weeks[]` inside the same JSON generation lets the planner adjust `includedScope`, `deferredTopics`, per-week `depthLevel`, `prerequisiteSkills`, objective granularity, and `miniProject` sophistication to match the total hours budget rather than dropping Weeks 5–6 or duplicating Week 1–4 topics across more cards. Programmatically, `validate_roadmap_structure` rejects duplicate `(title, focusSkills)` signatures (HTTP `422`), and `compare_duration_pair` in [`roadmap_eval.py`](../backend/evals/roadmap_eval.py) specifically flags `prefixTruncationDetected` when a longer plan merely repeats the shorter plan's weeks without adding novel skills or depth tiers.

### Q16. How does prior knowledge (`existingSkills`) and `hoursPerDay` affect planning?
`existingSkills` are excluded both deterministically from missing gaps and explicitly from weekly focus topics; `validate_roadmap_structure` tracks `knownSkillLeakCount` if a generated week teaches only already-known skills, while `scopePlan.startingContext` documents how saved hours get reallocated into prerequisites/applied depth. Meanwhile `#dailyStudyHours` (`0.5..16.0` backend, `1..4` UI presets) scales `weeklyHoursBudget` and `totalBudgetHours`, shaping both scope boundaries (`deferredTopics`) and downstream resource cache keys (`build_resource_cache_key`) so `4W @ 1h` (`28h`) and `4W @ 4h` (`112h`) generate distinctly calibrated curricula.

### Q17. How do you validate AI-generated learning plans and prevent hallucinated/unrealistic roadmaps?
Three layers:
1. **Strict Structured Decoding:** Gemini emits machine-validated JSON matching `scopePlanSchema` + `weeks[]` before rendering.
2. **Client + Server Structural Invariants (`422`):** `validateClientRoadmapStructure` and backend `validate_roadmap_structure` verify exact week count (`durationCompliant`), sequential `1..N` numbering, non-empty projects/objectives, duplicate topic rejection, project-to-taught token overlap (`projectAlignmentRate`), `deferredTopics` non-leakage (using phrase boundaries so foundational concepts aren't falsely conflated with strictly broader deferred specializations), and planner dependency inversion (`dependencyOrder` + `prerequisiteSkills`).
3. **Zero Synthetic Fallbacks:** Failed generations display explicit retryable vs non-retryable errors cleanly without fabricating placeholder roadmaps.

---

## 4. Current Implementation vs. Industry-Scale Future Evolution

> Strictly separating what is **currently built in `skillpath_final/`** from what would be added at **enterprise/high-volume scale**.

| Capability Area | Current Implementation (`skillpath_final/`) | Industry-Scale Future Evolution |
| --- | --- | --- |
| **Prompt & Schema Versioning** | Prompts & schemas defined cleanly in `roadmapService.js`, `resource_service.py`, `roadmap_service.py`, `rubric_service.py`, tracked via Git. | Externalized prompt registry with immutable version IDs (`prompt_version` stored per DB `plan`), rollout configs, and instant rollback without redeploying backend/frontend bundles. |
| **Evaluation Datasets & Regression Gates** | [`backend/evals/roadmap_eval.py`](../backend/evals/roadmap_eval.py) with `7` fixture scenarios, pairwise comparator, `--mode offline` (`0` calls) + SHA-256 cached `--mode live --max-calls`. | Versioned golden benchmark dataset (`100+` stratified learner profiles across breadth/prereqs/budgets) running in nightly CI regression gates blocking deploys when `pairwise_duration_value_rate`, alignment, or dependency scores regress. |
| **Quality Judgment** | Deterministic invariant checks + pairwise structural heuristics (`compare_duration_pair`). | **LLM-as-judge** pairwise rubric scorers periodically **calibrated against human subject-matter curriculum reviewers** (Cohen's $\kappa$ alignment tracking against expert annotations). |
| **Experimentation & Multi-Model Routing** | Single configurable env model (`GEMINI_MODEL`, default `gemini-3-flash-preview`). | Shadow traffic & online **A/B experimentation** comparing candidate models/providers (`flash-lite` vs `flash` vs `pro`) on completion, quiz pass rate, audit pass rate, p95 latency, and cost/plan. |
| **Telemetry & Observability** | Safe structured server logs (`skillpath.app`, `skillpath.gemini`, `skillpath.audit`, `skillpath.ratelimit`) + DB progression states. | OpenTelemetry traces across plan → resource stream → audit stages, token/cost-per-plan dashboards, user drop-off telemetry (where learners abandon or fail quizzes), and automated latency/error SLO alerts. |
| **Infrastructure & State** | Single-worker FastAPI (`--workers 1`) + WAL-mode SQLite (`DATABASE_PATH`) + in-process L1/single-flight maps + `asyncio.create_task` audits. | Horizontally scaled API pods backed by pooled **PostgreSQL**, **Redis** distributed caches/rate-limiters, and durable worker queues (**ARQ/Celery**) for repository audits and offline eval sweeps. |
