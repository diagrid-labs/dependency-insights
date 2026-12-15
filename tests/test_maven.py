from pathlib import Path

import httpx

from collector.http import Client
from collector.maven import central_fetcher, fill, parse_pom, resolve_versions
from collector.model import Use

FIXTURES = Path(__file__).parent / "fixtures" / "maven"


def text(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


CHILD = text("pom_child.xml")
PARENT = text("pom_parent.xml")
BOM = text("pom_bom.xml")
POM_WITH_PROPS = text("pom_props.xml")
CYCLE_A = text("pom_cycle_a.xml")
CYCLE_B = text("pom_cycle_b.xml")

WORKFLOWS = "pkg:maven/io.dapr:dapr-sdk-workflows"


def fetcher(poms: dict[tuple[str, str, str], str]):
    calls: list[tuple[str, str, str]] = []

    def fetch(group: str, artifact: str, version: str):
        calls.append((group, artifact, version))
        body = poms.get((group, artifact, version))
        return parse_pom(body) if body else None

    fetch.calls = calls
    return fetch


def no_fetch(group, artifact, version):
    raise AssertionError(f"unexpected fetch {group}:{artifact}:{version}")


CENTRAL = {
    ("io.diagrid.demo", "demo-parent", "1.0.0"): PARENT,
    ("io.dapr", "dapr-sdk-bom", "1.16.0"): BOM,
}


def test_parse_pom():
    pom = parse_pom(CHILD)
    assert (pom.group, pom.artifact, pom.version) == ("io.diagrid.demo", "demo-app", "1.0.0")
    assert pom.parent == ("io.diagrid.demo", "demo-parent", "1.0.0")
    assert pom.relative_path is None
    assert pom.dependencies == [("io.dapr:dapr-sdk-workflows", None), ("org.example:not-managed", None)]
    parent = parse_pom(PARENT)
    assert parent.properties == {"dapr.version": "1.16.0"}
    assert parent.imports == [("io.dapr", "dapr-sdk-bom", "${dapr.version}")]
    assert parent.managed == {}
    assert parse_pom(BOM).managed["io.dapr:dapr-sdk"] == "${project.version}"


def test_versions_from_parent_and_bom():
    versions = resolve_versions(parse_pom(CHILD), fetcher(CENTRAL), local={})
    assert versions[WORKFLOWS] == "1.16.0"
    assert versions["pkg:maven/io.dapr:dapr-sdk"] == "1.16.0"
    assert "pkg:maven/org.example:not-managed" not in versions


def test_property_versions_resolve():
    versions = resolve_versions(parse_pom(POM_WITH_PROPS), no_fetch, {})
    assert versions["pkg:maven/io.dapr:dapr-sdk"] == "1.16.0"
    assert versions["pkg:maven/io.diagrid.demo:shared"] == "2.0.0"


def test_project_parent_version_resolves():
    pom = parse_pom(CHILD.replace("<artifactId>dapr-sdk-workflows</artifactId>",
                                  "<artifactId>dapr-sdk-workflows</artifactId><version>${project.parent.version}</version>"))
    versions = resolve_versions(pom, fetcher(CENTRAL), {})
    assert versions[WORKFLOWS] == "1.0.0"


def test_child_properties_override_parent():
    child = CHILD.replace("<artifactId>demo-app</artifactId>",
                          "<artifactId>demo-app</artifactId><properties><dapr.version>1.17.0</dapr.version></properties>")
    bom_117 = BOM.replace("<version>1.16.0</version>", "<version>1.17.0</version>", 1)
    poms = dict(CENTRAL)
    poms[("io.dapr", "dapr-sdk-bom", "1.17.0")] = bom_117
    versions = resolve_versions(parse_pom(child), fetcher(poms), {})
    assert versions[WORKFLOWS] == "1.17.0"


def test_own_dependency_management_wins_over_bom_and_parent():
    child = CHILD.replace("<dependencies>", """<dependencyManagement><dependencies>
        <dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk-workflows</artifactId><version>1.15.9</version></dependency>
        </dependencies></dependencyManagement><dependencies>""", 1)
    versions = resolve_versions(parse_pom(child), fetcher(CENTRAL), {})
    assert versions[WORKFLOWS] == "1.15.9"


def test_local_parent_read_from_repo_first():
    central_parent = PARENT.replace("<dapr.version>1.16.0</dapr.version>", "<dapr.version>9.9.9</dapr.version>")
    fetch = fetcher({("io.diagrid.demo", "demo-parent", "1.0.0"): central_parent,
                     ("io.dapr", "dapr-sdk-bom", "1.16.0"): BOM})
    uses = [Use("r", WORKFLOWS, None, None, True, "sbom")]
    out = fill("r", uses, {"pom.xml": PARENT, "app/pom.xml": CHILD}, fetch)
    assert out == [Use("r", WORKFLOWS, "1.16.0", None, True, "maven")]
    assert ("io.diagrid.demo", "demo-parent", "1.0.0") not in fetch.calls


def test_local_parent_found_by_relative_path():
    child = CHILD.replace("<version>1.0.0</version>\n  </parent>",
                          "<version>1.0.0</version>\n    <relativePath>../build/pom.xml</relativePath>\n  </parent>")
    assert parse_pom(child).relative_path == "../build/pom.xml"
    fetch = fetcher({("io.dapr", "dapr-sdk-bom", "1.16.0"): BOM})
    uses = [Use("r", WORKFLOWS, None, None, True, "sbom")]
    decoy = PARENT.replace("<dapr.version>1.16.0</dapr.version>", "<dapr.version>9.9.9</dapr.version>")
    # "a-decoy" sorts first, so only relativePath picks build/pom.xml over it
    out = fill("r", uses, {"a-decoy/pom.xml": decoy, "build/pom.xml": PARENT, "app/pom.xml": child}, fetch)
    assert [u.version for u in out] == ["1.16.0"]


def test_unresolvable_version_stays_null():
    unmanaged = Use("r", "pkg:maven/org.example:not-managed", None, None, True, "sbom")
    out = fill("r", [unmanaged], {"pom.xml": CHILD}, fetcher(CENTRAL))
    assert out == [unmanaged]
    # parent missing from Central too: still no crash, still null
    out = fill("r", [Use("r", WORKFLOWS, None, None, True, "sbom")], {"pom.xml": CHILD}, fetcher({}))
    assert out[0].version is None and out[0].source == "sbom"


def test_parent_cycle_terminates():
    # a's parent is b, b's parent is a. b also defines a property a's dependency uses,
    # so the chain must be walked once (a -> b) and then stop at a.
    cycle_a = CYCLE_A.replace("</dependencies>", """<dependency><groupId>io.dapr</groupId>
        <artifactId>dapr-client</artifactId><version>${client.version}</version></dependency></dependencies>""")
    cycle_b = CYCLE_B.replace("<artifactId>b</artifactId>",
                              "<artifactId>b</artifactId><properties><client.version>1.2.3</client.version></properties>")
    fetch = fetcher({("x", "a", "1"): cycle_a, ("x", "b", "1"): cycle_b})
    versions = resolve_versions(parse_pom(cycle_a), fetch, {})
    assert versions == {"pkg:maven/io.dapr:dapr-client": "1.2.3"}  # dapr-sdk depends on the cycle: stays null
    assert sorted(fetch.calls) == [("x", "a", "1"), ("x", "b", "1")]  # each pom fetched once, then the walk stops
    use = Use("r", "pkg:maven/io.dapr:dapr-sdk", None, None, True, "sbom")
    assert fill("r", [use], {"pom.xml": cycle_a}, fetch) == [use]


def test_bom_import_cycle_terminates():
    looping_bom = BOM.replace("<dependencies>", """<dependencies>
        <dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk-bom</artifactId><version>1.16.0</version>
        <type>pom</type><scope>import</scope></dependency>""", 1)
    poms = dict(CENTRAL)
    poms[("io.dapr", "dapr-sdk-bom", "1.16.0")] = looping_bom
    assert resolve_versions(parse_pom(CHILD), fetcher(poms), {})[WORKFLOWS] == "1.16.0"


def test_conflicting_modules_give_one_row_per_version():
    other = CHILD.replace("<artifactId>demo-app</artifactId>", "<artifactId>other-app</artifactId>").replace(
        "<artifactId>dapr-sdk-workflows</artifactId>",
        "<artifactId>dapr-sdk-workflows</artifactId><version>1.17.0</version>")
    pinned = Use("r", "pkg:maven/a:b", "1", None, True, "sbom")
    uses = [Use("r", WORKFLOWS, None, None, True, "sbom"), pinned]
    out = fill("r", uses, {"a/pom.xml": CHILD, "b/pom.xml": other}, fetcher(CENTRAL))
    assert out[0] == pinned
    assert sorted(u.version for u in out if u.package == WORKFLOWS) == ["1.16.0", "1.17.0"]


def test_central_fetcher_builds_url_and_parses(tmp_path):
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        if request.url.path.endswith("dapr-sdk-bom-1.16.0.pom"):
            return httpx.Response(200, text=BOM)
        return httpx.Response(404)

    client = Client(tmp_path, None, transport=httpx.MockTransport(handler))
    fetch = central_fetcher(client)
    pom = fetch("io.dapr", "dapr-sdk-bom", "1.16.0")
    assert seen[0] == "https://repo1.maven.org/maven2/io/dapr/dapr-sdk-bom/1.16.0/dapr-sdk-bom-1.16.0.pom"
    assert pom is not None and pom.artifact == "dapr-sdk-bom"
    assert fetch("io.dapr", "missing", "1.0") is None


def test_central_fetcher_counts_http_and_network_errors(tmp_path, capsys):
    from collector import registry

    def handler(request: httpx.Request) -> httpx.Response:
        if "broken" in request.url.path:
            raise httpx.ReadTimeout("timed out")
        return httpx.Response(500)

    registry.reset()
    fetch = central_fetcher(Client(tmp_path, None, transport=httpx.MockTransport(handler)))
    assert fetch("io.dapr", "dapr-sdk-bom", "1.16.0") is None
    assert fetch("io.dapr", "broken", "1.0") is None
    assert registry.failed_count() == 2
    err = capsys.readouterr().err
    assert "io.dapr:dapr-sdk-bom 1.16.0 (HTTP 500)" in err
    assert "io.dapr:broken 1.0 (network error" in err


SHARED_PARENT = """<project><groupId>g</groupId><artifactId>p</artifactId><version>1</version>
  <properties><dapr.version>1.16.0</dapr.version></properties></project>"""
SHARED_BOM = """<project><parent><groupId>g</groupId><artifactId>p</artifactId><version>1</version></parent>
  <artifactId>bom</artifactId>
  <dependencyManagement><dependencies>
    <dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk</artifactId><version>${dapr.version}</version></dependency>
  </dependencies></dependencyManagement></project>"""
SHARED_APP = """<project><parent><groupId>g</groupId><artifactId>p</artifactId><version>1</version></parent>
  <artifactId>app</artifactId>
  <dependencyManagement><dependencies>
    <dependency><groupId>g</groupId><artifactId>bom</artifactId><version>1</version><type>pom</type><scope>import</scope></dependency>
  </dependencies></dependencyManagement>
  <dependencies><dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk</artifactId></dependency></dependencies>
</project>"""


def test_bom_sharing_the_importers_parent_keeps_its_properties():
    local = {("g", "p"): parse_pom(SHARED_PARENT), ("g", "bom"): parse_pom(SHARED_BOM)}
    versions = resolve_versions(parse_pom(SHARED_APP), no_fetch, local)
    assert versions["pkg:maven/io.dapr:dapr-sdk"] == "1.16.0"
    uses = [Use("r", "pkg:maven/io.dapr:dapr-sdk", None, None, True, "sbom")]
    out = fill("r", uses, {"pom.xml": SHARED_PARENT, "bom/pom.xml": SHARED_BOM, "app/pom.xml": SHARED_APP}, no_fetch)
    assert [u.version for u in out] == ["1.16.0"]


def test_grandparent_supplies_property():
    # Spring Boot shape: app -> starter-parent -> dependencies (which holds the property and the DM)
    grand = """<project><groupId>s</groupId><artifactId>deps</artifactId><version>3</version>
      <properties><dapr.version>1.16.0</dapr.version></properties>
      <dependencyManagement><dependencies>
        <dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk</artifactId><version>${dapr.version}</version></dependency>
      </dependencies></dependencyManagement></project>"""
    middle = """<project><parent><groupId>s</groupId><artifactId>deps</artifactId><version>3</version></parent>
      <artifactId>starter-parent</artifactId></project>"""
    app = """<project><parent><groupId>s</groupId><artifactId>starter-parent</artifactId><version>3</version></parent>
      <groupId>me</groupId><artifactId>app</artifactId>
      <dependencies><dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk</artifactId></dependency></dependencies>
    </project>"""
    fetch = fetcher({("s", "deps", "3"): grand, ("s", "starter-parent", "3"): middle})
    assert resolve_versions(parse_pom(app), fetch, {})["pkg:maven/io.dapr:dapr-sdk"] == "1.16.0"


def test_empty_relative_path_skips_local_parent_lookup():
    child = CHILD.replace("<version>1.0.0</version>\n  </parent>",
                          "<version>1.0.0</version>\n    <relativePath/>\n  </parent>")
    assert parse_pom(child).relative_path == ""
    decoy = PARENT.replace("<dapr.version>1.16.0</dapr.version>", "<dapr.version>9.9.9</dapr.version>")
    fetch = fetcher({("io.dapr", "dapr-sdk-bom", "1.16.0"): BOM})
    uses = [Use("r", WORKFLOWS, None, None, True, "sbom")]
    # pom.xml is the default ../pom.xml for app/pom.xml; with <relativePath/> it must not win.
    # The group/artifact lookup still finds a/pom.xml (it sorts first).
    out = fill("r", uses, {"a/pom.xml": PARENT, "pom.xml": decoy, "app/pom.xml": child}, fetch)
    assert [u.version for u in out] == ["1.16.0"]


def test_fill_fetches_a_shared_central_bom_once():
    def module(name: str) -> str:
        return f"""<project><groupId>me</groupId><artifactId>{name}</artifactId><version>1</version>
          <dependencyManagement><dependencies>
            <dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk-bom</artifactId><version>1.16.0</version>
            <type>pom</type><scope>import</scope></dependency>
          </dependencies></dependencyManagement>
          <dependencies><dependency><groupId>io.dapr</groupId><artifactId>dapr-sdk</artifactId></dependency></dependencies>
        </project>"""

    fetch = fetcher({("io.dapr", "dapr-sdk-bom", "1.16.0"): BOM})
    uses = [Use("r", "pkg:maven/io.dapr:dapr-sdk", None, None, True, "sbom")]
    out = fill("r", uses, {"a/pom.xml": module("a"), "b/pom.xml": module("b")}, fetch)
    assert [u.version for u in out] == ["1.16.0"]
    assert fetch.calls.count(("io.dapr", "dapr-sdk-bom", "1.16.0")) == 1


def test_unparsable_pom_does_not_stop_the_good_one():
    uses = [Use("r", WORKFLOWS, None, None, True, "sbom")]
    out = fill("r", uses, {"broken/pom.xml": "<project><parent>", "app/pom.xml": CHILD}, fetcher(CENTRAL))
    assert out == [Use("r", WORKFLOWS, "1.16.0", None, True, "maven")]
