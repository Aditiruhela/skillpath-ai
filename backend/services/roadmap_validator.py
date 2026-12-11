"""
Dynamic learning-budget calculation and programmatic roadmap quality validation.

Enforces domain-agnostic structural invariants (week count, non-empty modules,
duplicate topic detection, deferred-scope non-leakage, prerequisite order
against the planner's own dependency graph, and project-to-taught alignment)
without hardcoding topic lists or domain taxonomies.
"""

import re
from typing import Any, Optional

from services.skill_service import normalize_skill_key, normalize_structured_skill_list, skill_display_names

_ALIGNMENT_STOPWORDS = {
    "the", "and", "for", "with", "into", "from", "that", "this", "your", "week",
    "build", "create", "develop", "implement", "design", "project", "application",
    "system", "module", "using", "based", "core", "basics", "fundamentals",
    "practice", "learn", "study", "overview", "introduction", "part",
}

_MASTERY_OVERCLAIM_RE = re.compile(
    r"\b(?:complete mastery|master the entire|full mastery|master everything|expert in all|comprehensive mastery)\b",
    re.IGNORECASE,
)


def compute_learning_budget(duration_weeks: int, hours_per_day: float) -> dict[str, Any]:
    """Compute realistic weekly and total study hour bounds from user duration and daily hours."""
    weeks = int(duration_weeks)
    daily = float(hours_per_day)
    if weeks < 1 or weeks > 24:
        raise ValueError("duration_weeks must be between 1 and 24.")
    if daily < 0.5 or daily > 16.0:
        raise ValueError("hours_per_day must be between 0.5 and 16.0.")

    weekly_hours = round(daily * 7.0, 1)
    total_hours = round(weekly_hours * weeks, 1)
    return {
        "durationWeeks": weeks,
        "hoursPerDay": round(daily, 2),
        "weeklyHoursBudget": weekly_hours,
        "totalBudgetHours": total_hours,
    }


def _clean_str_list(raw: Any, max_items: int = 20, max_len: int = 240) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        text = " ".join(str(item or "").split())[:max_len]
        if not text:
            continue
        key = normalize_skill_key(text)
        if key and key not in seen:
            seen.add(key)
            out.append(text)
        if len(out) >= max_items:
            break
    return out


def sanitize_scope_plan(
    raw_scope: Any,
    *,
    target_role: str = "",
    duration_weeks: Optional[int] = None,
    hours_per_day: Optional[float] = None,
    total_budget_hours: Optional[float] = None,
) -> dict[str, Any]:
    """Normalize dynamic scopePlan metadata safely while preserving null/empty legacy compatibility."""
    if not isinstance(raw_scope, dict) and duration_weeks is None and hours_per_day is None:
        return {}

    scope = dict(raw_scope) if isinstance(raw_scope, dict) else {}
    computed = (
        compute_learning_budget(duration_weeks, hours_per_day)
        if duration_weeks is not None and hours_per_day is not None
        else {}
    )
    eff_hours_day = hours_per_day if hours_per_day is not None else scope.get("hoursPerDay")
    eff_weeks = duration_weeks if duration_weeks is not None else scope.get("requestedDurationWeeks")
    eff_total_hours = (
        total_budget_hours
        if total_budget_hours is not None
        else computed.get("totalBudgetHours", scope.get("totalBudgetHours"))
    )

    clean: dict[str, Any] = {
        "targetGoal": " ".join(str(scope.get("targetGoal") or target_role or "").split())[:200],
        "startingContext": " ".join(str(scope.get("startingContext") or "").split())[:500],
        "requestedDurationWeeks": int(eff_weeks) if eff_weeks is not None else None,
        "hoursPerDay": round(float(eff_hours_day), 2) if eff_hours_day is not None else None,
        "totalBudgetHours": round(float(eff_total_hours), 1) if eff_total_hours is not None else None,
        "breadthAssessment": " ".join(str(scope.get("breadthAssessment") or "").split())[:240],
        "depthStrategy": " ".join(str(scope.get("depthStrategy") or "").split())[:500],
        "dependencyOrder": _clean_str_list(scope.get("dependencyOrder"), max_items=18, max_len=160),
        "includedScope": _clean_str_list(scope.get("includedScope"), max_items=24, max_len=180),
        "deferredTopics": _clean_str_list(scope.get("deferredTopics"), max_items=24, max_len=180),
        "achievableOutcome": " ".join(str(scope.get("achievableOutcome") or "").split())[:600],
        "assumptions": _clean_str_list(scope.get("assumptions"), max_items=12, max_len=240),
    }
    return clean


def _meaningful_tokens(text: str) -> set[str]:
    tokens = set()
    for raw in re.findall(r"[A-Za-z0-9#+._-]{3,}", text or ""):
        norm = normalize_skill_key(raw)
        if norm and len(norm) >= 3 and norm not in _ALIGNMENT_STOPWORDS:
            tokens.add(norm)
    return tokens


def _matches_phrase_boundary(phrase_key: str, text_key: str) -> bool:
    if not phrase_key or not text_key:
        return False
    if phrase_key == text_key:
        return True
    pattern = r"(?:^|[^a-z0-9#+.])" + re.escape(phrase_key) + r"(?:$|[^a-z0-9#+.])"
    return bool(re.search(pattern, text_key))


def validate_roadmap_structure(
    plan: dict[str, Any],
    *,
    requested_weeks: Optional[int] = None,
    expected_existing: Optional[list[Any]] = None,
    hours_per_day: Optional[float] = None,
    strict_duration: bool = False,
) -> dict[str, Any]:
    """
    Validate structural and scope-alignment invariants for a roadmap dictionary.

    Checks:
    - Non-empty weeks list and contiguous 1..N weekNumber ordering
    - Requested duration compliance (strict error when strict_duration or requested_weeks is explicit)
    - Required week fields (title, miniProject, learningObjectives, focusSkills)
    - Duplicate week/topic detection
    - Project-to-taught-content alignment
    - Deferred topic leakage and known-skill exclusion checks
    - Prerequisite dependency ordering using planner-emitted dependencyOrder / prerequisiteSkills
    - Unrealistic overclaim detection under constrained time budgets
    """
    errors: list[str] = []
    warnings: list[str] = []

    weeks = plan.get("weeks")
    if not isinstance(weeks, list) or len(weeks) == 0:
        return {
            "valid": False,
            "errors": ["Roadmap must include at least one non-empty week."],
            "warnings": [],
            "metrics": {
                "weekCount": 0,
                "durationCompliant": False,
                "duplicateTopicCount": 0,
                "projectAlignmentRate": 0.0,
                "deferredLeakageCount": 0,
                "knownSkillLeakCount": 0,
                "prerequisiteOrderViolations": 0,
            },
        }

    eff_requested_weeks = requested_weeks or plan.get("requestedDurationWeeks")
    duration_compliant = True
    if eff_requested_weeks is not None and len(weeks) != int(eff_requested_weeks):
        duration_compliant = False
        msg = f"Requested {eff_requested_weeks} weeks, but roadmap contains {len(weeks)} weeks."
        if strict_duration or requested_weeks is not None:
            errors.append(msg)
        else:
            warnings.append(msg)

    seen_week_nums: set[int] = set()
    seen_signatures: dict[tuple[str, tuple[str, ...]], int] = {}
    duplicate_topics = 0
    aligned_projects = 0
    known_skill_leaks = 0
    deferred_leaks = 0
    prereq_violations = 0

    existing_source = expected_existing if expected_existing is not None else (plan.get("existingSkills") or [])
    existing_keys = {
        s["normalizedKey"]
        for s in normalize_structured_skill_list(existing_source)
        if s.get("normalizedKey")
    }

    scope_plan = plan.get("scopePlan") if isinstance(plan.get("scopePlan"), dict) else {}
    deferred_keys = [
        normalize_skill_key(t)
        for t in (scope_plan.get("deferredTopics") or [])
        if normalize_skill_key(t)
    ]
    dep_order = [
        normalize_skill_key(t)
        for t in (scope_plan.get("dependencyOrder") or [])
        if normalize_skill_key(t)
    ]

    first_seen_by_key: dict[str, int] = {}
    sorted_weeks = sorted(weeks, key=lambda w: int(w.get("weekNumber") or 0) if isinstance(w, dict) else 0)

    eff_hours_day = hours_per_day or scope_plan.get("hoursPerDay") or plan.get("hoursPerDay")
    weekly_budget = round(float(eff_hours_day) * 7.0, 1) if eff_hours_day else None

    for idx, week in enumerate(sorted_weeks, start=1):
        if not isinstance(week, dict):
            errors.append(f"Week {idx} is malformed.")
            continue

        w_num = week.get("weekNumber")
        if not isinstance(w_num, int) or w_num < 1:
            errors.append(f"Week at position {idx} has invalid weekNumber.")
            w_num = idx
        elif w_num in seen_week_nums:
            errors.append(f"Duplicate weekNumber {w_num} detected.")
        elif w_num != idx:
            errors.append(f"Expected sequential weekNumber {idx}, got {w_num}.")
        seen_week_nums.add(w_num)

        title = " ".join(str(week.get("title") or "").split())
        mini_project = " ".join(str(week.get("miniProject") or "").split())
        objectives = week.get("learningObjectives") if isinstance(week.get("learningObjectives"), list) else []
        clean_objectives = [str(o).strip() for o in objectives if str(o).strip()]
        focus_items = normalize_structured_skill_list(week.get("focusSkills") or [])
        focus_keys = tuple(sorted(item["normalizedKey"] for item in focus_items if item.get("normalizedKey")))

        if len(title) < 2:
            errors.append(f"Week {w_num} is missing a valid title.")
        if len(mini_project) < 5:
            errors.append(f"Week {w_num} is missing a concrete miniProject.")
        if not focus_items and strict_duration:
            errors.append(f"Week {w_num} has no structured focusSkills.")
        elif not focus_items:
            warnings.append(f"Week {w_num} has empty focusSkills.")
        if not clean_objectives and strict_duration:
            errors.append(f"Week {w_num} has no learningObjectives.")

        for fk in focus_keys:
            if fk not in first_seen_by_key:
                first_seen_by_key[fk] = w_num

        # Detect duplicate topic/skill weeks (stretching/padding without added value)
        norm_title = normalize_skill_key(title)
        sig = (norm_title, focus_keys)
        if norm_title and sig in seen_signatures:
            duplicate_topics += 1
            errors.append(f"Week {w_num} duplicates Week {seen_signatures[sig]} topic/skills ('{title}').")
        else:
            seen_signatures[sig] = w_num

        # Detect if all focusSkills of a week belong strictly to user's already-known skills
        if existing_keys and focus_keys and all(fk in existing_keys for fk in focus_keys):
            known_skill_leaks += 1
            warnings.append(f"Week {w_num} teaches only already-known skills ({', '.join(skill_display_names(focus_items))}).")

        # Detect deferred topic leakage back into focusSkills
        if deferred_keys and focus_keys:
            for d_key in deferred_keys:
                if any(_matches_phrase_boundary(d_key, fk) for fk in focus_keys if len(fk) >= 3):
                    deferred_leaks += 1
                    warnings.append(f"Week {w_num} overlaps deferred topic '{d_key}'.")

        # Project-to-week alignment check
        taught_tokens = _meaningful_tokens(" ".join([title, *skill_display_names(focus_items), *clean_objectives]))
        project_tokens = _meaningful_tokens(mini_project)
        if not taught_tokens or (taught_tokens & project_tokens):
            aligned_projects += 1
        else:
            warnings.append(f"Week {w_num} miniProject may not align clearly with taught week concepts.")

        # Prerequisite check using planner's own prerequisiteSkills list
        prereqs = _clean_str_list(week.get("prerequisiteSkills"), max_items=10, max_len=120)
        for pre in prereqs:
            p_key = normalize_skill_key(pre)
            if p_key in first_seen_by_key and first_seen_by_key[p_key] > w_num:
                prereq_violations += 1
                warnings.append(
                    f"Week {w_num} lists prerequisite '{pre}' which first appears later in Week {first_seen_by_key[p_key]}."
                )

        # Weekly hour sanity warning if budget is explicitly given
        if weekly_budget is not None:
            est_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", str(week.get("estimatedHours") or ""))]
            if est_nums:
                max_est = max(est_nums)
                if max_est > weekly_budget * 1.8 and weekly_budget >= 3.5:
                    warnings.append(
                        f"Week {w_num} estimatedHours ({max_est}h) noticeably exceeds weekly budget ({weekly_budget}h/wk)."
                    )

    # Check planner-emitted dependencyOrder consistency across weeks (exact phrase match)
    if len(dep_order) >= 2:
        dep_week_positions: list[tuple[int, int]] = []
        for pos, concept in enumerate(dep_order):
            matched_weeks = [
                w_num for fk, w_num in first_seen_by_key.items()
                if _matches_phrase_boundary(concept, fk) or _matches_phrase_boundary(fk, concept)
            ]
            if matched_weeks:
                dep_week_positions.append((pos, min(matched_weeks)))
        for i in range(1, len(dep_week_positions)):
            if dep_week_positions[i][1] < dep_week_positions[i - 1][1]:
                prereq_violations += 1
                warnings.append(
                    f"Dependency ordering inversion detected around '{dep_order[dep_week_positions[i][0]]}'."
                )

    # Scope realism check against tight time budgets
    outcome_text = str(scope_plan.get("achievableOutcome") or plan.get("summary") or "")
    total_budget = (
        round(float(eff_hours_day) * 7.0 * len(sorted_weeks), 1)
        if eff_hours_day
        else scope_plan.get("totalBudgetHours")
    )
    if total_budget is not None and float(total_budget) <= 45.0 and _MASTERY_OVERCLAIM_RE.search(outcome_text):
        warnings.append(
            f"Achievable outcome claims broad mastery within a compact {total_budget}h budget."
        )

    alignment_rate = round(aligned_projects / len(sorted_weeks), 3) if sorted_weeks else 0.0
    duplicate_rate = round(duplicate_topics / len(sorted_weeks), 3) if sorted_weeks else 0.0

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "metrics": {
            "weekCount": len(sorted_weeks),
            "durationCompliant": duration_compliant,
            "duplicateTopicCount": duplicate_topics,
            "duplicateTopicRate": duplicate_rate,
            "projectAlignmentRate": alignment_rate,
            "deferredLeakageCount": deferred_leaks,
            "knownSkillLeakCount": known_skill_leaks,
            "prerequisiteOrderViolations": prereq_violations,
            "totalBudgetHours": total_budget,
        },
    }
