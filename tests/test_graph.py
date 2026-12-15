import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlparse

import httpx
import jsonschema
import pytest

from collector import registry
from collector.graph import collect, dedupe_uses, summary
from collector.http import Client
from collector.model import Use

ROOT = Path(__file__).parent.parent
FIXTURES = Path(__file__).parent / "fixtures"
SCHEMA = json.loads((ROOT / "schema" / "graph.schema.json").read_text(encoding="utf-8"))
SBOM_LOCKED = json.loads((FIXTURES / "sbom_locked.json").read_text(encoding="utf-8"))
PROPS = (FIXTURES / "dotnet" / "Directory.Packages.props").read_text(encoding="utf-8")


def repo_json(org, name, language="Python"):
    return {"full_name": f"{org}/{name}", "name": name, "html_url": f"https://github.com/{org}/{name}",
            "language": language, "default_branch": "main", "archived": False, "fork": False,
            "private": False}


def dotnet_sbom(repo_id):
    """A .NET repo's SBOM: NuGet packages without versions (no lock file)."""
    def pkg(spdx, purl):
        return {"name": purl, "SPDXID": spdx, "versionInfo": "NOASSERTION",
                "externalRefs": [{"referenceType": "purl", "referenceLocator": purl}]}
    return {"sbom": {
        "packages": [
            {"name": repo_id, "SPDXID": "SPDXRef-root", "versionInfo": "main",
             "externalRefs": [{"referenceType": "purl", "referenceLocator": f"pkg:github/{repo_id}@main"}]},
            pkg("SPDXRef-wf", "pkg:nuget/Dapr.Workflow"),
            pkg("SPDXRef-sj", "pkg:nuget/System.Text.Json"),
        ],
        "relationships": [
            {"spdxElementId": "SPDXRef-root", "relationshipType": "DEPENDS_ON", "relatedSpdxElement": "SPDXRef-wf"},
            {"spdxElementId": "SPDXRef-root", "relationshipType": "DEPENDS_ON", "relatedSpdxElement": "SPDXRef-sj"},
        ],
    }}


NUSPEC = ('<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd"><metadata><dependencies>'
          '<group><dependency id="Dapr.Common" version="1.16.1" /></group></dependencies></metadata></package>')


def fake_sha(name: str) -> str:
    """A stable 40-hex commit SHA per repo name."""
    return hashlib.sha1(name.encode("utf-8")).hexdigest()


def make_handler(org="diagrid-labs", repos=None, sboms=None, trees=None, contents=None, extra=None,
                 seen=None):
    """repos: names; sboms: name -> response (dict, int status); trees: name -> paths;
    contents: (name, path) -> text; extra: url -> httpx.Response."""
    repos = repos or []
    sboms = sboms or {}
    trees = trees or {}
    contents = contents or {}
    extra = extra or {}

    def handler(request):
        url = str(request.url)
        if seen is not None:
            seen.append(url)
        if url in extra:
            out = extra[url]
            if isinstance(out, Exception):
                raise out
            return out
        path = urlparse(url).path
        if path == f"/orgs/{org}/repos":
            return httpx.Response(200, json=[repo_json(org, n) for n in repos])
        m = re.fullmatch(rf"/repos/{org}/([^/]+)/(.*)", path)
        if not m:
            return httpx.Response(404)
        name, rest = m.groups()
        if rest == "commits/main":
            return httpx.Response(200, json={"sha": fake_sha(name)})
        if rest == "dependency-graph/sbom":
            out = sboms.get(name, 404)
            return httpx.Response(out) if isinstance(out, int) else httpx.Response(200, json=out)
        if rest == f"git/trees/{fake_sha(name)}":
            return httpx.Response(200, json={"tree": [{"path": p, "type": "blob"} for p in trees.get(name, [])]})
        if rest.startswith("contents/"):
            file_path = rest.removeprefix("contents/")
            if (name, file_path) in contents:
                return httpx.Response(200, text=contents[(name, file_path)])
        return httpx.Response(404)

    return handler


def client(tmp_path, handler):
    return Client(tmp_path / "cache", token="t", transport=httpx.MockTransport(handler))


@pytest.fixture
def fake_client(tmp_path):
    handler = make_handler(
        repos=["py-demo", "dotnet-demo"],
        sboms={"py-demo": SBOM_LOCKED, "dotnet-demo": dotnet_sbom("diagrid-labs/dotnet-demo")},
        trees={"dotnet-demo": ["Directory.Packages.props", "src/App/App.csproj", "README.md"]},
        contents={("dotnet-demo", "Directory.Packages.props"): PROPS,
                  ("dotnet-demo", "src/App/App.csproj"): '<Project Sdk="Microsoft.NET.Sdk"></Project>'},
        extra={"https://api.nuget.org/v3-flatcontainer/dapr.workflow/1.16.1/dapr.workflow.nuspec":
               httpx.Response(200, text=NUSPEC)},
    )
    return client(tmp_path, handler)


def test_collect_output_matches_schema(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    jsonschema.validate(doc, SCHEMA)
    assert list(doc) == ["generatedAt", "orgs", "repos", "packages", "uses", "links"]
    assert doc["orgs"] == ["diagrid-labs"]
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", doc["generatedAt"])
    assert [r["id"] for r in doc["repos"]] == ["diagrid-labs/dotnet-demo", "diagrid-labs/py-demo"]
    assert doc["repos"][0] == {"id": "diagrid-labs/dotnet-demo", "org": "diagrid-labs",
                               "url": "https://github.com/diagrid-labs/dotnet-demo", "language": "Python",
                               "ref": "main", "sha": fake_sha("dotnet-demo"), "status": "ok"}


def test_collect_fills_dotnet_versions_and_expands_nuget(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    uses = {(u["repo"], u["package"], u["version"]): u for u in doc["uses"]}
    wf = uses[("diagrid-labs/dotnet-demo", "pkg:nuget/dapr.workflow", "1.16.1")]
    assert (wf["direct"], wf["source"], wf["versionSpec"]) == (True, "cpm", None)
    common = uses[("diagrid-labs/dotnet-demo", "pkg:nuget/dapr.common", "1.16.1")]
    assert (common["direct"], common["source"]) == (False, "nuget.org")
    assert {"repo": None, "from": "pkg:nuget/dapr.workflow", "fromVersion": "1.16.1",
            "to": "pkg:nuget/dapr.common", "toVersion": "1.16.1", "source": "nuget.org"} in doc["links"]
    # A package known only from a registry link takes the registry's display name.
    pkgs = {p["id"]: p for p in doc["packages"]}
    assert pkgs["pkg:nuget/dapr.common"] == {"id": "pkg:nuget/dapr.common", "ecosystem": "nuget",
                                             "name": "Dapr.Common", "category": "dapr", "family": "Dapr .NET"}


def test_only_build_files_are_fetched(tmp_path):
    seen = []
    handler = make_handler(
        repos=["dotnet-demo"], sboms={"dotnet-demo": dotnet_sbom("diagrid-labs/dotnet-demo")},
        trees={"dotnet-demo": ["Directory.Packages.props", "README.md", "src/pom.xml.bak"]},
        contents={("dotnet-demo", "Directory.Packages.props"): PROPS}, seen=seen)
    collect(client(tmp_path, handler), ["diagrid-labs"])
    fetched = [u for u in seen if "/contents/" in u]
    assert len(fetched) == 1 and "Directory.Packages.props" in fetched[0]


def test_tree_is_not_fetched_without_sbom(tmp_path):
    seen = []
    handler = make_handler(repos=["empty"], seen=seen)
    doc = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert doc["repos"][0]["status"] == "no-graph"
    assert not any("/git/trees/" in u for u in seen)


def test_collect_records_no_graph_repo(tmp_path):
    handler = make_handler(repos=["no-sbom"])
    doc = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert doc["repos"][0]["status"] == "no-graph"
    assert doc["uses"] == []


def test_one_failing_repo_does_not_stop_the_run(tmp_path, capsys):
    handler = make_handler(repos=["good", "bad"], sboms={"good": SBOM_LOCKED, "bad": 500})
    doc = collect(client(tmp_path, handler), ["diagrid-labs"])
    statuses = {r["id"]: r["status"] for r in doc["repos"]}
    assert statuses == {"diagrid-labs/bad": "error", "diagrid-labs/good": "ok"}
    assert all(u["repo"] == "diagrid-labs/good" for u in doc["uses"])
    err = capsys.readouterr().err
    assert "diagrid-labs/bad" in err and "HttpError" in err
    assert "Bearer" not in err


def test_only_repo_limits_the_run(fake_client):
    doc = collect(fake_client, ["diagrid-labs"], only_repo="diagrid-labs/py-demo")
    assert [r["id"] for r in doc["repos"]] == ["diagrid-labs/py-demo"]
    assert {u["repo"] for u in doc["uses"]} == {"diagrid-labs/py-demo"}


def test_packages_are_unique_and_classified(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    ids = [p["id"] for p in doc["packages"]]
    assert ids == sorted(set(ids))
    pkgs = {p["id"]: p for p in doc["packages"]}
    assert pkgs["pkg:pypi/diagrid"]["category"] == "diagrid"
    assert pkgs["pkg:pypi/dapr"]["category"] == "dapr"
    assert pkgs["pkg:pypi/pydantic"]["category"] == "external"
    assert pkgs["pkg:nuget/dapr.workflow"]["name"] == "Dapr.Workflow"
    # Every package referenced by a use or a link has an entry.
    referenced = {u["package"] for u in doc["uses"]}
    referenced |= {link["from"] for link in doc["links"]} | {link["to"] for link in doc["links"]}
    assert referenced <= set(pkgs)


def test_uses_are_deduplicated_preferring_direct(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    keys = [(u["repo"], u["package"], u["version"]) for u in doc["uses"]]
    assert len(keys) == len(set(keys))
    dapr = [u for u in doc["uses"] if u["repo"] == "diagrid-labs/py-demo" and u["package"] == "pkg:pypi/dapr"]
    assert len(dapr) == 1 and dapr[0]["direct"] is True


def test_output_is_sorted(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    use_keys = [(u["repo"], u["package"], u["version"] or "") for u in doc["uses"]]
    assert use_keys == sorted(use_keys)
    link_keys = [(link["repo"] or "", link["from"], link["to"]) for link in doc["links"]]
    assert link_keys == sorted(link_keys)


def test_registry_failures_are_logged_and_counted(tmp_path, capsys):
    url = "https://api.nuget.org/v3-flatcontainer/dapr.workflow/1.16.1/dapr.workflow.nuspec"
    handler = make_handler(
        repos=["dotnet-demo"], sboms={"dotnet-demo": dotnet_sbom("diagrid-labs/dotnet-demo")},
        trees={"dotnet-demo": ["Directory.Packages.props"]},
        contents={("dotnet-demo", "Directory.Packages.props"): PROPS},
        extra={url: httpx.Response(503)})
    doc = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert registry.failed_count() == 1
    err = capsys.readouterr().err
    assert "Dapr.Workflow" in err or "dapr.workflow" in err
    assert "1.16.1" in err and "503" in err
    assert "failed registry lookups: 1" in summary(doc, failed_lookups=registry.failed_count())


def doc_with(unknown=0, ranges=0):
    uses = [{"repo": "o/r", "package": f"pkg:pypi/u{i}", "version": None, "versionSpec": None,
             "direct": True, "source": "sbom"} for i in range(unknown)]
    uses += [{"repo": "o/r", "package": f"pkg:pypi/r{i}", "version": None, "versionSpec": ">=1",
              "direct": True, "source": "sbom"} for i in range(ranges)]
    uses.append({"repo": "o/r", "package": "pkg:pypi/dapr", "version": "1.0", "versionSpec": None,
                 "direct": True, "source": "sbom"})
    packages = [{"id": u["package"], "ecosystem": "pypi", "name": u["package"][9:],
                 "category": "dapr" if u["package"] == "pkg:pypi/dapr" else "external"} for u in uses]
    return {"generatedAt": "2026-12-15T00:00:00Z", "orgs": ["o"],
            "repos": [{"id": "o/r", "org": "o", "url": "u", "language": None, "ref": "main", "sha": None,
                       "status": "ok"},
                      {"id": "o/s", "org": "o", "url": "u", "language": None, "ref": "main", "sha": None,
                       "status": "no-graph"}],
            "packages": packages, "uses": uses, "links": []}


def test_summary_counts_unknown_and_range_versions_separately():
    s = summary(doc_with(unknown=2, ranges=3))
    assert "unknown versions: 2" in s and "range-only versions: 3" in s


def test_summary_lists_status_category_and_ecosystem_counts():
    s = summary(doc_with(unknown=1, ranges=1))
    assert "repos: 2 (ok 1, no-graph 1, error 0)" in s
    assert "unique packages: 3 (diagrid 0, dapr 1, external 2)" in s
    assert "package uses by category: diagrid 0, dapr 1, external 2" in s
    assert "package uses by ecosystem: pypi 3" in s
    assert "repos using a Dapr package: 1" in s
    assert "failed registry lookups: 0" in s


def test_transport_error_in_registry_lookup_does_not_abort_the_run(tmp_path, capsys):
    url = "https://api.nuget.org/v3-flatcontainer/dapr.workflow/1.16.1/dapr.workflow.nuspec"
    handler = make_handler(
        repos=["dotnet-demo"], sboms={"dotnet-demo": dotnet_sbom("diagrid-labs/dotnet-demo")},
        trees={"dotnet-demo": ["Directory.Packages.props"]},
        contents={("dotnet-demo", "Directory.Packages.props"): PROPS},
        extra={url: httpx.ConnectError("connection refused")})
    doc = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert doc["repos"][0]["status"] == "ok"
    assert "failed registry lookups: 1" in summary(doc, failed_lookups=registry.failed_count())
    err = capsys.readouterr().err
    assert "network error" in err and "Bearer" not in err


def test_commits_and_sbom_are_always_fetched_live(tmp_path):
    seen = []
    sboms = {"py-demo": SBOM_LOCKED}
    handler = make_handler(repos=["py-demo"], sboms=sboms, trees={"py-demo": ["pom.xml"]},
                           contents={("py-demo", "pom.xml"): "<project></project>"}, seen=seen)
    first = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert any(u["package"] == "pkg:pypi/dapr" for u in first["uses"])
    sboms["py-demo"] = {"sbom": {"packages": [], "relationships": []}}
    second = collect(client(tmp_path, handler), ["diagrid-labs"])
    assert second["uses"] == []
    assert sum("/dependency-graph/sbom" in u for u in seen) == 2
    assert sum("/commits/main" in u for u in seen) == 2
    assert sum("/git/trees/" in u for u in seen) == 1
    assert sum("/contents/" in u for u in seen) == 1


def test_dedupe_keeps_direct_row_over_earlier_transitive_row():
    transitive = Use("o/r", "pkg:nuget/a", "1.0", None, False, "nuget.org")
    direct = Use("o/r", "pkg:nuget/a", "1.0", "[1.0, )", True, "cpm")
    assert dedupe_uses([transitive, direct]) == [direct]
    assert dedupe_uses([direct, transitive]) == [direct]


def test_schema_rejects_build_file_sources_on_links():
    doc = {"generatedAt": "2026-12-15T00:00:00Z", "orgs": ["o"], "repos": [], "packages": [], "uses": [],
           "links": [{"repo": None, "from": "pkg:nuget/a", "fromVersion": "1", "to": "pkg:nuget/b",
                      "toVersion": "1", "source": "cpm"}]}
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(doc, SCHEMA)
    doc["links"][0]["source"] = "nuget.org"
    jsonschema.validate(doc, SCHEMA)


def test_dedupe_keeps_distinct_ranges_when_version_is_unknown():
    a = Use("o/r", "pkg:npm/x", None, "^1.0.0", True, "sbom")
    b = Use("o/r", "pkg:npm/x", None, "^2.0.0", True, "sbom")
    assert dedupe_uses([a, b]) == [a, b]
    assert dedupe_uses([a, a]) == [a]


def test_packages_carry_a_family_and_externals_have_none(fake_client):
    doc = collect(fake_client, ["diagrid-labs"])
    jsonschema.validate(doc, SCHEMA)
    pkgs = doc["packages"]
    assert all("family" in p for p in pkgs)
    assert all((p["family"] is None) == (p["category"] == "external") for p in pkgs)
    assert any(p["family"] for p in pkgs)


def test_summary_lists_repos_per_family():
    doc = doc_with(unknown=0, ranges=0)
    for p in doc["packages"]:
        p["family"] = None if p["category"] == "external" else "Dapr Python"
    assert "repos per family: Dapr Python " in summary(doc)
