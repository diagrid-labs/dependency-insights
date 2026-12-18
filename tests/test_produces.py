"""The package names a repo's own manifests declare it publishes."""

import pytest

from collector.produces import is_manifest, produced_ids


def test_pyproject_name():
    assert produced_ids({"pyproject.toml": '[project]\nname = "diagrid-example-adk"\n'}) == {"pkg:pypi/diagrid-example-adk"}


def test_pom_group_and_artifact():
    text = "<project><groupId>io.diagrid</groupId><artifactId>diagrid-spring-ai-core</artifactId></project>"
    assert produced_ids({"pom.xml": text}) == {"pkg:maven/io.diagrid:diagrid-spring-ai-core"}


def test_pom_inherits_the_parent_group():
    text = ("<project><parent><groupId>io.diagrid</groupId><artifactId>p</artifactId><version>1</version></parent>"
            "<artifactId>diagrid-ai-identity</artifactId></project>")
    assert produced_ids({"pom.xml": text}) == {"pkg:maven/io.diagrid:diagrid-ai-identity"}


def test_package_json_name():
    assert produced_ids({"package.json": '{"name": "@diagrid/agent-core"}'}) == {"pkg:npm/@diagrid/agent-core"}


def test_go_mod_module():
    text = "module github.com/diagridio/cloudgrid/sdk/go\n\ngo 1.24\n"
    assert produced_ids({"go.mod": text}) == {"pkg:golang/github.com/diagridio/cloudgrid/sdk/go"}


def test_cargo_toml_name():
    assert produced_ids({"Cargo.toml": '[package]\nname = "diagrid-goose"\n'}) == {"pkg:cargo/diagrid-goose"}


def test_csproj_falls_back_to_the_file_name():
    assert produced_ids({"src/Diagrid.AI.Identity.csproj": "<Project></Project>"}) == {"pkg:nuget/diagrid.ai.identity"}


def test_csproj_package_id_wins():
    text = "<Project><PropertyGroup><PackageId>Diagrid.AI.Other</PackageId></PropertyGroup></Project>"
    assert produced_ids({"src/Thing.csproj": text}) == {"pkg:nuget/diagrid.ai.other"}


def test_many_manifests_in_one_repo():
    files = {"pyproject.toml": '[project]\nname = "diagrid-core"\n',
             "examples/adk/pyproject.toml": '[project]\nname = "diagrid-example-adk"\n'}
    assert produced_ids(files) == {"pkg:pypi/diagrid-core", "pkg:pypi/diagrid-example-adk"}


def test_an_unparseable_manifest_does_not_lose_the_others():
    files = {"a/pyproject.toml": "not [ valid toml",
             "b/pyproject.toml": '[project]\nname = "diagrid-core"\n',
             "c/package.json": "{nope"}
    assert produced_ids(files) == {"pkg:pypi/diagrid-core"}


def test_a_manifest_without_a_name_is_skipped():
    assert produced_ids({"pyproject.toml": '[tool.uv]\nmanaged = true\n'}) == set()


@pytest.mark.parametrize("path", ["pyproject.toml", "sub/pom.xml", "package.json", "go.mod", "Cargo.toml", "src/A.csproj"])
def test_is_manifest(path):
    assert is_manifest(path)


@pytest.mark.parametrize("path", ["README.md", "Directory.Packages.props", "package-lock.json"])
def test_is_not_manifest(path):
    assert not is_manifest(path)
