"""GitHub REST calls used by the collector."""

import re
import sys
from urllib.parse import quote

import httpx

from collector.http import Client, HttpError
from collector.model import Repo

API = "https://api.github.com"
RAW = "application/vnd.github.raw"
SHA = re.compile(r"[0-9a-f]{40}")


def _cacheable(ref: str) -> bool:
    """Only a commit SHA pins the content; a branch name can move, so it is always fetched live."""
    return SHA.fullmatch(ref) is not None


def _next_link(response: httpx.Response) -> str | None:
    link = response.links.get("next")
    return link["url"] if link else None


def list_repos(client: Client, org: str) -> list[Repo]:
    repos: list[Repo] = []
    url: str | None = f"{API}/orgs/{org}/repos?type=public&per_page=100"
    while url:
        response = client.get_response(url)
        for r in response.json():
            if r.get("archived") or r.get("fork") or r.get("private"):
                continue
            repo_id = r["full_name"]
            ref = r.get("default_branch")
            commit = None
            if ref:
                try:
                    commit = client.get_json(f"{API}/repos/{repo_id}/commits/{quote(ref, safe='')}", cache=False)
                except HttpError:
                    pass  # e.g. 409 for an empty repo: keep it with sha=None
            repos.append(Repo(
                id=repo_id,
                org=org,
                name=r["name"],
                url=r["html_url"],
                language=r.get("language"),
                ref=ref,
                sha=commit["sha"] if isinstance(commit, dict) else None,
                status="ok",
            ))
        url = _next_link(response)
    return repos


def fetch_sbom(client: Client, repo_id: str) -> dict | None:
    """The SBOM document (the value under the response's "sbom" key), or None. Always fetched live."""
    data = client.get_json(f"{API}/repos/{repo_id}/dependency-graph/sbom", cache=False)
    return data["sbom"] if isinstance(data, dict) and "sbom" in data else None


def list_files(client: Client, repo_id: str, ref: str) -> list[str]:
    data = client.get_json(f"{API}/repos/{repo_id}/git/trees/{quote(ref, safe='')}?recursive=1",
                           cache=_cacheable(ref))
    if not isinstance(data, dict):
        return []
    if data.get("truncated"):
        print(f"warning: file tree for {repo_id} is truncated; some files are missing", file=sys.stderr)
    return [e["path"] for e in data.get("tree", []) if e.get("type") == "blob"]


def get_file(client: Client, repo_id: str, path: str, ref: str) -> str | None:
    quoted = "/".join(quote(seg, safe="") for seg in path.split("/"))
    return client.get_text(f"{API}/repos/{repo_id}/contents/{quoted}?ref={quote(ref, safe='')}", accept=RAW,
                           cache=_cacheable(ref))
