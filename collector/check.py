"""Command line entry point: `uv run check-graph`.

The gate between collecting and publishing. A run that half-failed still writes a graph, and
publishing it would quietly tell a reader that nothing uses a package. Every problem is printed
to stderr and the exit code is 1, so the workflow stops before the site is built.
"""

import argparse
import json
import sys
from pathlib import Path

import jsonschema

# A collapse, not normal drift: the real graph holds 81 repos and about 4,000 packages.
MIN_REPOS = 50
MIN_PACKAGES = 500
# "Which repos use this package" is answered from `uses`; an empty one is a page that says nobody
# uses anything. Today's graph holds about 18,000.
MIN_USES = 2000
# A total deps.dev outage: every Dapr and Diagrid package lost its latest version, so the Versions
# views would show nothing to act on. A partial failure deliberately passes — the rows that kept a
# latest still work, and the alternative is leaving a stale site up whenever one lookup fails.
MIN_LATEST_PACKAGES = 20
# Schema errors come in families; the first few say enough to find the cause.
MAX_SCHEMA_PROBLEMS = 5

SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "schema" / "graph.schema.json").read_text(encoding="utf-8"))


def _items(doc: dict, key: str) -> list:
    value = doc.get(key)
    return value if isinstance(value, list) else []


def problems(doc: dict) -> list[str]:
    """Why this graph should not be published, one short line each. Empty when it is fit."""
    found = []
    for error in list(jsonschema.Draft202012Validator(SCHEMA).iter_errors(doc))[:MAX_SCHEMA_PROBLEMS]:
        where = "/".join(str(part) for part in error.absolute_path) or "the document"
        found.append(f"schema: {where}: {error.message}")
    read = sum(1 for repo in _items(doc, "repos") if isinstance(repo, dict) and repo.get("status") == "ok")
    if read < MIN_REPOS:
        found.append(f"only {read} repos were read, need at least {MIN_REPOS}")
    packages = len(_items(doc, "packages"))
    if packages < MIN_PACKAGES:
        found.append(f"only {packages} packages, need at least {MIN_PACKAGES}")
    uses = len(_items(doc, "uses"))
    if uses < MIN_USES:
        found.append(f"only {uses} uses, need at least {MIN_USES}")
    ours = [p for p in _items(doc, "packages")
            if isinstance(p, dict) and p.get("category") in ("diagrid", "dapr")]
    if len(ours) >= MIN_LATEST_PACKAGES and not any(p.get("latest") for p in ours):
        found.append(f"none of the {len(ours)} Dapr and Diagrid packages has a latest version")
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="check-graph", description="Check a collected graph is fit to publish.")
    parser.add_argument("path", nargs="?", default="data/graph.json", help="the graph file to check")
    args = parser.parse_args(argv)

    path = Path(args.path)
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except OSError as e:
        print(f"error: cannot read {path}: {e.strerror or e}", file=sys.stderr)
        return 1
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        # A write cut off mid-character raises UnicodeDecodeError before json sees the text.
        print(f"error: {path} is not readable as UTF-8 JSON: {e}", file=sys.stderr)
        return 1

    found = problems(doc) if isinstance(doc, dict) else [f"{path} does not hold a JSON object"]
    for line in found:
        print(f"error: {line}", file=sys.stderr)
    if found:
        print(f"{path} is not fit to publish", file=sys.stderr)
        return 1

    read = sum(1 for repo in doc["repos"] if repo.get("status") == "ok")
    print(f"{path}: {read} repos read, {len(doc['packages'])} packages, {len(doc['uses'])} uses, "
          f"generated at {doc['generatedAt']}")
    return 0
