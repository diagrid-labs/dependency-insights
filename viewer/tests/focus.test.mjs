import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex, dependenciesOf } from "../js/data.js";
import { createFocus, EXPAND_CAP, repoNodeId } from "../js/focus.js";

const graph = JSON.parse(readFileSync(new URL("./fixtures/graph.json", import.meta.url), "utf8"));
const idx = buildIndex(graph);
const ids = (focus) => focus.nodes().map((n) => n.id).sort();
const byId = (focus, id) => focus.nodes().find((n) => n.id === id);
const edgeKeys = (focus) => focus.edges().map((e) => `${e.from} -> ${e.to}`).sort();

test("starting from a repo shows it and its direct deps at level 1", () => {
  const f = createFocus(idx, { repo: "org/a" });
  assert.deepEqual(ids(f), ["pkg:npm/lodash", "pkg:nuget/dapr.workflow", "pkg:pypi/diagrid", "repo:org/a"]);
  assert.deepEqual(byId(f, "repo:org/a"), { ...byId(f, "repo:org/a"), kind: "repo", level: 0, category: null, ecosystem: null });
  for (const id of ["pkg:npm/lodash", "pkg:nuget/dapr.workflow", "pkg:pypi/diagrid"]) {
    assert.equal(byId(f, id).level, 1);
    assert.equal(byId(f, id).kind, "package");
  }
  assert.equal(byId(f, "pkg:pypi/diagrid").category, "diagrid");
  assert.equal(byId(f, "pkg:pypi/diagrid").ecosystem, "pypi");
  assert.deepEqual(edgeKeys(f), [
    "repo:org/a -> pkg:npm/lodash", "repo:org/a -> pkg:nuget/dapr.workflow", "repo:org/a -> pkg:pypi/diagrid",
  ]);
});

test("repo node ids are prefixed so they cannot collide with package ids", () => {
  assert.equal(repoNodeId("org/a"), "repo:org/a");
});

test("expandDown adds children once, even when called twice", () => {
  const f = createFocus(idx, { repo: "org/a" });
  f.expandDown("pkg:pypi/diagrid");
  const once = { nodes: ids(f), edges: edgeKeys(f) };
  f.expandDown("pkg:pypi/diagrid");
  assert.deepEqual({ nodes: ids(f), edges: edgeKeys(f) }, once);
  assert.ok(once.nodes.includes("pkg:pypi/dapr-ext-workflow"));
  assert.equal(byId(f, "pkg:pypi/dapr-ext-workflow").level, 2);
  assert.equal(f.edges().filter((e) => e.to === "pkg:pypi/dapr-ext-workflow").length, 1);
});

test("expandDown follows the repo the package was reached through", () => {
  const f = createFocus(idx, { repo: "org/a" });
  f.expandDown("pkg:pypi/diagrid");
  f.expandDown("pkg:pypi/dapr-ext-workflow");
  assert.equal(byId(f, "pkg:pypi/dapr").level, 3);
});

test("expandUp on a package adds its user repos", () => {
  const f = createFocus(idx, { repo: "org/c" });
  f.expandUp("pkg:pypi/dapr-ext-workflow");
  const repos = ids(f).filter((id) => id.startsWith("repo:"));
  assert.deepEqual(repos, ["repo:org/a", "repo:org/b", "repo:org/c", "repo:org/d"]);
  // Level rule: a node added by any expand sits one level beyond the node expanded.
  assert.equal(byId(f, "repo:org/b").level, 2);
  assert.equal(byId(f, "repo:org/c").level, 0);
  const toPkg = f.edges().filter((e) => e.to === "pkg:pypi/dapr-ext-workflow");
  assert.equal(toPkg.length, 4);
  assert.equal(toPkg.find((e) => e.from === "repo:org/a").direct, false);
  assert.equal(toPkg.find((e) => e.from === "repo:org/b").direct, true);
});

test("expandUp on a repo adds nothing", () => {
  const f = createFocus(idx, { repo: "org/a" });
  const before = ids(f);
  f.expandUp("repo:org/a");
  assert.deepEqual(ids(f), before);
});

test("starting from a package shows it at level 0 and its user repos at level 1", () => {
  const f = createFocus(idx, { pkg: "pkg:nuget/dapr.workflow" });
  assert.deepEqual(ids(f), ["pkg:nuget/dapr.workflow", "repo:org/a"]);
  assert.equal(byId(f, "pkg:nuget/dapr.workflow").level, 0);
  assert.equal(byId(f, "repo:org/a").level, 1);
});

test("expandDown on a start package without a repo uses every repo that uses it", () => {
  const f = createFocus(idx, { pkg: "pkg:pypi/dapr-ext-workflow" });
  f.expandDown("pkg:pypi/dapr-ext-workflow");
  assert.equal(byId(f, "pkg:pypi/dapr").level, 1);
});

test("expanding into a cycle does not add duplicate nodes", () => {
  const f = createFocus(idx, { repo: "org/cyclic" });
  f.expandDown("pkg:npm/cyc-a");
  f.expandDown("pkg:npm/cyc-b");
  f.expandDown("pkg:npm/cyc-a");
  assert.deepEqual(ids(f), ["pkg:npm/cyc-a", "pkg:npm/cyc-b", "repo:org/cyclic"]);
  assert.equal(new Set(f.nodes().map((n) => n.id)).size, f.nodes().length);
  assert.deepEqual(edgeKeys(f), [
    "pkg:npm/cyc-a -> pkg:npm/cyc-b", "pkg:npm/cyc-b -> pkg:npm/cyc-a", "repo:org/cyclic -> pkg:npm/cyc-a",
  ]);
  assert.equal(byId(f, "pkg:npm/cyc-a").level, 1);
  assert.equal(byId(f, "pkg:npm/cyc-b").level, 2);
});

test("an unknown start gives an empty focus", () => {
  assert.deepEqual(createFocus(idx, { repo: "org/nope" }).nodes(), []);
  assert.deepEqual(createFocus(idx, {}).nodes(), []);
});

test("the ecosystem filter applies to expandDown", () => {
  const f = createFocus(idx, { repo: "org/a" }, { ecosystems: ["pypi"] });
  assert.deepEqual(ids(f), ["pkg:pypi/diagrid", "repo:org/a"]);
});

// A repo with 75 direct deps across the three categories.
function wideGraph() {
  const packages = [];
  const uses = [];
  const add = (cat, n) => {
    for (let i = 0; i < n; i++) {
      const name = `${cat}-${String(i).padStart(2, "0")}`;
      const id = `pkg:npm/${name}`;
      packages.push({ id, ecosystem: "npm", name, category: cat });
      uses.push({ repo: "org/wide", package: id, version: "1.0.0", versionSpec: null, direct: true, source: "sbom" });
    }
  };
  // Added external first so the sort, not insertion order, decides what is kept.
  add("external", 50);
  add("dapr", 15);
  add("diagrid", 10);
  return {
    generatedAt: "x", orgs: 1, repos: [{ id: "org/wide", org: "org", url: "https://github.com/org/wide", status: "ok" }],
    packages, uses, links: [],
  };
}

test("one expand adds at most EXPAND_CAP nodes, Diagrid then Dapr then external, plus a +N more node", () => {
  assert.equal(EXPAND_CAP, 60);
  const f = createFocus(buildIndex(wideGraph()), { repo: "org/wide" });
  const pkgs = f.nodes().filter((n) => n.kind === "package");
  assert.equal(pkgs.length, 60);
  assert.equal(pkgs.filter((n) => n.category === "diagrid").length, 10);
  assert.equal(pkgs.filter((n) => n.category === "dapr").length, 15);
  assert.equal(pkgs.filter((n) => n.category === "external").length, 35);
  assert.ok(pkgs.some((n) => n.id === "pkg:npm/external-34"));
  assert.ok(!pkgs.some((n) => n.id === "pkg:npm/external-35"));
  const more = f.nodes().filter((n) => n.kind === "more");
  assert.equal(more.length, 1);
  assert.equal(more[0].count, 15);
  assert.equal(more[0].label, "+15 more");
  assert.equal(more[0].level, 1);
  assert.ok(f.edges().some((e) => e.from === "repo:org/wide" && e.to === more[0].id));
});

test("expanding the +N more node adds the rest and removes it", () => {
  const f = createFocus(buildIndex(wideGraph()), { repo: "org/wide" });
  const more = f.nodes().find((n) => n.kind === "more");
  f.expandDown(more.id);
  assert.equal(f.nodes().filter((n) => n.kind === "package").length, 75);
  assert.equal(f.nodes().filter((n) => n.kind === "more").length, 0);
  assert.ok(!f.edges().some((e) => e.to === more.id));
  assert.ok(f.nodes().filter((n) => n.kind === "package").every((n) => n.level === 1));
});

// Two repos use "shared" at different versions, and inside each repo shared pulls in a
// different child: r1 -> x, r2 -> y.
function twoContextGraph() {
  const pkg = (name, category = "external") => ({ id: `pkg:npm/${name}`, ecosystem: "npm", name, category });
  const use = (repo, name, version, direct) => ({ repo, package: `pkg:npm/${name}`, version, versionSpec: null, direct, source: "sbom" });
  const link = (repo, from, fromVersion, to) => ({ repo, from: `pkg:npm/${from}`, fromVersion, to: `pkg:npm/${to}`, toVersion: "1.0.0", source: "sbom" });
  return {
    generatedAt: "x", orgs: ["org"],
    repos: [
      { id: "org/r1", org: "org", url: "https://github.com/org/r1", status: "ok" },
      { id: "org/r2", org: "org", url: "https://github.com/org/r2", status: "ok" },
    ],
    packages: [pkg("shared"), pkg("x"), pkg("y")],
    uses: [
      use("org/r1", "shared", "1.0.0", true), use("org/r1", "x", "1.0.0", false),
      use("org/r2", "shared", "2.0.0", true), use("org/r2", "y", "1.0.0", false),
    ],
    links: [link("org/r1", "shared", "1.0.0", "x"), link("org/r2", "shared", "2.0.0", "y")],
  };
}
const snapshot = (f) => ({ nodes: ids(f), edges: edgeKeys(f) });

test("a package reached through two repos shows the children from both", () => {
  const f = createFocus(buildIndex(twoContextGraph()), { repo: "org/r1" });
  f.expandUp("pkg:npm/shared");
  f.expandDown("repo:org/r2");
  f.expandDown("pkg:npm/shared");
  assert.ok(ids(f).includes("pkg:npm/x"));
  assert.ok(ids(f).includes("pkg:npm/y"));
  assert.deepEqual(byId(f, "pkg:npm/shared").versions, ["1.0.0", "2.0.0"]);
  const twice = snapshot(f);
  f.expandDown("pkg:npm/shared");
  f.expandDown("repo:org/r2");
  assert.deepEqual(snapshot(f), twice);
});

test("a context that arrives after the expand adds its extra children, in any order", () => {
  const early = createFocus(buildIndex(twoContextGraph()), { repo: "org/r1" });
  early.expandUp("pkg:npm/shared");
  early.expandDown("repo:org/r2");
  early.expandDown("pkg:npm/shared");

  const late = createFocus(buildIndex(twoContextGraph()), { repo: "org/r1" });
  late.expandDown("pkg:npm/shared");
  assert.ok(!ids(late).includes("pkg:npm/y"));
  late.expandUp("pkg:npm/shared");
  late.expandDown("repo:org/r2");
  assert.ok(ids(late).includes("pkg:npm/y"));
  assert.equal(byId(late, "pkg:npm/y").level, 2);
  assert.deepEqual(snapshot(late), snapshot(early));
  assert.deepEqual(byId(late, "pkg:npm/shared").versions, ["1.0.0", "2.0.0"]);
  assert.equal(new Set(late.edges().map((e) => `${e.from}>${e.to}`)).size, late.edges().length);
});

test("repo -> package edges carry the use's direct flag, whichever expand added them first", () => {
  const down = createFocus(idx, { repo: "org/a" });
  const rows = new Map(dependenciesOf(idx, "org/a").map((r) => [r.package, r.direct]));
  for (const e of down.edges()) assert.equal(e.direct, rows.get(e.to));
  const up = createFocus(idx, { pkg: "pkg:pypi/diagrid" });
  up.expandDown("repo:org/a");
  const edge = (f) => f.edges().find((e) => e.from === "repo:org/a" && e.to === "pkg:pypi/diagrid");
  assert.equal(edge(up).direct, edge(down).direct);
});
