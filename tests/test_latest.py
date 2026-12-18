"""The newest published version of a package, from deps.dev."""

import json
from pathlib import Path

import httpx

from collector import registry
from collector.http import HttpError
from collector.latest import URL, fetch, fetch_all, pick
from collector.model import Package

FIX = Path(__file__).parent / "fixtures"
DAPR_PYPI = json.loads((FIX / "depsdev_pypi_dapr.json").read_text(encoding="utf-8"))
DAPR_URL = URL.format(system="PYPI", name="dapr")


def _entries(pairs):
    """deps.dev version entries: (version, isDefault)."""
    return [{"versionKey": {"version": v}, "isDefault": d, "publishedAt": "2026-01-01T00:00:00Z"}
            for v, d in pairs]


class FakeClient:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def get_json(self, url, cache=True):
        self.calls.append((url, cache))
        out = self.responses.get(url)
        if isinstance(out, Exception):
            raise out
        return out


def test_pick_takes_stable_from_is_default():
    latest = pick(DAPR_PYPI["versions"])
    assert latest.stable.version == "1.19.1"
    assert latest.stable.published_at.startswith("2026-12-14")


def test_pick_prerelease_is_highest_including_prereleases():
    entries = _entries([("1.19.1", False), ("1.20.0rc1", False), ("1.19.1", True)])
    assert pick(entries).prerelease.version == "1.20.0rc1"


def test_pick_prerelease_never_below_stable():
    # a comparator that mis-ranks must not drag the answer below isDefault
    entries = _entries([("1.19.1", True), ("1.18.0rc1", False)])
    assert pick(entries).prerelease.version == "1.19.1"


def test_pick_drops_go_pseudo_versions():
    entries = _entries([("v1.16.0", True), ("v1.16.1-0.20261113205831-012f725a57b7", False)])
    assert pick(entries).prerelease.version == "v1.16.0"


def test_pick_with_only_prereleases_has_no_stable():
    latest = pick(_entries([("0.5.0-SNAPSHOT", True)]))
    assert latest.stable is None
    assert latest.prerelease.version == "0.5.0-SNAPSHOT"


def test_pick_with_no_versions_is_none():
    assert pick([]) is None


def test_pick_when_every_version_is_a_pseudo_version_is_none():
    assert pick(_entries([("v0.0.0-20261210092814-440a6acce2c3", True)])) is None


def test_fetch_returns_none_on_404():
    assert fetch(FakeClient({DAPR_URL: None}), "pypi", "dapr") is None


def test_fetch_counts_a_transport_error():
    registry.reset()
    client = FakeClient({DAPR_URL: httpx.ConnectError("no route")})
    assert fetch(client, "pypi", "dapr") is None
    assert registry.failed_count() == 1


def test_fetch_counts_an_http_error():
    registry.reset()
    client = FakeClient({DAPR_URL: HttpError(500, DAPR_URL)})
    assert fetch(client, "pypi", "dapr") is None
    assert registry.failed_count() == 1


def test_fetch_does_not_cache():
    client = FakeClient({DAPR_URL: DAPR_PYPI})
    fetch(client, "pypi", "dapr")
    assert client.calls == [(DAPR_URL, False)]


def test_fetch_quotes_a_maven_name():
    url = URL.format(system="MAVEN", name="io.diagrid%3Adiagrid-spring-ai-core")
    client = FakeClient({url: None})
    fetch(client, "maven", "io.diagrid:diagrid-spring-ai-core")
    assert client.calls == [(url, False)]


def test_fetch_all_keys_by_package_id_and_skips_what_it_cannot_answer():
    packages = [
        Package("pkg:pypi/dapr", "pypi", "dapr", "dapr", "Dapr Python"),
        Package("pkg:pypi/diagrid-example-adk", "pypi", "diagrid-example-adk", "diagrid", "Diagrid Python"),
        Package("pkg:githubactions/actions/checkout", "githubactions", "actions/checkout", "external", None),
    ]
    missing = URL.format(system="PYPI", name="diagrid-example-adk")
    client = FakeClient({DAPR_URL: DAPR_PYPI, missing: None})
    out = fetch_all(client, packages)
    assert list(out) == ["pkg:pypi/dapr"]
    assert out["pkg:pypi/dapr"].stable.version == "1.19.1"
