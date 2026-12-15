"""Package URL parsing, package identity and Diagrid/Dapr/external classification."""

import re
from urllib.parse import unquote

from . import config

_EXACT = re.compile(r"^v?\d+(\.\d+)*([-+._]?[0-9A-Za-z][0-9A-Za-z.+-]*)?$")


def parse(purl: str) -> tuple[str, str, str | None]:
    """Return (ecosystem, display_name, raw_version) for a purl."""
    rest = purl.removeprefix("pkg:").lstrip("/")
    rest = rest.split("#", 1)[0].split("?", 1)[0]
    ecosystem, _, path = rest.partition("/")
    at = path.rfind("@")
    if at > path.rfind("/"):
        path, version = path[:at], path[at + 1 :]
    else:
        version = ""
    raw_version = unquote(version) or None
    path = unquote(path)
    ecosystem = ecosystem.lower()
    if ecosystem == "maven" and "/" in path:
        group, _, artifact = path.partition("/")
        path = f"{group}:{artifact}"
    return ecosystem, path, raw_version


def package_id(ecosystem: str, name: str) -> str:
    if ecosystem == "nuget":
        name = name.lower()
    elif ecosystem == "pypi":
        name = re.sub(r"[-_.]+", "-", name).lower()
    return f"pkg:{ecosystem}/{name}"


def classify(ecosystem: str, name: str) -> str:
    prefixes = config.CATEGORY_PREFIXES.get(ecosystem, {})
    lowered = name.lower()
    for category in ("diagrid", "dapr"):
        if any(lowered.startswith(p) for p in prefixes.get(category, ())):
            return category
    return "external"


def family_of(ecosystem: str, name: str, category: str) -> str | None:
    """The package family, such as "Dapr .NET", or None for an external package."""
    if category == "external":
        return None
    lowered = name.lower()
    for rule_category, prefix, label in config.FAMILY_RULES.get(ecosystem, ()):
        if rule_category == category and lowered.startswith(prefix):
            return label
    return f"{category.capitalize()} {config.ECOSYSTEM_LABELS.get(ecosystem, ecosystem)}"


def exact_version(raw: str | None) -> tuple[str | None, str | None]:
    """Return (version, version_spec): exact versions and ranges never mix."""
    if not raw:
        return None, None
    raw = raw.strip()
    wildcard = any(seg in ("x", "X", "*") for seg in raw.split("."))
    if _EXACT.match(raw) and not wildcard:
        return raw, None
    return None, raw
