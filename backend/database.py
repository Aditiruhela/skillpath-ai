"""
SQLite database configuration and schema initialization for SkillPath AI.
Stores authoritative roadmap state, week unlocks, project rubrics,
GitHub audit submissions/history, and review issue reports.
"""

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DEFAULT_DB_PATH = DATA_DIR / "skillpath.db"


def get_db_path() -> Path:
    """Return configured database path (`DATABASE_PATH` or `SKILLPATH_DB_PATH` override)."""
    override = (os.getenv("DATABASE_PATH") or os.getenv("SKILLPATH_DB_PATH") or "").strip()
    if override:
        return Path(override)
    return DEFAULT_DB_PATH


@contextmanager
def get_db():
    """Yield a SQLite connection with row factory, WAL mode, busy timeout, and foreign keys."""
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 15000;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def check_db_health() -> bool:
    """Verify SQLite database reachability without mutating state."""
    try:
        with get_db() as conn:
            conn.execute("SELECT 1;").fetchone()
        return True
    except Exception:
        return False


def init_db() -> None:
    """Initialize all persistent tables if they do not already exist."""
    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS plans (
                id TEXT PRIMARY KEY,
                learner_id TEXT NOT NULL,
                target_role TEXT NOT NULL,
                plan_track TEXT NOT NULL,
                summary TEXT NOT NULL,
                existing_skills_json TEXT NOT NULL,
                missing_skills_json TEXT NOT NULL,
                total_weeks INTEGER NOT NULL,
                hide_known INTEGER NOT NULL DEFAULT 0,
                hours_per_day REAL,
                total_budget_hours REAL,
                scope_plan_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS plan_weeks (
                plan_id TEXT NOT NULL,
                week_number INTEGER NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                focus_skills_json TEXT NOT NULL,
                learning_objectives_json TEXT NOT NULL,
                objectives_completed_json TEXT NOT NULL,
                resources_json TEXT NOT NULL,
                selected_resource_index INTEGER NOT NULL DEFAULT 0,
                estimated_hours TEXT NOT NULL,
                depth_level TEXT NOT NULL DEFAULT '',
                prerequisite_skills_json TEXT NOT NULL DEFAULT '[]',
                mini_project TEXT NOT NULL,
                rubric_json TEXT NOT NULL,
                unlocked INTEGER NOT NULL DEFAULT 0,
                resource_completed INTEGER NOT NULL DEFAULT 0,
                project_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED',
                project_verified INTEGER NOT NULL DEFAULT 0,
                latest_submission_id TEXT,
                quiz_json TEXT NOT NULL,
                quiz_passed INTEGER NOT NULL DEFAULT 0,
                quiz_score INTEGER,
                user_answers_json TEXT NOT NULL,
                PRIMARY KEY (plan_id, week_number),
                FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS project_submissions (
                id TEXT PRIMARY KEY,
                plan_id TEXT NOT NULL,
                week_number INTEGER NOT NULL,
                learner_id TEXT NOT NULL,
                project_title TEXT NOT NULL,
                repo_url TEXT NOT NULL,
                repo_owner TEXT NOT NULL,
                repo_name TEXT NOT NULL,
                commit_sha TEXT,
                attempt_number INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL,
                score INTEGER,
                confidence TEXT,
                passed_checks_json TEXT NOT NULL DEFAULT '[]',
                failed_checks_json TEXT NOT NULL DEFAULT '[]',
                missing_requirements_json TEXT NOT NULL DEFAULT '[]',
                recommended_fixes_json TEXT NOT NULL DEFAULT '[]',
                checks_json TEXT NOT NULL DEFAULT '[]',
                feedback TEXT NOT NULL DEFAULT '',
                technical_details_json TEXT NOT NULL DEFAULT '{}',
                rubric_snapshot_json TEXT NOT NULL DEFAULT '{}',
                error_code TEXT,
                error_message TEXT,
                submitted_at TEXT NOT NULL,
                audit_started_at TEXT,
                audit_completed_at TEXT,
                FOREIGN KEY (plan_id, week_number) REFERENCES plan_weeks(plan_id, week_number) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_submissions_plan_week
                ON project_submissions (plan_id, week_number, attempt_number DESC);

            CREATE TABLE IF NOT EXISTS review_issue_reports (
                id TEXT PRIMARY KEY,
                learner_id TEXT NOT NULL,
                plan_id TEXT NOT NULL,
                week_number INTEGER NOT NULL,
                project_title TEXT NOT NULL,
                submission_id TEXT,
                repo_url TEXT NOT NULL,
                audit_status TEXT NOT NULL,
                audit_summary TEXT NOT NULL,
                explanation TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'OPEN',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS resource_cache (
                cache_key TEXT PRIMARY KEY,
                topic TEXT NOT NULL,
                skill_context TEXT NOT NULL,
                role TEXT NOT NULL,
                difficulty TEXT NOT NULL,
                resources_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_resource_cache_expires
                ON resource_cache (expires_at);

            CREATE TABLE IF NOT EXISTS skill_canonical_cache (
                cache_key TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                result_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_skill_cache_expires
                ON skill_canonical_cache (expires_at);
            """
        )

        # Backward-compatible migrations preserving existing SQLite data
        plan_cols = {row["name"] for row in conn.execute("PRAGMA table_info(plans)").fetchall()}
        if "hours_per_day" not in plan_cols:
            conn.execute("ALTER TABLE plans ADD COLUMN hours_per_day REAL;")
        if "total_budget_hours" not in plan_cols:
            conn.execute("ALTER TABLE plans ADD COLUMN total_budget_hours REAL;")
        if "scope_plan_json" not in plan_cols:
            conn.execute("ALTER TABLE plans ADD COLUMN scope_plan_json TEXT NOT NULL DEFAULT '{}';")

        week_cols = {row["name"] for row in conn.execute("PRAGMA table_info(plan_weeks)").fetchall()}
        if "depth_level" not in week_cols:
            conn.execute("ALTER TABLE plan_weeks ADD COLUMN depth_level TEXT NOT NULL DEFAULT '';")
        if "prerequisite_skills_json" not in week_cols:
            conn.execute("ALTER TABLE plan_weeks ADD COLUMN prerequisite_skills_json TEXT NOT NULL DEFAULT '[]';")
