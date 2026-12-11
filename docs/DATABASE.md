# SkillPath — Database Documentation

> Derived strictly from `skillpath_final/backend/database.py` and service SQL queries. No secret values or personal user records are exposed.

---

## 1. Storage Configuration

- **Engine:** SQLite 3 (Python `sqlite3` standard library).
- **Default File Location:** `backend/data/skillpath.db` (`DEFAULT_DB_PATH` in [`database.py`](../backend/database.py)).
- **Production / Test Path Override:** `DATABASE_PATH` or `SKILLPATH_DB_PATH` environment variable (`get_db_path()`, checked in that priority order).
- **Connection Pragmas (`get_db()`):**
  - `timeout=15`, `check_same_thread=False`
  - `row_factory = sqlite3.Row`
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA journal_mode = WAL;` (Write-Ahead Logging for concurrent reads + writes)
  - `PRAGMA synchronous = NORMAL;`
  - `PRAGMA busy_timeout = 15000;`
- **Local Auth Secret File (Development Only):** `backend/data/.session_secret` stores an auto-generated 64-hex random HMAC signing key when `SKILLPATH_SESSION_SECRET` is unset in non-production environments; when `ENVIRONMENT=production`, `SKILLPATH_SESSION_SECRET` (`>= 32` chars) is strictly enforced at startup ([`auth_service.py`](../backend/services/auth_service.py)).

---

## 2. Entity-Relationship Schema (`init_db`)

```mermaid
erDiagram
    plans ||--o{ plan_weeks : "has (ON DELETE CASCADE)"
    plan_weeks ||--o{ project_submissions : "has attempts (ON DELETE CASCADE)"
    review_issue_reports }o--|| plan_weeks : "references (logical)"
    resource_cache {
        TEXT cache_key PK
        TEXT topic
        TEXT skill_context
        TEXT role
        TEXT difficulty
        TEXT resources_json
        TEXT created_at
        TEXT expires_at
    }
    skill_canonical_cache {
        TEXT cache_key PK
        TEXT payload_json
        TEXT result_json
        TEXT created_at
        TEXT expires_at
    }
```

### Table 1: `plans`
Stores registered learning roadmaps and top-level learner preferences.

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | Client-proposed `plan_*` ID (if unused or owned by same learner) or server-generated `plan_<16-hex>` |
| `learner_id` | `TEXT NOT NULL` | Verified HMAC learner identity (`lrn_<24-hex>`) owning this roadmap |
| `target_role` | `TEXT NOT NULL` | Learner's target job role |
| `plan_track` | `TEXT NOT NULL` | Personalized track label |
| `summary` | `TEXT NOT NULL` | Executive summary generated for the roadmap |
| `existing_skills_json` | `TEXT NOT NULL` | JSON array of structured skill objects (`{ id, name, normalizedKey, aliases }`) |
| `missing_skills_json` | `TEXT NOT NULL` | JSON array of structured skill-gap objects |
| `total_weeks` | `INTEGER NOT NULL` | Total week count (`updated` dynamically on `POST /weeks/add`) |
| `hide_known` | `INTEGER NOT NULL DEFAULT 0` | Boolean flag (`0`/`1`) synced by `PATCH /api/plans/{plan_id}/hide-known` |
| `hours_per_day` | `REAL` | Learner's selected daily study time (`0.5..16.0`, additive nullable migration) |
| `total_budget_hours` | `REAL` | Derived learning budget (`duration_weeks * hours_per_day * 7`) |
| `scope_plan_json` | `TEXT NOT NULL DEFAULT '{}'` | JSON `scopePlan` (`startingContext`, `breadthAssessment`, `depthStrategy`, `dependencyOrder[]`, `includedScope[]`, `deferredTopics[]`, `achievableOutcome`, `assumptions[]`) |
| `created_at` | `TEXT NOT NULL` | Formatted display/creation string |
| `updated_at` | `TEXT NOT NULL` | UTC ISO-8601 timestamp |

### Table 2: `plan_weeks`
Stores authoritative module progression, resources, project rubrics, verification status, and checkpoint quizzes.

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `plan_id` | `TEXT NOT NULL` | FK → `plans(id) ON DELETE CASCADE` |
| `week_number` | `INTEGER NOT NULL` | Composite PK (`plan_id`, `week_number`), `1..N` |
| `title` | `TEXT NOT NULL` | Week module title |
| `description` | `TEXT NOT NULL` | Module overview |
| `focus_skills_json` | `TEXT NOT NULL` | JSON array of structured focus skills for this week |
| `learning_objectives_json` | `TEXT NOT NULL` | JSON list of learning objective strings |
| `objectives_completed_json` | `TEXT NOT NULL` | JSON list of booleans tracking per-objective checkboxes |
| `resources_json` | `TEXT NOT NULL` | JSON array of curated week resources (populated asynchronously after stream or explicitly via `POST .../resources`) |
| `selected_resource_index` | `INTEGER NOT NULL DEFAULT 0` | Learner's selected platform card index |
| `estimated_hours` | `TEXT NOT NULL` | Weekly effort estimate string |
| `mini_project` | `TEXT NOT NULL` | Assignment prompt string |
| `rubric_json` | `TEXT NOT NULL` | Structured dynamic rubric derived from `projectSpec` / generic extractor / AI (`build_project_rubric`) |
| `depth_level` | `TEXT NOT NULL DEFAULT ''` | Dynamic planner depth label for the week (e.g., `Foundational`, `Applied Depth`) |
| `prerequisite_skills_json` | `TEXT NOT NULL DEFAULT '[]'` | JSON array of prerequisite skill labels verified prior to this week |
| `unlocked` | `INTEGER NOT NULL DEFAULT 0` | Progression gate: `1` only for Week 1 initially; `week + 1` flips to `1` on quiz pass ($\ge 8/10$) |
| `resource_completed` | `INTEGER NOT NULL DEFAULT 0` | Step 1 completion gate required before GitHub submission |
| `project_status` | `TEXT NOT NULL DEFAULT 'NOT_SUBMITTED'` | One of `NOT_SUBMITTED`, `PENDING`, `AUDITING`, `ACCEPTED`, `CHANGES_REQUIRED`, `AUDIT_FAILED` |
| `project_verified` | `INTEGER NOT NULL DEFAULT 0` | Step 2 verification gate (`1` strictly on `ACCEPTED`) required before quiz submission |
| `latest_submission_id` | `TEXT` | Latest `project_submissions.id` for this week |
| `quiz_json` | `TEXT NOT NULL` | JSON `{ "questions": [...] }` **including `correctAnswerIndex` & `explanation` on server only** (`_sanitize_quiz_for_client` strips `correctAnswerIndex` before `quiz_score` exists) |
| `quiz_passed` | `INTEGER NOT NULL DEFAULT 0` | Step 3 pass gate (`1` when `quiz_score >= 8`) |
| `quiz_score` | `INTEGER` | Numeric score (`NULL` before submission, `0..N` after) |
| `user_answers_json` | `TEXT NOT NULL` | JSON array of selected option indexes |

### Table 3: `project_submissions`
Full audit log and check-by-check trace for every GitHub project submission attempt.

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | `sub_<20-hex>` |
| `plan_id`, `week_number` | `TEXT NOT NULL`, `INTEGER NOT NULL` | Composite FK → `plan_weeks(plan_id, week_number) ON DELETE CASCADE` |
| `learner_id` | `TEXT NOT NULL` | Submitting learner ID |
| `project_title` | `TEXT NOT NULL` | Week title snapshot |
| `repo_url`, `repo_owner`, `repo_name` | `TEXT NOT NULL` | Canonicalized public GitHub repository identifiers |
| `commit_sha` | `TEXT` | Default branch commit SHA inspected during audit |
| `attempt_number` | `INTEGER NOT NULL DEFAULT 1` | Sequential per-week attempt counter |
| `status` | `TEXT NOT NULL` | `PENDING`, `AUDITING`, `ACCEPTED`, `CHANGES_REQUIRED`, `AUDIT_FAILED` |
| `score` | `INTEGER` | Weighted audit percentage (`0..100`) |
| `confidence` | `TEXT` | `"High"` (deterministic + Gemini semantic) or `"Deterministic"` |
| `passed_checks_json`, `failed_checks_json`, `checks_json` | `TEXT NOT NULL DEFAULT '[]'` | Full rubric check records (`id`, `name`, `status`, `critical`, `evidence`, `recommendation`) |
| `missing_requirements_json`, `recommended_fixes_json` | `TEXT NOT NULL DEFAULT '[]'` | Actionable failure summaries & fix steps |
| `feedback` | `TEXT NOT NULL DEFAULT ''` | Learner-facing summary feedback |
| `technical_details_json` | `TEXT NOT NULL DEFAULT '{}'` | Inspected filenames, dependency list, non-trivial LOC, tests/error-handling flags |
| `rubric_snapshot_json` | `TEXT NOT NULL DEFAULT '{}'` | Immutable snapshot of week's `rubric_json` taken at submit time |
| `error_code`, `error_message` | `TEXT` | Explicit repo/infrastructure error diagnostics (`REPO_NOT_FOUND`, `GITHUB_RATE_LIMIT`, `AUDIT_TIMEOUT`, etc.) |
| `submitted_at`, `audit_started_at`, `audit_completed_at` | `TEXT` | ISO-8601 audit timestamps |

- **Index:** `idx_submissions_plan_week` on `(plan_id, week_number, attempt_number DESC)`.

### Table 4: `review_issue_reports`
Stores **Need Help? / Report Review Issue** tickets submitted by learners after an audit.

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | `rep_<16-hex>` |
| `learner_id`, `plan_id`, `week_number`, `project_title` | `TEXT`/`INTEGER NOT NULL` | Context identifiers (validated in `report_service.py`; no SQL FK defined) |
| `submission_id` | `TEXT` | Linked `project_submissions.id` |
| `repo_url`, `audit_status`, `audit_summary` | `TEXT NOT NULL` | Audit snapshot at report creation |
| `explanation` | `TEXT NOT NULL` | Control-char-sanitized explanation (`10..2000` chars) |
| `status` | `TEXT NOT NULL DEFAULT 'OPEN'` | Ticket status (`OPEN`) |
| `created_at`, `updated_at` | `TEXT NOT NULL` | UTC timestamps |

### Table 5: `resource_cache`
Persistent L2 cache for AI-curated learning resources (`24h` TTL).

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `cache_key` | `TEXT PRIMARY KEY` | `rescache_<24-hex SHA256>` of normalized `{ role, skills, topic, difficulty }` |
| `topic`, `skill_context`, `role`, `difficulty` | `TEXT NOT NULL` | Normalized/JSON lookup metadata |
| `resources_json` | `TEXT NOT NULL` | Validated list of curated resource objects |
| `created_at`, `expires_at` | `TEXT NOT NULL` | UTC ISO timestamps (`created + 24h`) |

- **Index:** `idx_resource_cache_expires` on `(expires_at)`.

### Table 6: `skill_canonical_cache`
Persistent L2 cache for dynamic AI skill canonicalization (`24h` TTL).

| Column | Type / Constraints | Purpose |
| --- | --- | --- |
| `cache_key` | `TEXT PRIMARY KEY` | `skillcanon_<24-hex SHA256>` of `{ role, raw, targets }` |
| `payload_json` | `TEXT NOT NULL` | Input raw/target skills & role context |
| `result_json` | `TEXT NOT NULL` | Serialized `{ skills, aliasGroups, aiResolved }` |
| `created_at`, `expires_at` | `TEXT NOT NULL` | UTC ISO timestamps (`created + 24h`) |

- **Index:** `idx_skill_cache_expires` on `(expires_at)`.

---

## 3. Data Lifecycle & Client Browser Storage Boundary

1. **Plan Creation & Serialization:** `register_plan()` generates server-side `rubric_json` for every week and sets Week 1 `unlocked = 1`, Weeks `2..N` `unlocked = 0`. `_serialize_plan()` recomputes progress (`0.5 * verifiedProjects + 0.5 * passedQuizzes` per week) dynamically from database rows.
2. **Client vs Server Persistence Split:**
   - **Authoritative in SQLite:** `plans`, `plan_weeks` unlocks/verification/quiz answers & scores, `project_submissions`, `review_issue_reports`, and L2 AI caches.
   - **Browser-Only (`localStorage`):** Light/dark theme (`skillpath_theme`), activity streaks (`skillpath_learning_streak`), study notes scratchpad (`skillpath_study_notes`), current active plan pointer + `canonicalAliasMap` (`skillpath_active_plan`), local Saved Plans index (`skillpath_saved_plans_list`), `hideKnown` default preference (`skillpath_hide_known`), and `X-Learner-Token` (`skillpath_learner_token`).
3. **Cache Eviction:** Expired rows in `resource_cache` and `skill_canonical_cache` are deleted lazily on read when `expires_at <= now_iso`; unused `plans` are not automatically purged.
4. **Known Schema Nuance:** Deleting a saved plan in the UI (`deleteSavedPlanById` in [`Modals.js`](../frontend/js/components/Modals.js)) removes it only from browser `localStorage`, leaving rows in SQLite `plans`. `currentPlan.canonicalAliasMap` (entry-level mapping dictionary) is cached in `localStorage` and rehydrated locally, while individual resolved skill objects' `id` and `aliases` fields persist inside SQLite JSON columns.
