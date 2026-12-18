"""The newest published version of a package, from deps.dev.

One endpoint answers for all six ecosystems in the graph, so there is one response shape
and one failure mode instead of six registry APIs.

The stable version is deps.dev's own `isDefault`, never the newest `publishedAt`: Maven
Central took io.dapr:dapr-sdk 1.19.3, 1.17.7 and 1.18.3 on the same day, so by date the
latest would be a backport to an old branch. The pre-release version is the highest by
our own comparator, clamped so it can never rank below the stable one — at worst a
comparator mistake falls back to the answer deps.dev gave.

A package's version list is mutable, so these lookups are never cached.
"""

from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

from . import config, registry, versions
from .model import Latest, Package, Release

URL = "https://api.deps.dev/v3/systems/{system}/packages/{name}"
SYSTEMS = {"nuget": "NUGET", "pypi": "PYPI", "maven": "MAVEN", "golang": "GO", "npm": "NPM", "cargo": "CARGO"}


def pick(entries: list[dict]) -> Latest | None:
    """The stable and pre-release latest from deps.dev version entries, or None when it knows none."""
    candidates: list[tuple[Release, bool]] = []  # (release, is the registry default)
    for entry in entries:
        version = (entry.get("versionKey") or {}).get("version")
        if not version or versions.is_pseudo_version(version):
            continue  # a Go pseudo-version is a commit, not a release
        candidates.append((Release(version, entry.get("publishedAt")), bool(entry.get("isDefault"))))
    if not candidates:
        return None

    default = next((release for release, is_default in candidates if is_default), None)
    stable = default if default is not None and not versions.is_prerelease(default.version) else None
    newest = max((release for release, _ in candidates), key=lambda r: versions.version_key(r.version))
    if stable is not None and versions.compare(newest.version, stable.version) < 0:
        newest = stable
    return Latest(stable, newest)


def fetch(client, ecosystem: str, name: str) -> Latest | None:
    """The latest versions of one package, or None when deps.dev cannot answer."""
    system = SYSTEMS.get(ecosystem)
    if system is None:
        return None
    url = URL.format(system=system, name=quote(name, safe=""))
    try:
        data = client.get_json(url, cache=False)
    except registry.FETCH_ERRORS as e:
        registry.failed(name, "latest", e)
        return None
    if not isinstance(data, dict):
        return None
    return pick(data.get("versions") or [])


def fetch_all(client, packages: Iterable[Package]) -> dict[str, Latest]:
    """Latest versions by package id, leaving out every package deps.dev could not answer for."""
    wanted = [p for p in packages if p.ecosystem in SYSTEMS]
    out: dict[str, Latest] = {}
    with ThreadPoolExecutor(config.CONCURRENCY) as pool:
        for package, latest in zip(wanted, pool.map(lambda p: fetch(client, p.ecosystem, p.name), wanted)):
            if latest is not None:
                out[package.id] = latest
    return out
