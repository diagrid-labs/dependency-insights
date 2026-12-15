from collector.purl import classify, exact_version, package_id, parse


def test_parse_decodes_npm_scope():
    assert parse("pkg:npm/%40diagrid/agent-core@0.2.0") == ("npm", "@diagrid/agent-core", "0.2.0")


def test_parse_maven_uses_group_colon_artifact():
    assert parse("pkg:maven/io.dapr/dapr-sdk@1.16.0") == ("maven", "io.dapr:dapr-sdk", "1.16.0")


def test_parse_golang_keeps_module_path():
    assert parse("pkg:golang/github.com/dapr/go-sdk@v1.13.0")[1] == "github.com/dapr/go-sdk"


def test_parse_without_version():
    assert parse("pkg:pypi/requests") == ("pypi", "requests", None)


def test_parse_strips_qualifiers_and_subpath():
    assert parse("pkg:maven/io.dapr/dapr-sdk@1.16.0?type=jar#sub/path") == (
        "maven", "io.dapr:dapr-sdk", "1.16.0")
    assert parse("pkg:pypi/requests?foo=bar") == ("pypi", "requests", None)


def test_parse_decodes_generally():
    assert parse("pkg:nuget/Foo%2BBar@1.0.0")[1] == "Foo+Bar"


def test_parse_unknown_ecosystem():
    assert parse("pkg:githubactions/actions/checkout@v4") == ("githubactions", "actions/checkout", "v4")
    assert classify("githubactions", "actions/checkout") == "external"


def test_package_id_normalises_nuget_and_pypi():
    assert package_id("nuget", "Dapr.Workflow") == package_id("nuget", "dapr.workflow") == "pkg:nuget/dapr.workflow"
    assert package_id("pypi", "Dapr_Ext.Workflow") == "pkg:pypi/dapr-ext-workflow"
    assert package_id("golang", "github.com/dapr/go-sdk") == "pkg:golang/github.com/dapr/go-sdk"
    assert package_id("npm", "@Diagrid/Core") == "pkg:npm/@Diagrid/Core"
    assert package_id("maven", "io.dapr:dapr-sdk") == "pkg:maven/io.dapr:dapr-sdk"


def test_classify():
    assert classify("nuget", "Diagrid.AI.Identity") == "diagrid"
    assert classify("nuget", "Dapr.Workflow") == "dapr"
    assert classify("pypi", "dapr-agents") == "dapr"
    assert classify("golang", "github.com/dapr/kit") == "dapr"
    assert classify("golang", "github.com/daprx/foo") == "external"
    assert classify("npm", "@dapr/dapr") == "dapr"
    assert classify("npm", "dapr-client") == "external"
    assert classify("pypi", "requests") == "external"
    assert classify("maven", "io.diagrid.foo:bar") == "diagrid"
    assert classify("cargo", "diagrid-core") == "diagrid"


def test_exact_version():
    assert exact_version("1.17.3") == ("1.17.3", None)
    assert exact_version("v0.2.0") == ("v0.2.0", None)
    assert exact_version("0.63b1") == ("0.63b1", None)
    assert exact_version(">= 1.16") == (None, ">= 1.16")
    assert exact_version("^2.3") == (None, "^2.3")
    assert exact_version(None) == (None, None)


def test_exact_version_wildcards_are_specs():
    assert exact_version("1.x") == (None, "1.x")
    assert exact_version("1.2.x") == (None, "1.2.x")
    assert exact_version("1.2.X") == (None, "1.2.X")
    assert exact_version("1.*") == (None, "1.*")
    assert exact_version("~1.2") == (None, "~1.2")


def test_parse_unencoded_npm_scope_without_version():
    assert parse("pkg:npm/@diagrid/core") == ("npm", "@diagrid/core", None)
    assert parse("pkg:npm/@diagrid/core@1.2.3") == ("npm", "@diagrid/core", "1.2.3")
