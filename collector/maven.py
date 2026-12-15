"""Versions for Maven packages that the SBOM lists without one.

A dependency without <version> takes it from dependencyManagement: the pom's own,
a BOM it imports, or a parent's. Parents are read from the repo first and from
Maven Central otherwise.
"""

import posixpath
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from typing import Callable

from collector import registry
from collector.fill import add_version, apply_versions
from collector.http import Client
from collector.model import Use
from collector.purl import package_id

MAX_DEPTH = 10
CENTRAL = "https://repo1.maven.org/maven2"
_PROPERTY = re.compile(r"\$\{([^}]+)\}")

Coords = tuple[str, str, str]


@dataclass
class Pom:
    group: str | None
    artifact: str | None
    version: str | None
    parent: Coords | None = None
    relative_path: str | None = None
    properties: dict[str, str] = field(default_factory=dict)
    managed: dict[str, str] = field(default_factory=dict)  # "group:artifact" -> raw version
    imports: list[Coords] = field(default_factory=list)  # raw BOM coordinates
    dependencies: list[tuple[str, str | None]] = field(default_factory=list)  # ("group:artifact", raw version)


FetchPom = Callable[[str, str, str], Pom | None]


def _text(el: ET.Element | None, tag: str) -> str | None:
    child = el.find(tag) if el is not None else None
    value = child.text.strip() if child is not None and child.text else ""
    return value or None


def parse_pom(text: str) -> Pom:
    root = ET.fromstring(text.lstrip("﻿"))
    for el in root.iter():
        if isinstance(el.tag, str):
            el.tag = el.tag.rsplit("}", 1)[-1]

    parent_el = root.find("parent")
    parent = None
    relative_path = None
    if parent_el is not None:
        coords = (_text(parent_el, "groupId"), _text(parent_el, "artifactId"), _text(parent_el, "version"))
        if all(coords):
            parent = coords
        rel_el = parent_el.find("relativePath")
        if rel_el is not None:  # empty <relativePath/> = "" = don't look in the repo by path
            relative_path = (rel_el.text or "").strip()

    properties: dict[str, str] = {}
    props_el = root.find("properties")
    if props_el is not None:
        for el in props_el:
            if isinstance(el.tag, str):
                properties[el.tag] = (el.text or "").strip()

    managed: dict[str, str] = {}
    imports: list[Coords] = []
    for dep in root.findall("dependencyManagement/dependencies/dependency"):
        group, artifact, version = _text(dep, "groupId"), _text(dep, "artifactId"), _text(dep, "version")
        if not (group and artifact and version):
            continue
        if _text(dep, "scope") == "import" and (_text(dep, "type") or "jar") == "pom":
            imports.append((group, artifact, version))
        else:
            managed.setdefault(f"{group}:{artifact}", version)

    dependencies: list[tuple[str, str | None]] = []
    for dep in root.findall("dependencies/dependency"):
        group, artifact = _text(dep, "groupId"), _text(dep, "artifactId")
        if group and artifact:
            dependencies.append((f"{group}:{artifact}", _text(dep, "version")))

    return Pom(
        group=_text(root, "groupId") or (parent[0] if parent else None),
        artifact=_text(root, "artifactId"),
        version=_text(root, "version") or (parent[2] if parent else None),
        parent=parent,
        relative_path=relative_path,
        properties=properties,
        managed=managed,
        imports=imports,
        dependencies=dependencies,
    )


def _key(pom: Pom) -> Coords:
    return (pom.group or "", pom.artifact or "", pom.version or "")


def _interpolate(value: str, props: dict[str, str]) -> str | None:
    """Expand ${...}; None when something stays unresolved."""
    for _ in range(MAX_DEPTH):
        expanded = _PROPERTY.sub(lambda m: props.get(m.group(1), m.group(0)), value)
        if expanded == value:
            break
        value = expanded
    return None if "${" in value else value


class _Resolver:
    """Shared across all poms of one fill call: fetched POMs and resolved BOMs are memoised.
    `local` is the repo's poms by (group, artifact); a top-level resolve may pass its own."""

    def __init__(self, fetch_pom: FetchPom, local: dict[tuple[str, str], Pom]):
        self._fetch = fetch_pom
        self._local = local
        self._fetched: dict[Coords, Pom | None] = {}
        self._boms: dict[Coords, dict[str, str]] = {}

    def lookup(self, group: str, artifact: str, version: str, local: dict[tuple[str, str], Pom] | None = None) -> Pom | None:
        local = self._local if local is None else local
        if (group, artifact) in local:
            return local[(group, artifact)]
        if "${" in group + artifact + version:
            return None
        coords = (group, artifact, version)
        if coords not in self._fetched:
            self._fetched[coords] = self._fetch(group, artifact, version)
        return self._fetched[coords]

    def _bom_managed(self, bom: Pom, imports: frozenset, depth: int) -> dict[str, str]:
        key = _key(bom)
        if key not in self._boms:
            # BOMs resolve against the repo-wide map, not the importer's relativePath view,
            # so the result depends only on the BOM's coordinates and can be shared.
            managed, _ = self.resolve(bom, None, imports | {key}, depth)
            self._boms[key] = managed
        return self._boms[key]

    def resolve(self, pom: Pom, local: dict[tuple[str, str], Pom] | None = None,
                imports: frozenset = frozenset(), depth: int = 0) -> tuple[dict[str, str], dict[str, str]]:
        """(managed versions, explicit dependency versions), both package id -> version.
        The parent walk has its own visited set; `imports` holds the BOMs being expanded
        on this path, so import loops stop."""
        seen = {_key(pom)}
        chain = [pom]
        current = pom
        while current.parent and len(chain) < MAX_DEPTH:
            parent = self.lookup(*current.parent, local=local)
            if parent is None or _key(parent) in seen:
                break
            seen.add(_key(parent))
            chain.append(parent)
            current = parent

        props: dict[str, str] = {}
        for p in reversed(chain):  # child overrides parent
            props.update(p.properties)
        project = {
            "project.groupId": pom.group,
            "project.artifactId": pom.artifact,
            "project.version": pom.version,
            "project.parent.version": pom.parent[2] if pom.parent else None,
            "project.parent.groupId": pom.parent[0] if pom.parent else None,
        }
        for name, value in project.items():
            if value:
                props[name] = value
                props.setdefault(name.removeprefix("project."), value)
                props["pom." + name.removeprefix("project.")] = value

        def resolved_id(ga: str) -> str | None:
            ga = _interpolate(ga, props)
            return package_id("maven", ga) if ga and ":" in ga else None

        managed: dict[str, str] = {}
        for p in chain:  # own dependencyManagement, then its BOMs, then the parent's
            for ga, raw in p.managed.items():
                pid, version = resolved_id(ga), _interpolate(raw, props)
                if pid and version:
                    managed.setdefault(pid, version)
            for coords in p.imports:
                g, a, v = (_interpolate(c, props) for c in coords)
                if not (g and a and v) or depth + 1 >= MAX_DEPTH:
                    continue
                bom = self.lookup(g, a, v)
                if bom is None or _key(bom) in imports:
                    continue
                for pid, version in self._bom_managed(bom, imports, depth + 1).items():
                    managed.setdefault(pid, version)

        explicit: dict[str, str] = {}
        for p in chain:  # dependencies are inherited from parents too
            for ga, raw in p.dependencies:
                pid = resolved_id(ga)
                if not pid:
                    continue
                version = _interpolate(raw, props) if raw else managed.get(pid)
                explicit.setdefault(pid, version or "")  # "" = declared, version unknown
        return managed, explicit


def resolve_versions(pom: Pom, fetch_pom: FetchPom, local: dict[tuple[str, str], Pom]) -> dict[str, str]:
    """Package id -> version for every managed or declared dependency the pom can resolve."""
    managed, declared = _Resolver(fetch_pom, local).resolve(pom)
    versions = dict(managed)
    versions.update({pid: v for pid, v in declared.items() if v})
    return versions


def _local_for(path: str, pom: Pom, poms: dict[str, Pom], base: dict[tuple[str, str], Pom]) -> dict[tuple[str, str], Pom]:
    """Repo poms by (group, artifact); the parent named by relativePath wins."""
    local = dict(base)
    if pom.parent and pom.relative_path != "":  # <relativePath/>: no lookup by path
        rel = pom.relative_path if pom.relative_path is not None else "../pom.xml"
        target = posixpath.normpath(posixpath.join(posixpath.dirname(path), rel))
        if not target.endswith(".xml"):
            target = posixpath.join(target, "pom.xml")
        parent = poms.get(target)
        if parent is not None and (parent.group, parent.artifact) == pom.parent[:2]:
            local[pom.parent[:2]] = parent
    local.pop((pom.group, pom.artifact), None)  # never its own parent
    return local


def fill(repo_id: str, uses: list[Use], files: dict[str, str], fetch_pom: FetchPom) -> list[Use]:
    """`files` maps path -> text for every pom.xml in the repo."""
    poms: dict[str, Pom] = {}
    for path in sorted(files):
        try:
            poms[path.replace("\\", "/")] = parse_pom(files[path])
        except ET.ParseError:
            continue
    base: dict[tuple[str, str], Pom] = {}
    for pom in poms.values():
        if pom.group and pom.artifact:
            base.setdefault((pom.group, pom.artifact), pom)

    wanted = {u.package for u in uses if u.version is None}
    found: dict[str, list[str]] = {}
    if wanted:
        resolver = _Resolver(fetch_pom, base)  # one per fill: fetches and BOMs are shared
        for path, pom in poms.items():
            _, declared = resolver.resolve(pom, _local_for(path, pom, poms, base))
            for pid, version in declared.items():
                if version and pid in wanted:
                    add_version(found, pid, version)
    return apply_versions(uses, found, "maven")


def central_fetcher(client: Client) -> FetchPom:
    def fetch(group: str, artifact: str, version: str) -> Pom | None:
        url = f"{CENTRAL}/{group.replace('.', '/')}/{artifact}/{version}/{artifact}-{version}.pom"
        try:
            body = client.get_text(url)
        except registry.FETCH_ERRORS as e:
            registry.failed(f"{group}:{artifact}", version, e)
            return None
        if not body:
            return None
        try:
            return parse_pom(body)
        except ET.ParseError:
            return None

    return fetch
