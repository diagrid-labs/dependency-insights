import json
from pathlib import Path

from collector.depsdev import dependencies, expand
from collector.http import HttpError
from collector.model import Link, Use
from collector.nuget import dependencies as nuget_dependencies

FIX = Path(__file__).parent / "fixtures"
NUSPEC = (FIX / "nuspec_diagrid_ai_maf_1.2.0.xml").read_text(encoding="utf-8")

def unique_edges(data):
    """Distinct package-level edges, without self-loops."""
    keys = [n["versionKey"] for n in data["nodes"]]
    return {(keys[e["fromNode"]]["name"], keys[e["fromNode"]].get("version"),
             keys[e["toNode"]]["name"], keys[e["toNode"]].get("version"))
            for e in data["edges"] if keys[e["fromNode"]]["name"] != keys[e["toNode"]]["name"]}


MAVEN = json.loads((FIX / "depsdev_maven_dapr_sdk_workflows_1.16.0.json").read_text(encoding="utf-8"))

MAF = "pkg:nuget/diagrid.ai.microsoft.agentframework"
WORKFLOWS = "pkg:maven/io.dapr:dapr-sdk-workflows"
NUSPEC_URL = "https://api.nuget.org/v3-flatcontainer/{id}/{v}/{id}.nuspec"
DEPSDEV_URL = "https://api.deps.dev/v3/systems/{s}/packages/{n}/versions/{v}:dependencies"


def nuspec(deps: list[tuple[str, str | None]]) -> str:
    body = "".join(
        f'<dependency id="{i}"' + (f' version="{v}"' if v else "") + " />" for i, v in deps
    )
    return (
        '<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd"><metadata>'
        f"<dependencies><group>{body}</group></dependencies></metadata></package>"
    )


class FakeClient:
    def __init__(self, responses: dict[str, object]):
        self.responses = responses
        self.urls: list[str] = []

    def get_json(self, url):
        return self._get(url)

    def get_text(self, url, accept=None):
        return self._get(url)

    def _get(self, url):
        self.urls.append(url)
        out = self.responses.get(url)
        if isinstance(out, Exception):
            raise out
        return out


def maf_client() -> FakeClient:
    url = NUSPEC_URL.format(id="diagrid.ai.microsoft.agentframework", v="1.2.0")
    return FakeClient({url: NUSPEC})


def nuget_url(name: str, version: str) -> str:
    return NUSPEC_URL.format(id=name, v=version)


def test_nuget_dependencies_maps_nuspec_to_links():
    out = nuget_dependencies(maf_client(), "Diagrid.AI.Microsoft.AgentFramework", "1.2.0")
    assert Link(None, MAF, "1.2.0", "pkg:nuget/dapr.workflow", "1.18.4", "nuget.org") in out
    assert Link(None, MAF, "1.2.0", "pkg:nuget/microsoft.agents.ai", "1.9.0", "nuget.org") in out
    assert len(out) == 7  # union of the three groups, de-duplicated by id


def test_nuget_dependencies_none_on_404():
    assert nuget_dependencies(FakeClient({}), "nope", "1.0.0") is None


def test_nuget_version_ranges():
    client = FakeClient({
        nuget_url("a", "1.0.0"): nuspec([
            ("exact", "1.18.4"), ("inclusive", "[1.18.4, )"), ("exclusive", "(1.0, 2.0)"),
            ("upper", "(, 2.0]"), ("none", None), ("pinned", "[2.0.0]"),
        ])
    })
    out = {l.to_pkg: l.to_version for l in nuget_dependencies(client, "a", "1.0.0")}
    assert out == {
        "pkg:nuget/exact": "1.18.4", "pkg:nuget/inclusive": "1.18.4", "pkg:nuget/exclusive": None,
        "pkg:nuget/upper": None, "pkg:nuget/none": None, "pkg:nuget/pinned": "2.0.0",
    }


def test_nuget_ungrouped_dependencies():
    body = (
        '<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd"><metadata><dependencies>'
        '<dependency id="X" version="1.0.0"/></dependencies></metadata></package>'
    )
    out = nuget_dependencies(FakeClient({nuget_url("a", "1.0.0"): body}), "a", "1.0.0")
    assert [l.to_pkg for l in out] == ["pkg:nuget/x"]


def test_maven_dependencies_maps_graph_to_links():
    url = DEPSDEV_URL.format(s="MAVEN", n="io.dapr%3Adapr-sdk-workflows", v="1.16.0")
    out = dependencies(FakeClient({url: MAVEN}), "maven", "io.dapr:dapr-sdk-workflows", "1.16.0")
    assert Link(None, WORKFLOWS, "1.16.0", "pkg:maven/com.fasterxml.jackson.core:jackson-core",
                "2.16.1", "deps.dev") in out
    assert len(out) == len(set(out)) == len(unique_edges(MAVEN))


def test_maven_dependencies_none_on_404():
    assert dependencies(FakeClient({}), "maven", "a:b", "1.0") is None


def test_expand_adds_indirect_uses_for_each_repo():
    uses = [Use("a", MAF, "1.2.0", None, True, "sbom"), Use("b", MAF, "1.2.0", None, True, "sbom")]
    new_uses, new_links = expand(maf_client(), uses, [])
    assert {u.repo for u in new_uses if u.package == "pkg:nuget/dapr.workflow"} == {"a", "b"}
    assert all(not u.direct and u.source == "nuget.org" for u in new_uses)
    assert all(u.version for u in new_uses)
    assert len(new_uses) == len(set(new_uses))
    assert Link(None, MAF, "1.2.0", "pkg:nuget/dapr.workflow", "1.18.4", "nuget.org") in new_links


def test_expand_maven_uses_depsdev_source():
    url = DEPSDEV_URL.format(s="MAVEN", n="io.dapr%3Adapr-sdk-workflows", v="1.16.0")
    uses = [Use("a", WORKFLOWS, "1.16.0", None, True, "sbom")]
    new_uses, new_links = expand(FakeClient({url: MAVEN}), uses, [])
    assert new_uses and all(not u.direct and u.source == "deps.dev" and u.repo == "a" for u in new_uses)
    assert len(new_links) == len(unique_edges(MAVEN))
    assert not any(u.package == WORKFLOWS for u in new_uses)


def test_expand_only_looks_up_nuget_maven_cargo():
    uses = [Use("r", "pkg:pypi/leaf", "1.0", None, False, "sbom"),
            Use("r", "pkg:npm/leaf", "1.0", None, False, "sbom"),
            Use("r", MAF, "1.2.0", None, True, "sbom")]
    client = maf_client()
    expand(client, uses, [])
    assert client.urls and all("pypi" not in u and "npm" not in u and "leaf" not in u for u in client.urls)


def test_expand_skips_packages_with_sbom_links_or_unknown_version():
    uses = [Use("r", MAF, "1.2.0", None, True, "sbom"), Use("r", "pkg:nuget/other", None, "^1", True, "sbom")]
    links = [Link("r", MAF, "1.2.0", "pkg:nuget/dapr.workflow", "1.18.4", "sbom")]
    client = maf_client()
    assert expand(client, uses, links) == ([], [])
    assert client.urls == []


def test_expand_recurses_transitively_and_terminates_on_cycle():
    client = FakeClient({
        nuget_url("a", "1.0.0"): nuspec([("b", "[1.0.0, )")]),
        nuget_url("b", "1.0.0"): nuspec([("c", "2.0.0")]),
        nuget_url("c", "2.0.0"): nuspec([("a", "1.0.0"), ("unknown", "(1.0, 2.0)")]),
    })
    new_uses, new_links = expand(client, [Use("r", "pkg:nuget/a", "1.0.0", None, True, "sbom")], [])
    assert {(u.package, u.version) for u in new_uses} == {
        ("pkg:nuget/b", "1.0.0"), ("pkg:nuget/c", "2.0.0"), ("pkg:nuget/unknown", None)}
    assert len(new_links) == 4 and len(set(new_links)) == 4
    assert client.urls.count(nuget_url("a", "1.0.0")) == 1


def test_expand_survives_http_error_for_one_package():
    bad = DEPSDEV_URL.format(s="MAVEN", n="io.dapr%3Adapr-sdk-workflows", v="1.16.0")
    client = FakeClient({bad: HttpError(500, bad),
                         nuget_url("diagrid.ai.microsoft.agentframework", "1.2.0"): NUSPEC})
    uses = [Use("a", WORKFLOWS, "1.16.0", None, True, "sbom"), Use("a", MAF, "1.2.0", None, True, "sbom")]
    new_uses, new_links = expand(client, uses, [])
    assert Link(None, MAF, "1.2.0", "pkg:nuget/dapr.workflow", "1.18.4", "nuget.org") in new_links
    assert any(u.package == "pkg:nuget/dapr.workflow" for u in new_uses)
    assert not any(l.from_pkg == WORKFLOWS for l in new_links)


def test_dependencies_none_on_http_error():
    url = nuget_url("a", "1.0.0")
    assert nuget_dependencies(FakeClient({url: HttpError(429, url)}), "a", "1.0.0") is None
    url = DEPSDEV_URL.format(s="MAVEN", n="a%3Ab", v="1.0")
    assert dependencies(FakeClient({url: HttpError(503, url)}), "maven", "a:b", "1.0") is None


def test_depsdev_drops_self_loops():
    data = {"nodes": [{"versionKey": {"name": "a:b", "version": "1"}},
                      {"versionKey": {"name": "a:b", "version": "1"}},
                      {"versionKey": {"name": "c:d", "version": "2"}}],
            "edges": [{"fromNode": 0, "toNode": 1}, {"fromNode": 0, "toNode": 2}]}
    url = DEPSDEV_URL.format(s="MAVEN", n="a%3Ab", v="1")
    out = dependencies(FakeClient({url: data}), "maven", "a:b", "1")
    assert [(l.from_pkg, l.to_pkg) for l in out] == [("pkg:maven/a:b", "pkg:maven/c:d")]


def test_nuget_floating_version_is_none_and_not_recursed():
    client = FakeClient({nuget_url("a", "1.0.0"): nuspec([("fl", "1.*"), ("fl2", "[1.*, )")])})
    new_uses, new_links = expand(client, [Use("r", "pkg:nuget/a", "1.0.0", None, True, "sbom")], [])
    assert {(l.to_pkg, l.to_version) for l in new_links} == {("pkg:nuget/fl", None), ("pkg:nuget/fl2", None)}
    assert client.urls == [nuget_url("a", "1.0.0")]


def test_nuget_range_edge_cases():
    client = FakeClient({nuget_url("a", "1.0.0"): nuspec([("half", "[1.0, 2.0)"), ("pad", "[ 1.0 , )")])})
    out = {l.to_pkg: l.to_version for l in nuget_dependencies(client, "a", "1.0.0")}
    assert out == {"pkg:nuget/half": "1.0", "pkg:nuget/pad": "1.0"}


def test_nuget_walk_keeps_links_when_transitive_nuspec_missing():
    client = FakeClient({nuget_url("a", "1.0.0"): nuspec([("b", "1.0.0")])})
    new_uses, new_links = expand(client, [Use("r", "pkg:nuget/a", "1.0.0", None, True, "sbom")], [])
    assert [(l.from_pkg, l.to_pkg) for l in new_links] == [("pkg:nuget/a", "pkg:nuget/b")]
    assert {u.package for u in new_uses} == {"pkg:nuget/b"}


def test_nuget_walk_depth_cap():
    responses = {nuget_url(f"p{i}", "1.0.0"): nuspec([(f"p{i + 1}", "1.0.0")]) for i in range(20)}
    client = FakeClient(responses)
    expand(client, [Use("r", "pkg:nuget/p0", "1.0.0", None, True, "sbom")], [])
    assert len(client.urls) == 10


def test_failed_lookups_are_logged_and_counted(capsys):
    from collector import registry
    registry.reset()
    url = DEPSDEV_URL.format(s="MAVEN", n="io.dapr%3Adapr-sdk-workflows", v="1.16.0")
    nuspec_url = NUSPEC_URL.format(id="dapr.workflow", v="1.16.1")
    client = FakeClient({url: HttpError(500, url), nuspec_url: HttpError(502, nuspec_url)})
    assert dependencies(client, "maven", "io.dapr:dapr-sdk-workflows", "1.16.0") is None
    assert nuget_dependencies(client, "Dapr.Workflow", "1.16.1") is None
    assert registry.failed_count() == 2
    err = capsys.readouterr().err.splitlines()
    assert len(err) == 2
    assert "io.dapr:dapr-sdk-workflows" in err[0] and "1.16.0" in err[0] and "500" in err[0]
    assert "Dapr.Workflow" in err[1] and "1.16.1" in err[1] and "502" in err[1]


def test_transport_errors_are_logged_and_counted(capsys):
    import httpx
    from collector import registry
    registry.reset()
    url = DEPSDEV_URL.format(s="MAVEN", n="a%3Ab", v="1.0")
    nuspec_url = NUSPEC_URL.format(id="a", v="1.0.0")
    client = FakeClient({url: httpx.ConnectError("refused"), nuspec_url: httpx.RemoteProtocolError("eof")})
    assert dependencies(client, "maven", "a:b", "1.0") is None
    assert nuget_dependencies(client, "a", "1.0.0") is None
    assert registry.failed_count() == 2
    assert capsys.readouterr().err.count("network error") == 2


def test_registry_display_names_are_recorded():
    from collector import registry
    registry.reset()
    client = FakeClient({NUSPEC_URL.format(id="a", v="1.0.0"): nuspec([("Some.Package", "1.0.0")])})
    nuget_dependencies(client, "a", "1.0.0")
    assert registry.display_name("pkg:nuget/some.package") == "Some.Package"
    data = {"nodes": [{"versionKey": {"name": "a:b", "version": "1"}},
                      {"versionKey": {"name": "c:D", "version": "2"}}],
            "edges": [{"fromNode": 0, "toNode": 1}]}
    dependencies(FakeClient({DEPSDEV_URL.format(s="MAVEN", n="a%3Ab", v="1"): data}), "maven", "a:b", "1")
    assert registry.display_name("pkg:maven/c:D") == "c:D"
    assert registry.display_name("pkg:maven/nope") is None


def _groups(*groups: tuple[str | None, str]) -> str:
    inner = "".join(
        (f'<group targetFramework="{t}">' if t else "<group>") + deps + "</group>" for t, deps in groups
    )
    return (
        '<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd"><metadata>'
        f"<dependencies>{inner}</dependencies></metadata></package>"
    )


def _deps_of(body: str) -> dict:
    links = nuget_dependencies(FakeClient({nuget_url("a", "1.0.0"): body}), "a", "1.0.0")
    return {l.to_pkg: l.to_version for l in links}


def test_nuget_uses_only_the_newest_framework_group():
    body = _groups(
        ("net8.0", '<dependency id="X" version="[8.0.0, )"/><dependency id="Old" version="1.0.0"/>'),
        ("net10.0", '<dependency id="X" version="[10.0.1, )"/><dependency id="Y" version="(1.0, )"/>'),
        ("net9.0", '<dependency id="X" version="9.0.2"/>'),
    )
    assert _deps_of(body) == {"pkg:nuget/x": "10.0.1", "pkg:nuget/y": None}


def test_nuget_framework_order_standard_beats_framework():
    body = _groups(
        (".NETFramework4.6.2", '<dependency id="System.Memory" version="4.5.5"/>'),
        (".NETStandard2.0", '<dependency id="Std" version="2.0.0"/>'),
        ("net48", '<dependency id="Legacy" version="1.0.0"/>'),
    )
    assert _deps_of(body) == {"pkg:nuget/std": "2.0.0"}


def test_nuget_modern_net_beats_core_and_untargeted_group():
    body = _groups(
        (None, '<dependency id="Any" version="1.0.0"/>'),
        ("netcoreapp3.1", '<dependency id="Core" version="3.1.0"/>'),
        ("net6.0-windows7.0", '<dependency id="Modern" version="6.0.0"/>'),
    )
    assert _deps_of(body) == {"pkg:nuget/modern": "6.0.0"}


def test_nuget_untargeted_group_used_when_alone():
    assert _deps_of(_groups((None, '<dependency id="Any" version="1.0.0"/>'))) == {"pkg:nuget/any": "1.0.0"}
