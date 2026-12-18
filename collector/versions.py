"""One version-comparison rule for every ecosystem in the graph.

NuGet, PyPI, Maven, Go, npm and Cargo each have their own versioning scheme, and this
module is the single approximation of all six: numeric release parts compared as
numbers, a release above its own pre-releases, build metadata ignored.

`viewer/js/data.js` implements the same rule for the browser. The two are kept in step
by `tests/test_versions.py` and `viewer/tests/data.test.mjs`, which share a table of
real version strings taken from the packages in the graph.
"""

import re

RELEASE_PARTS = 4

# A Go pseudo-version ends in a 14-digit UTC timestamp and a 12-character commit:
# v0.0.0-20261210092814-440a6acce2c3, v1.16.1-0.20261113205831-012f725a57b7.
_PSEUDO = re.compile(r"(?:^|[.\-])\d{14}-[0-9a-f]{12}$")
# PEP 440 pre-release and development suffixes written without a "-": 1.19.0rc1, 2.0.0a3, 1.0.0.dev4.
_PEP440_PRE = re.compile(r"[._]?(?:a|b|c|rc|alpha|beta|pre|preview|dev)\d*$", re.IGNORECASE)
_RELEASE = re.compile(r"^\d+(?:\.\d+)*")


def strip_metadata(version: str) -> str:
    """Drop a leading "v" and anything from "+": v1.19.1+incompatible -> 1.19.1."""
    text = str(version or "").strip().partition("+")[0]
    if text[:1] in ("v", "V") and text[1:2].isdigit():
        text = text[1:]
    return text


def _split(version: str) -> tuple[str, str]:
    """(release, pre-release) of a version, with metadata and the leading "v" already gone."""
    text = strip_metadata(version)
    head, dash, tail = text.partition("-")
    if dash:
        return head, tail
    match = _PEP440_PRE.search(text)
    if match and _RELEASE.match(text):
        return text[: match.start()], text[match.start():].lstrip("._")
    return text, ""


def is_pseudo_version(version: str) -> bool:
    """True for a Go pseudo-version: a commit, not a release, and never the latest."""
    return bool(_PSEUDO.search(_split(version)[1]))


def is_prerelease(version: str) -> bool:
    """True for anything that is not a final release: -rc.6, -rc-1, rc1, a3, .dev4, -SNAPSHOT, -M1."""
    return _split(version)[1] != ""


def _identifiers(pre: str) -> tuple:
    """Pre-release identifiers, split on "." and "-". Numeric ones compare as numbers and below text."""
    if not pre:
        return ()
    return tuple((0, int(part)) if part.isdigit() else (1, part.lower())
                 for part in re.split(r"[.\-]", pre) if part)


def version_key(version: str) -> tuple:
    """Sort key: (release numbers, release-not-pre-release, pre-release identifiers)."""
    release, pre = _split(version)
    match = _RELEASE.match(release)
    numbers = tuple(int(p) for p in match.group(0).split(".")) if match else ()
    numbers += (0,) * (RELEASE_PARTS - len(numbers))
    return numbers, pre == "", _identifiers(pre)


def compare(a: str, b: str) -> int:
    """-1 when a is older than b, 1 when it is newer, 0 when they are the same release."""
    ka, kb = version_key(a), version_key(b)
    return -1 if ka < kb else 1 if ka > kb else 0
