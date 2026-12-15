from pathlib import Path

from collector.dotnet import fill, parse_central_versions, parse_project_sdks
from collector.model import Use

FIXTURES = Path(__file__).parent / "fixtures" / "dotnet"
PROPS = (FIXTURES / "Directory.Packages.props").read_text(encoding="utf-8")
PROPS_117 = (FIXTURES / "Directory.Packages.1.17.props").read_text(encoding="utf-8")
BUILD_PROPS = (FIXTURES / "Directory.Build.props").read_text(encoding="utf-8")
APPHOST = (FIXTURES / "AppHost.csproj").read_text(encoding="utf-8")
APPHOST_ATTR = (FIXTURES / "AppHostAttr.csproj").read_text(encoding="utf-8")

WORKFLOW = "pkg:nuget/dapr.workflow"


def cpm_use(package: str = WORKFLOW) -> Use:
    # GitHub reports central-package-managed packages with no version and a ">= 0" range.
    return Use("r", package, None, ">= 0", True, "sbom")


def test_parse_central_versions():
    versions = parse_central_versions(PROPS)
    assert versions[WORKFLOW] == "1.16.1"
    assert versions["pkg:nuget/dapr.client"] == "1.16.1"
    # $(Property) values resolve from the same file
    assert versions["pkg:nuget/aspire.hosting.redis"] == "13.6.5"


def test_parse_central_versions_bad_xml_is_empty():
    assert parse_central_versions("<Project><ItemGroup>") == {}


def test_central_versions_fill_null_versions():
    uses = [cpm_use()]
    out = fill("r", uses, {"Directory.Packages.props": PROPS})
    assert [u.version for u in out if u.package == WORKFLOW] == ["1.16.1"]
    assert out[0].source == "cpm"
    assert out[0] == Use("r", WORKFLOW, "1.16.1", None, True, "cpm")


def test_conflicting_props_give_one_row_per_version():
    uses = [cpm_use()]
    out = fill("r", uses, {"a/Directory.Packages.props": PROPS, "b/Directory.Packages.props": PROPS_117})
    rows = [u for u in out if u.package == WORKFLOW]
    assert sorted(u.version for u in rows) == ["1.16.1", "1.17.0"]
    assert all(u.source == "cpm" and u.version_spec is None and u.direct for u in rows)


def test_same_version_in_two_props_gives_one_row():
    out = fill("r", [cpm_use()], {"a/Directory.Packages.props": PROPS, "b/Directory.Packages.props": PROPS})
    assert [u.version for u in out if u.package == WORKFLOW] == ["1.16.1"]


def test_directory_build_props_versions_count():
    out = fill("r", [cpm_use("pkg:nuget/diagrid.aspire.hosting")], {"Directory.Build.props": BUILD_PROPS})
    assert out == [Use("r", "pkg:nuget/diagrid.aspire.hosting", "0.3.0", None, True, "cpm")]


def test_versioned_uses_pass_through_first_in_order():
    pinned_a = Use("r", "pkg:nuget/a", "1.0.0", None, True, "sbom")
    pinned_b = Use("r", "pkg:nuget/b", "2.0.0", None, False, "sbom")
    out = fill("r", [pinned_a, cpm_use(), pinned_b], {"Directory.Packages.props": PROPS})
    assert out[:2] == [pinned_a, pinned_b]
    assert out[2] == Use("r", WORKFLOW, "1.16.1", None, True, "cpm")
    assert len(out) == 3


def test_unresolvable_version_stays_null():
    missing = cpm_use("pkg:nuget/not.pinned")
    out = fill("r", [missing], {"Directory.Packages.props": PROPS})
    assert out == [missing]


def test_project_sdk_becomes_direct_use():
    out = fill("r", [], {"AppHost/AppHost.csproj": APPHOST})
    assert Use("r", "pkg:nuget/aspire.apphost.sdk", "13.6.5", None, True, "project-sdk") in out
    assert len(out) == 1  # Microsoft.NET.Sdk without a version is ignored


def test_parse_project_sdks_attribute_and_element():
    assert parse_project_sdks(APPHOST_ATTR) == [("Aspire.AppHost.Sdk", "13.6.5")]
    assert parse_project_sdks(APPHOST) == [("Aspire.AppHost.Sdk", "13.6.5")]
    assert parse_project_sdks('<Project Sdk="Microsoft.NET.Sdk.Web"></Project>') == []


def test_project_sdk_rows_come_after_filled_rows_and_dedupe():
    out = fill("r", [cpm_use()], {
        "Directory.Packages.props": PROPS,
        "a/AppHost.csproj": APPHOST,
        "b/AppHost.csproj": APPHOST_ATTR,
    })
    assert [u.source for u in out] == ["cpm", "project-sdk"]


def test_properties_from_build_props_expand_in_packages_props():
    build = """<Project><PropertyGroup><DaprVersion>1.16.2</DaprVersion></PropertyGroup></Project>"""
    packages = """<Project><ItemGroup>
      <PackageVersion Include="Dapr.Workflow" Version="$(DaprVersion)" />
    </ItemGroup></Project>"""
    out = fill("r", [cpm_use()], {"Directory.Build.props": build, "src/Directory.Packages.props": packages})
    assert out == [Use("r", WORKFLOW, "1.16.2", None, True, "cpm")]


def test_same_file_property_wins_over_other_files():
    build = """<Project><PropertyGroup><DaprVersion>9.9.9</DaprVersion></PropertyGroup></Project>"""
    packages = """<Project><PropertyGroup><DaprVersion>1.16.2</DaprVersion></PropertyGroup><ItemGroup>
      <PackageVersion Include="Dapr.Workflow" Version="$(DaprVersion)" />
    </ItemGroup></Project>"""
    out = fill("r", [cpm_use()], {"Directory.Build.props": build, "Directory.Packages.props": packages})
    assert out == [Use("r", WORKFLOW, "1.16.2", None, True, "cpm")]
