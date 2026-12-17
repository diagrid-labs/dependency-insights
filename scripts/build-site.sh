#!/usr/bin/env bash
# Assemble the published site: the viewer, the collected graph beside it, and a redirect at the root.
# The viewer loads ../data/graph.json, so data/ has to be viewer/'s sibling.
set -euo pipefail

out=${1:-_site}

if [ ! -f data/graph.json ]; then
  echo "error: data/graph.json is missing — collect before building the site" >&2
  exit 1
fi

rm -rf "$out"
mkdir -p "$out/data"
cp -r viewer "$out/viewer"
rm -rf "$out/viewer/tests"
cp data/graph.json "$out/data/graph.json"

cat > "$out/index.html" <<'HTML'
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Dependency insights</title>
<meta http-equiv="refresh" content="0; url=viewer/">
<p><a href="viewer/">Dependency insights</a></p>
HTML

echo "built $out"
