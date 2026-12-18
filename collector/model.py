from dataclasses import dataclass


@dataclass(frozen=True)
class Repo:
    id: str
    org: str
    name: str
    url: str
    language: str | None
    ref: str | None
    sha: str | None
    status: str
    produces: tuple[str, ...] = ()  # package ids this repo's own manifests declare it publishes


@dataclass(frozen=True)
class Package:
    id: str
    ecosystem: str
    name: str
    category: str
    family: str | None = None


@dataclass(frozen=True)
class Release:
    version: str
    published_at: str | None


@dataclass(frozen=True)
class Latest:
    """The newest published versions of a package: the stable one and the newest including
    pre-releases. Either can be None, and a package nobody publishes has no Latest at all."""
    stable: Release | None
    prerelease: Release | None


@dataclass(frozen=True)
class Use:
    repo: str
    package: str
    version: str | None
    version_spec: str | None
    direct: bool
    source: str  # "sbom" | "cpm" | "maven" | "project-sdk" | "deps.dev" | "nuget.org"


@dataclass(frozen=True)
class Link:
    repo: str | None
    from_pkg: str
    from_version: str | None
    to_pkg: str
    to_version: str | None
    source: str
