"""One version-comparison rule, checked against real strings from all six ecosystems."""

import pytest

from collector.versions import compare, is_prerelease, is_pseudo_version, strip_metadata


@pytest.mark.parametrize("version", [
    "1.19.0-rc.6", "1.8.0-rc-1", "1.19.0rc1", "2.0.0a3", "1.0.0.dev4",
    "0.5.0-SNAPSHOT", "1.0.0-M1", "1.0.0-beta", "1.17.0.dev117",
])
def test_prerelease(version):
    assert is_prerelease(version)


@pytest.mark.parametrize("version", ["1.19.1", "v1.16.0", "0.10.12", "1.19.1+build.5"])
def test_not_prerelease(version):
    assert not is_prerelease(version)


@pytest.mark.parametrize("version", [
    "v0.0.0-20261210092814-440a6acce2c3", "v1.16.1-0.20261113205831-012f725a57b7",
])
def test_pseudo_version(version):
    assert is_pseudo_version(version)


@pytest.mark.parametrize("version", ["v1.16.0", "1.19.0-rc.6", "0.5.0-SNAPSHOT"])
def test_not_pseudo_version(version):
    assert not is_pseudo_version(version)


@pytest.mark.parametrize("high,low", [
    ("1.16.0", "1.16.0-rc.1"),   # a release outranks its own pre-release
    ("1.9.0", "1.9.0rc2"),       # PEP 440, no separator
    ("1.19.3", "1.18.3"),
    ("1.10.0", "1.9.0"),         # numeric, not lexical
    ("v1.16.0", "v1.15.9"),
    ("1.19.0-rc.6", "1.19.0-rc.4"),
    ("0.5.0", "0.5.0-SNAPSHOT"),
    ("1.2.3.4.5", "1.2.3.4.0"),  # release parts past the fourth still count
    ("1.2.3.4.5", "1.2.3.4"),
])
def test_ordering(high, low):
    assert compare(high, low) == 1
    assert compare(low, high) == -1


def test_build_metadata_ignored():
    assert compare("1.19.1", "1.19.1+build.5") == 0
    assert strip_metadata("v1.19.1+incompatible") == "1.19.1"
