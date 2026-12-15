import json

from collector import cli
from collector.http import HttpError


def test_cli_writes_file(tmp_path, monkeypatch, capsys):
    calls = {}

    def fake_collect(client, orgs, only_repo=None):
        calls["orgs"], calls["only_repo"] = list(orgs), only_repo
        return {"generatedAt": "2026-12-15T00:00:00Z", "orgs": list(orgs), "repos": [], "packages": [],
                "uses": [], "links": []}

    monkeypatch.setattr(cli.graph, "collect", fake_collect)
    monkeypatch.setattr(cli, "github_token", lambda: None)
    out = tmp_path / "data" / "g.json"
    assert cli.main(["--out", str(out), "--cache", str(tmp_path / "cache")]) == 1  # no ok repo
    assert json.loads(out.read_text(encoding="utf-8"))["repos"] == []
    assert calls == {"orgs": ["diagridio", "diagrid-labs"], "only_repo": None}
    assert "repos: 0" in capsys.readouterr().out


def test_cli_repo_option_limits_orgs(tmp_path, monkeypatch):
    calls = {}

    def fake_collect(client, orgs, only_repo=None):
        calls["orgs"], calls["only_repo"] = list(orgs), only_repo
        return {"generatedAt": "x", "orgs": list(orgs), "repos": [], "packages": [], "uses": [], "links": []}

    monkeypatch.setattr(cli.graph, "collect", fake_collect)
    monkeypatch.setattr(cli, "github_token", lambda: None)
    cli.main(["--repo", "diagrid-labs/foo", "--out", str(tmp_path / "g.json"), "--cache", str(tmp_path / "c")])
    assert calls == {"orgs": ["diagrid-labs"], "only_repo": "diagrid-labs/foo"}
    cli.main(["--org", "diagridio", "--org", "diagrid-labs", "--out", str(tmp_path / "g.json"),
              "--cache", str(tmp_path / "c")])
    assert calls == {"orgs": ["diagridio", "diagrid-labs"], "only_repo": None}


def doc_with_statuses(*statuses):
    return {"generatedAt": "2026-12-15T00:00:00Z", "orgs": ["o"],
            "repos": [{"id": f"o/r{i}", "org": "o", "url": "u", "language": None, "ref": "main", "sha": None,
                       "status": s} for i, s in enumerate(statuses)],
            "packages": [], "uses": [], "links": []}


def test_cli_exit_code_and_compact_output(tmp_path, monkeypatch):
    docs = iter([doc_with_statuses("ok", "error"), doc_with_statuses("error", "no-graph")])
    monkeypatch.setattr(cli.graph, "collect", lambda client, orgs, only_repo=None: next(docs))
    monkeypatch.setattr(cli, "github_token", lambda: None)
    out = tmp_path / "g.json"
    args = ["--out", str(out), "--cache", str(tmp_path / "c")]
    assert cli.main(args) == 0
    text = out.read_text(encoding="utf-8")
    assert "\n" not in text.rstrip("\n") and ", " not in text and '": ' not in text
    assert list(json.loads(text)) == ["generatedAt", "orgs", "repos", "packages", "uses", "links"]
    assert cli.main(args) == 1
    assert out.exists()


def test_cli_warns_once_when_unauthenticated(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli.graph, "collect", lambda client, orgs, only_repo=None: doc_with_statuses("ok"))
    monkeypatch.setattr(cli, "github_token", lambda: None)
    cli.main(["--out", str(tmp_path / "g.json"), "--cache", str(tmp_path / "c")])
    err = capsys.readouterr().err
    assert err.count("unauthenticated") == 1
    assert "60 requests/hour" in err


def test_cli_is_quiet_about_auth_with_a_token(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli.graph, "collect", lambda client, orgs, only_repo=None: doc_with_statuses("ok"))
    monkeypatch.setattr(cli, "github_token", lambda: "secret-token")
    cli.main(["--out", str(tmp_path / "g.json"), "--cache", str(tmp_path / "c")])
    captured = capsys.readouterr()
    assert "unauthenticated" not in captured.err
    assert "secret-token" not in captured.err + captured.out


def test_cli_reports_http_error_from_repo_listing(tmp_path, monkeypatch, capsys):
    def failing_collect(client, orgs, only_repo=None):
        raise HttpError(403, "https://api.github.com/orgs/o/repos?type=public&per_page=100")

    monkeypatch.setattr(cli.graph, "collect", failing_collect)
    monkeypatch.setattr(cli, "github_token", lambda: "secret-token")
    out = tmp_path / "g.json"
    assert cli.main(["--out", str(out), "--cache", str(tmp_path / "c")]) == 1
    err = capsys.readouterr().err
    assert "403" in err and "https://api.github.com/orgs/o/repos" in err
    assert "Traceback" not in err and "secret-token" not in err
    assert not out.exists()
