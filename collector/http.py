"""HTTP client with an on-disk cache of response bodies.

Only the status and body of 200 and 404 responses are cached. Request headers,
and so the token, never reach the cache. One instance can be shared by threads.
"""

import hashlib
import json
import os
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

import httpx

API_HOST = "api.github.com"
MAX_RATE_LIMIT_SLEEP = 15 * 60


class HttpError(Exception):
    def __init__(self, status: int, url: str):
        super().__init__(f"HTTP {status} for {url}")
        self.status = status
        self.url = url


def github_token() -> str | None:
    """GITHUB_TOKEN, else the output of `gh auth token`, else None. Never printed."""
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        return token
    try:
        result = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    return result.stdout.strip() or None


class Client:
    def __init__(
        self,
        cache_dir: Path,
        token: str | None,
        refresh: bool = False,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        now: Callable[[], float] = time.time,
    ):
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._token = token
        self._refresh = refresh
        self._sleep = sleep
        self._now = now
        self._http = httpx.Client(transport=transport, timeout=30.0, follow_redirects=True)

    def get_json(self, url: str, cache: bool = True) -> dict | list | None:
        """`cache=False` for mutable endpoints: always fetched live, never read from or written to the cache."""
        return self._get(url, None, json.loads, cache)

    def get_text(self, url: str, accept: str | None = None, cache: bool = True) -> str | None:
        return self._get(url, accept, None, cache)

    def _get(self, url: str, accept: str | None, parse: Callable[[str], object] | None, cache: bool = True):
        """Fetch with the cache. A 200 body that `parse` rejects is not cached."""
        if not cache:
            response = self._request(url, accept)
            if response.status_code == 404:
                return None
            if response.status_code == 200:
                return response.text if parse is None else parse(response.text)
            raise HttpError(response.status_code, url)
        key = url if accept is None else f"{url}\n{accept}"
        path = self.cache_dir / (hashlib.sha256(key.encode("utf-8")).hexdigest() + ".json")
        if not self._refresh and path.exists():
            try:
                entry = json.loads(path.read_text(encoding="utf-8"))
                body = entry["body"] if entry["status"] == 200 else None
                return body if body is None or parse is None else parse(body)
            except (OSError, ValueError, KeyError, TypeError):
                pass  # unreadable or malformed entry: fetch again
        response = self._request(url, accept)
        if response.status_code == 404:
            self._store(path, 404, "")
            return None
        if response.status_code == 200:
            result = response.text if parse is None else parse(response.text)
            self._store(path, 200, response.text)
            return result
        raise HttpError(response.status_code, url)

    def get_response(self, url: str) -> httpx.Response:
        """Uncached GET for callers that need headers (pagination)."""
        response = self._request(url, None)
        if response.status_code != 200:
            raise HttpError(response.status_code, url)
        return response

    def _headers(self, url: str, accept: str | None) -> dict[str, str]:
        headers: dict[str, str] = {}
        if httpx.URL(url).host == API_HOST:
            headers["Accept"] = accept or "application/vnd.github+json"
            if self._token:
                headers["Authorization"] = f"Bearer {self._token}"
        elif accept:
            headers["Accept"] = accept
        return headers

    def _request(self, url: str, accept: str | None) -> httpx.Response:
        headers = self._headers(url, accept)
        response = self._http.get(url, headers=headers)
        if self._rate_limited(response):
            reset = int(response.headers.get("x-ratelimit-reset", "0"))
            wait = min(max(reset - self._now(), 0) + 1, MAX_RATE_LIMIT_SLEEP)
            self._sleep(wait)
            response = self._http.get(url, headers=headers)
        return response

    @staticmethod
    def _rate_limited(response: httpx.Response) -> bool:
        return response.status_code in (403, 429) and response.headers.get("x-ratelimit-remaining") == "0"

    def _store(self, path: Path, status: int, body: str) -> None:
        fd, tmp = tempfile.mkstemp(dir=self.cache_dir, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump({"status": status, "body": body}, f)
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
