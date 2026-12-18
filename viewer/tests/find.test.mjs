import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { chainFlow, versionSpread } from "../js/insights.js";
import { findMatches, onFind, notifyFind, reportMatches, countText, drawnFindSet, closedNeighbourhood, litPackages, litPackagesDirect, familyFindSet, litRepos, chainFindSet, chainPathLinks, chainPathSplit, linkSplitText, chainRows, chainExport, litBuckets, versionsLit, dotKey, versionRows, versionsExport } from "../js/find.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/insights.json", import.meta.url), "utf8"));
const ix = buildIndex(fixture);

test("findMatches needs two characters", () => { assert.equal(findMatches(ix, "d"), null); assert.equal(findMatches(ix, " d "), null); });
test("findMatches matches name, id and family", () => {
  assert.deepEqual([...findMatches(ix, "dapr .net").packages].sort(), ["pkg:nuget/dapr.client", "pkg:nuget/dapr.common"]);
  assert.deepEqual([...findMatches(ix, "o2/").repos].sort(), ["o2/d", "o2/e"]);
});
test("findMatches treats the text literally", () => {
  assert.doesNotThrow(() => findMatches(ix, "(*"));
  assert.equal(findMatches(ix, "(*").packages.size, 0);
});
test("findMatches honours the ecosystem filter", () => {
  assert.equal(findMatches(ix, "dapr", { ecosystems: ["npm"] }).packages.size, 0);
});
test("onFind notifies and unsubscribes", () => {
  const seen = [];
  const off = onFind((t) => seen.push(t));
  notifyFind("ab"); off(); notifyFind("cd");
  assert.deepEqual(seen, ["ab"]);
});
test("count text and no-op report without a DOM", () => {
  assert.equal(countText(0), "No matches in this view");
  assert.equal(countText(1), "1 match in this view");
  assert.equal(countText(3), "3 matches in this view");
  assert.equal(countText(null), "");
  assert.doesNotThrow(() => reportMatches(2));
});

test("drawnFindSet keeps the drawn nodes the matches name", () => {
  const nodes = [
    { id: "repo:o2/d", kind: "repo", ref: "o2/d" }, { id: "repo:o1/a", kind: "repo", ref: "o1/a" },
    { id: "pkg:nuget/dapr.client", kind: "package", ref: "pkg:nuget/dapr.client" }, { id: "more:1", kind: "more", ref: null },
  ];
  assert.deepEqual([...drawnFindSet(findMatches(ix, "o2/"), nodes)], ["repo:o2/d"]);
  assert.deepEqual([...drawnFindSet(findMatches(ix, "dapr .net"), nodes)], ["pkg:nuget/dapr.client"]);
  assert.equal(drawnFindSet(findMatches(ix, "zzzz"), nodes).size, 0);
  assert.equal(drawnFindSet(null, nodes), null);
});
test("closedNeighbourhood adds the nodes joined by an edge", () => {
  const edges = [{ from: "a", to: "b" }, { from: "c", to: "a" }, { from: "d", to: "e" }];
  assert.deepEqual([...closedNeighbourhood(new Set(["a"]), edges)].sort(), ["a", "b", "c"]);
  assert.deepEqual([...closedNeighbourhood(new Set(["a", "d"]), edges)].sort(), ["a", "b", "c", "d", "e"]);
});

test("litPackages and litRepos follow the uses both ways", () => {
  const m = findMatches(ix, "o2/");
  const pkgs = litPackages(ix, m);
  for (const repo of m.repos) for (const u of ix.usesByRepo.get(repo) || []) assert.ok(pkgs.has(u.package));
  const m2 = findMatches(ix, "dapr .net");
  const repos = litRepos(ix, m2);
  for (const p of m2.packages) for (const u of ix.usesByPkg.get(p) || []) assert.ok(repos.has(u.repo));
  for (const r of m2.repos) assert.ok(repos.has(r));
  assert.equal(litPackages(ix, null), null);
  assert.equal(litRepos(ix, null), null);
});
test("chainFindSet matches a package in its column and its via node", () => {
  const nodes = [
    { id: "o2/d", kind: "repo" }, { id: "o1/a", kind: "repo" },
    { id: "pkg:nuget/dapr.client", kind: "dapr" }, { id: "via:pkg:nuget/dapr.client", kind: "via" },
    { id: "via:pkg:nuget/other", kind: "via" }, { id: "more:external", kind: "more" },
  ];
  assert.deepEqual([...chainFindSet(findMatches(ix, "o2/"), nodes)], ["o2/d"]);
  assert.deepEqual([...chainFindSet(findMatches(ix, "dapr .net"), nodes)].sort(), ["pkg:nuget/dapr.client", "via:pkg:nuget/dapr.client"]);
  assert.equal(chainFindSet(null, nodes), null);
});
test("litBuckets names the buckets holding a lit package", () => {
  const buckets = [{ label: "1", packages: ["a", "b"] }, { label: "2", packages: ["c"] }, { label: "3", packages: [] }];
  assert.deepEqual([...litBuckets(buckets, new Set(["c", "z"]))], ["2"]);
  assert.equal(litBuckets(buckets, new Set()).size, 0);
  assert.equal(litBuckets(buckets, null), null);
});
test("versionsLit lights a matched package's row and a matched repo's dots", () => {
  const rows = [
    { id: "p1", dots: [{ repo: "r1", version: "1" }, { repo: "r2", version: "2" }] },
    { id: "p2", dots: [{ repo: "r1", version: "1" }, { repo: "r3", version: null }] },
    { id: "p3", dots: [{ repo: "r2", version: "1" }, { repo: "r3", version: "1" }] },
  ];
  const byPkg = versionsLit(rows, { repos: new Set(), packages: new Set(["p1"]) });
  assert.deepEqual([...byPkg.rows], ["p1"]);
  assert.equal(byPkg.dots.size, 2);
  assert.equal(byPkg.count, 1);
  const byRepo = versionsLit(rows, { repos: new Set(["r1"]), packages: new Set() });
  assert.deepEqual([...byRepo.rows].sort(), ["p1", "p2"]);
  assert.deepEqual([...byRepo.dots].sort(), [dotKey("p1", "r1", "1"), dotKey("p2", "r1", "1")].sort());
  assert.equal(byRepo.count, 1);
  assert.equal(versionsLit(rows, { repos: new Set(["zz"]), packages: new Set() }).rows.size, 0);
  assert.equal(versionsLit(rows, null), null);
});

test("litPackagesDirect lights only what a matched repo uses directly", () => {
  const m = findMatches(ix, "o1/a");
  assert.equal(litPackages(ix, m).has("pkg:pypi/dapr"), true);
  const direct = litPackagesDirect(ix, m);
  assert.equal(direct.has("pkg:pypi/dapr"), false);
  assert.equal(direct.has("pkg:pypi/diagrid"), true);
  assert.equal(litPackagesDirect(ix, null), null);
});
test("familyFindSet lights families by matched package or direct repo use, and orgs by matched repo", () => {
  const nodes = [
    { id: "org:o1", kind: "org", org: "o1" }, { id: "org:o2", kind: "org", org: "o2" },
    { id: "family:Diagrid Python", kind: "diagrid", family: "Diagrid Python" },
    { id: "family:Dapr Python", kind: "dapr", family: "Dapr Python" },
    { id: "family:Dapr .NET", kind: "dapr", family: "Dapr .NET" },
  ];
  const set = (text, eco) => [...familyFindSet(ix, findMatches(ix, text, { ecosystems: eco }), nodes, { ecosystems: eco })].sort();
  assert.deepEqual(set("o1/a"), ["family:Diagrid Python", "org:o1"]);
  assert.deepEqual(set("dapr .net"), ["family:Dapr .NET"]);
  assert.deepEqual(set("o2/"), ["family:Dapr .NET", "org:o2"]);
  assert.deepEqual(set("o1/a", ["nuget"]), ["org:o1"]);
  assert.equal(familyFindSet(ix, null, nodes), null);
});

test("chainPathLinks follows paths both ways", () => {
  const f = chainFlow(ix, { category: "dapr" });
  const idx = chainPathLinks(f, new Set(["pkg:nuget/dapr.client"]));
  const pairs = [...idx].map((i) => [f.links[i].source, f.links[i].target]).sort();
  assert.deepEqual(pairs, [
    ["o1/b", "pkg:nuget/dapr.client"], ["o2/e", "pkg:nuget/dapr.client"],
    ["pkg:nuget/dapr.client", "via:pkg:nuget/dapr.common"]]);
});
test("chainRows uses the path rule without D3", () => {
  const f = chainFlow(ix, { category: "dapr" });
  const rows = chainRows(f, chainPathLinks(f, new Set(["pkg:nuget/dapr.client"])));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].slice(0, 3).concat(rows[0].slice(5)), ["o1/b", "o1/b", "repo", "dapr", 1]);
});
test("chainRows with no selection returns every link", () => {
  const f = chainFlow(ix, { category: "dapr" });
  assert.equal(chainRows(f).length, f.links.length);
});
test("chainExport has no text when nothing matches, but still says why", () => {
  const f = chainFlow(ix, { category: "dapr" });
  const none = chainExport(f, { findSet: new Set(), findText: "zzz", fileName: "dapr-chain" });
  assert.equal(none.text, null);
  assert.equal(none.summary, '0 links: find "zzz"');
});
test("chainExport exports the selection, then the find, then everything", () => {
  const f = chainFlow(ix, { category: "dapr" });
  const sel = chainExport(f, { selected: "pkg:nuget/dapr.client", findSet: new Set(), fileName: "dapr-chain" });
  assert.equal(sel.filename, "dapr-chain-dapr.client-.net.csv");
  assert.match(sel.summary, /^3 links \(2 in, 1 out\): selection /);
  assert.ok(sel.text.startsWith("from_id,"));
  const all = chainExport(f, { fileName: "dapr-chain" });
  assert.equal(all.filename, "dapr-chain.csv");
  assert.ok(all.text);
});

const miniVersions = buildIndex({
  repos: [{ id: "o/a", org: "o" }, { id: "o/b", org: "o" }],
  packages: [{ id: "pkg:npm/x", ecosystem: "npm", name: "x", category: "dapr", family: "Dapr JS" }],
  uses: [
    { repo: "o/a", package: "pkg:npm/x", version: "1.0", versionSpec: null, direct: true, source: "sbom" },
    { repo: "o/b", package: "pkg:npm/x", version: null, versionSpec: "^1", direct: true, source: "sbom" },
  ],
  links: [],
});
const miniRows = versionSpread(miniVersions, { category: "dapr" });
test("versionRows has one row per dot and keeps the unpinned range", () => {
  assert.deepEqual(versionRows(miniRows), [
    ["pkg:npm/x", "x", "Dapr JS", "o/b", "", "^1", "", "", "unknown"],
    ["pkg:npm/x", "x", "Dapr JS", "o/a", "1.0", "", "", "", "unknown"],
  ]);
});
test("versionRows keeps only lit dots under find", () => {
  const lit = versionsLit(miniRows, findMatches(miniVersions, "o/a"));
  assert.deepEqual(versionRows(miniRows, lit), [["pkg:npm/x", "x", "Dapr JS", "o/a", "1.0", "", "", "", "unknown"]]);
});
test("versionsExport summarises, names the file and disables when empty", () => {
  const all = versionsExport(miniRows, null, { fileName: "dapr-versions" });
  assert.equal(all.filename, "dapr-versions.csv");
  assert.equal(all.summary, "2 rows shown");
  assert.ok(all.text.startsWith(
    "package_id,package_name,family,repo,version,version_spec,latest,latest_published_at,behind\r\n"));
  const lit = versionsLit(miniRows, findMatches(miniVersions, "o/a"));
  const one = versionsExport(miniRows, lit, { findText: "o/a", fileName: "dapr-versions" });
  assert.equal(one.summary, '1 row: find "o/a"');
  const none = versionsExport(miniRows, versionsLit(miniRows, findMatches(miniVersions, "zzzz")), { findText: "zzzz", fileName: "dapr-versions" });
  assert.equal(none.text, null);
  assert.equal(none.summary, '0 rows: find "zzzz"');
  assert.equal(versionsExport([], null, { fileName: "x" }).text, null);
});

test("chainPathSplit splits a node's path into the links before and after it", () => {
  const f = chainFlow(ix, { category: "dapr" });
  const pairs = (idx) => [...idx].map((i) => [f.links[i].source, f.links[i].target]).sort();
  const mid = chainPathSplit(f, "pkg:nuget/dapr.client");
  assert.deepEqual(pairs(mid.incoming), [["o1/b", "pkg:nuget/dapr.client"], ["o2/e", "pkg:nuget/dapr.client"]]);
  assert.deepEqual(pairs(mid.outgoing), [["pkg:nuget/dapr.client", "via:pkg:nuget/dapr.common"]]);
  const repo = chainPathSplit(f, "o1/b");
  assert.equal(repo.incoming.size, 0);
  assert.deepEqual(pairs(repo.outgoing), [["o1/b", "pkg:nuget/dapr.client"], ["pkg:nuget/dapr.client", "via:pkg:nuget/dapr.common"]]);
});

test("linkSplitText names in and out, and the total", () => {
  assert.equal(linkSplitText(2, 1), "2 in, 1 out");
  assert.equal(linkSplitText(0, 1), "0 in, 1 out");
});

// ---- the latest version and the behind flag in the Versions export ----

const exportIndex = (latest) => buildIndex({
  repos: [{ id: "o/a", org: "o" }, { id: "o/b", org: "o" }, { id: "o/c", org: "o" }],
  packages: [{ id: "pkg:npm/x", ecosystem: "npm", name: "x", category: "dapr", family: "Dapr JS", ...(latest ? { latest } : {}) }],
  uses: [
    { repo: "o/a", package: "pkg:npm/x", version: "1.0.0", versionSpec: null, direct: true, source: "sbom" },
    { repo: "o/b", package: "pkg:npm/x", version: "2.0.0", versionSpec: null, direct: true, source: "sbom" },
    { repo: "o/c", package: "pkg:npm/x", version: null, versionSpec: "^1", direct: true, source: "sbom" },
  ],
  links: [],
});
const LATEST = {
  stable: { version: "2.0.0", publishedAt: "2026-11-10T00:00:00Z" },
  prerelease: { version: "2.1.0-rc.1", publishedAt: "2026-12-01T00:00:00Z" },
};
const exportRows = (opts = {}) => versionSpread(exportIndex(LATEST), { category: "dapr", ...opts });

test("versionRows carries the latest version, its date and the behind flag", () => {
  assert.deepEqual(versionRows(exportRows()), [
    ["pkg:npm/x", "x", "Dapr JS", "o/c", "", "^1", "2.0.0", "2026-11-10T00:00:00Z", "unknown"],
    ["pkg:npm/x", "x", "Dapr JS", "o/a", "1.0.0", "", "2.0.0", "2026-11-10T00:00:00Z", "yes"],
    ["pkg:npm/x", "x", "Dapr JS", "o/b", "2.0.0", "", "2.0.0", "2026-11-10T00:00:00Z", "no"],
  ]);
});

test("versionRows exports the latest the reader is looking at, not always the stable one", () => {
  const byRepo = Object.fromEntries(versionRows(exportRows({ rc: true })).map((r) => [r[3], r]));
  assert.deepEqual(byRepo["o/b"].slice(6), ["2.1.0-rc.1", "2026-12-01T00:00:00Z", "yes"]);
});

test("versionRows leaves the latest empty and behind unknown when there is none", () => {
  const rows = versionSpread(exportIndex(null), { category: "dapr" });
  assert.deepEqual(versionRows(rows).map((r) => r.slice(6)),
    [["", "", "unknown"], ["", "", "unknown"], ["", "", "unknown"]]);
});

test("versionsExport names the new columns in its header", () => {
  const out = versionsExport(exportRows(), null, { fileName: "dapr-versions" });
  assert.ok(out.text.startsWith(
    "package_id,package_name,family,repo,version,version_spec,latest,latest_published_at,behind\r\n"));
});

test("the new columns get the same csv escaping as the rest", () => {
  // A version can't really start with "=", but the escaping must not depend on which column it is.
  const rows = versionSpread(exportIndex({ stable: { version: "=cmd", publishedAt: null }, prerelease: null }),
    { category: "dapr" });
  assert.ok(versionsExport(rows, null, { fileName: "x" }).text.includes("'=cmd"));
});
