from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest

from collector.http import Client, HttpError, github_token


def mock_returning(body, calls, status=200):
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(status, json=body)

    return httpx.MockTransport(handler)


def test_second_call_is_served_from_cache(tmp_path):
    calls = []
    c = Client(tmp_path, token="t", transport=mock_returning({"a": 1}, calls))
    assert c.get_json("https://api.github.com/x") == {"a": 1}
    assert c.get_json("https://api.github.com/x") == {"a": 1}
    assert len(calls) == 1


def test_cache_survives_a_new_client(tmp_path):
    calls = []
    Client(tmp_path, token="t", transport=mock_returning({"a": 1}, calls)).get_json("https://api.github.com/x")
    c2 = Client(tmp_path, token="t", transport=mock_returning({"a": 2}, calls))
    assert c2.get_json("https://api.github.com/x") == {"a": 1}
    assert len(calls) == 1


def test_404_returns_none_and_is_cached(tmp_path):
    calls = []
    c = Client(tmp_path, token="t", transport=mock_returning({}, calls, status=404))
    assert c.get_json("https://api.github.com/x") is None
    assert c.get_json("https://api.github.com/x") is None
    assert c.get_text("https://api.github.com/x") is None
    assert len(calls) == 1


def test_refresh_bypasses_cache(tmp_path):
    calls = []
    Client(tmp_path, token="t", transport=mock_returning({"a": 1}, calls)).get_json("https://api.github.com/x")
    c = Client(tmp_path, token="t", refresh=True, transport=mock_returning({"a": 2}, calls))
    assert c.get_json("https://api.github.com/x") == {"a": 2}
    assert len(calls) == 2


def test_other_errors_raise_and_are_not_cached(tmp_path):
    calls = []
    c = Client(tmp_path, token="t", transport=mock_returning({}, calls, status=500))
    with pytest.raises(HttpError) as e:
        c.get_json("https://api.github.com/x")
    assert e.value.status == 500
    assert e.value.url == "https://api.github.com/x"
    assert list(tmp_path.glob("*.json")) == []


def test_token_never_written_to_cache(tmp_path):
    c = Client(tmp_path, token="secret-token-123", transport=mock_returning({"a": 1}, []))
    c.get_json("https://api.github.com/x")
    files = [f for f in tmp_path.rglob("*") if f.is_file()]
    assert files
    assert all("secret-token-123" not in f.read_text() for f in files)


def test_token_sent_only_to_api_github_com(tmp_path):
    calls = []
    c = Client(tmp_path, token="t", transport=mock_returning({"a": 1}, calls))
    c.get_json("https://api.github.com/x")
    c.get_json("https://deps.dev/y")
    assert calls[0].headers["authorization"] == "Bearer t"
    assert calls[0].headers["accept"] == "application/vnd.github+json"
    assert "authorization" not in calls[1].headers


def test_accept_is_part_of_the_cache_key(tmp_path):
    calls = []
    c = Client(tmp_path, token="t", transport=mock_returning({"a": 1}, calls))
    c.get_text("https://api.github.com/x", accept="application/vnd.github.raw")
    c.get_text("https://api.github.com/x")
    assert len(calls) == 2
    assert calls[0].headers["accept"] == "application/vnd.github.raw"


def test_get_text_returns_body(tmp_path):
    def handler(request):
        return httpx.Response(200, text="hello")

    c = Client(tmp_path, token=None, transport=httpx.MockTransport(handler))
    assert c.get_text("https://api.github.com/x") == "hello"


def test_rate_limit_sleeps_until_reset_and_retries_once(tmp_path):
    state = {"n": 0}
    sleeps = []

    def handler(request):
        state["n"] += 1
        if state["n"] == 1:
            return httpx.Response(403, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1000"})
        return httpx.Response(200, json={"ok": True})

    c = Client(tmp_path, token="t", transport=httpx.MockTransport(handler), sleep=sleeps.append, now=lambda: 990.0)
    assert c.get_json("https://api.github.com/x") == {"ok": True}
    assert state["n"] == 2
    assert len(sleeps) == 1 and 10 <= sleeps[0] <= 20


def test_rate_limit_sleep_is_capped_at_15_minutes(tmp_path):
    sleeps = []
    state = {"n": 0}

    def handler(request):
        state["n"] += 1
        if state["n"] == 1:
            return httpx.Response(429, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "999999"})
        return httpx.Response(200, json=1)

    c = Client(tmp_path, token="t", transport=httpx.MockTransport(handler), sleep=sleeps.append, now=lambda: 0.0)
    c.get_json("https://api.github.com/x")
    assert sleeps == [900]


def test_second_rate_limit_failure_raises(tmp_path):
    def handler(request):
        return httpx.Response(403, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "5"})

    c = Client(tmp_path, token="t", transport=httpx.MockTransport(handler), sleep=lambda s: None, now=lambda: 0.0)
    with pytest.raises(HttpError):
        c.get_json("https://api.github.com/x")


def test_403_without_exhausted_limit_raises_without_sleeping(tmp_path):
    sleeps = []
    c = Client(tmp_path, token="t", transport=httpx.MockTransport(lambda r: httpx.Response(403)), sleep=sleeps.append)
    with pytest.raises(HttpError):
        c.get_json("https://api.github.com/x")
    assert sleeps == []


def test_threads_share_one_client_safely(tmp_path):
    c = Client(tmp_path, token="t", transport=mock_returning({"a": 1}, []))
    with ThreadPoolExecutor(8) as ex:
        results = list(ex.map(lambda i: c.get_json(f"https://api.github.com/x{i % 4}"), range(64)))
    assert results == [{"a": 1}] * 64
    assert len(list(tmp_path.glob("*.json"))) == 4
    assert not list(tmp_path.glob("*.tmp"))


def test_github_token_from_env(monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "abc")
    assert github_token() == "abc"


def test_github_token_from_gh(monkeypatch):
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)

    class R:
        returncode = 0
        stdout = "ghtok\n"

    monkeypatch.setattr("collector.http.subprocess.run", lambda *a, **k: R())
    assert github_token() == "ghtok"


def test_github_token_none_when_gh_missing(monkeypatch):
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)

    def boom(*a, **k):
        raise FileNotFoundError

    monkeypatch.setattr("collector.http.subprocess.run", boom)
    assert github_token() is None


def test_invalid_json_body_is_not_cached(tmp_path):
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=b"<html>oops"))
    client = Client(tmp_path, token=None, transport=transport)
    with pytest.raises(ValueError):
        client.get_json("https://api.github.com/x")
    assert list(tmp_path.glob("*.json")) == []


def test_malformed_cache_entry_is_a_miss(tmp_path):
    for content in ("[1, 2]", "null", '"s"'):
        for f in tmp_path.glob("*.json"):
            f.unlink()
        calls = []
        client = Client(tmp_path, token=None, transport=mock_returning({"a": 1}, calls))
        client.get_json("https://api.github.com/x")
        (next(tmp_path.glob("*.json"))).write_text(content, encoding="utf-8")
        assert client.get_json("https://api.github.com/x") == {"a": 1}
        assert len(calls) == 2
