# SkillPath — Product Requirements Document (PRD)

> Derived exclusively from the actual implementation in `skillpath_final/` as of December 2026. Implementation statuses are marked explicitly as **IMPLEMENTED**, **PARTIALLY IMPLEMENTED**, or **PLANNED / NOT IMPLEMENTED**.

---

## 1. Product Overview

- **Product Name:** SkillPath (branded in UI headings and FastAPI metadata as **SkillPath** / **SkillPath AI**)
- **Problem Statement:** Learners and technical job-seekers often receive generic, static study checklists or unverified "self-attested" roadmaps that repeat skills they already know, recommend mismatched resources, and fail to verify whether they can genuinely implement projects before moving forward.
- **Target Users:**
  - Students and early-career engineers preparing for specialized software, AI/ML, cloud/DevOps, data, cybersecurity, UI/UX, or core engineering roles.
  - Self-directed learners who want resume-driven or manual skill-gap plans with enforced hands-on project checkpoints.
- **Product Objective:** Transform a learner's target career role and current skills (via resume upload or manual chip input) into an interactive multi-week curriculum where advancing to the next week is **gated on the server** behind learning-resource completion, automated GitHub repository verification, and passing a 10-question technical quiz ($\ge 8/10$).

---

## 2. Core User Journey

1. **Session Initialization:** On page load, [`script.js`](../frontend/script.js) calls `POST /api/session` ([`apiService.js`](../frontend/js/services/apiService.js)) to acquire or validate an HMAC-signed `X-Learner-Token` stored in `localStorage`.
2. **Goal & Skill Intake (2 Modes):**
   - **Manual Mode:** Learner enters a Target Job Role (or selects quick presets / learning paths / skill library items from [`catalog.js`](../frontend/js/data/catalog.js)), adds comma/Enter-separated current skills and target skill gaps (rendered as interactive chips), and selects duration (`4`, `5`, or `6` weeks, default `6`).
   - **Resume Mode:** Learner drops/uploads a `.pdf` or `.txt` resume. PDF text is extracted locally in the browser using **PDF.js** ([`resumeService.js`](../frontend/js/services/resumeService.js)), sent to `POST /api/generate` for role matching and structured skill extraction (`topMatchingRole`, `matchConfidence`, `alternativeRoles`, `extractedSkills`, `missingSkills`), and rendered as editable badges synced with the planner inputs.
3. **Live Skill Gap Preview:** As inputs change, [`renderGapAnalysisPanel`](../frontend/js/components/RoadmapView.js) renders the live Skill Gap Matrix (`Covered Skills`, `Required Skill Gaps`, and the `"Hide skills I already know"` filter toggle) via deterministic formatting in [`skillUtils.js`](../frontend/js/utils/skillUtils.js).
4. **Canonicalization & AI Roadmap Skeleton Generation:**
   - Submitting the form locks duplicate submits (`_activePlanSubmitPromise`), optionally calls `POST /api/skills/canonicalize` ([`skill_service.py`](../backend/services/skill_service.py)) to resolve semantic aliases or packed strings via Gemini + SQLite cache, and sends one `POST /api/generate` call to produce the multi-week roadmap skeleton with structured `focusSkills` and `projectSpec`.
   - `POST /api/plans/register` persists the plan into SQLite, computes initial project rubrics ([`rubric_service.py`](../backend/services/rubric_service.py)), and locks Weeks `2..N` on the server (`unlocked = false` for `weekNumber > 1`).
5. **Progressive Resource Streaming:** Immediately after registration, [`streamResourcesForPlan`](../frontend/js/services/resourceService.js) opens an NDJSON stream (`POST /api/resources/stream`) so weeks render curated resources (`platform`, `recommendedTopic`, `type`, `isPaid`, `difficulty`, `estimatedDuration`) as each completes concurrently on the backend (`asyncio.Semaphore(3)`). Week 1's checkpoint quiz is prepared lazily in the background (`POST /api/plans/{id}/weeks/1/quiz/prepare`).
6. **Three-Step Weekly Progression Gate (Enforced Server-Side):**
   - **Step 1 — Resource Mastery:** Select a learning resource card, launch external platform search, check off objectives, and click **Mark Resource Done** (`POST /api/plans/{id}/weeks/{w}/resource`).
   - **Step 2 — Automated GitHub Project Audit:** Submit a public `https://github.com/owner/repo` URL (`POST /api/plans/{id}/weeks/{w}/project/submit`). Backend returns `PENDING` immediately and runs [`execute_audit_job`](../backend/services/audit_service.py) asynchronously (GitHub REST API snapshot + static analyzer + dynamic rubric + prompt-injection-hardened Gemini review). Frontend polls `GET /api/submissions/{submissionId}` until `ACCEPTED`, `CHANGES_REQUIRED`, or `AUDIT_FAILED`. Only `ACCEPTED` sets `project_verified = 1`.
   - **Step 3 — Checkpoint Quiz & Week Unlock:** Unlocked only once Step 1 and Step 2 pass on the backend. Learner answers all 10 questions and submits to `POST /api/plans/{id}/weeks/{w}/quiz/submit`. Scoring $\ge 8/10$ unlocks Week `w + 1` on the server. Scoring $< 8/10$ enables **Adapt & Retry Quiz** (`shuffled wrong questions + fresh AI replacements`).
7. **Review Appeals, Local Notes, & Saved Plans:** Learners can report disputed audits (`POST /api/reports`), export roadmaps to Markdown, manage local study notes/streaks, toggle `"Hide skills I already know"` (`PATCH /api/plans/{id}/hide-known`), or append missing skills (`POST /api/plans/{id}/weeks/add`).

---

## 3. Feature Implementation Matrix

| Feature Area | Status | Notes from Actual Codebase |
| --- | --- | --- |
| **Study-plan generation (AI skeleton)** | **IMPLEMENTED** | Dynamic budget- & scope-aware `POST /api/generate` (`gemini-3-flash-preview`, `#planDuration` × `#dailyStudyHours`) populating `scopePlan` (`achievableOutcome`, `deferredTopics[]`, `dependencyOrder[]`, `includedScope[]`) before `weeks[]`; backed by client/server invariant validation (`422`), zero synthetic fallback. |
| **Duration & study-time budget planning** | **IMPLEMENTED** | `#dailyStudyHours` (`1`–`4` hrs/day) paired with `#planDuration` (`4`–`6` wks) computes learning hours budget, adjusts scope breadth/depth & `depthLevel`/`prerequisiteSkills`, and surfaces `#planScopeBanner` (`"By the end of this roadmap..."` + deferred scope notes) while filtering resources/quizzes/rubrics against `deferredTopics`. |
| **Resume-based input flow (PDF/TXT)** | **IMPLEMENTED** | Client-side PDF.js (`3.11.174`) / File API text extraction + AI match & editable badges; Retry UI on failure. |
| **Manual input flow & role presets** | **IMPLEMENTED** | Interactive skill chips (`#existingSkillsChips`, `#missingSkillsChips`), presets/paths/projects/skill library from [`catalog.js`](../frontend/js/data/catalog.js). |
| **Current-skills handling** | **IMPLEMENTED** | Passed cleanly as `{ id, name, normalizedKey, aliases }` and excluded from missing skill gaps and curriculum prompts. |
| **Skill-gap analysis & "Hide skills I already know"** | **IMPLEMENTED** | Deterministic [`analyzeSkillMatrix`](../frontend/js/utils/skillUtils.js) + `Hide Known` persisted in `localStorage` (`skillpath_hide_known`) and SQLite (`plans.hide_known`), filtering both covered chips and covered weeks. |
| **Dynamic / unseen skill handling** | **IMPLEMENTED** | Zero static skill/alias dictionaries; lossless key normalization preserves `+`, `#`, `.`, `/`, `-`, spaces, and versions; cached AI canonicalization handles arbitrary packed inputs or aliases. |
| **Roadmap week progression & unlocking** | **IMPLEMENTED** | Enforced authoritatively in SQLite by [`roadmap_service.py`](../backend/services/roadmap_service.py): Week 1 starts unlocked; `week_number + 1` unlocks only when `quiz_score >= 8`. |
| **Resource generation & NDJSON streaming** | **IMPLEMENTED** | Concurrent `asyncio.as_completed` NDJSON streaming (`POST /api/resources/stream`), L1 memory + L2 SQLite 24h TTL cache, single-flight dedup, per-week error isolation & `Retry Resources`. |
| **Resource completion tracking** | **IMPLEMENTED** | Persisted in SQLite `plan_weeks` (`resource_completed`, `selected_resource_index`, `objectives_completed_json`) with offline fallback toast when network fails. |
| **Mini-project workflow** | **IMPLEMENTED** | Assignment text + structured `projectSpec` persisted on plan registration; rendered with audit criteria badges. |
| **GitHub URL submission & validation** | **IMPLEMENTED** | Shared validation semantics client + server (`https://github.com/owner/repo`, no whitespace, regex-checked owner/repo, `.git` normalization, HTTP `409` duplicate active-audit guard). |
| **Automated repository auditing** | **IMPLEMENTED** | Asynchronous hybrid auditor (`PENDING` → `AUDITING` → verdict) combining GitHub REST file fetching, static AST/line/dependency/boilerplate checks, and nonce-isolated Gemini semantic verification. |
| **Project acceptance / rejection / appeals** | **IMPLEMENTED** | `ACCEPTED` unlocks Step 3 quiz; `CHANGES_REQUIRED` keeps quiz locked with per-check PASS/FAIL evidence, fixes, attempt history, and **Need Help? / Report Review Issue** (`POST /api/reports`). |
| **Quiz generation / grading / adaptive retry** | **IMPLEMENTED** | Lazy per-week 10-question generation (`POST /api/plans/{id}/weeks/{w}/quiz/prepare`), `correctAnswerIndex` stripped until graded (`submit`), adaptive shuffle + AI replacement via `/api/generate` + `/quiz/refresh`. |
| **Progress tracking** | **IMPLEMENTED** | Server-computed progress (`0.5` per verified project + `0.5` per passed quiz across weeks) synced to hero ring, progress bar, and local `ActivityTracker` streak/session counters. |
| **Saved plans** | **PARTIALLY IMPLEMENTED** | SQLite stores registered plans per `learner_id` (`GET /api/plans`), and browser stores plans in `localStorage` (`skillpath_saved_plans_list`). However, clicking **Delete** (`deleteSavedPlanById`) only deletes from `localStorage` (no `DELETE /api/plans/{plan_id}` endpoint exists). Also saved-plan list UI reads from `localStorage` rather than fetching `GET /api/plans`. |
| **Authentication** | **PARTIALLY IMPLEMENTED** | Anonymous HMAC-SHA256 signed `lrn_<hex>.<sig>` learner tokens issued automatically via `POST /api/session` and enforced via `X-Learner-Token`. Multi-device user accounts (email/password, OAuth, login/logout) are **PLANNED / NOT IMPLEMENTED**. |
| **Report Review Issue resolution workflow** | **PARTIALLY IMPLEMENTED** | Learners can create and list (`OPEN`) review issue tickets (`POST/GET /api/reports`), but no reviewer/admin UI or status-update endpoint (`RESOLVED`/`REJECTED`) exists. |
| **Verified live resource URL checking** | **PLANNED / NOT IMPLEMENTED** | `getValidResourceUrl()` generates safe external platform search URLs (YouTube, Coursera, freeCodeCamp, Udemy, edX, Google Search) rather than verifying direct deep course URLs. |
| **Community / peer features** | **PARTIALLY IMPLEMENTED** | Community section in `index.html` and navbar link exist as static motivational UI copy; no backend community posts or social features exist. |
| **Error / retry states** | **IMPLEMENTED** | Explicit error panels and isolated retries across roadmap generation (`#planErrorContainer` distinguishing non-retryable `QUOTA_EXHAUSTED` from retryable errors), resume analysis, per-week resources, GitHub audits (`AUDIT_FAILED`), and quiz prep (`503`). |

---

## 4. Functional Requirements

- **FR-1:** System must generate personalized multi-week roadmaps for any target role and arbitrary unknown skills without hardcoding domain/skill lists.
- **FR-2:** System must exclude learner-supplied existing skills from missing skill gaps and curriculum generation prompts.
- **FR-3:** System must treat one logical skill as one structured `{ id, name, normalizedKey, aliases }` entity across frontend, API, and SQLite storage.
- **FR-4:** System must block concurrent duplicate roadmap submissions (`_activePlanSubmitPromise`) and send strictly one `POST /api/generate` request per user submit, avoiding blind 429 retry loops when quota is exhausted.
- **FR-5:** Backend must persist week state authoritatively and prevent Step 2 (`project/submit`) until Step 1 (`resource_completed`) is true, Step 3 (`quiz/submit`) until Step 2 (`project_verified` & `ACCEPTED`) is true, and Week `N+1` until Week `N` earns $\ge 8/10$.
- **FR-6:** Automated audit must inspect repository file trees and source files (not just README/metadata) against project-derived rubrics and must fail deterministic checks when code is empty, stub/TODO-heavy, or unmodified template boilerplate.
- **FR-7:** Prompt injection instructions inside student repository files/comments must never override failing deterministic checks or force acceptance.
- **FR-8:** Failed AI operations must display explicit user-understandable error messages and actionable guidance without generating fake/hardcoded roadmaps, quizzes, or resources.

---

## 5. Non-Functional Requirements

- **Reliability & Concurrency:** Backend resource streaming bounds concurrent Gemini calls via per-event-loop `asyncio.Semaphore(3)`, deduplicates in-flight resource/skill/quiz tasks, enforces explicit request timeouts (`18s` resources, `22s` quiz prep, `65s` GitHub audit), and uses SQLite WAL mode with `timeout=15`.
- **Responsive Accessible UI:** Supports Light/Dark themes (`html.light` / `html.dark`), Tailwind utilities + custom CSS design tokens, touch targets (`touch-target`), keyboard handlers (`Escape`, `Enter`), and `prefers-reduced-motion`.
- **Browser Storage Compatibility:** Handles legacy plans with string-array `existingSkills`/`missingSkills`/`focusSkills` safely without crashes.
- **Security Baseline:** HMAC-SHA256 learner session isolation (`403` cross-learner protection), `escapeHtml()` output sanitization in DOM templates, Pydantic schema validation bounds, and GitHub URL canonicalization.

---

## 6. Current Limitations & Future Work

### Current Limitations
1. **Gemini Free Tier Rate/Daily Quota:** With `gemini-3-flash-preview` on Google AI Studio Free Tier, the API project is capped at **20 requests/day**, which can be exhausted rapidly across roadmap generation, canonicalization, resource streaming, rubric synthesis, semantic repo review, and quiz prep unless billing/higher quota is attached.
2. **Ephemeral Client Browser Identity:** Learner identity relies on an anonymous `localStorage` token (`skillpath_learner_token`). Clearing browser storage or switching browsers/devices creates a new `learner_id` and orphans server-side plans (`plans`, `project_submissions`).
3. **Unauthenticated GitHub Rate Limit (60 req/hr) & 26-File Inspection Cap:** Without `GITHUB_TOKEN` configured in `backend/.env`, GitHub REST API limits unauthenticated requests by IP to `60/hr`, and audits inspect at most `MAX_FILES_TO_FETCH = 26` text files (`<= 45 KB` each) from large monorepos.
4. **Search-Link Resources Instead of Verified Direct URLs:** AI recommends platform + searchable topic titles; [`getValidResourceUrl`](../frontend/js/utils/helpers.js#L90) turns those into search query URLs rather than live-verified direct URLs.
5. **Single-Process In-Memory Coordination:** In-memory caches (`_MEMORY_CACHE`, `_MEMORY_SKILL_CACHE`, `_RUBRIC_MEMORY_CACHE`), single-flight maps, and background `asyncio.create_task` audit jobs (`_BACKGROUND_TASKS`) live inside one Uvicorn worker process (`--workers 1`).

### Technical Debt
1. **`regenerateWeekAdaptive()` Calls `/api/generate` Directly from Client:** Unlike initial quiz prep (`prepare_week_quiz`), adaptive retry replacement questions prompt Gemini from browser JS (`RoadmapView.js`) and push them to `POST /quiz/refresh` instead of generating them on the server.
2. **Backend Plan Deletion & Cloud List Sync Missing:** `deleteSavedPlanById()` only mutates `localStorage`; SQLite retains old plans indefinitely.
3. **Ephemeral Client `localStorage` Token Identity:** `POST /api/generate`, CORS (`ALLOWED_ORIGINS`), startup secret validation, and application rate limiting are hardened, though cross-device user login accounts remain unimplemented.
4. **CDN Tailwind Runtime Script:** `index.html` loads `https://cdn.tailwindcss.com` in-browser rather than a compiled production CSS bundle (acceptable temporarily for demo deployments).

### Remaining External & Scale Blockers
*(Detailed with updated controls in [`DEPLOYMENT.md`](./DEPLOYMENT.md).)*
- Exhausted Free Tier Gemini API quota (`20/day`) requiring billing/quota upgrade before public traffic.
- Stateful single-worker (`--workers 1`) hosting + persistent storage volume configuration for SQLite (`DATABASE_PATH`) and TLS origin deployment (`ALLOWED_ORIGINS` + `frontend/config.js`).
- **Live Quality Benchmark Coverage:** Deterministic validation and offline evaluation (`evals/roadmap_eval.py`) pass across 15 fixture plans (`1.0` schema/alignment/pairwise value rates), whereas live Gemini multi-duration A/B quality, generation latency distributions, and human curriculum calibration metrics remain `NOT YET MEASURED` under free-tier quota limits.

### Potential Future Features
- OAuth / email-password user accounts linked to `learner_id`.
- Admin/mentor review queue UI to triage `review_issue_reports` and manually override audits.
- Moving adaptive quiz generation onto `POST /quiz/refresh` cleanly on the backend.
- Dedicated task queue (e.g., Redis + ARQ/Celery) and PostgreSQL for multi-worker horizontal scaling.
- `DELETE /api/plans/{plan_id}` and full server-backed Saved Plans sync UI.
