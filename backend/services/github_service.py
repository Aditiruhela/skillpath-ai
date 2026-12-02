"""
GitHub repository URL validation, metadata/commit SHA fetching,
and prioritized source file inspection via the GitHub REST API.
"""

import base64
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Optional
from urllib.parse import urlparse

import httpx

logger = logging.getLogger("skillpath.github")

OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$")
REPO_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")

IGNORED_DIRS = (
    "node_modules/",
    ".git/",
    "venv/",
    ".venv/",
    "__pycache__/",
    "dist/",
    "build/",
    ".next/",
    "target/",
    ".idea/",
    ".vscode/",
)

SKIPPED_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf",
    ".zip", ".tar", ".gz", ".exe", ".dll", ".so", ".dylib", ".woff",
    ".woff2", ".ttf", ".eot", ".mp4", ".mp3", ".pyc", ".class", ".jar",
    ".lock", ".bin",
}

LOCKFILE_NAMES = {
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "poetry.lock",
    "Pipfile.lock",
    "Cargo.lock",
}

PRIORITY_FILENAMES = {
    "readme.md", "readme", "package.json", "requirements.txt", "pyproject.toml",
    "setup.py", "pipfile", "pom.xml", "build.gradle", "build.gradle.kts",
    "go.mod", "cargo.toml", "dockerfile", "docker-compose.yml", "docker-compose.yaml",
    ".env.example", "main.py", "app.py", "server.py", "server.js", "index.js",
    "app.js", "index.html", "app.jsx", "app.tsx", "main.tsx", "main.jsx",
}

MAX_FILES_TO_FETCH = 26
MAX_FILE_BYTES = 45_000


class GitHubValidationError(Exception):
    """Raised when the submitted URL is invalid or unsupported."""


class GitHubRepositoryIssue(Exception):
    """Raised when a GitHub repo is missing, private, or empty (user-fixable)."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


class GitHubInfrastructureError(Exception):
    """Raised on temporary GitHub API failures, rate limits, timeouts, or bad payloads."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass
class ParsedGitHubUrl:
    owner: str
    repo: str
    canonical_url: str


@dataclass
class GitHubRepoSnapshot:
    owner: str
    repo: str
    canonical_url: str
    default_branch: str
    commit_sha: str
    language: Optional[str]
    size_kb: int
    tree_entries: list[dict[str, Any]] = field(default_factory=list)
    files: dict[str, str] = field(default_factory=dict)
    truncated_tree: bool = False


def parse_and_validate_github_url(raw_url: str) -> ParsedGitHubUrl:
    """Strictly validate and canonicalize a public GitHub repository URL."""
    if not raw_url or not isinstance(raw_url, str):
        raise GitHubValidationError("Please provide a GitHub repository URL.")

    cleaned = raw_url.strip()
    if any(ch.isspace() for ch in cleaned):
        raise GitHubValidationError("GitHub repository URL cannot contain spaces.")

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"https", "http"}:
        raise GitHubValidationError("Only https://github.com repository URLs are supported.")

    host = (parsed.hostname or "").lower()
    if host not in {"github.com", "www.github.com"}:
        raise GitHubValidationError(
            "Unsupported repository host. Please submit a public https://github.com/owner/repo URL."
        )

    path_parts = [p for p in parsed.path.split("/") if p]
    if len(path_parts) < 2:
        raise GitHubValidationError(
            "Invalid GitHub URL. Use format https://github.com/username/repository."
        )

    owner = path_parts[0]
    repo = path_parts[1]
    if repo.endswith(".git"):
        repo = repo[:-4]

    if repo in {".", ".."} or not OWNER_RE.match(owner) or not REPO_RE.match(repo):
        raise GitHubValidationError(
            "Invalid GitHub owner or repository name in URL."
        )

    canonical_url = f"https://github.com/{owner}/{repo}"
    return ParsedGitHubUrl(owner=owner, repo=repo, canonical_url=canonical_url)


def _github_headers() -> dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "SkillPath-Project-Audit/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = os.getenv("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token.strip()}"
    return headers


def _check_github_response_errors(res: httpx.Response, context: str) -> None:
    if res.status_code == 200:
        return

    remaining = res.headers.get("X-RateLimit-Remaining")
    if res.status_code == 429 or (res.status_code == 403 and remaining == "0"):
        logger.warning("GitHub API rate limit reached while %s (status=%s)", context, res.status_code)
        raise GitHubInfrastructureError(
            "GITHUB_RATE_LIMIT",
            "GitHub API rate limit temporarily reached. Please retry in a few minutes.",
        )

    if res.status_code == 404:
        raise GitHubRepositoryIssue(
            "REPO_NOT_FOUND",
            "Repository not found or is private. Make sure the repository exists and is set to Public.",
        )

    if res.status_code in {401, 403}:
        raise GitHubRepositoryIssue(
            "REPO_INACCESSIBLE",
            "Repository is private or inaccessible. Set your GitHub repository visibility to Public.",
        )

    if res.status_code == 409:
        raise GitHubRepositoryIssue(
            "REPO_EMPTY",
            "The repository is empty (no commits yet). Push your code and resubmit.",
        )

    if res.status_code >= 500:
        raise GitHubInfrastructureError(
            "GITHUB_API_ERROR",
            f"GitHub returned a temporary server error ({res.status_code}) while {context}.",
        )

    raise GitHubInfrastructureError(
        "GITHUB_UNEXPECTED_STATUS",
        f"Unexpected GitHub API status ({res.status_code}) while {context}.",
    )


def _score_file_priority(path: str, size: int, preferred_patterns: list[str]) -> int:
    lower = path.lower()
    basename = lower.rsplit("/", 1)[-1]

    if any(lower.startswith(d) or f"/{d}" in lower for d in IGNORED_DIRS):
        return -1
    if basename in LOCKFILE_NAMES:
        return -1

    _, ext = os.path.splitext(lower)
    if ext in SKIPPED_EXTENSIONS:
        return -1
    if size > MAX_FILE_BYTES * 4:
        return -1

    score = 10
    if basename in PRIORITY_FILENAMES:
        score += 100
    if any(pat.lower().lstrip("./") in lower for pat in preferred_patterns if pat):
        score += 75
    if lower.startswith(("src/", "app/", "backend/", "frontend/", "api/", "routes/", "components/", "services/", "models/", "tests/")):
        score += 45
    if ext in {".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".go", ".rs", ".html", ".css", ".sql", ".ipynb"}:
        score += 30
    if lower.endswith((".yml", ".yaml", ".json", ".toml")):
        score += 20
    if size == 0:
        score -= 5
    return score


async def fetch_repository_snapshot(
    parsed_url: ParsedGitHubUrl,
    preferred_patterns: Optional[list[str]] = None,
) -> GitHubRepoSnapshot:
    """Fetch repository metadata, latest commit SHA, file tree, and key source files."""
    api_base = f"https://api.github.com/repos/{parsed_url.owner}/{parsed_url.repo}"
    headers = _github_headers()
    patterns = preferred_patterns or []

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            repo_res = await client.get(api_base, headers=headers)
            _check_github_response_errors(repo_res, "fetching repository metadata")
            try:
                repo_meta = repo_res.json()
            except ValueError as exc:
                raise GitHubInfrastructureError("MALFORMED_GITHUB_DATA", "Malformed repository metadata from GitHub.") from exc

            if not isinstance(repo_meta, dict) or not repo_meta.get("default_branch"):
                raise GitHubInfrastructureError("MALFORMED_GITHUB_DATA", "Incomplete repository metadata from GitHub.")

            if repo_meta.get("private"):
                raise GitHubRepositoryIssue(
                    "REPO_INACCESSIBLE",
                    "Repository is private. Please make it public to run automated verification.",
                )

            default_branch = repo_meta["default_branch"]
            commit_res = await client.get(f"{api_base}/commits/{default_branch}", headers=headers)
            _check_github_response_errors(commit_res, "fetching latest commit")
            try:
                commit_data = commit_res.json()
            except ValueError as exc:
                raise GitHubInfrastructureError("MALFORMED_GITHUB_DATA", "Malformed commit response from GitHub.") from exc

            commit_sha = commit_data.get("sha")
            if not commit_sha:
                raise GitHubRepositoryIssue(
                    "REPO_EMPTY",
                    "No commits found on the repository default branch.",
                )

            tree_res = await client.get(
                f"{api_base}/git/trees/{commit_sha}",
                params={"recursive": "1"},
                headers=headers,
            )
            _check_github_response_errors(tree_res, "fetching repository tree")
            try:
                tree_data = tree_res.json()
            except ValueError as exc:
                raise GitHubInfrastructureError("MALFORMED_GITHUB_DATA", "Malformed file tree response from GitHub.") from exc

            raw_tree = tree_data.get("tree")
            if not isinstance(raw_tree, list):
                raise GitHubInfrastructureError("MALFORMED_GITHUB_DATA", "Missing repository tree data.")

            blobs = [
                entry for entry in raw_tree
                if entry.get("type") == "blob" and entry.get("path")
            ]
            if not blobs:
                raise GitHubRepositoryIssue(
                    "REPO_EMPTY",
                    "The repository tree contains no files. Push your project files and resubmit.",
                )

            scored = []
            for entry in blobs:
                path = entry["path"]
                size = int(entry.get("size") or 0)
                prio = _score_file_priority(path, size, patterns)
                if prio >= 0:
                    scored.append((prio, path, entry.get("sha")))

            scored.sort(key=lambda item: (-item[0], len(item[1]), item[1]))
            selected = scored[:MAX_FILES_TO_FETCH]

            files: dict[str, str] = {}
            for _, path, blob_sha in selected:
                content_text = await _fetch_file_content(client, api_base, path, commit_sha, blob_sha, headers)
                if content_text is not None:
                    files[path] = content_text[:MAX_FILE_BYTES]

            return GitHubRepoSnapshot(
                owner=parsed_url.owner,
                repo=parsed_url.repo,
                canonical_url=parsed_url.canonical_url,
                default_branch=default_branch,
                commit_sha=commit_sha,
                language=repo_meta.get("language"),
                size_kb=int(repo_meta.get("size") or 0),
                tree_entries=blobs,
                files=files,
                truncated_tree=bool(tree_data.get("truncated")),
            )

    except (GitHubRepositoryIssue, GitHubInfrastructureError):
        raise
    except httpx.TimeoutException as exc:
        logger.warning("GitHub API request timed out for %s/%s", parsed_url.owner, parsed_url.repo)
        raise GitHubInfrastructureError(
            "GITHUB_TIMEOUT",
            "GitHub API request timed out while reading repository contents. Please retry.",
        ) from exc
    except httpx.RequestError as exc:
        logger.warning("GitHub API network error for %s/%s: %s", parsed_url.owner, parsed_url.repo, type(exc).__name__)
        raise GitHubInfrastructureError(
            "GITHUB_NETWORK_ERROR",
            "Network error while contacting GitHub. Please retry shortly.",
        ) from exc


async def _fetch_file_content(
    client: httpx.AsyncClient,
    api_base: str,
    path: str,
    commit_sha: str,
    blob_sha: Optional[str],
    headers: dict[str, str],
) -> Optional[str]:
    """Fetch UTF-8 source text for a single file pinned to commit_sha."""
    if blob_sha:
        res = await client.get(f"{api_base}/git/blobs/{blob_sha}", headers=headers)
    else:
        res = await client.get(f"{api_base}/contents/{path}", params={"ref": commit_sha}, headers=headers)

    if res.status_code == 403 or res.status_code == 429:
        _check_github_response_errors(res, f"reading {path}")
    if res.status_code != 200:
        return None

    try:
        payload = res.json()
    except ValueError:
        return None

    if not isinstance(payload, dict):
        return None

    raw_b64 = payload.get("content")
    if not raw_b64 or payload.get("encoding") != "base64":
        return None

    try:
        decoded = base64.b64decode(raw_b64.encode("ascii"), validate=False)
        if b"\x00" in decoded[:1024]:
            return None  # Binary file guard
        return decoded.decode("utf-8", errors="replace")
    except Exception:
        return None
