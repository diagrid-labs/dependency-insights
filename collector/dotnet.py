"""Versions for .NET packages that the SBOM lists without one.

Central package management keeps versions in Directory.Packages.props (or
Directory.Build.props) instead of the project files, and project SDKs such as
Aspire.AppHost.Sdk are named in the csproj's Sdk attribute or <Sdk> element.
"""

import re
import xml.etree.ElementTree as ET
from pathlib import PurePosixPath

from collector.fill import add_version, apply_versions
from collector.model import Use
from collector.purl import package_id

_PROPERTY = re.compile(r"\$\(([A-Za-z0-9_.-]+)\)")
PROPS_FILES = ("directory.packages.props", "directory.build.props")


def _root(text: str) -> ET.Element | None:
    try:
        root = ET.fromstring(text.lstrip("﻿"))
    except ET.ParseError:
        return None
    for el in root.iter():
        if isinstance(el.tag, str):
            el.tag = el.tag.rsplit("}", 1)[-1]
    return root


def _properties(root: ET.Element) -> dict[str, str]:
    props: dict[str, str] = {}
    for group in root.iter("PropertyGroup"):
        for el in group:
            if el.text and el.text.strip():
                props[el.tag] = el.text.strip()
    return props


def _expand(value: str, props: dict[str, str]) -> str | None:
    for _ in range(10):
        expanded = _PROPERTY.sub(lambda m: props.get(m.group(1), m.group(0)), value)
        if expanded == value:
            break
        value = expanded
    return None if _PROPERTY.search(value) else value


def parse_properties(text: str) -> dict[str, str]:
    """PropertyGroup values of an MSBuild file; {} for bad XML."""
    root = _root(text)
    return _properties(root) if root is not None else {}


def parse_central_versions(text: str, repo_props: dict[str, str] | None = None) -> dict[str, str]:
    """Package id -> version from <PackageVersion Include=... Version=...> items.
    $(Prop) resolves from this file first, then from `repo_props`."""
    root = _root(text)
    if root is None:
        return {}
    props = {**(repo_props or {}), **_properties(root)}
    versions: dict[str, str] = {}
    for item in root.iter("PackageVersion"):
        name = item.get("Include") or item.get("Update")
        raw = item.get("Version")
        if raw is None:
            child = item.find("Version")
            raw = child.text if child is not None else None
        if not name or not raw:
            continue
        version = _expand(raw.strip(), props)
        if version:
            versions[package_id("nuget", name.strip())] = version
    return versions


def parse_project_sdks(text: str) -> list[tuple[str, str]]:
    """(name, version) for each project SDK that carries a version."""
    root = _root(text)
    if root is None:
        return []
    sdks: list[tuple[str, str]] = []
    for entry in (root.get("Sdk") or "").split(";"):
        name, _, version = entry.strip().partition("/")
        if name and version:
            sdks.append((name.strip(), version.strip()))
    for el in root.iter("Sdk"):
        name, version = el.get("Name"), el.get("Version")
        if name and version:
            sdks.append((name.strip(), version.strip()))
    return list(dict.fromkeys(sdks))


def fill(repo_id: str, uses: list[Use], files: dict[str, str]) -> list[Use]:
    """`files` maps path -> text for Directory.Packages.props, Directory.Build.props and *.csproj."""
    found: dict[str, list[str]] = {}
    sdk_rows: list[Use] = []
    names = {path: PurePosixPath(path.replace("\\", "/")).name.lower() for path in files}
    repo_props: dict[str, str] = {}  # every props file's PropertyGroups, first file in path order wins
    for path in sorted(files):
        if names[path] in PROPS_FILES:
            for prop, value in parse_properties(files[path]).items():
                repo_props.setdefault(prop, value)
    for path in sorted(files):
        name = names[path]
        if name in PROPS_FILES:
            for package, version in parse_central_versions(files[path], repo_props).items():
                add_version(found, package, version)
        elif name.endswith(".csproj"):
            for sdk, version in parse_project_sdks(files[path]):
                row = Use(repo_id, package_id("nuget", sdk), version, None, True, "project-sdk")
                if row not in sdk_rows:
                    sdk_rows.append(row)
    out = apply_versions(uses, found, "cpm")
    return out + [row for row in sdk_rows if row not in out]
