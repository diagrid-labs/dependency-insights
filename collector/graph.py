"""Combine SBOMs, build files and registry links into the graph.json document."""

import sys
import threading
from collections import Counter
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import PurePosixPath

from . import config, depsdev, dotnet, github, latest, maven, produces, purl, registry
from .http import Client
from .model import Link, Package, Repo, Use
from .sbom import parse_sbom

DOTNET_FILES = ("directory.packages.props", "directory.build.props")
CATEGORIES = ("diagrid", "dapr", "external")
STATUSES = ("ok", "no-graph", "error")


def _file_name(path: str) -> str:
    return PurePosixPath(path.replace("\\", "/")).name.lower()


def _is_dotnet_file(path: str) -> bool:
    name = _file_name(path)
    return name in DOTNET_FILES or name.endswith(".csproj")


def _is_pom(path: str) -> bool:
    return _file_name(path) == "pom.xml"


def _read(client: Client, repo_id: str, paths: list[str], ref: str) -> dict[str, str]:
    files: dict[str, str] = {}
    for path in paths:
        text = github.get_file(client, repo_id, path, ref)
        if text is not None:
            files[path] = text
    return files


def _collect_repo(client: Client, repo: Repo, fetch_pom) -> tuple[str, list[Package], list[Use], list[Link], set[str]]:
    """Status, data and published packages for one repo. Exceptions propagate to the caller."""
    doc = github.fetch_sbom(client, repo.id)
    if doc is None:
        return "no-graph", [], [], [], set()
    packages, uses, links = parse_sbom(doc, repo.id)
    produced: set[str] = set()
    ref = repo.sha or repo.ref
    if ref:
        paths = github.list_files(client, repo.id, ref)
        dotnet_paths = [p for p in paths if _is_dotnet_file(p)]
        pom_paths = [p for p in paths if _is_pom(p)]
        manifest_paths = [p for p in paths if produces.is_manifest(p)]
        # One read per file: poms and project files serve both the version fill and the manifest scan.
        wanted = sorted({*dotnet_paths, *pom_paths, *manifest_paths})
        files = _read(client, repo.id, wanted, ref) if wanted else {}


        def subset(chosen: list[str]) -> dict[str, str]:
            return {p: files[p] for p in chosen if p in files}

        if dotnet_paths:
            uses = dotnet.fill(repo.id, uses, subset(dotnet_paths))
        if pom_paths:
            uses = maven.fill(repo.id, uses, subset(pom_paths), fetch_pom)
        produced = produces.produced_ids(subset(manifest_paths))
    return "ok", packages, uses, links, produced


def dedupe_uses(uses: Iterable[Use]) -> list[Use]:
    """One row per (repo, package, version), or per range when the version is unknown.

    A direct row wins over a transitive one.
    """
    kept: dict[tuple[str, str, str | None, str | None], Use] = {}
    for use in uses:
        key = (use.repo, use.package, use.version, use.version_spec if use.version is None else None)
        current = kept.get(key)
        if current is None or (use.direct and not current.direct):
            kept[key] = use
    return list(kept.values())


def _package_from_id(package_id: str) -> Package:
    """A Package for an id with no SBOM entry: the registry's display name if known, else the id's name."""
    ecosystem, _, name = package_id.removeprefix("pkg:").partition("/")
    name = registry.display_name(package_id) or name
    category = purl.classify(ecosystem, name)
    return Package(package_id, ecosystem, name, category, purl.family_of(ecosystem, name, category))


def _release_json(release) -> dict | None:
    return None if release is None else {"version": release.version, "publishedAt": release.published_at}


def _latest_json(found) -> dict:
    return {"stable": _release_json(found.stable), "prerelease": _release_json(found.prerelease)}


def collect(client: Client, orgs: Iterable[str], only_repo: str | None = None) -> dict:
    orgs = list(orgs)
    repos: list[Repo] = []
    for org in orgs:
        repos.extend(github.list_repos(client, org))
    if only_repo:
        repos = [r for r in repos if r.id.lower() == only_repo.lower()]
    repos.sort(key=lambda r: r.id)

    registry.reset()  # before the repos: Maven Central lookups happen per repo
    fetch_pom = maven.central_fetcher(client)
    lock = threading.Lock()
    done = [0]

    def run(repo: Repo):
        try:
            result = _collect_repo(client, repo, fetch_pom)
        except Exception as e:  # one repo never stops the run
            print(f"error: {repo.id}: {type(e).__name__}: {e}", file=sys.stderr)
            result = ("error", [], [], [], set())
        with lock:
            done[0] += 1
            print(f"[{done[0]}/{len(repos)}] {repo.id} {result[0]}", file=sys.stderr)
        return result

    with ThreadPoolExecutor(config.CONCURRENCY) as pool:
        results = list(pool.map(run, repos))

    packages: dict[str, Package] = {}
    all_uses: list[Use] = []
    all_links: dict[Link, None] = {}
    out_repos: list[Repo] = []
    for repo, (status, pkgs, uses, links, produced) in zip(repos, results):  # repo order: deterministic
        out_repos.append(replace(repo, status=status, produces=tuple(sorted(produced))))
        for p in pkgs:
            packages.setdefault(p.id, p)
        all_uses.extend(uses)
        all_links.update(dict.fromkeys(links))

    all_uses = dedupe_uses(all_uses)
    extra_uses, extra_links = depsdev.expand(client, all_uses, list(all_links))
    all_uses = dedupe_uses(all_uses + extra_uses)
    all_links.update(dict.fromkeys(extra_links))

    referenced = {u.package for u in all_uses}
    for link in all_links:
        referenced.update((link.from_pkg, link.to_pkg))
    for package_id in referenced:
        if package_id not in packages:
            packages[package_id] = _package_from_id(package_id)

    # The newest published version of every package we care about. Mutable data, so never cached.
    latest_by_id = latest.fetch_all(client, [p for p in packages.values() if p.category in ("diagrid", "dapr")])

    return {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "orgs": orgs,
        "repos": [
            {"id": r.id, "org": r.org, "url": r.url, "language": r.language, "ref": r.ref, "sha": r.sha,
             "status": r.status, **({"produces": list(r.produces)} if r.produces else {})}
            for r in out_repos
        ],
        "packages": [
            {"id": p.id, "ecosystem": p.ecosystem, "name": p.name, "category": p.category,
             "family": p.family,
             **({"latest": _latest_json(latest_by_id[p.id])} if p.id in latest_by_id else {})}
            for p in sorted(packages.values(), key=lambda p: p.id)
        ],
        "uses": [
            {"repo": u.repo, "package": u.package, "version": u.version, "versionSpec": u.version_spec,
             "direct": u.direct, "source": u.source}
            for u in sorted(all_uses, key=lambda u: (u.repo, u.package, u.version or "", u.version is None,
                                            u.version_spec or ""))
        ],
        "links": [
            {"repo": k.repo, "from": k.from_pkg, "fromVersion": k.from_version, "to": k.to_pkg,
             "toVersion": k.to_version, "source": k.source}
            for k in sorted(all_links, key=lambda k: (
                k.repo or "", k.from_pkg, k.to_pkg, k.from_version or "", k.to_version or "", k.source))
        ],
    }


def summary(doc: dict, failed_lookups: int = 0) -> str:
    status = Counter(r["status"] for r in doc["repos"])
    category_of = {p["id"]: p["category"] for p in doc["packages"]}
    pkg_cats = Counter(p["category"] for p in doc["packages"])
    use_cats = Counter(category_of.get(u["package"], "external") for u in doc["uses"])
    use_ecos = Counter(u["package"].removeprefix("pkg:").partition("/")[0] for u in doc["uses"])
    repos_by_cat = {c: {u["repo"] for u in doc["uses"] if category_of.get(u["package"]) == c}
                    for c in ("diagrid", "dapr")}
    family_of = {p["id"]: p.get("family") for p in doc["packages"]}
    family_repos: dict[str, set[str]] = {}
    for u in doc["uses"]:
        family = family_of.get(u["package"])
        if family:
            family_repos.setdefault(family, set()).add(u["repo"])
    by_family = sorted(family_repos.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    unknown = sum(1 for u in doc["uses"] if u["version"] is None and u["versionSpec"] is None)
    ranges = sum(1 for u in doc["uses"] if u["version"] is None and u["versionSpec"] is not None)
    with_deps = {u["repo"] for u in doc["uses"]}
    ours = [p for p in doc["packages"] if p["category"] in ("diagrid", "dapr")]
    with_latest = sum(1 for p in ours if p.get("latest"))
    lines = [
        f"repos: {len(doc['repos'])} (" + ", ".join(f"{s} {status[s]}" for s in STATUSES) + ")",
        f"repos with dependencies: {len(with_deps)}",
        f"repos using a Diagrid package: {len(repos_by_cat['diagrid'])}",
        f"repos using a Dapr package: {len(repos_by_cat['dapr'])}",
        f"unique packages: {len(doc['packages'])} (" + ", ".join(f"{c} {pkg_cats[c]}" for c in CATEGORIES) + ")",
        f"package uses: {len(doc['uses'])}",
        "package uses by category: " + ", ".join(f"{c} {use_cats[c]}" for c in CATEGORIES),
        "package uses by ecosystem: " + ", ".join(f"{e} {n}" for e, n in sorted(use_ecos.items())),
        "repos per family: " + ", ".join(f"{f} {len(r)}" for f, r in by_family),
        f"packages with a latest version: {with_latest} of {len(ours)}",
        f"links: {len(doc['links'])}",
        f"unknown versions: {unknown}",
        f"range-only versions: {ranges}",
        f"failed registry lookups: {failed_lookups}",
    ]
    return "\n".join(lines)
