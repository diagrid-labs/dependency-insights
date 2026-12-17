"""The publishing workflow's promises, read from the YAML itself."""

from pathlib import Path

import yaml

ROOT = Path(__file__).parent.parent
WF = yaml.safe_load((ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8"))
# YAML 1.1 reads the unquoted key `on` as the boolean True, which is how PyYAML returns it.
TRIGGERS = WF.get("on", WF.get(True))


def test_it_runs_weekly_on_merge_and_by_hand():
    assert "0 6 * * 1" in [s["cron"] for s in TRIGGERS["schedule"]]
    assert TRIGGERS["push"]["branches"] == ["main"]
    assert "workflow_dispatch" in TRIGGERS


def test_it_may_deploy_pages_and_serialises_runs():
    assert WF["permissions"]["pages"] == "write"
    assert WF["permissions"]["id-token"] == "write"
    assert WF["concurrency"]["group"] == "pages"
    assert WF["concurrency"]["cancel-in-progress"] is False


def test_the_gate_runs_before_the_artifact_is_uploaded():
    steps = WF["jobs"]["build"]["steps"]
    gate = next(i for i, s in enumerate(steps) if "check-graph" in str(s.get("run", "")))
    upload = next(i for i, s in enumerate(steps) if "upload-pages-artifact" in str(s.get("uses", "")))
    assert gate < upload


def test_the_site_build_does_not_need_an_exec_bit():
    # Git for Windows cannot record one, so the script is run through bash rather than executed.
    steps = WF["jobs"]["build"]["steps"]
    assert any(s.get("run") == "bash scripts/build-site.sh _site" for s in steps)


def test_a_stalled_run_cannot_hold_the_pages_group_for_hours():
    assert WF["jobs"]["build"]["timeout-minutes"] == 30
    assert WF["jobs"]["deploy"]["timeout-minutes"] == 10


def test_deploy_waits_for_build():
    assert WF["jobs"]["deploy"]["needs"] == "build"
