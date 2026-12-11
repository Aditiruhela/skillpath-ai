"""
Dynamic project rubric builder.
Derives project-specific GitHub verification criteria directly from each roadmap week's
assignment, learning objectives, and target skills—using Gemini when available and
a generic requirement-driven extractor (with zero hardcoded domain branches) when offline.
"""

import hashlib
import json
import os
import re
from typing import Any

from services.gemini_client import GeminiServiceError, generate_structured_json

_RUBRIC_MEMORY_CACHE: dict[str, dict[str, Any]] = {}

_DYNAMIC_RUBRIC_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "domain": {"type": "STRING"},
        "requiredTechnologies": {"type": "ARRAY", "items": {"type": "STRING"}},
        "requiredFilePatterns": {"type": "ARRAY", "items": {"type": "STRING"}},
        "topicKeywords": {"type": "ARRAY", "items": {"type": "STRING"}},
        "functionalExpectations": {"type": "ARRAY", "items": {"type": "STRING"}},
        "requiredFeatures": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "id": {"type": "STRING"},
                    "title": {"type": "STRING"},
                    "description": {"type": "STRING"},
                    "category": {"type": "STRING"},
                    "signals": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "critical": {"type": "BOOLEAN"},
                },
                "required": ["id", "title", "description", "category", "signals", "critical"],
            },
        },
        "requireErrorHandling": {"type": "BOOLEAN"},
        "requireReadme": {"type": "BOOLEAN"},
    },
    "required": [
        "domain",
        "requiredTechnologies",
        "requiredFilePatterns",
        "topicKeywords",
        "functionalExpectations",
        "requiredFeatures",
        "requireErrorHandling",
        "requireReadme",
    ],
}

_STOPWORDS = {
    "build", "using", "with", "from", "into", "that", "this", "your", "week", "part",
    "create", "develop", "implement", "project", "application", "system", "basics",
    "mastering", "mastery", "advanced", "design", "complete", "production", "real",
    "world", "functional", "working", "proper", "include", "documentation", "and",
    "the", "for", "of", "in", "on", "to", "an", "or",
}


def _rubric_cache_key(
    target_role: str,
    week_title: str,
    focus_skills: list[str],
    mini_project: str,
) -> str:
    payload = {
        "role": " ".join(target_role.lower().split()),
        "title": " ".join(week_title.lower().split()),
        "skills": sorted(" ".join(s.lower().split()) for s in focus_skills if s.strip()),
        "project": " ".join(mini_project.lower().split()),
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()[:24]


def _extract_meaningful_keywords(phrases: list[str], limit: int = 12) -> list[str]:
    seen: list[str] = []
    for phrase in phrases:
        for tok in re.findall(r"[A-Za-z0-9#+._-]{3,}", phrase or ""):
            low = tok.lower().strip("._-")
            if len(low) >= 3 and low not in _STOPWORDS and low not in seen:
                seen.append(low)
            if len(seen) >= limit:
                return seen
    return seen


def _extract_explicit_file_patterns(mini_project: str) -> list[str]:
    """Derive expected file extension/name patterns directly if named in assignment text."""
    patterns: list[str] = []
    lower = (mini_project or "").lower()
    if "dockerfile" in lower:
        patterns.append("dockerfile")
    for ext in re.findall(r"(?<![a-z0-9])\.[a-z][a-z0-9]{0,7}\b", lower):
        if ext not in patterns:
            patterns.append(ext)
    return patterns[:4]


def build_project_rubric(
    target_role: str,
    week_title: str,
    focus_skills: list[str],
    mini_project: str,
    learning_objectives: list[str],
    project_spec: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Build structured project evaluation criteria directly from the project's own
    specification (`projectSpec` if persisted on roadmap generation, otherwise derived
    generically from focus skills, assignment description, and objectives).
    """
    clean_skills = [s.strip() for s in (focus_skills or []) if s and s.strip()]

    if isinstance(project_spec, dict) and (project_spec.get("requiredFeatures") or project_spec.get("acceptanceCriteria")):
        spec_features = []
        for idx, feat in enumerate(project_spec.get("requiredFeatures") or []):
            if isinstance(feat, dict) and feat.get("title"):
                spec_features.append({
                    "id": re.sub(r"[^a-z0-9_]", "_", str(feat.get("id") or f"req_{idx + 1}").lower())[:40],
                    "title": str(feat.get("title"))[:120],
                    "description": str(feat.get("description") or "")[:300],
                    "category": str(feat.get("category") or "implementation")[:40],
                    "signals": [str(s) for s in (feat.get("signals") or []) if str(s).strip()][:12]
                    or _extract_meaningful_keywords([str(feat.get("title")), str(feat.get("description") or "")], limit=8),
                    "critical": bool(feat.get("critical", True)),
                })

        techs = [str(t).strip().lower() for t in (project_spec.get("technicalRequirements") or clean_skills) if str(t).strip()][:8]
        patterns = [str(p).strip().lower() for p in (project_spec.get("expectedFilePatterns") or []) if str(p).strip()][:6]
        criteria = [str(c).strip() for c in (project_spec.get("acceptanceCriteria") or []) if str(c).strip()][:8]
        topic_keywords = _extract_meaningful_keywords([week_title, *clean_skills, mini_project, *criteria], limit=12)

        if not spec_features:
            spec_features = [{
                "id": "core_project_implementation",
                "title": str(project_spec.get("title") or week_title)[:120],
                "description": str(project_spec.get("description") or mini_project)[:260],
                "category": "implementation",
                "signals": topic_keywords[:8] or ["def ", "function ", "class ", "const ", "export ", "import "],
                "critical": True,
            }]

        return {
            "rubricVersion": "2.0",
            "generatedBy": "project_spec",
            "projectTitle": str(project_spec.get("title") or week_title)[:150],
            "targetRole": target_role,
            "domain": target_role,
            "focusSkills": clean_skills,
            "topicKeywords": topic_keywords,
            "requiredTechnologies": techs,
            "requiredFilePatterns": patterns,
            "requiredFeatures": spec_features,
            "functionalExpectations": criteria or [mini_project.strip()[:300]],
            "optionalRequirements": [str(o) for o in (project_spec.get("objectives") or learning_objectives or [])[:4]],
            "requireErrorHandling": True,
            "requireReadme": True,
            "minimumScore": 70,
            "criticalRequirements": [
                "repo_accessible",
                "non_empty_codebase",
                "no_boilerplate_only",
                *[f["id"] for f in spec_features if f.get("critical")],
            ],
        }

    topic_keywords = _extract_meaningful_keywords([week_title, *clean_skills, mini_project, *(learning_objectives or [])], limit=12)
    explicit_patterns = _extract_explicit_file_patterns(mini_project)
    required_technologies = [s.lower() for s in clean_skills[:6]]
    core_signals = list(dict.fromkeys([
        *topic_keywords[:10],
        "def ", "class ", "function ", "const ", "export ", "import ",
    ]))

    required_features: list[dict[str, Any]] = [
        {
            "id": "core_project_implementation",
            "title": f"Implementation of {week_title}",
            "description": f"Source implementation fulfilling: {(mini_project or week_title)[:220]}",
            "category": "implementation",
            "signals": core_signals,
            "critical": True,
        }
    ]

    functional_expectations: list[str] = []
    if mini_project:
        functional_expectations.append(mini_project.strip()[:300])
    for obj in (learning_objectives or [])[:3]:
        if obj and obj.strip():
            functional_expectations.append(obj.strip()[:200])

    return {
        "rubricVersion": "2.0",
        "generatedBy": "generic_spec_extractor",
        "projectTitle": week_title,
        "targetRole": target_role,
        "domain": target_role,
        "focusSkills": clean_skills,
        "topicKeywords": topic_keywords,
        "requiredTechnologies": required_technologies,
        "requiredFilePatterns": explicit_patterns,
        "requiredFeatures": required_features,
        "functionalExpectations": functional_expectations,
        "optionalRequirements": ["Automated tests", "Clear module organization"],
        "requireErrorHandling": True,
        "requireReadme": True,
        "minimumScore": 70,
        "criticalRequirements": [
            "repo_accessible",
            "non_empty_codebase",
            "no_boilerplate_only",
            "technology_requirement" if required_technologies else "core_project_implementation",
            "core_project_implementation",
        ],
    }


async def build_project_rubric_async(
    target_role: str,
    week_title: str,
    focus_skills: list[str],
    mini_project: str,
    learning_objectives: list[str],
    scope_plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Generate project-specific audit criteria dynamically via Gemini directly from
    the project assignment and scoped depth, falling back to generic requirement extraction if offline.
    """
    cache_key = _rubric_cache_key(target_role, week_title, focus_skills or [], mini_project)
    if cache_key in _RUBRIC_MEMORY_CACHE:
        return dict(_RUBRIC_MEMORY_CACHE[cache_key])

    if not os.getenv("GEMINI_API_KEY"):
        return build_project_rubric(target_role, week_title, focus_skills, mini_project, learning_objectives)

    deferred = (scope_plan or {}).get("deferredTopics") or []
    scope_note = (
        f'\nScoped Achievable Outcome: "{scope_plan.get("achievableOutcome")}"'
        if isinstance(scope_plan, dict) and scope_plan.get("achievableOutcome")
        else ""
    )
    deferred_note = (
        f"\nDeferred / Out-of-Scope Topics (DO NOT require these in the project): {json.dumps(deferred[:12])}"
        if deferred
        else ""
    )

    system_instruction = (
        "You are a senior technical evaluator generating an objective repository audit rubric "
        "from a specific project assignment. Derive all required technologies, expected file patterns "
        "(e.g. '.py', 'package.json', 'dockerfile'), source-code implementation signals (real API symbols, "
        "imports, or constructs expected in code—not prose words), and functional checks strictly from the assignment "
        "within the roadmap's scoped boundaries."
    )
    prompt = (
        f'Target Role: "{target_role}"\n'
        f'Module Title: "{week_title}"\n'
        f'Focus Skills: {json.dumps(focus_skills or [])}\n'
        f'Project Assignment: "{mini_project}"\n'
        f'Learning Objectives: {json.dumps(learning_objectives or [])}'
        f"{scope_note}{deferred_note}\n\n"
        "Generate a concise, accurate JSON rubric tailored specifically to this project."
    )

    try:
        raw = await generate_structured_json(
            prompt=prompt,
            response_schema=_DYNAMIC_RUBRIC_SCHEMA,
            system_instruction=system_instruction,
            timeout_seconds=25.0,
        )
        features = [
            {
                "id": re.sub(r"[^a-z0-9_]", "_", str(f.get("id") or "feature").lower())[:40] or "feature",
                "title": str(f.get("title") or week_title)[:120],
                "description": str(f.get("description") or "")[:300],
                "category": str(f.get("category") or "implementation")[:40],
                "signals": [str(s) for s in (f.get("signals") or []) if str(s).strip()][:12],
                "critical": bool(f.get("critical", True)),
            }
            for f in (raw.get("requiredFeatures") or [])[:5]
            if isinstance(f, dict) and f.get("signals")
        ]
        if not features:
            return build_project_rubric(target_role, week_title, focus_skills, mini_project, learning_objectives)

        rubric = {
            "rubricVersion": "2.0",
            "generatedBy": "ai",
            "projectTitle": week_title,
            "targetRole": target_role,
            "domain": str(raw.get("domain") or target_role)[:80],
            "focusSkills": list(focus_skills or []),
            "topicKeywords": [str(k).lower() for k in (raw.get("topicKeywords") or []) if str(k).strip()][:12],
            "requiredTechnologies": [str(t).lower() for t in (raw.get("requiredTechnologies") or []) if str(t).strip()][:6],
            "requiredFilePatterns": [str(p).lower() for p in (raw.get("requiredFilePatterns") or []) if str(p).strip()][:5],
            "requiredFeatures": features,
            "functionalExpectations": [str(x) for x in (raw.get("functionalExpectations") or []) if str(x).strip()][:6],
            "optionalRequirements": ["Automated tests", "Clean architecture"],
            "requireErrorHandling": bool(raw.get("requireErrorHandling", True)),
            "requireReadme": bool(raw.get("requireReadme", True)),
            "minimumScore": 70,
            "criticalRequirements": [
                "repo_accessible",
                "non_empty_codebase",
                "no_boilerplate_only",
                *[f["id"] for f in features if f.get("critical")],
            ],
        }
        _RUBRIC_MEMORY_CACHE[cache_key] = rubric
        return dict(rubric)
    except (GeminiServiceError, Exception):
        return build_project_rubric(target_role, week_title, focus_skills, mini_project, learning_objectives)
