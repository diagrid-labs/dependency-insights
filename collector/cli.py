"""Command line entry point: `uv run collect`."""

import argparse
import json
import sys
from pathlib import Path

from . import config, graph, registry
from .http import Client, HttpError, github_token


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="collect", description="Build data/graph.json from GitHub SBOMs.")
    parser.add_argument("--org", action="append", help="organisation to collect (repeatable)")
    parser.add_argument("--repo", help="collect only this repo (owner/name)")
    parser.add_argument("--refresh", action="store_true", help="ignore the HTTP cache")
    parser.add_argument("--out", default="data/graph.json", help="output file")
    parser.add_argument("--cache", default=".cache", help="HTTP cache folder")
    args = parser.parse_args(argv)

    if args.repo and "/" not in args.repo:
        parser.error("--repo takes owner/name")
    orgs = args.org or ([args.repo.split("/", 1)[0]] if args.repo else list(config.ORGS))

    token = github_token()
    if token is None:
        print("no GitHub token found: running unauthenticated, rate-limited to 60 requests/hour", file=sys.stderr)
    client = Client(Path(args.cache), token, refresh=args.refresh)
    try:
        doc = graph.collect(client, orgs, only_repo=args.repo)
    except HttpError as e:
        print(f"error: GitHub returned HTTP {e.status} for {e.url}", file=sys.stderr)
        return 1

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(graph.summary(doc, failed_lookups=registry.failed_count()))
    print(f"wrote {out}")
    return 0 if any(r["status"] == "ok" for r in doc["repos"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
