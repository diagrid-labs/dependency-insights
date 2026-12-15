"""Package-to-package links from a package's nuspec on nuget.org."""

import re
import xml.etree.ElementTree as ET
from urllib.parse import quote

from . import purl, registry
from .model import Link

NUSPEC_URL = "https://api.nuget.org/v3-flatcontainer/{id}/{version}/{id}.nuspec"
SOURCE = "nuget.org"


def lower_bound(spec: str | None) -> str | None:
    """The version NuGet picks for a range: its inclusive lower bound, else None."""
    if not spec:
        return None
    spec = spec.strip()
    if not spec or "*" in spec:  # floating versions have no fixed lower bound
        return None
    if spec[0] not in "[(":
        return spec.split(",")[0].strip() or None  # "1.2.3" means ">= 1.2.3"
    if spec[0] == "(":
        return None
    low = spec[1:].rstrip("])").split(",")[0].strip()
    return low or None


def _version_key(version: str) -> tuple:
    """Sort key for NuGet versions: numeric parts compared as numbers, a release above its pre-releases."""
    release, _, pre = version.partition("+")[0].partition("-")
    parts = tuple(int(p) if p.isdigit() else -1 for p in release.split("."))
    parts += (0,) * (4 - len(parts))
    return parts, pre == "", pre.lower()


def dependencies(client, name: str, version: str) -> list[Link] | None:
    """Dependencies of one NuGet package version, or None when nuget.org doesn't know it."""
    ident = quote(name.lower(), safe="")
    try:
        body = client.get_text(NUSPEC_URL.format(id=ident, version=quote(version.lower(), safe="")))
    except registry.FETCH_ERRORS as e:
        registry.failed(name, version, e)
        return None
    if body is None:
        return None
    try:
        root = ET.fromstring(body.lstrip("﻿"))
    except ET.ParseError:
        return None
    from_pkg = purl.package_id("nuget", name)
    for el in root.iter():
        if _tag(el) == "id" and el.text and purl.package_id("nuget", el.text.strip()) == from_pkg:
            registry.record_name(from_pkg, el.text.strip())
            break
    found: dict[str, str | None] = {}
    for el in _newest_group_dependencies(root):
        to_pkg = purl.package_id("nuget", el.get("id"))
        registry.record_name(to_pkg, el.get("id"))
        to_version = lower_bound(el.get("version"))
        current = found.get(to_pkg)
        if current is None or (to_version is not None and _version_key(to_version) > _version_key(current)):
            found[to_pkg] = to_version
    return [Link(None, from_pkg, version, to, v, SOURCE) for to, v in found.items()]


def _tag(el: ET.Element) -> str:
    return re.sub(r"^\{.*\}", "", el.tag)


def _framework_rank(tfm: str | None) -> tuple:
    """Sort key for a target framework: newer frameworks rank higher.

    Order: modern .NET (net5.0 and up) > .NET Core > .NET Standard > .NET Framework.
    A group without a target framework ranks lowest, so it is only used on its own.
    """
    if not tfm:
        return (-1,)
    t = tfm.strip().lower().lstrip(".").split("-")[0]
    for prefix, family in (("netcoreapp", 2), ("netstandard", 1), ("netframework", 0)):
        if t.startswith(prefix):
            version = _numbers(t[len(prefix):])
            if family == 2 and version and version[0] >= 5:
                family = 3
            return (family, version)
    if t.startswith("net"):
        rest = t[3:]
        if "." in rest:  # net5.0, net8.0, net10.0
            return (3, _numbers(rest))
        if rest.isdigit():  # net462, net48
            return (0, tuple(int(c) for c in rest))
    return (-1,)


def _numbers(text: str) -> tuple:
    return tuple(int(p) for p in re.findall(r"\d+", text))


def _newest_group_dependencies(root: ET.Element) -> list[ET.Element]:
    """The <dependency> elements of the newest target-framework group (or the ungrouped list)."""
    deps_el = next((el for el in root.iter() if _tag(el) == "dependencies"), None)
    if deps_el is None:
        return []
    groups = [el for el in deps_el if _tag(el) == "group"]
    if groups:
        chosen = max(groups, key=lambda g: _framework_rank(g.get("targetFramework")))
        children = list(chosen)
    else:
        children = list(deps_el)
    return [el for el in children if _tag(el) == "dependency" and el.get("id")]
