"""Registry lookups (deps.dev, nuget.org, Maven Central): failure counter and display names."""

import sys
import threading

import httpx

from .http import HttpError

_lock = threading.Lock()
_failed = 0
_names: dict[str, str] = {}

FETCH_ERRORS = (HttpError, httpx.TransportError)


def failed(package: str, version: str, error: int | Exception) -> None:
    """Log one line (package, version, HTTP status or network error class; never headers) and count it."""
    global _failed
    if isinstance(error, HttpError):
        reason = f"HTTP {error.status}"
    elif isinstance(error, Exception):
        reason = f"network error: {type(error).__name__}"
    else:
        reason = f"HTTP {error}"
    with _lock:
        _failed += 1
    print(f"registry lookup failed: {package} {version} ({reason})", file=sys.stderr)


def failed_count() -> int:
    with _lock:
        return _failed


def record_name(package_id: str, name: str | None) -> None:
    """Remember the registry's display name for a package id (first one wins)."""
    if name:
        with _lock:
            _names.setdefault(package_id, name)


def display_name(package_id: str) -> str | None:
    with _lock:
        return _names.get(package_id)


def reset() -> None:
    global _failed
    with _lock:
        _failed = 0
        _names.clear()
