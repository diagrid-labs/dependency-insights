import json
from pathlib import Path

from collector.model import Link
from collector.sbom import parse_sbom

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str) -> dict:
    """Fixtures keep the API's {"sbom": {...}} shape; parse_sbom takes the inner document."""
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))["sbom"]


def test_direct_uses_are_edges_from_root():
    pkgs, uses, links = parse_sbom(load("sbom_locked.json"), "diagrid-labs/agent-durability-demo")
    diagrid = [u for u in uses if u.package == "pkg:pypi/diagrid"]
    assert diagrid and diagrid[0].direct and diagrid[0].version == "0.4.3"


def test_transitive_uses_and_links():
    _, uses, links = parse_sbom(load("sbom_locked.json"), "diagrid-labs/agent-durability-demo")
    # The real root depends directly on dapr-ext-workflow AND diagrid pulls it in.
    assert Link("diagrid-labs/agent-durability-demo", "pkg:pypi/diagrid", "0.4.3",
                "pkg:pypi/dapr-ext-workflow", "1.17.3", "sbom") in links
    assert any(u.package == "pkg:pypi/dapr-ext-workflow" and u.direct for u in uses)
    # durabletask-dapr is reached only through dapr-ext-workflow, never from the root.
    dt = [u for u in uses if u.package == "pkg:pypi/durabletask-dapr"]
    assert dt and all(not u.direct for u in dt)
    assert Link("diagrid-labs/agent-durability-demo", "pkg:pypi/dapr-ext-workflow", "1.17.3",
                "pkg:pypi/durabletask-dapr", "0.17.4", "sbom") in links


def test_same_package_version_can_be_both_direct_and_transitive():
    # parse_sbom reports what each SPDX element says; a later task collapses the dual case.
    _, uses, _ = parse_sbom(load("sbom_locked.json"), "diagrid-labs/agent-durability-demo")
    # Real data: dapr-agents 1.0.1 is a root dependency and also a dependency of diagrid.
    dual = {u.direct for u in uses
            if u.package == "pkg:pypi/dapr-agents" and u.version == "1.0.1"}
    assert dual == {True, False}


def test_root_and_github_purls_are_not_packages():
    pkgs, uses, _ = parse_sbom(load("sbom_locked.json"), "diagrid-labs/agent-durability-demo")
    assert not any(p.ecosystem == "github" for p in pkgs)
    assert not any(u.package.startswith("pkg:github/") for u in uses)


def test_packages_and_uses_are_deduplicated():
    pkgs, uses, links = parse_sbom(load("sbom_locked.json"), "diagrid-labs/agent-durability-demo")
    assert len({p.id for p in pkgs}) == len(pkgs)
    assert len(set(uses)) == len(uses)
    assert len(set(links)) == len(links)
    # the real SBOM lists dapr-ext-workflow 1.17.3 under two SPDX IDs; it is one Package
    assert len([p for p in pkgs if p.id == "pkg:pypi/dapr-ext-workflow"]) == 1


def test_missing_version_is_null_not_dropped():
    _, uses, _ = parse_sbom(load("sbom_unlocked.json"), "diagrid-labs/dapr-actors")
    actors = [u for u in uses if u.package == "pkg:nuget/dapr.actors.aspnetcore"]
    assert actors and actors[0].version is None
    assert actors[0].version_spec == ">= 0"


def test_ranges_go_in_version_spec():
    _, uses, _ = parse_sbom(load("sbom_unlocked.json"), "diagrid-labs/dapr-actors")
    react = [u for u in uses if u.package == "pkg:npm/react"]
    assert react and react[0].version is None and react[0].version_spec == "^19.2.6"


def test_githubactions_are_kept_and_categorised():
    pkgs, _, _ = parse_sbom(load("sbom_unlocked.json"), "diagrid-labs/dapr-actors")
    assert any(p.ecosystem == "githubactions" for p in pkgs)
    actors = [p for p in pkgs if p.id == "pkg:nuget/dapr.actors.aspnetcore"]
    assert actors and actors[0].category == "dapr"


def test_parse_sbom_without_root_package():
    pkgs, uses, links = parse_sbom(load("sbom_no_root.json"), "x/y")
    assert uses and all(not u.direct for u in uses)  # recorded, none marked direct
