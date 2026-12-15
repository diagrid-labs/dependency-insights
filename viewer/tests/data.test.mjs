import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildIndex, dependenciesOf, usersOf, pathTo, search, exportUrls, totals, topPackages, loadGraph, heatmap,
} from "../js/data.js";

const graph = JSON.parse(readFileSync(new URL("./fixtures/graph.json", import.meta.url), "utf8"));
const idx = buildIndex(graph);
const ids = (rows) => rows.map((r) => r.package);

test("dependenciesOf with no parent returns direct deps only", () => {
  const deps = dependenciesOf(idx, "org/a");
  assert.deepEqual(ids(deps).sort(), ["pkg:npm/lodash", "pkg:nuget/dapr.workflow", "pkg:pypi/diagrid"]);
  assert.ok(deps.every((d) => d.direct));
});

test("dependenciesOf excludes githubactions by default", () => {
  assert.equal(ids(dependenciesOf(idx, "org/a")).includes("pkg:githubactions/actions/checkout"), false);
});

test("dependenciesOf reports childCount", () => {
  const d = dependenciesOf(idx, "org/a").find((r) => r.package === "pkg:pypi/diagrid");
  assert.equal(d.childCount, 1);
  assert.equal(d.category, "diagrid");
  assert.equal(d.ecosystem, "pypi");
});

test("drill-down includes deps.dev links for the version the repo uses", () => {
  const kids = dependenciesOf(idx, "org/a", "pkg:pypi/dapr-ext-workflow");
  assert.deepEqual(ids(kids), ["pkg:pypi/dapr"]);
  assert.equal(kids[0].version, "1.14.0");
  assert.equal(kids[0].direct, false);
});

test("drill-down ignores deps.dev links for versions the repo does not use", () => {
  assert.deepEqual(dependenciesOf(idx, "org/b", "pkg:pypi/dapr-ext-workflow"), []);
});

test("drill-down uses repo links and dedupes", () => {
  const kids = dependenciesOf(idx, "org/a", "pkg:pypi/diagrid");
  assert.deepEqual(ids(kids), ["pkg:pypi/dapr-ext-workflow"]);
  assert.equal(kids[0].childCount, 1);
});

test("dependenciesOf copes with a cycle", () => {
  const kids = dependenciesOf(idx, "org/cyclic", "pkg:npm/cyc-a");
  assert.deepEqual(ids(kids), ["pkg:npm/cyc-b"]);
  assert.equal(kids[0].childCount, 1);
});

test("null versions are reported as null, not dropped", () => {
  const d = dependenciesOf(idx, "org/a").find((r) => r.package === "pkg:npm/lodash");
  assert.equal(d.version, null);
  const u = usersOf(idx, "pkg:npm/lodash").find((r) => r.repo === "org/a");
  assert.deepEqual(u.versions, [null]);
});

test("usersOf reports indirect use and the package it comes through", () => {
  const u = usersOf(idx, "pkg:pypi/dapr-ext-workflow").find((r) => r.repo === "org/a");
  assert.equal(u.direct, false);
  assert.deepEqual(u.via, ["pkg:pypi/diagrid"]);
});

test("usersOf lists direct use and versions; directOnly drops indirect", () => {
  const all = usersOf(idx, "pkg:pypi/dapr-ext-workflow");
  assert.deepEqual(all.map((r) => r.repo), ["org/a", "org/b", "org/c", "org/d"]);
  const b = all.find((r) => r.repo === "org/b");
  assert.equal(b.direct, true);
  assert.deepEqual(b.versions, ["1.13.0"]);
  assert.deepEqual(usersOf(idx, "pkg:pypi/dapr-ext-workflow", { directOnly: true }).map((r) => r.repo), ["org/b", "org/c", "org/d"]);
});

test("pathTo finds the shortest path", () => {
  assert.deepEqual(pathTo(idx, "org/a", "pkg:pypi/dapr"), [
    "pkg:pypi/diagrid", "pkg:pypi/dapr-ext-workflow", "pkg:pypi/dapr",
  ]);
  assert.deepEqual(pathTo(idx, "org/a", "pkg:pypi/diagrid"), ["pkg:pypi/diagrid"]);
});

test("pathTo terminates on a cycle", () => {
  assert.equal(pathTo(idx, "org/cyclic", "pkg:npm/unreachable"), null);
  assert.deepEqual(pathTo(idx, "org/cyclic", "pkg:npm/cyc-b"), ["pkg:npm/cyc-a", "pkg:npm/cyc-b"]);
});

test("search treats the query literally", () => {
  assert.ok(search(idx, "Dapr.Workflow").length > 0);
  assert.equal(search(idx, "Dapr.Workflow").some((r) => r.matches.some((m) => m.name === "DaprXWorkflow")), false);
  assert.deepEqual(search(idx, ".*"), []);
  assert.deepEqual(search(idx, "("), []);
});

test("search is case-insensitive, matches id, sorted by repo", () => {
  const r = search(idx, "DAPR-EXT");
  assert.deepEqual(r.map((x) => x.repo), ["org/a", "org/b", "org/c", "org/d"]);
  assert.equal(r[0].url, "https://github.com/org/a");
  assert.equal(r[0].matches[0].package, "pkg:pypi/dapr-ext-workflow");
  assert.deepEqual(r[0].matches[0].versions, ["1.14.0"]);
  assert.ok(search(idx, "pkg:nuget/dapr.workflow").length > 0);
});

test("search excludes githubactions by default but can include it", () => {
  assert.deepEqual(search(idx, "checkout"), []);
  assert.equal(search(idx, "checkout", { ecosystems: ["githubactions"] }).length, 1);
});

test("search filters by category", () => {
  const r = search(idx, "dapr", { categories: ["external"] });
  assert.deepEqual(r.map((x) => x.repo), ["org/b"]);
});

test("search directOnly drops repos that only use it indirectly", () => {
  assert.deepEqual(search(idx, "dapr-ext-workflow", { directOnly: true }).map((r) => r.repo), ["org/b", "org/c", "org/d"]);
});

test("exportUrls is sorted, unique, one per line", () => {
  const results = [{ url: "https://github.com/org/b" }, { url: "https://github.com/org/a" }, { url: "https://github.com/org/b" }];
  assert.equal(exportUrls(results), "https://github.com/org/a\nhttps://github.com/org/b\n");
});

test("exportUrls of no results is empty", () => assert.equal(exportUrls([]), ""));

test("totals counts repos, packages and uses without githubactions", () => {
  const t = totals(idx, {});
  assert.deepEqual(t.repos, { ok: 5, noGraph: 1, error: 0 });
  assert.deepEqual(t.packages, { diagrid: 1, dapr: 3, external: 5 });
  assert.equal(t.uses.byCategory.dapr, 7);
  assert.equal(t.uses.byEcosystem.githubactions, undefined);
  assert.equal(t.uses.byEcosystem.pypi, 7);
});

test("totals honours an explicit ecosystem list", () => {
  const t = totals(idx, { ecosystems: ["githubactions"] });
  assert.deepEqual(t.packages, { diagrid: 0, dapr: 0, external: 1 });
});

test("topPackages ranks by distinct repo count", () => {
  const top = topPackages(idx, "dapr", 2);
  assert.deepEqual(top[0], { package: "pkg:pypi/dapr-ext-workflow", name: "dapr-ext-workflow", repoCount: 4 });
  assert.equal(top.length, 2);
});

test("loadGraph returns null on 404 and the parsed graph otherwise", async () => {
  const orig = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    assert.equal(await loadGraph("x"), null);
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => graph });
    assert.equal((await loadGraph("x")).repos.length, 6);
    globalThis.fetch = async () => ({ ok: false, status: 500 });
    await assert.rejects(loadGraph("x"));
  } finally {
    globalThis.fetch = orig;
  }
});

test("usersOf via follows a registry link at a matching fromVersion", () => {
  const c = usersOf(idx, "pkg:pypi/dapr").find((r) => r.repo === "org/c");
  assert.equal(c.direct, false);
  assert.ok(c.via.includes("pkg:pypi/dapr-ext-workflow"));
});

test("usersOf via ignores a registry link when the repo uses another fromVersion", () => {
  const d = usersOf(idx, "pkg:pypi/dapr").find((r) => r.repo === "org/d");
  assert.equal(d.direct, false);
  assert.deepEqual(d.via, []);
});

test("registry links need a truthy fromVersion in both via and dependenciesOf", () => {
  const g = {
    repos: [{ id: "r/x", status: "ok" }],
    packages: [
      { id: "p:a", ecosystem: "npm", name: "a", category: "external" },
      { id: "p:b", ecosystem: "npm", name: "b", category: "external" },
    ],
    uses: [
      { repo: "r/x", package: "p:a", version: null, direct: true },
      { repo: "r/x", package: "p:b", version: "1", direct: false },
    ],
    links: [{ repo: null, from: "p:a", fromVersion: null, to: "p:b", toVersion: "1" }],
  };
  const i = buildIndex(g);
  assert.deepEqual(dependenciesOf(i, "r/x", "p:a"), []);
  assert.deepEqual(usersOf(i, "p:b")[0].via, []);
});

test("versions sort numerically per segment, null last", () => {
  const g = {
    repos: [{ id: "r/x", status: "ok" }],
    packages: [{ id: "p:a", ecosystem: "npm", name: "a", category: "external" }],
    uses: ["1.10.0", "1.9.0", null, "1.9.0-rc1", "1.2"].map((version) => ({ repo: "r/x", package: "p:a", version, direct: true })),
    links: [],
  };
  assert.deepEqual(usersOf(buildIndex(g), "p:a")[0].versions, ["1.2", "1.9.0", "1.9.0-rc1", "1.10.0", null]);
});

test("heatmap rows are repos using Diagrid or Dapr packages, columns those used by two or more repos", async () => {
  const { heatmap } = await import("../js/data.js");
  const h = heatmap(idx);
  assert.deepEqual(h.rows, ["org/a", "org/b", "org/c", "org/d"]);
  assert.deepEqual(h.cols.map((c) => c.package), ["pkg:pypi/dapr-ext-workflow", "pkg:pypi/dapr"]);
  assert.deepEqual(h.cols.map((c) => c.repoCount), [4, 2]);
  assert.deepEqual(h.cells.get("org/a\0pkg:pypi/dapr-ext-workflow"), { versions: ["1.14.0"], direct: false });
  assert.deepEqual(h.cells.get("org/b\0pkg:pypi/dapr-ext-workflow"), { versions: ["1.13.0"], direct: true });
  assert.equal(h.cells.has("org/a\0pkg:pypi/dapr"), false);
});

test("heatmap leaves out repos with no cell in a shown column", async () => {
  const { heatmap } = await import("../js/data.js");
  const g = structuredClone(graph);
  g.repos.push({ id: "org/solo", org: "org", url: "https://github.com/org/solo", language: null, ref: "main", sha: null, status: "ok" });
  g.packages.push({ id: "pkg:pypi/diagrid-solo", ecosystem: "pypi", name: "diagrid-solo", category: "diagrid" });
  g.uses.push({ repo: "org/solo", package: "pkg:pypi/diagrid-solo", version: "1.0.0", versionSpec: null, direct: true, source: "sbom" });
  const solo = buildIndex(g);
  assert.equal(heatmap(solo).rows.includes("org/solo"), false);
  assert.deepEqual(heatmap(solo).rows, ["org/a", "org/b", "org/c", "org/d"]);
  assert.equal(heatmap(solo, { minRepos: 1 }).rows.includes("org/solo"), true);
  assert.deepEqual(heatmap(idx, { ecosystems: ["nuget"] }).rows, []);
});

test("heatmap honours minRepos and the ecosystem filter", async () => {
  const { heatmap } = await import("../js/data.js");
  assert.deepEqual(heatmap(idx, { minRepos: 1 }).cols.map((c) => c.package).sort(),
    ["pkg:nuget/dapr.workflow", "pkg:pypi/dapr", "pkg:pypi/dapr-ext-workflow", "pkg:pypi/diagrid"]);
  const nuget = heatmap(idx, { ecosystems: ["nuget"], minRepos: 1 });
  assert.deepEqual(nuget.rows, ["org/a"]);
  assert.deepEqual(nuget.cols.map((c) => c.package), ["pkg:nuget/dapr.workflow"]);
});

test("ecosystemsOf lists every ecosystem, sorted", async () => {
  const { ecosystemsOf } = await import("../js/data.js");
  assert.deepEqual(ecosystemsOf(idx), ["githubactions", "npm", "nuget", "pypi"]);
});

test("useDetail splits direct and indirect versions and names the via package", async () => {
  const { useDetail } = await import("../js/data.js");
  assert.deepEqual(useDetail(idx, "org/a", "pkg:pypi/dapr-ext-workflow"),
    { directVersions: [], indirectVersions: ["1.14.0"], via: ["pkg:pypi/diagrid"] });
  assert.deepEqual(useDetail(idx, "org/b", "pkg:pypi/dapr-ext-workflow"),
    { directVersions: ["1.13.0"], indirectVersions: [], via: [] });
  assert.deepEqual(useDetail(idx, "org/a", "pkg:npm/lodash"),
    { directVersions: [null], indirectVersions: [], via: [] });
  assert.deepEqual(useDetail(idx, "org/b", "pkg:pypi/dapr"), { directVersions: [], indirectVersions: [], via: [] });
});

test("useDetail reports both direct and indirect use of the same package", async () => {
  const { useDetail } = await import("../js/data.js");
  const g = structuredClone(graph);
  g.uses.push({ repo: "org/a", package: "pkg:pypi/dapr-ext-workflow", version: "1.15.0", versionSpec: "==1.15.0", direct: true, source: "sbom" });
  assert.deepEqual(useDetail(buildIndex(g), "org/a", "pkg:pypi/dapr-ext-workflow"),
    { directVersions: ["1.15.0"], indirectVersions: ["1.14.0"], via: ["pkg:pypi/diagrid"] });
});

test("specsOf lists the declared ranges and drops nulls", async () => {
  const { specsOf } = await import("../js/data.js");
  assert.deepEqual(specsOf(idx, "org/a", "pkg:npm/lodash"), ["^4.0.0"]);
  assert.deepEqual(specsOf(idx, "org/a", "pkg:pypi/dapr-ext-workflow"), []);
  assert.deepEqual(specsOf(idx, "org/a", "pkg:npm/nothing"), []);
});

test("browserColumns opens one column per path entry", async () => {
  const { browserColumns } = await import("../js/data.js");
  const { columns, path } = browserColumns(idx, "org/a", ["pkg:pypi/diagrid", "pkg:pypi/dapr-ext-workflow"]);
  assert.deepEqual(path, ["pkg:pypi/diagrid", "pkg:pypi/dapr-ext-workflow"]);
  assert.deepEqual(columns.map((c) => c.parent), [null, "pkg:pypi/diagrid", "pkg:pypi/dapr-ext-workflow"]);
  assert.deepEqual(ids(columns[2].rows), ["pkg:pypi/dapr"]);
});

test("browserColumns cuts the path at an entry the previous column does not offer", async () => {
  const { browserColumns } = await import("../js/data.js");
  const { columns, path } = browserColumns(idx, "org/a", ["pkg:pypi/dapr-ext-workflow", "pkg:pypi/dapr"]);
  assert.deepEqual(path, []);
  assert.equal(columns.length, 1);
});

test("sunburstTree groups direct deps by ecosystem then category", async () => {
  const { sunburstTree } = await import("../js/data.js");
  const t = sunburstTree(idx, "org/a");
  assert.equal(t.name, "org/a");
  assert.deepEqual(t.children.map((e) => e.name), ["npm", "nuget", "pypi"]);
  const pypi = t.children.find((e) => e.name === "pypi");
  assert.deepEqual(pypi.children.map((c) => c.name), ["diagrid"]);
  assert.deepEqual(pypi.children[0].children.map((l) => [l.id, l.value]), [["pkg:pypi/diagrid", 1]]);
  const npm = t.children.find((e) => e.name === "npm");
  assert.equal(npm.children[0].children[0].version, null);
});

test("resolvePackage matches an id or a display name, case-insensitive", async () => {
  const { resolvePackage } = await import("../js/data.js");
  assert.deepEqual(resolvePackage(idx, "pkg:nuget/dapr.workflow"), ["pkg:nuget/dapr.workflow"]);
  assert.deepEqual(resolvePackage(idx, "dapr.workflow"), ["pkg:nuget/dapr.workflow"]);
  assert.deepEqual(resolvePackage(idx, "pkg:nuget/Dapr.Workflow"), ["pkg:nuget/dapr.workflow"]);
  assert.deepEqual(resolvePackage(idx, "  DAPR "), ["pkg:pypi/dapr"]);
  assert.deepEqual(resolvePackage(idx, "dapr.*"), []);
  assert.deepEqual(resolvePackage(idx, ""), []);
});

test("resolveRepo matches an id or a unique repo name", async () => {
  const { resolveRepo } = await import("../js/data.js");
  assert.equal(resolveRepo(idx, "org/a"), "org/a");
  assert.equal(resolveRepo(idx, "CYCLIC"), "org/cyclic");
  assert.equal(resolveRepo(idx, "nope"), null);
  assert.equal(resolveRepo(idx, ""), null);
});

test("viaOf names linking packages even when the repo also uses the package directly", async () => {
  const { viaOf } = await import("../js/data.js");
  assert.deepEqual(viaOf(idx, "org/a", "pkg:pypi/dapr-ext-workflow"), ["pkg:pypi/diagrid"]);
  assert.deepEqual(viaOf(idx, "org/b", "pkg:pypi/dapr-ext-workflow"), []);
});

test("heatmap directOnly drops indirect-only users", () => {
  const ix = buildIndex(JSON.parse(readFileSync(new URL("./fixtures/insights.json", import.meta.url), "utf8")));
  const rowsOf = (h) => [...h.cells.keys()].filter((k) => k.endsWith("\0pkg:pypi/dapr")).map((k) => k.split("\0")[0]).sort();
  assert.deepEqual(rowsOf(heatmap(ix, { minRepos: 1, directOnly: true })), ["o1/c"]);
  assert.deepEqual(rowsOf(heatmap(ix, { minRepos: 1 })), ["o1/a", "o1/c"]);
});
