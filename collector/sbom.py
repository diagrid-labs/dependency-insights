"""Turn a GitHub SPDX SBOM document into packages, uses and links."""

from . import purl as purl_mod
from .model import Link, Package, Use

SOURCE = "sbom"
_GITHUB_PREFIX = "pkg:github/"


def _purl_of(package: dict) -> str | None:
    for ref in package.get("externalRefs", ()):
        if ref.get("referenceType") == "purl" and ref.get("referenceLocator"):
            return ref["referenceLocator"]
    return None


def _version_of(raw_purl_version: str | None, version_info: str | None):
    raw = raw_purl_version
    if not raw and version_info and version_info != "NOASSERTION":
        raw = version_info
    return purl_mod.exact_version(raw)


def parse_sbom(doc: dict, repo_id: str) -> tuple[list[Package], list[Use], list[Link]]:
    """Parse the inner SPDX document (the `sbom` object of the API response)."""
    roots: set[str] = set()
    # SPDXID -> (package id, version, version_spec)
    elements: dict[str, tuple[str, str | None, str | None]] = {}
    packages: dict[str, Package] = {}

    for entry in doc.get("packages", ()):
        raw_purl = _purl_of(entry)
        if not raw_purl:
            continue
        if raw_purl.startswith(_GITHUB_PREFIX):
            roots.add(entry["SPDXID"])
            continue
        ecosystem, name, raw_version = purl_mod.parse(raw_purl)
        pid = purl_mod.package_id(ecosystem, name)
        version, spec = _version_of(raw_version, entry.get("versionInfo"))
        elements[entry["SPDXID"]] = (pid, version, spec)
        if pid not in packages:
            category = purl_mod.classify(ecosystem, name)
            packages[pid] = Package(pid, ecosystem, name, category, purl_mod.family_of(ecosystem, name, category))

    direct_ids: set[str] = set()
    links: dict[Link, None] = {}
    for rel in doc.get("relationships", ()):
        if rel.get("relationshipType") != "DEPENDS_ON":
            continue
        src, dst = rel.get("spdxElementId"), rel.get("relatedSpdxElement")
        if dst not in elements:
            continue
        if src in roots:
            direct_ids.add(dst)
        elif src in elements:
            f_pkg, f_ver, _ = elements[src]
            t_pkg, t_ver, _ = elements[dst]
            links[Link(repo_id, f_pkg, f_ver, t_pkg, t_ver, SOURCE)] = None

    uses: dict[Use, None] = {}
    for spdx_id, (pid, version, spec) in elements.items():
        uses[Use(repo_id, pid, version, spec, spdx_id in direct_ids, SOURCE)] = None

    return list(packages.values()), list(uses), list(links)
