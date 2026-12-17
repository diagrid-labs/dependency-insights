import json

from collector.check import main, problems


def doc(repos=60, packages=600, uses=2500, status="ok"):
    return {
        "generatedAt": "2026-12-17T06:00:00Z",
        "orgs": ["diagridio", "diagrid-labs"],
        "repos": [{"id": f"diagrid-labs/r{i}", "org": "diagrid-labs", "url": f"https://github.com/diagrid-labs/r{i}",
                   "language": "Python", "ref": "main", "sha": "a" * 40, "status": status} for i in range(repos)],
        "packages": [{"id": f"pkg:pypi/p{i}", "ecosystem": "pypi", "name": f"p{i}", "category": "external"}
                     for i in range(packages)],
        "uses": [{"repo": f"diagrid-labs/r{i % repos}", "package": f"pkg:pypi/p{i % packages}",
                  "version": "1.0.0", "versionSpec": None, "direct": True, "source": "sbom"}
                 for i in range(uses)],
        "links": [],
    }


def test_a_full_graph_has_no_problems():
    assert problems(doc()) == []


def test_too_few_usable_repos_is_a_problem():
    assert any("repos" in p for p in problems(doc(repos=49)))
    assert any("repos" in p for p in problems(doc(repos=60, status="error")))  # present but unusable


def test_too_few_packages_is_a_problem():
    assert any("packages" in p for p in problems(doc(packages=499)))


def test_a_graph_where_nothing_uses_anything_is_a_problem():
    assert any("uses" in p for p in problems(doc(uses=0)))


def test_a_value_the_schema_forbids_is_a_problem():
    bad = doc()
    bad["packages"][0]["category"] = "nope"
    assert problems(bad) != []


def test_main_reports_a_file_that_is_not_there(tmp_path, capsys):
    assert main([str(tmp_path / "nope.json")]) == 1
    assert capsys.readouterr().err.strip() != ""


def test_main_reports_a_file_that_is_not_json(tmp_path):
    p = tmp_path / "graph.json"
    p.write_text("not json", encoding="utf-8")
    assert main([str(p)]) == 1


def test_main_reports_a_file_that_is_not_utf8(tmp_path, capsys):
    p = tmp_path / "graph.json"
    p.write_bytes(b'{"generatedAt":"caf\xc3')  # a write cut off mid-character
    assert main([str(p)]) == 1
    assert "Traceback" not in capsys.readouterr().err


def test_main_accepts_a_good_graph(tmp_path):
    p = tmp_path / "graph.json"
    p.write_text(json.dumps(doc()), encoding="utf-8")
    assert main([str(p)]) == 0
