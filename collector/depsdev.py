"""Package-to-package links the SBOM lacks (NuGet, Maven, Cargo have no lock files).

Maven and Cargo come from deps.dev. deps.dev has no dependency data for NuGet, so
NuGet comes from each package's nuspec (see nuget.py).
"""

from collections import defaultdict, deque
from urllib.parse import quote

from . import nuget, purl, registry
from .model import Link, Use

URL = "https://api.deps.dev/v3/systems/{system}/packages/{name}/versions/{version}:dependencies"
SYSTEMS = {"maven": "MAVEN", "cargo": "CARGO"}
SOURCE = "deps.dev"
MAX_DEPTH = 10


def dependencies(client, ecosystem: str, name: str, version: str) -> list[Link] | None:
    """Links for the whole resolved graph of one version, or None when deps.dev doesn't know it."""
    url = URL.format(system=SYSTEMS[ecosystem], name=quote(name, safe=""), version=quote(version, safe=""))
    try:
        data = client.get_json(url)
    except registry.FETCH_ERRORS as e:
        registry.failed(name, version, e)
        return None
    if not isinstance(data, dict):
        return None
    nodes = data.get("nodes") or []
    links: dict[Link, None] = {}
    for edge in data.get("edges") or []:
        try:
            src, dst = nodes[edge["fromNode"]]["versionKey"], nodes[edge["toNode"]]["versionKey"]
        except (KeyError, IndexError, TypeError):
            continue
        from_pkg, to_pkg = purl.package_id(ecosystem, src["name"]), purl.package_id(ecosystem, dst["name"])
        registry.record_name(from_pkg, src["name"])
        registry.record_name(to_pkg, dst["name"])
        if from_pkg == to_pkg:
            continue
        links[Link(None, from_pkg, src.get("version"), to_pkg, dst.get("version"), SOURCE)] = None
    return list(links)


def _split(package: str) -> tuple[str, str]:
    ecosystem, _, name = package.removeprefix("pkg:").partition("/")
    return ecosystem, name


def expand(client, uses: list[Use], links: list[Link]) -> tuple[list[Use], list[Link]]:
    """Look up links for NuGet, Maven and Cargo uses whose package has no SBOM links.

    Returns only the extra uses (indirect, one per repo using the parent version) and links.
    """
    has_links = {link.from_pkg for link in links}
    wanted: dict[tuple[str, str], set[str]] = defaultdict(set)
    for use in uses:
        ecosystem, _ = _split(use.package)
        if (ecosystem in SYSTEMS or ecosystem == "nuget") and use.version and use.package not in has_links:
            wanted[(use.package, use.version)].add(use.repo)

    existing = {(u.repo, u.package, u.version) for u in uses}
    new_links: dict[Link, None] = {}
    new_uses: dict[Use, None] = {}

    def add_uses(repos: set[str], package: str, version: str | None, source: str) -> None:
        for repo in sorted(repos):
            if (repo, package, version) in existing:
                continue
            new_uses[Use(repo, package, version, None, False, source)] = None

    for (package, version), repos in wanted.items():
        ecosystem, name = _split(package)
        if ecosystem == "nuget":
            _walk_nuget(client, name, version, repos, new_links, add_uses)
            continue
        found = dependencies(client, ecosystem, name, version)
        for link in found or []:
            new_links[link] = None
            if link.to_pkg != package:
                add_uses(repos, link.to_pkg, link.to_version, SOURCE)
    return list(new_uses), list(new_links)


def _walk_nuget(client, name, version, repos, new_links, add_uses) -> None:
    seen = {(purl.package_id("nuget", name), version)}
    queue = deque([(name, version, 0)])
    while queue:
        pkg, ver, depth = queue.popleft()
        found = nuget.dependencies(client, pkg, ver)
        for link in found or []:
            new_links[link] = None
            add_uses(repos, link.to_pkg, link.to_version, nuget.SOURCE)
            key = (link.to_pkg, link.to_version)
            if link.to_version and key not in seen and depth + 1 < MAX_DEPTH:
                seen.add(key)
                queue.append((_split(link.to_pkg)[1], link.to_version, depth + 1))
