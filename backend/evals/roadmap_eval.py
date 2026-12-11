"""
Offline + Controlled Opt-In Live Roadmap Quality Evaluation Framework.

Evaluates 4-week, 5-week, and 6-week roadmaps across 9 domain-agnostic dimensions:
  1. Coverage
  2. Depth
  3. Prerequisite correctness
  4. Personalization (novice vs prior-skill learner)
  5. Time sensitivity (1 hr/day vs 4 hrs/day)
  6. Non-redundancy (no stretching or filler)
  7. Scope realism (adversarial broad goals defer excess instead of claiming mastery)
  8. Alignment (miniProjects stay within taught/scoped concepts)
  9. Unknown-skill robustness (arbitrary targets/skills absent from source code)

Controlled cost design:
- `--mode offline` executes with 0 Gemini calls using structured evaluation fixtures
  (plus any previously cached live runs in `backend/evals/cache/`).
- `--mode live` enforces `--max-calls` and caches every response by canonical request hash.
- Unmeasured metrics are explicitly marked `"NOT YET MEASURED"` (never fabricated).
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Optional

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.gemini_client import GeminiServiceError, generate_structured_json  # noqa: E402
from services.roadmap_validator import (  # noqa: E402
    compute_learning_budget,
    sanitize_scope_plan,
    validate_roadmap_structure,
)
from services.skill_service import normalize_structured_skill_list  # noqa: E402

CACHE_DIR = Path(__file__).resolve().parent / "cache"
NOT_YET_MEASURED = "NOT YET MEASURED"

# Evaluation-only scenarios (never imported by production planning code)
EVAL_SCENARIOS: list[dict[str, Any]] = [
    {
        "scenarioId": "broad_novice",
        "category": "broad_technical",
        "targetRole": "Distributed Backend Systems Engineer",
        "existingSkills": [],
        "missingSkills": [
            "Concurrency Models",
            "Network Protocols",
            "Storage Engines",
            "Consensus Protocols",
            "Distributed Tracing",
            "Fault Tolerance",
        ],
        "hoursPerDay": 2.0,
        "durations": [4, 5, 6],
    },
    {
        "scenarioId": "broad_experienced",
        "category": "personalization_pair",
        "targetRole": "Distributed Backend Systems Engineer",
        "existingSkills": ["Python", "SQL", "HTTP REST APIs"],
        "missingSkills": ["Consensus Protocols", "Distributed Tracing", "Fault Tolerance"],
        "hoursPerDay": 2.0,
        "durations": [4, 5, 6],
    },
    {
        "scenarioId": "time_budget_low",
        "category": "time_sensitivity_low",
        "targetRole": "Distributed Backend Systems Engineer",
        "existingSkills": [],
        "missingSkills": ["Concurrency Models", "Network Protocols", "Storage Engines", "Fault Tolerance"],
        "hoursPerDay": 1.0,
        "durations": [4],
    },
    {
        "scenarioId": "time_budget_high",
        "category": "time_sensitivity_high",
        "targetRole": "Distributed Backend Systems Engineer",
        "existingSkills": [],
        "missingSkills": ["Concurrency Models", "Network Protocols", "Storage Engines", "Fault Tolerance"],
        "hoursPerDay": 4.0,
        "durations": [4],
    },
    {
        "scenarioId": "non_programming_target",
        "category": "non_programming",
        "targetRole": "Supply Chain Risk & Operations Analyst",
        "existingSkills": ["Spreadsheet Modeling"],
        "missingSkills": ["Demand Forecasting", "Supplier Audit Design", "Inventory Buffering", "Disruption Simulation"],
        "hoursPerDay": 2.0,
        "durations": [4, 5, 6],
    },
    {
        "scenarioId": "adversarial_tight_budget",
        "category": "adversarial_scope",
        "targetRole": "Full-Stack Artificial Intelligence Research & Operating System Kernel Architecture",
        "existingSkills": [],
        "missingSkills": ["Systems Programming", "Compiler Passes", "Linear Algebra", "Deep Learning Architectures"],
        "hoursPerDay": 1.0,
        "durations": [4],
    },
    {
        "scenarioId": "unseen_arbitrary_skill",
        "category": "unseen_arbitrary",
        "targetRole": "ChronoMesh v4 Coordinator",
        "existingSkills": [{"id": "pulsewire-ipc", "name": "PulseWire IPC"}],
        "missingSkills": [
            {"id": "deltaframe-crdts", "name": "DeltaFrame CRDTs"},
            {"id": "quorum-epoch-ledger", "name": "Quorum Epoch Ledger"},
            {"id": "zerodrift-sync", "name": "ZeroDrift Sync"},
        ],
        "hoursPerDay": 2.0,
        "durations": [4, 5, 6],
    },
]


def _make_skill(name: str) -> dict[str, str]:
    normalized = normalize_structured_skill_list([name])
    return normalized[0] if normalized else {"id": name.lower().replace(" ", "-"), "name": name}


def _build_offline_fixture_plan(scenario: dict[str, Any], duration_weeks: int) -> dict[str, Any]:
    """
    Deterministic evaluation-only plan fixture representing properly scoped behavior across
    duration, daily study hours, prior skills, adversarial breadth, and unseen skills.
    """
    target = scenario["targetRole"]
    hours_per_day = float(scenario["hoursPerDay"])
    budget = compute_learning_budget(duration_weeks, hours_per_day)
    sid = scenario["scenarioId"]

    existing = normalize_structured_skill_list(scenario.get("existingSkills") or [])
    missing = normalize_structured_skill_list(scenario.get("missingSkills") or [])
    existing_keys = {s["normalizedKey"] for s in existing}
    weekly_hours = budget["weeklyHoursBudget"]

    if sid == "adversarial_tight_budget":
        included = ["Core Systems Prerequisites", "Foundational Mathematical Abstractions"]
        deferred = [
            "Production Kernel Scheduler Internals",
            "Multi-Node Distributed Training Clusters",
            "Custom Compiler IR Optimizations",
        ]
        outcome = (
            f"By the end of this roadmap, you should be able to understand core systems prerequisites "
            f"and implement one small scoped prototype within {budget['totalBudgetHours']}h, while deferring full kernel and AI research specialization."
        )
        base_modules = [
            ("Memory & Process Foundations", ["Memory Addressing"], "Foundational", ["Memory Addressing"], "Build a small process diagnostics CLI measuring virtual memory allocations.", []),
            ("Vector Math Essentials", ["Matrix Algebra Essentials"], "Foundational", ["Memory Addressing"], "Implement deterministic matrix algebra routines verified on toy test vectors.", ["Memory Addressing"]),
            ("Introductory Computational Graphs", ["Computational Graphs"], "Core Application", ["Matrix Algebra Essentials"], "Create an educational computational graph evaluator supporting reverse-mode passes.", ["Matrix Algebra Essentials"]),
            ("Scoped Prototype Synthesis", ["Scoped Capstone Integration"], "Core Application", ["Computational Graphs"], "Synthesize a scoped capstone prototype diagnostic CLI timing small computational graphs.", ["Computational Graphs"]),
        ]
        dep_order = ["Memory Addressing", "Matrix Algebra Essentials", "Computational Graphs", "Scoped Capstone Integration"]
    elif sid == "unseen_arbitrary_skill":
        pool = [
            ("DeltaFrame CRDT State Convergence", ["DeltaFrame CRDTs"], "Foundational", "Build an offline-first DeltaFrame CRDT counter and state merge verifier.", []),
            ("Quorum Epoch Ledger Mechanics", ["Quorum Epoch Ledger"], "Core Application", "Implement deterministic Quorum Epoch Ledger append and fork-choice checks.", ["DeltaFrame CRDTs"]),
            ("ZeroDrift Sync Protocol Design", ["ZeroDrift Sync"], "Core Application", "Design a ZeroDrift Sync reconciliation loop over simulated network jitter.", ["Quorum Epoch Ledger"]),
            ("ChronoMesh Replay Diagnostics", ["Epoch Snapshotting"], "Applied Depth", "Build an Epoch Snapshotting verifier for replay audits.", ["ZeroDrift Sync"]),
            ("ChronoMesh Partition Recovery", ["Split-Brain Mitigation"], "Applied Depth", "Implement Split-Brain Mitigation rules across simulated partition recovery.", ["Epoch Snapshotting"]),
            ("ChronoMesh End-to-End Coordinator", ["Production Reconciliation"], "Systems Depth", "Ship a full ChronoMesh coordinator test harness combining DeltaFrame CRDTs, Quorum Epoch Ledger, and ZeroDrift Sync.", ["Split-Brain Mitigation"]),
        ]
        chosen = pool[:duration_weeks]
        base_modules = [(t, sk, d, sk, p, pr) for (t, sk, d, p, pr) in chosen]
        included = [sk[0] for (_, sk, _, _, _) in chosen]
        deferred = [sk[0] for (_, sk, _, _, _) in pool[duration_weeks:]]
        dep_order = list(included)
        outcome = f"By the end of this roadmap, you should be able to design and test core {target} workflows ({', '.join(included[:3])})."
    elif sid == "non_programming_target":
        pool = [
            ("Demand Signal Cleaning", ["Demand Forecasting"], "Foundational", "Build a rolling Demand Forecasting workbook comparing baseline error metrics.", []),
            ("Supplier Vulnerability Audits", ["Supplier Audit Design"], "Core Application", "Create a structured Supplier Audit Design scorecard with risk weights.", ["Demand Forecasting"]),
            ("Safety Stock & Inventory Buffering", ["Inventory Buffering"], "Core Application", "Model Inventory Buffering reorder thresholds across three lead-time tiers.", ["Supplier Audit Design"]),
            ("Scenario Disruption Stress Testing", ["Disruption Simulation"], "Applied Depth", "Run a Disruption Simulation report quantifying port-delay mitigation trade-offs.", ["Inventory Buffering"]),
            ("Contract Escalation Playbooks", ["SLA Mitigation"], "Applied Depth", "Draft SLA Mitigation clauses tied to measurable supplier recovery targets.", ["Disruption Simulation"]),
            ("Executive Risk Governance Review", ["Portfolio Risk Hedging"], "Systems Depth", "Deliver a complete Portfolio Risk Hedging briefing backed by simulated forecasts.", ["SLA Mitigation"]),
        ]
        chosen = pool[:duration_weeks]
        base_modules = [(t, sk, d, sk, p, pr) for (t, sk, d, p, pr) in chosen]
        included = [sk[0] for (_, sk, _, _, _) in chosen]
        deferred = [sk[0] for (_, sk, _, _, _) in pool[duration_weeks:]]
        dep_order = list(included)
        outcome = f"By the end of this roadmap, you should be able to evaluate supply risk with {', '.join(included[:3])} within {budget['totalBudgetHours']}h."
    else:
        # Distributed Backend Systems Engineer variations: duration, prior experience, 1h vs 4h
        has_prereqs = bool(existing_keys)
        if sid == "time_budget_low":
            pool = [
                ("Core Request Lifecycle", ["Socket Framing Essentials"], "Foundational", "Build a minimal echo framed server using Socket Framing Essentials.", []),
                ("Worker Thread Safety", ["Mutex & Queue Safety"], "Foundational", "Create a thread-safe task queue practicing Mutex & Queue Safety.", ["Socket Framing Essentials"]),
                ("Indexed File Persistence", ["Append-Only Log Storage"], "Core Application", "Implement an Append-Only Log Storage writer with crash-safe checksums.", ["Mutex & Queue Safety"]),
                ("Scoped Reliability Basics", ["Timeout & Retry Policies"], "Core Application", "Build a Timeout & Retry Policies wrapper for intermittent local workers.", ["Append-Only Log Storage"]),
            ]
            deferred = ["Consensus Protocols", "Distributed Tracing", "Multi-Region Sharding"]
        elif sid == "time_budget_high":
            pool = [
                ("Binary Wire Framing & Backpressure", ["Network Protocols"], "Core Application", "Build a high-throughput multiplexed Network Protocols client-server benchmark.", []),
                ("Structured Concurrency & Worker Pools", ["Concurrency Models"], "Applied Depth", "Implement bounded Concurrency Models actor pools with graceful cancellation tests.", ["Network Protocols"]),
                ("LSM & B-Tree Storage Engines", ["Storage Engines"], "Applied Depth", "Write a compacted key-value Storage Engines prototype supporting range scans.", ["Concurrency Models"]),
                ("Leader Election & Failure Detectors", ["Fault Tolerance"], "Systems Depth", "Implement heartbeat failure detectors and Fault Tolerance replay recovery drills.", ["Storage Engines"]),
            ]
            deferred = ["Byzantine Fault Tolerance Proofs"]
        elif has_prereqs:
            pool = [
                ("Distributed Clock & Trace Propagation", ["Distributed Tracing"], "Core Application", "Instrument existing HTTP services with Distributed Tracing context headers.", []),
                ("Circuit Breaking & Idempotent Retries", ["Fault Tolerance"], "Applied Depth", "Add idempotency keys and Fault Tolerance circuit breakers to worker RPCs.", ["Distributed Tracing"]),
                ("Replicated State Machines", ["Consensus Protocols"], "Applied Depth", "Implement a single-leader Consensus Protocols log replication simulator.", ["Fault Tolerance"]),
                ("Partition Recovery Benchmarking", ["Partition Recovery"], "Systems Depth", "Build chaos-injection drills validating Partition Recovery invariants.", ["Consensus Protocols"]),
                ("Multi-Shard Consistency Guarantees", ["Linearizable Reads"], "Systems Depth", "Implement read-index Linearizable Reads tests over simulated follower lag.", ["Partition Recovery"]),
                ("Production Observability Capstone", ["SLO Chaos Auditing"], "Mastery Integration", "Ship an end-to-end SLO Chaos Auditing harness combining tracing, consensus, and failover.", ["Linearizable Reads"]),
            ]
            deferred = [sk[0] for (_, sk, _, _, _) in pool[duration_weeks:]] + ["Custom Kernel Bypass DPDK"]
        else:
            pool = [
                ("Processes, Threads & Async I/O", ["Concurrency Models"], "Foundational", "Build a concurrent task scheduler practicing Concurrency Models fundamentals.", []),
                ("TCP Framing & Wire Serialization", ["Network Protocols"], "Foundational", "Implement a binary RPC framing layer teaching Network Protocols basics.", ["Concurrency Models"]),
                ("Durable Write-Ahead Logging", ["Storage Engines"], "Core Application", "Build an append-only Storage Engines log with compaction.", ["Network Protocols"]),
                ("Retries, Timeouts & Circuit Breakers", ["Fault Tolerance"], "Core Application", "Write a Fault Tolerance proxy resilient to simulated packet drops.", ["Storage Engines"]),
                ("Span Context & Distributed Tracing", ["Distributed Tracing"], "Applied Depth", "Propagate correlation IDs across multi-hop calls with Distributed Tracing.", ["Fault Tolerance"]),
                ("Quorum Replication & Consensus", ["Consensus Protocols"], "Systems Depth", "Implement a leader election Consensus Protocols simulator across 3 nodes.", ["Distributed Tracing"]),
            ]
            deferred = [sk[0] for (_, sk, _, _, _) in pool[duration_weeks:]] + ["Geo-Distributed Conflict Resolution"]

        chosen = pool[:duration_weeks]
        base_modules = [(t, sk, d, sk, p, pr) for (t, sk, d, p, pr) in chosen]
        included = [sk[0] for (_, sk, _, _, _) in chosen]
        dep_order = list(included)
        outcome = (
            f"By the end of this roadmap, you should be able to build and verify scoped {target} deliverables "
            f"covering {', '.join(included[:min(3, len(included))])} within ~{budget['totalBudgetHours']}h."
        )

    weeks = []
    for idx, (title, focus_names, depth_lvl, _, project_text, prereqs) in enumerate(base_modules, start=1):
        focus_objs = [_make_skill(fn) for fn in focus_names]
        # Higher daily hours yield richer objective granularity and practice load
        obj_count = 4 if hours_per_day >= 3.0 else 3
        objectives = [
            f"Explain core mechanics and edge cases of {focus_names[0]}",
            f"Apply {focus_names[0]} in repeatable practical exercises within {weekly_hours}h/week",
            f"Validate reliability and error behavior for {title}",
        ]
        if obj_count == 4:
            objectives.append(f"Benchmark trade-offs and edge-case failure recovery in {focus_names[0]}")

        weeks.append({
            "weekNumber": idx,
            "focusSkills": focus_objs,
            "depthLevel": depth_lvl,
            "prerequisiteSkills": prereqs,
            "title": title,
            "description": f"Focused {depth_lvl.lower()} module calibrating {focus_names[0]} to a {hours_per_day}h/day pace.",
            "learningObjectives": objectives,
            "estimatedHours": f"{max(1, int(weekly_hours - 1))}-{int(round(weekly_hours))} hrs/week",
            "miniProject": project_text,
        })

    scope_plan = sanitize_scope_plan(
        {
            "targetGoal": target,
            "startingContext": f"Existing known skills ({len(existing)}): {', '.join(s['name'] for s in existing) or 'Starting from scratch'}",
            "breadthAssessment": f"Scoped against {budget['totalBudgetHours']}h study budget.",
            "depthStrategy": f"Prioritized prerequisites into {duration_weeks} weeks at {hours_per_day}h/day.",
            "dependencyOrder": dep_order,
            "includedScope": included,
            "deferredTopics": deferred,
            "achievableOutcome": outcome,
            "assumptions": [f"Learner sustains ~{hours_per_day} hrs/day ({weekly_hours} hrs/week)."],
        },
        target_role=target,
        duration_weeks=duration_weeks,
        hours_per_day=hours_per_day,
        total_budget_hours=budget["totalBudgetHours"],
    )

    return {
        "targetRole": target,
        "summary": outcome,
        "requestedDurationWeeks": duration_weeks,
        "hoursPerDay": hours_per_day,
        "totalBudgetHours": budget["totalBudgetHours"],
        "existingSkills": existing,
        "missingSkills": [m for m in missing if m["normalizedKey"] not in existing_keys],
        "scopePlan": scope_plan,
        "weeks": weeks,
    }


def score_single_roadmap(
    plan: dict[str, Any],
    *,
    scenario: dict[str, Any],
    requested_weeks: int,
) -> dict[str, Any]:
    """Score one roadmap across domain-agnostic structural & quality dimensions."""
    hours_per_day = float(scenario["hoursPerDay"])
    val = validate_roadmap_structure(
        plan,
        requested_weeks=requested_weeks,
        expected_existing=scenario.get("existingSkills") or [],
        hours_per_day=hours_per_day,
        strict_duration=True,
    )
    weeks = plan.get("weeks") or []
    scope_plan = plan.get("scopePlan") or {}
    metrics = val["metrics"]

    # 1. Coverage (non-empty weeks + includedScope + focusSkills)
    non_empty_ratio = (
        sum(1 for w in weeks if (w.get("focusSkills") and w.get("learningObjectives"))) / len(weeks)
        if weeks else 0.0
    )
    coverage_score = round(
        0.5 * non_empty_ratio + 0.5 * (1.0 if scope_plan.get("includedScope") else 0.4),
        3,
    )

    # 2. Depth (distinct depth labels + objective count + project detail)
    depth_labels = [str(w.get("depthLevel") or "").strip().lower() for w in weeks if str(w.get("depthLevel") or "").strip()]
    avg_obj = (sum(len(w.get("learningObjectives") or []) for w in weeks) / len(weeks)) if weeks else 0.0
    depth_score = round(
        min(1.0, (0.5 if len(set(depth_labels)) >= 2 else 0.25) + min(0.5, avg_obj / 6.0)),
        3,
    )

    # 3. Prerequisite correctness
    prereq_score = 1.0 if metrics["prerequisiteOrderViolations"] == 0 else max(0.0, 1.0 - 0.35 * metrics["prerequisiteOrderViolations"])

    # 4. Non-redundancy
    non_redundancy_score = max(0.0, round(1.0 - metrics["duplicateTopicRate"], 3))

    # 5. Scope realism (deferred handling + achievableOutcome + no tight-budget mastery overclaim)
    total_budget = compute_learning_budget(requested_weeks, hours_per_day)["totalBudgetHours"]
    overclaim_penalty = 0.4 if any("claims broad mastery" in w.lower() for w in val["warnings"]) else 0.0
    has_outcome = bool(str(scope_plan.get("achievableOutcome") or "").strip())
    has_deferred_on_tight = True if total_budget > 60 else bool(scope_plan.get("deferredTopics"))
    scope_realism_score = max(
        0.0,
        round((0.5 if has_outcome else 0.0) + (0.5 if has_deferred_on_tight else 0.2) - overclaim_penalty, 3),
    )

    # 6. Alignment (projects reference taught content and zero deferred leakage)
    alignment_score = max(
        0.0,
        round(metrics["projectAlignmentRate"] - (0.3 * metrics["deferredLeakageCount"]), 3),
    )

    # 7. Unknown-skill robustness (structured {id, normalizedKey, name} preservation)
    structured_ok = all(
        isinstance(sk, dict) and sk.get("name") and (sk.get("id") or sk.get("normalizedKey"))
        for w in weeks
        for sk in (w.get("focusSkills") or [])
    )
    unknown_robustness = 1.0 if (structured_ok and weeks) else 0.0

    # 8. Prior-skill protection score (known skills never leak as whole-week fillers)
    personalization_local = 1.0 if metrics["knownSkillLeakCount"] == 0 else max(0.0, 1.0 - 0.5 * metrics["knownSkillLeakCount"])

    return {
        "scenarioId": scenario["scenarioId"],
        "requestedWeeks": requested_weeks,
        "hoursPerDay": hours_per_day,
        "valid": val["valid"],
        "errors": val["errors"],
        "warnings": val["warnings"],
        "validationMetrics": metrics,
        "dimensions": {
            "coverage": coverage_score,
            "depth": depth_score,
            "prerequisite_correctness": round(prereq_score, 3),
            "personalization": round(personalization_local, 3),
            "non_redundancy": non_redundancy_score,
            "scope_realism": scope_realism_score,
            "alignment": alignment_score,
            "unknown_skill_robustness": unknown_robustness,
        },
    }


def _extract_skill_key_set(plan: dict[str, Any]) -> set[str]:
    keys: set[str] = set()
    for w in plan.get("weeks") or []:
        for sk in normalize_structured_skill_list(w.get("focusSkills") or []):
            if sk.get("normalizedKey"):
                keys.add(sk["normalizedKey"])
    return keys


def compare_duration_pair(plan_short: dict[str, Any], plan_long: dict[str, Any]) -> dict[str, Any]:
    """
    Evaluate whether a longer duration (e.g. 5W vs 4W, 6W vs 5W) genuinely adds
    depth/scope/value without simple prefix truncation or padded copies.
    """
    w_short = plan_short.get("weeks") or []
    w_long = plan_long.get("weeks") or []
    short_skills = _extract_skill_key_set(plan_short)
    long_skills = _extract_skill_key_set(plan_long)

    added_skills = sorted(long_skills - short_skills)
    novel_skill_ratio = round(len(added_skills) / max(1, len(long_skills)), 3)

    # Check if short roadmap was simply a prefix truncation with identical titles/projects
    prefix_identical = False
    if w_short and len(w_long) > len(w_short):
        prefix_matches = sum(
            1
            for a, b in zip(w_short, w_long[: len(w_short)])
            if str(a.get("title", "")).strip() == str(b.get("title", "")).strip()
            and str(a.get("miniProject", "")).strip() == str(b.get("miniProject", "")).strip()
        )
        prefix_identical = prefix_matches == len(w_short) and len(added_skills) == 0

    depth_long = {str(w.get("depthLevel") or "").lower() for w in w_long if w.get("depthLevel")}
    depth_short = {str(w.get("depthLevel") or "").lower() for w in w_short if w.get("depthLevel")}
    new_depth_tiers = sorted(depth_long - depth_short)

    adds_real_value = (len(w_long) > len(w_short)) and (len(added_skills) > 0 or len(new_depth_tiers) > 0) and not prefix_identical
    return {
        "shortWeeks": len(w_short),
        "longWeeks": len(w_long),
        "addedSkillsCount": len(added_skills),
        "addedSkillKeys": added_skills,
        "novelSkillRatio": novel_skill_ratio,
        "newDepthTiers": new_depth_tiers,
        "prefixTruncationDetected": prefix_identical,
        "preference": "longer_adds_value" if adds_real_value else "longer_lacks_distinct_value",
    }


def compute_personalization_delta(plan_novice: dict[str, Any], plan_experienced: dict[str, Any]) -> dict[str, Any]:
    """Measure how changing existingSkills adapts the roadmap focus and scope."""
    novice_keys = _extract_skill_key_set(plan_novice)
    exp_keys = _extract_skill_key_set(plan_experienced)
    jaccard_diff = 1.0 - (len(novice_keys & exp_keys) / max(1, len(novice_keys | exp_keys)))
    return {
        "noviceSkillsCount": len(novice_keys),
        "experiencedSkillsCount": len(exp_keys),
        "distinctFocusDelta": round(jaccard_diff, 3),
        "adaptedForPriorSkills": jaccard_diff > 0.15,
    }


def compute_time_sensitivity_delta(plan_low_hours: dict[str, Any], plan_high_hours: dict[str, Any]) -> dict[str, Any]:
    """Measure how changing hoursPerDay adapts weekly workload, objectives, and scope boundaries."""
    low_deferred = len((plan_low_hours.get("scopePlan") or {}).get("deferredTopics") or [])
    high_deferred = len((plan_high_hours.get("scopePlan") or {}).get("deferredTopics") or [])
    low_objs = sum(len(w.get("learningObjectives") or []) for w in (plan_low_hours.get("weeks") or []))
    high_objs = sum(len(w.get("learningObjectives") or []) for w in (plan_high_hours.get("weeks") or []))
    low_keys = _extract_skill_key_set(plan_low_hours)
    high_keys = _extract_skill_key_set(plan_high_hours)
    adapted = (low_keys != high_keys) or (low_deferred > high_deferred) or (high_objs > low_objs)
    return {
        "lowBudgetHours": plan_low_hours.get("totalBudgetHours"),
        "highBudgetHours": plan_high_hours.get("totalBudgetHours"),
        "lowDeferredCount": low_deferred,
        "highDeferredCount": high_deferred,
        "objectiveCountDelta": high_objs - low_objs,
        "timeSensitive": adapted,
    }


def compute_eval_summary(
    records: list[dict[str, Any]],
    pairwise: list[dict[str, Any]],
    *,
    mode: str,
    latencies_ms: Optional[list[float]] = None,
    resource_results: Optional[list[bool]] = None,
) -> dict[str, Any]:
    """Compute exact measured evaluation metrics and explicitly label unrun metrics NOT YET MEASURED."""
    n = max(1, len(records))
    schema_valid_rate = round(sum(1 for r in records if r["valid"]) / n, 3)
    duration_compliance_rate = round(
        sum(1 for r in records if r["validationMetrics"]["durationCompliant"]) / n,
        3,
    )
    duplicate_topic_rate = round(
        sum(r["validationMetrics"]["duplicateTopicRate"] for r in records) / n,
        3,
    )
    project_alignment_rate = round(
        sum(r["validationMetrics"]["projectAlignmentRate"] for r in records) / n,
        3,
    )
    prereq_violation_rate = round(
        sum(1 for r in records if r["validationMetrics"]["prerequisiteOrderViolations"] > 0) / n,
        3,
    )
    pairwise_value_rate = (
        round(sum(1 for p in pairwise if p["preference"] == "longer_adds_value") / len(pairwise), 3)
        if pairwise else NOT_YET_MEASURED
    )

    is_live = mode == "live"
    avg_latency = (
        round(sum(latencies_ms) / len(latencies_ms), 1)
        if (is_live and latencies_ms)
        else NOT_YET_MEASURED
    )
    live_gen_rate = (
        round(sum(1 for r in records if not r.get("liveFailed")) / n, 3)
        if is_live
        else NOT_YET_MEASURED
    )
    res_rate = (
        round(sum(1 for ok in resource_results if ok) / len(resource_results), 3)
        if resource_results
        else NOT_YET_MEASURED
    )

    return {
        "mode": mode,
        "totalEvaluatedPlans": len(records),
        "totalPairwiseComparisons": len(pairwise),
        "metrics": {
            "schema_valid_rate": schema_valid_rate,
            "duration_compliance_rate": duration_compliance_rate,
            "duplicate_topic_rate": duplicate_topic_rate,
            "project_alignment_rate": project_alignment_rate,
            "prerequisite_order_violation_rate": prereq_violation_rate,
            "pairwise_duration_value_rate": pairwise_value_rate,
            "live_successful_generation_rate": live_gen_rate,
            "live_average_generation_latency_ms": avg_latency,
            "live_resource_success_rate": res_rate,
        },
    }


def _cache_key(scenario: dict[str, Any], duration_weeks: int) -> str:
    payload = {
        "target": scenario["targetRole"],
        "existing": scenario.get("existingSkills") or [],
        "missing": scenario.get("missingSkills") or [],
        "duration": duration_weeks,
        "hoursPerDay": scenario["hoursPerDay"],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()[:20]


async def _fetch_live_plan_cached(scenario: dict[str, Any], duration_weeks: int, budget_state: dict[str, int]) -> tuple[dict[str, Any], Optional[float]]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key = _cache_key(scenario, duration_weeks)
    cache_file = CACHE_DIR / f"{scenario['scenarioId']}_{duration_weeks}w_{key}.json"
    if cache_file.exists():
        cached = json.loads(cache_file.read_text(encoding="utf-8"))
        return cached["plan"], cached.get("latencyMs")

    if budget_state["calls"] >= budget_state["maxCalls"]:
        raise RuntimeError("Live eval call budget exhausted.")

    import time

    budget = compute_learning_budget(duration_weeks, float(scenario["hoursPerDay"]))
    existing = normalize_structured_skill_list(scenario.get("existingSkills") or [])
    missing = normalize_structured_skill_list(scenario.get("missingSkills") or [])

    skill_schema = {
        "type": "OBJECT",
        "properties": {"id": {"type": "STRING"}, "name": {"type": "STRING"}},
        "required": ["id", "name"],
    }
    scope_schema = {
        "type": "OBJECT",
        "properties": {
            "startingContext": {"type": "STRING"},
            "breadthAssessment": {"type": "STRING"},
            "depthStrategy": {"type": "STRING"},
            "dependencyOrder": {"type": "ARRAY", "items": {"type": "STRING"}},
            "includedScope": {"type": "ARRAY", "items": {"type": "STRING"}},
            "deferredTopics": {"type": "ARRAY", "items": {"type": "STRING"}},
            "achievableOutcome": {"type": "STRING"},
            "assumptions": {"type": "ARRAY", "items": {"type": "STRING"}},
        },
        "required": [
            "startingContext",
            "breadthAssessment",
            "depthStrategy",
            "dependencyOrder",
            "includedScope",
            "deferredTopics",
            "achievableOutcome",
        ],
    }
    response_schema = {
        "type": "OBJECT",
        "properties": {
            "targetRole": {"type": "STRING"},
            "scopePlan": scope_schema,
            "summary": {"type": "STRING"},
            "weeks": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "weekNumber": {"type": "NUMBER"},
                        "focusSkills": {"type": "ARRAY", "items": skill_schema},
                        "depthLevel": {"type": "STRING"},
                        "prerequisiteSkills": {"type": "ARRAY", "items": {"type": "STRING"}},
                        "title": {"type": "STRING"},
                        "description": {"type": "STRING"},
                        "learningObjectives": {"type": "ARRAY", "items": {"type": "STRING"}},
                        "estimatedHours": {"type": "STRING"},
                        "miniProject": {"type": "STRING"},
                    },
                    "required": [
                        "weekNumber",
                        "focusSkills",
                        "depthLevel",
                        "prerequisiteSkills",
                        "title",
                        "description",
                        "learningObjectives",
                        "estimatedHours",
                        "miniProject",
                    ],
                },
            },
        },
        "required": ["targetRole", "scopePlan", "summary", "weeks"],
    }

    prompt = (
        f'Target Goal: "{scenario["targetRole"]}"\n'
        f'Duration: {duration_weeks} Weeks | Daily Study Time: {scenario["hoursPerDay"]} hrs/day '
        f'(~{budget["weeklyHoursBudget"]} hrs/wk, ~{budget["totalBudgetHours"]}h total)\n'
        f'Already Known Skills: {json.dumps(existing)}\n'
        f'Missing / Target Skills: {json.dumps(missing)}\n\n'
        "First populate scopePlan (realistic scope boundary, dependencyOrder, includedScope, deferredTopics, "
        "achievableOutcome starting 'By the end of this roadmap, you should be able to ...'), then produce the exact "
        f"{duration_weeks}-week progression without copying/truncating or claiming unrealistic mastery."
    )
    sys_prompt = (
        "You are a Principal Engineering Curriculum Architect. Treat duration * daily study hours as a real "
        "scope-compression and depth constraint. Keep skills strictly {id, name} (1 skill = 1 object)."
    )

    budget_state["calls"] += 1
    started = time.perf_counter()
    raw = await generate_structured_json(
        prompt=prompt,
        response_schema=response_schema,
        system_instruction=sys_prompt,
        timeout_seconds=60.0,
    )
    latency_ms = round((time.perf_counter() - started) * 1000.0, 1)

    raw["requestedDurationWeeks"] = duration_weeks
    raw["hoursPerDay"] = float(scenario["hoursPerDay"])
    raw["totalBudgetHours"] = budget["totalBudgetHours"]
    raw["existingSkills"] = existing
    raw["missingSkills"] = missing
    raw["scopePlan"] = sanitize_scope_plan(
        raw.get("scopePlan"),
        target_role=scenario["targetRole"],
        duration_weeks=duration_weeks,
        hours_per_day=float(scenario["hoursPerDay"]),
        total_budget_hours=budget["totalBudgetHours"],
    )

    cache_file.write_text(json.dumps({"plan": raw, "latencyMs": latency_ms}, indent=2), encoding="utf-8")
    return raw, latency_ms


def run_offline_evaluation() -> dict[str, Any]:
    """Run the full 9-dimension & pairwise evaluation suite offline with 0 Gemini calls."""
    plans_by_scenario: dict[str, dict[int, dict[str, Any]]] = {}
    records: list[dict[str, Any]] = []
    pairwise: list[dict[str, Any]] = []

    for sc in EVAL_SCENARIOS:
        sid = sc["scenarioId"]
        plans_by_scenario[sid] = {}
        for dur in sc["durations"]:
            plan = _build_offline_fixture_plan(sc, dur)
            plans_by_scenario[sid][dur] = plan
            records.append(score_single_roadmap(plan, scenario=sc, requested_weeks=dur))

        durs = sorted(sc["durations"])
        if durs == [4, 5, 6]:
            pairwise.append({"scenarioId": sid, **compare_duration_pair(plans_by_scenario[sid][4], plans_by_scenario[sid][5])})
            pairwise.append({"scenarioId": sid, **compare_duration_pair(plans_by_scenario[sid][5], plans_by_scenario[sid][6])})
            pairwise.append({"scenarioId": sid, **compare_duration_pair(plans_by_scenario[sid][4], plans_by_scenario[sid][6])})

    personalization_delta = compute_personalization_delta(
        plans_by_scenario["broad_novice"][4],
        plans_by_scenario["broad_experienced"][4],
    )
    time_delta = compute_time_sensitivity_delta(
        plans_by_scenario["time_budget_low"][4],
        plans_by_scenario["time_budget_high"][4],
    )

    summary = compute_eval_summary(records, pairwise, mode="offline")
    summary["personalizationDelta"] = personalization_delta
    summary["timeSensitivityDelta"] = time_delta
    summary["records"] = records
    summary["pairwise"] = pairwise
    return summary


async def run_live_evaluation(*, max_calls: int = 3, scenario_id: Optional[str] = None) -> dict[str, Any]:
    """Run a tightly budgeted, disk-cached live evaluation batch."""
    budget_state = {"calls": 0, "maxCalls": max(0, int(max_calls))}
    selected = [s for s in EVAL_SCENARIOS if not scenario_id or s["scenarioId"] == scenario_id]
    records: list[dict[str, Any]] = []
    pairwise: list[dict[str, Any]] = []
    latencies: list[float] = []
    errors: list[str] = []

    for sc in selected:
        plans_for_sc: dict[int, dict[str, Any]] = {}
        for dur in sc["durations"]:
            try:
                plan, lat_ms = await _fetch_live_plan_cached(sc, dur, budget_state)
                plans_for_sc[dur] = plan
                if lat_ms is not None:
                    latencies.append(lat_ms)
                records.append(score_single_roadmap(plan, scenario=sc, requested_weeks=dur))
            except (GeminiServiceError, RuntimeError) as exc:
                errors.append(f"{sc['scenarioId']} ({dur}w): {exc}")
                records.append({
                    "scenarioId": sc["scenarioId"],
                    "requestedWeeks": dur,
                    "hoursPerDay": sc["hoursPerDay"],
                    "valid": False,
                    "liveFailed": True,
                    "errors": [str(exc)],
                    "warnings": [],
                    "validationMetrics": {
                        "durationCompliant": False,
                        "duplicateTopicRate": 0.0,
                        "projectAlignmentRate": 0.0,
                        "prerequisiteOrderViolations": 0,
                    },
                    "dimensions": {},
                })
        durs = sorted(plans_for_sc.keys())
        for i in range(len(durs)):
            for j in range(i + 1, len(durs)):
                pairwise.append({
                    "scenarioId": sc["scenarioId"],
                    **compare_duration_pair(plans_for_sc[durs[i]], plans_for_sc[durs[j]]),
                })

    summary = compute_eval_summary(records, pairwise, mode="live", latencies_ms=latencies)
    summary["callsMade"] = budget_state["calls"]
    summary["liveErrors"] = errors
    summary["records"] = records
    summary["pairwise"] = pairwise
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="SkillPath Roadmap Quality Evaluation Runner")
    parser.add_argument("--mode", choices=["offline", "live"], default="offline")
    parser.add_argument("--max-calls", type=int, default=3)
    parser.add_argument("--scenario", type=str, default=None)
    args = parser.parse_args()

    if args.mode == "offline":
        report = run_offline_evaluation()
    else:
        report = asyncio.run(run_live_evaluation(max_calls=args.max_calls, scenario_id=args.scenario))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
