"""Shared step for build-file version filling: swap version-less uses for found versions."""

from dataclasses import replace

from collector.model import Use


def apply_versions(uses: list[Use], found: dict[str, list[str]], source: str) -> list[Use]:
    """Uses that keep their row come first, in their original order. A use with no version
    whose package has versions in `found` is replaced by one row per distinct version."""
    kept: list[Use] = []
    filled: list[Use] = []
    for use in uses:
        versions = found.get(use.package) if use.version is None else None
        if not versions:
            kept.append(use)
            continue
        for version in versions:
            row = replace(use, version=version, version_spec=None, source=source)
            if row not in filled:
                filled.append(row)
    return kept + [row for row in filled if row not in kept]


def add_version(found: dict[str, list[str]], package: str, version: str) -> None:
    versions = found.setdefault(package, [])
    if version not in versions:
        versions.append(version)
