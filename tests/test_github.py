import json
from pathlib import Path
from urllib.parse import urlparse

import httpx

from collector.github import fetch_sbom, get_file, list_files, list_repos
from collector.http import Client

FIXTURES = Path(__file__).parent / "fixtures"


def make_client(tmp_path, handler):
    return Client(tmp_path, token="t", transport=httpx.MockTransport(handler))


def test_list_repos_drops_archived_private_and_forks(tmp_path):
    repos_json = json.loads((FIXTURES / "org_repos.json").read_text(encoding="utf-8"))

    def handler(request):
        path = urlparse(str(request.url)).path
        if path == "/orgs/diagrid-labs/repos":
            assert request.url.params["type"] == "public"
            assert request.url.params["per_page"] == "100"
            return httpx.Response(200, json=repos_json)
        if path == "/repos/diagrid-labs/kept-repo/commits/main":
            return httpx.Response(200, json={"sha": "abc123"})
        return httpx.Response(500)

    repos = list_repos(make_client(tmp_path, handler), "diagrid-labs")
    assert [r.name for r in repos] == ["kept-repo"]
    r = repos[0]
    assert (r.id, r.org, r.url, r.language, r.ref, r.sha, r.status) == (
        "diagrid-labs/kept-repo", "diagrid-labs", "https://github.com/diagrid-labs/kept-repo",
        None, "main", "abc123", "ok")


def test_list_repos_follows_link_header(tmp_path):
    def repo(n):
        return {"full_name": f"o/{n}", "name": n, "html_url": f"https://github.com/o/{n}", "language": "Go",
                "default_branch": "main", "archived": False, "fork": False, "private": False}

    def handler(request):
        path = urlparse(str(request.url)).path
        if path == "/orgs/o/repos":
            if request.url.params.get("page") == "2":
                return httpx.Response(200, json=[repo("b")])
            return httpx.Response(200, json=[repo("a")], headers={
                "link": '<https://api.github.com/orgs/o/repos?type=public&per_page=100&page=2>; rel="next"'})
        return httpx.Response(200, json={"sha": "s"})

    assert [r.name for r in list_repos(make_client(tmp_path, handler), "o")] == ["a", "b"]


def test_fetch_sbom_returns_document_or_none(tmp_path):
    def handler(request):
        if "/repos/o/yes/" in request.url.path:
            assert request.url.path == "/repos/o/yes/dependency-graph/sbom"
            return httpx.Response(200, json={"sbom": {"packages": []}})
        return httpx.Response(404)

    c = make_client(tmp_path, handler)
    assert fetch_sbom(c, "o/yes") == {"packages": []}
    assert fetch_sbom(c, "o/no") is None


def test_list_files_returns_blobs_only(tmp_path):
    def handler(request):
        assert request.url.path == "/repos/o/r/git/trees/main"
        assert request.url.params["recursive"] == "1"
        return httpx.Response(200, json={"tree": [
            {"path": "src", "type": "tree"}, {"path": "src/a.go", "type": "blob"}, {"path": "go.mod", "type": "blob"}]})

    assert list_files(make_client(tmp_path, handler), "o/r", "main") == ["src/a.go", "go.mod"]


def test_list_files_missing_tree_is_empty(tmp_path):
    assert list_files(make_client(tmp_path, lambda r: httpx.Response(404)), "o/r", "main") == []


def test_get_file_quotes_path_and_asks_for_raw(tmp_path):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, text="<Project/>")

    out = get_file(make_client(tmp_path, handler), "o/r", "dir with space/a#b.csproj", "feature/x")
    assert out == "<Project/>"
    assert seen[0].url.raw_path.startswith(b"/repos/o/r/contents/dir%20with%20space/a%23b.csproj?ref=feature")
    assert seen[0].headers["accept"] == "application/vnd.github.raw"


def test_list_repos_keeps_empty_repo_when_commits_call_409s(tmp_path):
    def repo(n):
        return {"full_name": f"o/{n}", "name": n, "html_url": f"https://github.com/o/{n}", "language": "Go",
                "default_branch": "main", "archived": False, "fork": False, "private": False}

    def handler(request):
        path = urlparse(str(request.url)).path
        if path == "/orgs/o/repos":
            return httpx.Response(200, json=[repo("empty"), repo("full")])
        if path == "/repos/o/empty/commits/main":
            return httpx.Response(409, json={"message": "Git Repository is empty."})
        return httpx.Response(200, json={"sha": "s"})

    repos = list_repos(make_client(tmp_path, handler), "o")
    assert [(r.name, r.sha, r.status) for r in repos] == [("empty", None, "ok"), ("full", "s", "ok")]


def test_list_repos_quotes_ref_in_commits_url(tmp_path):
    seen = []

    def handler(request):
        if request.url.path == "/orgs/o/repos":
            return httpx.Response(200, json=[{
                "full_name": "o/a", "name": "a", "html_url": "u", "language": None,
                "default_branch": "feat/x y", "archived": False, "fork": False, "private": False}])
        seen.append(request.url.raw_path.decode())
        return httpx.Response(200, json={"sha": "s"})

    list_repos(make_client(tmp_path, handler), "o")
    assert seen == ["/repos/o/a/commits/feat%2Fx%20y"]


def test_list_files_warns_on_truncated_tree(tmp_path, capsys):
    def handler(request):
        return httpx.Response(200, json={"truncated": True, "tree": [{"path": "a", "type": "blob"}]})

    assert list_files(make_client(tmp_path, handler), "o/big", "main") == ["a"]
    err = capsys.readouterr().err
    assert "o/big" in err and "truncated" in err and err.count("\n") == 1


def test_branch_refs_are_never_served_from_the_cache(tmp_path):
    calls = []

    def handler(request):
        calls.append(request.url.path)
        if "/git/trees/" in request.url.path:
            return httpx.Response(200, json={"tree": [{"path": "a.csproj", "type": "blob"}]})
        return httpx.Response(200, text="<Project/>")

    client = make_client(tmp_path, handler)
    for _ in range(2):
        assert list_files(client, "o/r", "main") == ["a.csproj"]
        assert get_file(client, "o/r", "a.csproj", "main") == "<Project/>"
    assert len(calls) == 4
    assert not list(tmp_path.glob("*.json"))


def test_sha_refs_are_cached(tmp_path):
    calls = []
    sha = "a" * 40

    def handler(request):
        calls.append(request.url.path)
        if "/git/trees/" in request.url.path:
            return httpx.Response(200, json={"tree": []})
        return httpx.Response(200, text="x")

    client = make_client(tmp_path, handler)
    for _ in range(2):
        list_files(client, "o/r", sha)
        get_file(client, "o/r", "a.csproj", sha)
    assert len(calls) == 2
