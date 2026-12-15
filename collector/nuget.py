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
    found: dict[str, str | None] = {}
    for el in root.iter():
        tag = re.sub(r"^\{.*\}", "", el.tag)
        if tag == "id" and el.text and purl.package_id("nuget", el.text.strip()) == from_pkg:
            registry.record_name(from_pkg, el.text.strip())
        if tag != "dependency" or not el.get("id"):
            continue
        to_pkg = purl.package_id("nuget", el.get("id"))
        registry.record_name(to_pkg, el.get("id"))
        to_version = lower_bound(el.get("version"))
        current = found.get(to_pkg)
        if current is None or (to_version is not None and _version_key(to_version) > _version_key(current)):
            found[to_pkg] = to_version  # framework groups can differ: keep the highest lower bound
    return [Link(None, from_pkg, version, to, v, SOURCE) for to, v in found.items()]
