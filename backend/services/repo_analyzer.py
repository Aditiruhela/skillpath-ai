"""
Deterministic static repository analyzer.
Inspects file tree, dependencies, source code substance, error handling,
boilerplate/placeholder indicators, and domain signals.
"""

import json
import os
import re
from dataclasses import dataclass, field

from services.github_service import GitHubRepoSnapshot

CODE_EXTENSIONS = {
    ".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".go", ".rs",
    ".cpp", ".c", ".cs", ".rb", ".php", ".html", ".css", ".sql",
    ".ipynb", ".m", ".sh", ".tf",
}

CONFIG_FILES = {
    "package.json", "requirements.txt", "pyproject.toml", "setup.py",
    "pom.xml", "build.gradle", "go.mod", "cargo.toml", "dockerfile",
    "docker-compose.yml", "docker-compose.yaml",
}

BOILERPLATE_MARKERS = (
    "edit src/app.jsx and save to test hmr",
    "edit <code>src/app.js</code> and save to reload",
    "get started by editing app/page.tsx",
    "get started by editing pages/index.js",
)

PLACEHOLDER_REGEX = re.compile(
    r"\b(TODO|FIXME|NotImplementedError|throw new Error\(['\"]Not implemented)\b",
    re.IGNORECASE,
)

ERROR_HANDLING_PATTERNS = (
    "try:",
    "except ",
    "try {",
    "catch (",
    "catch(",
    "HTTPException",
    "status(4",
    "status(5",
    "res.ok",
    ".catch(",
    "ErrorBoundary",
    "raise ValueError",
    "raise RuntimeError",
)


@dataclass
class RepoAnalysisSummary:
    total_files: int
    source_file_paths: list[str] = field(default_factory=list)
    all_paths: list[str] = field(default_factory=list)
    empty_files: list[str] = field(default_factory=list)
    dependencies: list[str] = field(default_factory=list)
    has_readme: bool = False
    readme_length: int = 0
    has_setup_instructions: bool = False
    has_error_handling: bool = False
    has_tests: bool = False
    non_trivial_code_lines: int = 0
    boilerplate_only: bool = False
    placeholder_heavy: bool = False
    detected_signals: dict[str, list[str]] = field(default_factory=dict)
    topic_keyword_hits: list[str] = field(default_factory=list)


def _strip_comments_and_blank(text: str) -> list[str]:
    lines = []
    for raw in text.splitlines():
        s = raw.strip()
        if not s or s.startswith(("#", "//", "/*", "*", "<!--")):
            continue
        lines.append(s)
    return lines


def _extract_dependencies(files: dict[str, str]) -> list[str]:
    deps: set[str] = set()
    for path, content in files.items():
        base = path.lower().rsplit("/", 1)[-1]
        if base == "package.json":
            try:
                pkg = json.loads(content)
                for section in ("dependencies", "devDependencies", "peerDependencies"):
                    sec_dict = pkg.get(section)
                    if isinstance(sec_dict, dict):
                        deps.update(k.lower() for k in sec_dict.keys())
            except ValueError:
                pass
        elif base in {"requirements.txt", "pyproject.toml"}:
            for line in content.splitlines():
                line = line.strip()
                if not line or line.startswith(("#", "[", "//")):
                    continue
                name = re.split(r"[=<>!~;\s\[]", line)[0].strip().strip('"').strip("'").lower()
                if name and len(name) <= 60:
                    deps.add(name)
        elif base == "pom.xml":
            for match in re.findall(r"<artifactId>([^<]+)</artifactId>", content):
                deps.add(match.strip().lower())
    return sorted(deps)


def analyze_repository_snapshot(snapshot: GitHubRepoSnapshot, rubric: dict) -> RepoAnalysisSummary:
    """Perform deterministic static code and structure analysis across snapshot files."""
    all_paths = [entry["path"] for entry in snapshot.tree_entries]
    source_paths = [
        p for p in all_paths
        if os.path.splitext(p.lower())[1] in CODE_EXTENSIONS
        or p.lower().rsplit("/", 1)[-1] in CONFIG_FILES
    ]
    empty_files = [
        entry["path"]
        for entry in snapshot.tree_entries
        if int(entry.get("size") or 0) == 0
    ]

    dependencies = _extract_dependencies(snapshot.files)

    has_readme = False
    readme_length = 0
    has_setup = False
    has_error_handling = False
    has_tests = any(
        "test" in p.lower() or "spec." in p.lower()
        for p in all_paths
    )

    total_code_lines = 0
    placeholder_hits = 0
    boilerplate_hits = 0
    non_config_source_fetched = 0

    all_corpus_lower_parts: list[str] = [p.lower() for p in all_paths]

    for path, content in snapshot.files.items():
        lower_path = path.lower()
        base = lower_path.rsplit("/", 1)[-1]
        lower_content = content.lower()
        all_corpus_lower_parts.append(lower_content)

        if base.startswith("readme"):
            has_readme = True
            readme_length = max(readme_length, len(content.strip()))
            if any(k in lower_content for k in ["install", "setup", "usage", "run", "npm ", "pip ", "python ", "uvicorn", "docker"]):
                has_setup = True
            continue

        ext = os.path.splitext(lower_path)[1]
        if ext in CODE_EXTENSIONS:
            non_config_source_fetched += 1
            meaningful_lines = _strip_comments_and_blank(content)
            total_code_lines += len(meaningful_lines)

            if len(meaningful_lines) == 0 and path not in empty_files:
                empty_files.append(path)

            if any(pat.lower() in lower_content for pat in ERROR_HANDLING_PATTERNS):
                has_error_handling = True

            placeholder_hits += len(PLACEHOLDER_REGEX.findall(content))
            if any(marker in lower_content for marker in BOILERPLATE_MARKERS):
                boilerplate_hits += 1

    # Detect signals per rubric required feature
    detected_signals: dict[str, list[str]] = {}
    for feat in rubric.get("requiredFeatures", []):
        fid = feat["id"]
        matched_paths: list[str] = []
        for path, content in snapshot.files.items():
            if path.lower().rsplit("/", 1)[-1].startswith("readme"):
                continue
            lc = content.lower()
            if any(sig.lower() in lc for sig in feat.get("signals", [])):
                matched_paths.append(path)
        detected_signals[fid] = matched_paths

    corpus_blob = "\n".join(all_corpus_lower_parts)
    topic_hits = [
        kw for kw in rubric.get("topicKeywords", [])
        if kw in corpus_blob
    ]

    boilerplate_only = boilerplate_hits > 0 and non_config_source_fetched <= 3 and total_code_lines < 90
    placeholder_heavy = (
        total_code_lines < 15
        or (placeholder_hits >= 4 and total_code_lines < placeholder_hits * 5)
    )

    return RepoAnalysisSummary(
        total_files=len(all_paths),
        source_file_paths=source_paths,
        all_paths=all_paths,
        empty_files=empty_files,
        dependencies=dependencies,
        has_readme=has_readme,
        readme_length=readme_length,
        has_setup_instructions=has_setup,
        has_error_handling=has_error_handling,
        has_tests=has_tests,
        non_trivial_code_lines=total_code_lines,
        boilerplate_only=boilerplate_only,
        placeholder_heavy=placeholder_heavy,
        detected_signals=detected_signals,
        topic_keyword_hits=topic_hits,
    )
