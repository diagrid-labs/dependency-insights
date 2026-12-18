"""The packages a repo publishes, read from its own manifests.

A repo's dependency graph lists what it builds alongside what it consumes, because a
workspace member is a dependency of its siblings: diagridio/python-ai contributes
diagrid-core and ten diagrid-example-* entries, diagridio/java-ai its io.diagrid:*
artifacts. You cannot bump a package to a version you are writing, so the Versions
views leave those out.

A registry 404 is not the signal: diagrid-core is on PyPI and
io.diagrid:diagrid-spring-ai-core is on Maven Central while their repos build them from
source. The manifest is.
"""

import json
import re
import tomllib
import xml.etree.ElementTree as ET
from pathlib import PurePosixPath

from . import maven
from .purl import package_id

_MODULE = re.compile(r"^\s*module\s+(\S+)", re.MULTILINE)


def _file_name(path: str) -> str:
    return PurePosixPath(path.replace("\\", "/")).name.lower()


def _pyproject(text: str, _path: str) -> str | None:
    name = (tomllib.loads(text).get("project") or {}).get("name")
    return package_id("pypi", name) if name else None


def _cargo(text: str, _path: str) -> str | None:
    name = (tomllib.loads(text).get("package") or {}).get("name")
    return package_id("cargo", name) if name else None


def _package_json(text: str, _path: str) -> str | None:
    name = json.loads(text).get("name")
    return package_id("npm", name) if name else None


def _go_mod(text: str, _path: str) -> str | None:
    match = _MODULE.search(text)
    return package_id("golang", match.group(1)) if match else None


def _pom(text: str, _path: str) -> str | None:
    pom = maven.parse_pom(text)
    group = pom.group or (pom.parent[0] if pom.parent else None)
    return package_id("maven", f"{group}:{pom.artifact}") if group and pom.artifact else None


def _csproj(text: str, path: str) -> str | None:
    """<PackageId> when the project sets one, otherwise the project file's own name."""
    root = ET.fromstring(text.lstrip("﻿"))
    for el in root.iter():
        if el.tag.rsplit("}", 1)[-1] == "PackageId" and el.text and el.text.strip():
            return package_id("nuget", el.text.strip())
    return package_id("nuget", PurePosixPath(path.replace("\\", "/")).stem)


READERS = {"pyproject.toml": _pyproject, "cargo.toml": _cargo, "package.json": _package_json,
           "go.mod": _go_mod, "pom.xml": _pom}


def is_manifest(path: str) -> bool:
    """True for a file that can name a package this repo publishes."""
    name = _file_name(path)
    return name in READERS or name.endswith(".csproj")


def produced_ids(files: dict[str, str]) -> set[str]:
    """Package ids the given manifests (path -> text) declare. A file that will not parse is skipped."""
    found: set[str] = set()
    for path, text in files.items():
        name = _file_name(path)
        reader = READERS.get(name) or (_csproj if name.endswith(".csproj") else None)
        if reader is None:
            continue
        try:
            package = reader(text, path)
        except Exception:  # one malformed manifest never costs a repo its others
            continue
        if package:
            found.add(package)
    return found
