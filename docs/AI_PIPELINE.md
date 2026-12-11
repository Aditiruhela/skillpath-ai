# SkillPath — AI / Gemini, Resource & GitHub Audit Pipelines

> Grounded directly in `gemini_client.py`, `main.py`, `skill_service.py`, `resource_service.py`, `roadmap_service.py`, `rubric_service.py`, `github_service.py`, `repo_analyzer.py`, `audit_service.py`, and frontend service callers.

---

## 1. AI / Gemini Integration Pipeline

### Model & Client Configuration (`backend/services/gemini_client.py`)
- **Configured Model:** `GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3-flash-preview")` resolved at request time (`model = os.getenv("GEMINI_MODEL", GEMINI_MODEL)`). Currently `.env` sets only `GEMINI_API_KEY` (no `GEMINI_MODEL` override), so all AI requests invoke **`gemini-3-flash-preview`** via `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with header `x-goog-api-key`.
- **Two Entry Helpers:**
  1. `generate_content_raw(payload, system_instruction, timeout_seconds=120.0)` — raw proxy used by `POST /api/generate`.
  2. `generate_structured_json(prompt, response_schema, system_instruction, timeout_seconds=35.0)` — wraps Gemini `generationConfig` (`responseMimeType: "application/json"`, `responseSchema`, `temperature: 0.1`, plus `"thinkingConfig": {"thinkingLevel": "minimal"}` when targeting Gemini 3 models) and parses JSON strictly (`502` on empty/invalid JSON).

### Complete Inventory of Gemini Call Sites
| Flow | Initiator | Endpoint / Function | Schema / Prompt Responsibility |
| --- | --- | --- | --- |
| **Roadmap Skeleton** | Frontend `roadmapService.fetchStudyPlanFromGemini` | `POST /api/generate` | Uses `thinkingLevel: "minimal"`, accepts `durationWeeks` + `hoursPerDay`, populates `scopePlan` (`startingContext`, `breadthAssessment`, `depthStrategy`, `dependencyOrder[]`, `includedScope[]`, `deferredTopics[]`, `achievableOutcome`) **before** `weeks[]`, adds `depthLevel` & `prerequisiteSkills[]` per week, excludes `existingSkills`, keeps skills `{ id, name }`, and omits resources/quizzes. |
| **AI Resume Analysis** | Frontend `resumeService.analyzeResumeWithAI` | `POST /api/generate` | Matches extracted PDF/TXT text against `topMatchingRole`, `alternativeRoles`, structured `extractedSkills`, and `missingSkills` (explicitly forbids merging skills like `"HTML/CSS"`). |
| **Adaptive Quiz Replacements** | Frontend `RoadmapView.regenerateWeekAdaptive` | `POST /api/generate` | Fetches `10 - wrongQuestions.length` replacement MCQs after failing $\ge 8/10$, then posts combined list to `/quiz/refresh`. |
| **Skill Canonicalization** | `StudyPlanner.handleFormSubmit` → `skills.py` | `skill_service.canonicalize_skills_async` (`18s` timeout) | Splits ambiguous space-joined skills (`" " in key`) and maps aliases (`_CANONICALIZE_SCHEMA`); skips clean single-token disjoint skills; cached 24h in SQLite `skill_canonical_cache`; deduplicated in-flight. |
| **Curated Week Resources** | `resources.py` (`/stream`, `/batch`, `/single`) | `resource_service._fetch_resources_from_llm` (`30s` timeout) | Platform-neutral prompt requesting `3` high-quality resources (`platform`, `recommendedTopic`, `type`, `isPaid`, `difficulty`, `estimatedDuration`) calibrated to `hoursPerDay` pacing, skipping known basics and excluding `scopePlan.deferredTopics` (`_RESOURCE_SCHEMA`). |
| **Lazy Checkpoint Quiz Prep** | `plans.py` (`/quiz/prepare`) | `roadmap_service.prepare_week_quiz` (`40s` timeout) | Generates `10` scenario-based MCQs (`_QUIZ_PREP_SCHEMA`) lazily when Step 2 passes or Step 3 opens, scoped explicitly against `scope_plan_json.deferredTopics` & week objectives; raises explicit error (`503`/`504`) on failure. |
| **Dynamic Rubric Synthesis** | `audit_service.execute_audit_job` (on project submission) | `rubric_service.build_project_rubric_async` (`25s` timeout) | Generates domain, required technologies, file patterns, expectations, and code-signal checks (`_DYNAMIC_RUBRIC_SCHEMA`) constrained to exclude `deferredTopics` when scoped; cached in `_RUBRIC_MEMORY_CACHE`; falls back to deterministic `generic_spec_extractor` offline. |
| **Semantic GitHub Repo Audit** | `audit_service._run_semantic_review_if_available` | `generate_structured_json` (`30s` timeout) | Evaluates up to `18,000` chars of fetched source files wrapped inside nonce-randomized XML tags (`<UNTRUSTED_REPOSITORY_DATA_nonce>`), aware of `deferredTopics` scope bounds; non-fatal `None` fallback to deterministic checks if offline. |

### Exact 429 Root Cause & Previously Amplified Retry Fix
During live diagnostics on `2026-12-02`:
- **Pre-Fix Duplicate Retry Amplification:**
  1. Browser [`apiService.js`](../frontend/js/services/apiService.js) previously used `fetchWithBackoff(url, options, maxRetries = 3)`: a `for (i = 0; i < 3; i++)` loop retrying every `429` (`1s → 2s → 4s`) **followed by a trailing `return fetch(url, options)`**, sending **4** sequential `POST /api/generate` requests per single click.
  2. Backend [`gemini_client.py`](../backend/services/gemini_client.py) previously ran `for attempt in range(2): if res.status_code in (429, 503) and attempt == 0: await asyncio.sleep(0.8); continue`, retrying even permanent daily quota errors — turning **4** browser calls into up to **8** Gemini API hits on a single click while returning an opaque `"Backend Error: 429"` string.
- **Root Cause Observed on Live Key:** Calling `gemini-3-flash-preview` returned `429 RESOURCE_EXHAUSTED` with `QuotaFailure`:
  - `quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier"`
  - `quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests"`
  - `quotaValue: "20"`, `model: "gemini-3-flash"`, `RetryInfo.retryDelay: "5255s"` (~1h 27m at `12:02 IST`).
- **Implemented Fix (`gemini_client.py`, `main.py`, `apiService.js`, `StudyPlanner.js`):**
  1. `_build_gemini_http_error` inspects `QuotaFailure.violations` and `RetryInfo.retryDelay` / `Retry-After`.
  2. Distinguishes **`QUOTA_EXHAUSTED`** (`retryable: false`, `quotaScope: "daily" | "project"` for `PerDay` / `free_tier_requests` / `quotaValue == "0"` / `retryDelay >= 120s`) from **`RATE_LIMITED`** (`retryable: true`, `quotaScope: "rate_limit"`).
  3. **`generate_content_raw`** executes **0 upstream retries** on non-retryable `QUOTA_EXHAUSTED` / `401` / `403` / `404` / `400`, and at most **1 bounded backoff retry** (`1.0s` to `5.0s`, clamped to `RetryInfo`) only when `retryable` and `retry_after_seconds <= 5` (or `503`).
  4. `main.py` returns structured JSON `{ detail, error: { code, message, retryable, retryAfterSeconds, quotaScope } }` with HTTP `Retry-After`.
  5. Frontend `fetchOnce` replaces `fetchWithBackoff` (strictly **1** `POST /api/generate` call per user click), `callGeminiApi` surfaces the human-readable cause, and `StudyPlanner.js` hides `#planRetryBtn` when `error.retryable === false` (zero fake roadmaps).

---

## 2. Resource Generation Pipeline (`resource_service.py` + `resourceService.js`)

### Flow
```text
Stream Start (frontend `streamResourcesForPlan`, `unlockedOnly=true` default)
  ├─ Check `week.resources` non-empty -> skip
  ├─ Check browser `_clientResourceCache` (normalized key) -> instant client hit
  ├─ Skip still-locked weeks (fetched lazily once unlocked/expanded)
  └─ Collect pending unlocked weeks -> `POST /api/resources/stream` (`X-Learner-Token`)
        └─ Backend `_deduplicate_week_tasks` & per-week `generate_resources_for_week`
              ├─ L1 `_MEMORY_CACHE` hit (24h TTL) -> immediate
              ├─ L2 SQLite `resource_cache` hit (24h TTL) -> warm L1 -> persist week -> emit
              ├─ Shared `_INFLIGHT_RESOURCE_TASKS[(id(loop), cache_key)]` (single-flight dedup)
              └─ Cache miss -> `asyncio.Semaphore(3)` -> Gemini (`30s` timeout, `thinkingLevel="minimal"`)
                    -> `validate_and_sanitize_resources()` (rejects placeholders/duplicates)
                    -> Write L1 + L2 cache + `plan_weeks.resources_json`
        └─ `asyncio.as_completed()` yields `\n`-delimited NDJSON chunks (`status: ready | error`)
```

### Key Safeguards & Optimizations
- **Implemented:**
  - L1 memory + L2 SQLite 24h persistent cache (`rescache_<sha256>` keyed on `{ role, normalized sorted skills, topic, difficulty }`), plus browser `_clientResourceCache`.
  - Per-event-loop bounded concurrency (`WeakKeyDictionary` mapping loops to `asyncio.Semaphore(3)`), avoiding event-loop binding bugs in async tests.
  - Per-week error isolation: a timeout (`30s`) or Gemini `429`/`502` marks only that week's `resourceError` with an isolated **Retry Resources** button calling `POST /api/resources/single` (`bypassCache: true`).
  - Fallback from `ReadableStream` to `POST /api/resources/batch` when streaming reader is unavailable.
  - Quality gate `validate_and_sanitize_resources()` rejects empty/short entries, placeholder markers (`todo`, `tbd`, `placeholder`, `n/a`, `none`, `coming soon`, `example topic`), and `platform::topic` duplicates.
- **Not Implemented / Proposed Future Work:**
  - No live HTTP `HEAD`/`GET` reachability validation on external course URLs (links map to platform search queries via `getValidResourceUrl`).
  - No shared distributed Redis cache across multiple backend workers.

---

## 3. Automated GitHub Project Audit System

### Architecture Flow
```text
Step 1 Done (`resource_completed = 1`)
  → Learner submits URL (`validateGitHubUrlClient`)
  → POST /api/plans/{id}/weeks/{w}/project/submit
       ├─ parse_and_validate_github_url() (https/http, github.com/www.github.com, regex owner/repo)
       ├─ Auth + unlock + Step 1 checks + 409 duplicate PENDING/AUDITING guard
       ├─ Insert PENDING `project_submissions` + snapshot week `rubric_json`
       └─ asyncio.create_task(execute_audit_job(submission_id))
  → Frontend polls GET /api/submissions/{id} every ~1.4s (`resumeActiveAuditPollers` across reload)
  → Background Audit (`AUDIT_TIMEOUT_SECONDS = 65.0`):
       1. Status -> AUDITING
       2. Dynamic rubric check: if week rubric wasn't `ai` or `project_spec`, upgrade via `build_project_rubric_async`
       3. `fetch_repository_snapshot()` via GitHub REST API:
            repo meta (`private`, `default_branch`, `language`)
            -> commit SHA (`/commits/{default_branch}`)
            -> recursive tree (`/git/trees/{sha}?recursive=1`)
            -> priority score & fetch top `MAX_FILES_TO_FETCH = 26` text files (`<= 45 KB` each; ignores lockfiles, `node_modules`, `.git`, binaries)
       4. `analyze_repository_snapshot()`: line count (stripped comments/blanks), `package.json`/`requirements.txt`/`pyproject.toml`/`pom.xml` deps, error-handling patterns, boilerplate markers, `TODO`/`FIXME`/`NotImplementedError` placeholder checks, feature code signals
       5. `_evaluate_deterministic_checks()` -> 8 check categories (`PASS`/`FAIL`, `critical` flags, evidence & recommendations)
       6. `_run_semantic_review_if_available()` -> Gemini review isolated inside `<UNTRUSTED_REPOSITORY_DATA_nonce>` tags
       7. `_combine_audit_verdict()` -> Deterministic critical fails **cannot** be overridden by Gemini pass
  → Persist final status (`ACCEPTED` | `CHANGES_REQUIRED` | `AUDIT_FAILED`) + set `plan_weeks.project_verified = 1` ONLY on `ACCEPTED`.
```

### Dynamic Rubric Generation (`rubric_service.py`)
Evaluation criteria are **100% dynamic (not hardcoded by domain)**:
1. **Priority 1 (`project_spec`):** When roadmap generation supplies structured `projectSpec` (`requiredFeatures` w/ code `signals`, `technicalRequirements`, `expectedFilePatterns`, `acceptanceCriteria`), `build_project_rubric` converts it directly into verifiable checks (`generatedBy: "project_spec"`).
2. **Priority 2 (`ai`):** For legacy/manually added weeks during audit execution, `build_project_rubric_async` prompts Gemini to derive domain, technologies, file patterns, and realistic code signals (`generatedBy: "ai"`, cached in `_RUBRIC_MEMORY_CACHE`).
3. **Priority 3 (`generic_spec_extractor`):** When offline or unconfigured, `build_project_rubric` deterministically extracts meaningful tokens (`[A-Za-z0-9#+._-]{3,}` minus stopwords), explicit file patterns (`.ext`, `dockerfile`), focus-skill technologies, and generic code constructs (`def `, `class `, `function `, `const `, `export `, `import `).

### Deterministic Scoring & Failure Handling
- **Weighting:** Each critical check has weight `2`; each non-critical check has weight `1`.
  $$\text{score} = \text{round}\left(\frac{\text{earned\_weight}}{\text{total\_weight}} \times 100\right)$$
- **Acceptance Condition:** `ACCEPTED` iff **zero** critical checks failed AND `score >= 70` (`minimumScore`). Otherwise `CHANGES_REQUIRED` (or `AUDIT_FAILED` when external infrastructure fails).
- **Failure Separation (`audit_service.py` lines 682–751):**
  - **User-Fixable Repository Issues (`GitHubRepositoryIssue` → `CHANGES_REQUIRED`, score `0`):** `REPO_NOT_FOUND` (404), `REPO_INACCESSIBLE` (private/401/403), `REPO_EMPTY` (409/no commits/empty tree). Keeps quiz locked; guides learner to make repo public / push code and click **Fix & Resubmit**.
  - **Infrastructure Failures (`GitHubInfrastructureError` / Timeout → `AUDIT_FAILED`):** `GITHUB_RATE_LIMIT`, `GITHUB_API_ERROR`, `GITHUB_TIMEOUT`, `GITHUB_NETWORK_ERROR`, `AUDIT_TIMEOUT`, `EVALUATOR_ERROR`. Kept distinct from code rejection (`"Verification could not be completed"` + **Retry Audit**).
- **Prompt Injection Defense:** Semantic reviewer wraps untrusted student code in random 16-hex nonce XML tags, strips forged closing/opening tags (`[TAG_STRIPPED]`), explicitly instructs Gemini to ignore repository instructions/overrides, and enforces deterministic hard floor (`hard_det_fail` overrides `sem_ok = True`).

---

## 4. Duration-Aware Dynamic Scope Planning & Evaluation (`roadmap_validator.py` + `evals/roadmap_eval.py`)

### Budget Constraint Architecture (`0` Extra Generation Calls)
1. **Single-Call Autoregressive Planning Order:** Inside `fetchStudyPlanFromGemini()` ([`roadmapService.js`](../frontend/js/services/roadmapService.js)), Gemini populates `scopePlan` (`startingContext`, `breadthAssessment`, `depthStrategy`, `dependencyOrder[]`, `includedScope[]`, `deferredTopics[]`, `achievableOutcome`, `assumptions[]`) **first** in the structured `responseSchema` before emitting `weeks[]`. This forces budget/prerequisite planning before weekly breakdown without doubling API calls (retaining strictly `1` roadmap call + `1` Week 1 resource call).
2. **Dynamic Learning Budget:** Both client (`computeClientLearningBudget`) and server (`compute_learning_budget` in [`roadmap_validator.py`](../backend/services/roadmap_validator.py)) compute `weeklyHoursBudget = hoursPerDay * 7` and `totalBudgetHours = weeklyHoursBudget * durationWeeks` (`duration` `4`–`6` weeks default UI options; `1`–`24` backend schema bounds, `0.5`–`16.0` hrs/day bounds).
3. **Scope Compression & Prioritization (No Domain Hardcoding):** When a broad goal exceeds the time budget, the planner prioritizes prerequisites → core foundations → practical milestone (`includedScope`), lists advanced/excess topics explicitly in `deferredTopics`, calibrates `depthLevel` and `prerequisiteSkills` per week, and sets an honest `"By the end of this roadmap, you should be able to ..."` outcome rather than claiming complete domain mastery.
4. **Programmatic Structural Invariant Validation:** Both browser (`validateClientRoadmapStructure`) and `POST /api/plans/register` (`validate_roadmap_structure`, raising HTTP **`422`** on failure) enforce exact requested week count, contiguous `1..N` numbering, non-empty modules/projects, zero duplicate `(title, focusSkills)` stretched weeks, deferred-topic leakage detection, planner dependency inversion detection, project-to-taught token alignment, and tight-budget (`<= 45h`) mastery overclaim warnings.
5. **Downstream Alignment:** Persisted `scope_plan_json` and `hours_per_day` flow directly into resource prompts/cache keys (`resource_service.py`), quiz prep (`roadmap_service.py`), adaptive retry (`RoadmapView.js`), dynamic rubric synthesis (`rubric_service.py`), and semantic repo review (`audit_service.py`), ensuring users are never quizzed or audited on deferred out-of-scope concepts.

### Evaluation Harness (`backend/evals/roadmap_eval.py`)
- **Offline Evaluation (`--mode offline`, 0 Gemini calls):** Evaluates `7` scenario types (including novice vs prior-skill pairs, `1h/day` vs `4h/day`, non-programming roles, adversarial broad target in `4W @ 1h`, and arbitrary unseen technologies) across `15` fixture plans and `12` pairwise comparisons (`4W vs 5W`, `5W vs 6W`, `4W vs 6W`), verifying truncation/stretching detection (`compare_duration_pair`).
- **Controlled Opt-In Live Evaluation (`--mode live --max-calls N`):** Persists outputs in SHA-256 disk cache (`backend/evals/cache/`) and tracks live metrics while labeling unrun live metrics strictly as `NOT YET MEASURED`.
