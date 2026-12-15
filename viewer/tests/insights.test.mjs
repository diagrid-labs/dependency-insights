import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { landscapeTree, fingerprints, reuseBuckets, sharedCore, repoGroup, familyChord, packageChord, groupChord, circleData, diagridFlow } from "../js/insights.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/insights.json", import.meta.url), "utf8"));
const ix = buildIndex(fixture);

test("landscapeTree groups by ecosystem then category", () => {
  const t = landscapeTree(ix);
  assert.deepEqual(t.children.map((c) => c.name), ["npm", "nuget", "pypi"]);
  const pypi = t.children[2];
  assert.deepEqual(pypi.children.map((c) => c.name), ["diagrid", "dapr", "external"]);
  assert.deepEqual(pypi.children[1].children.map((p) => [p.name, p.value]), [["dapr", 2], ["dapr-agents", 2]]);
  assert.deepEqual(pypi.children[2].children.map((p) => [p.name, p.value]), [["httpx", 3]]);
});
test("landscapeTree empty under an npm-only filter keeps only npm", () => {
  assert.deepEqual(landscapeTree(ix, { ecosystems: ["npm"] }).children.map((c) => c.name), ["npm"]);
  assert.deepEqual(landscapeTree(ix, { ecosystems: [] }).children, []);
});
test("fingerprints", () => {
  const f = fingerprints(ix);
  assert.deepEqual(f.map((r) => [r.repo, r.total]), [["o1/a", 4], ["o1/b", 3], ["o1/c", 3], ["o2/d", 2], ["o2/e", 1]]);
  assert.deepEqual(f[0].byEcosystem, { pypi: 4 });
  assert.equal(f[0].diagrid, true); assert.equal(f[0].dapr, true);
  assert.equal(f[3].dapr, false);
});
test("reuseBuckets", () => {
  const b = reuseBuckets(ix);
  assert.deepEqual(b.map((x) => x.count), [2, 4, 1, 0, 0, 0]);
  assert.deepEqual(b[2].packages, ["pkg:pypi/httpx"]);
  assert.deepEqual(b.map((x) => x.label), ["1", "2", "3–4", "5–9", "10–19", "20+"]);
  assert.equal(b[5].max, Infinity);
});
test("sharedCore lists ours first", () => {
  const s = sharedCore(ix, { minRepos: 2 });
  assert.deepEqual(s.ours.map((r) => r.name), ["dapr", "dapr-agents", "Dapr.Client"]);
  assert.deepEqual(s.external.map((r) => r.name), ["httpx", "left-pad"]);
  assert.equal(s.externalTotal, 2);
  assert.equal(sharedCore(ix, { minRepos: 2, externalLimit: 1 }).external.length, 1);
  assert.deepEqual(sharedCore(ix).ours, []);
});

test("familyChord counts direct uses by default", () => {
  const c = familyChord(ix);
  assert.deepEqual(c.names, ["Dapr .NET", "Dapr Agents", "Dapr Python"]);
  assert.deepEqual(c.repoCounts, [2, 1, 1]);
  assert.deepEqual(c.matrix, [[2, 0, 0], [0, 0, 1], [0, 1, 0]]);
  assert.deepEqual(c.repos[0], ["o1/b", "o2/e"]);
});
test("familyChord with indirect uses", () => {
  const c = familyChord(ix, { indirect: true });
  assert.deepEqual(c.repoCounts, [2, 2, 2]);
  assert.deepEqual(c.matrix, [[2, 0, 0], [0, 0, 2], [0, 2, 0]]);
});
test("familyChord empty under an npm-only filter", () => {
  assert.deepEqual(familyChord(ix, { ecosystems: ["npm"] }), { names: [], repoCounts: [], repos: [], matrix: [] });
});
test("familyChord returns no families when data has none", () => {
  const old = buildIndex({ ...fixture, packages: fixture.packages.map(({ family, ...p }) => p) });
  assert.deepEqual(familyChord(old).names, []);
});
test("packageChord inside a family", () => {
  const c = packageChord(ix, "Dapr .NET", { indirect: true });
  assert.deepEqual(c.names, ["Dapr.Client", "Dapr.Common"]);
  assert.deepEqual(c.matrix, [[1, 1], [1, 0]]);
});
test("packageChord folds extra packages into Other", () => {
  const c = packageChord(ix, "Dapr .NET", { indirect: true, maxArcs: 1 });
  assert.deepEqual(c.names, ["Other"]);
  assert.deepEqual(c.ids, [null]);
  assert.deepEqual(c.repoCounts, [2]);
});
test("groupChord merges single-repo groups", () => {
  const g = groupChord(ix);
  assert.deepEqual(g.groups, [{ name: "o1 · other", repos: ["o1/b", "o1/c"] }, { name: "o2 · other", repos: ["o2/e"] }]);
  assert.deepEqual(g.links.filter((l) => l.group === "o1 · other").map((l) => [l.family, l.value]).sort(),
    [["Dapr .NET", 1], ["Dapr Agents", 1], ["Dapr Python", 1]]);
});
test("circleData", () => {
  const c = circleData(ix);
  assert.deepEqual(c.repos.map((r) => r.id), ["o1/b", "o1/c", "o2/e"]);
  assert.equal(c.lines.length, 4);
});
test("repoGroup", () => {
  assert.equal(repoGroup({ org: "o2", language: null }), "o2 · other");
});

test("diagridFlow follows version-matched links one hop", () => {
  const f = diagridFlow(ix);
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["repo", "o1/a"], ["diagrid", "pkg:pypi/diagrid"], ["dapr", "pkg:pypi/dapr"], ["dapr", "pkg:pypi/dapr-agents"]]);
  assert.deepEqual(f.links, [
    { source: "o1/a", target: "pkg:pypi/diagrid", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr-agents", value: 1 }]);
});
test("diagridFlow empty under an npm-only filter", () => {
  assert.deepEqual(diagridFlow(ix, { ecosystems: ["npm"] }), { nodes: [], links: [] });
});

// ---- ecosystem filter and indirect flow regressions ----

const NPM = { ecosystems: ["npm"] };

test("an npm-only filter leaves npm usage and no Dapr data", () => {
  // npm has one package, left-pad (external), used by o1/b and o2/d.
  assert.deepEqual(fingerprints(ix, NPM), [
    { repo: "o1/b", total: 1, byEcosystem: { npm: 1 }, diagrid: false, dapr: false },
    { repo: "o2/d", total: 1, byEcosystem: { npm: 1 }, diagrid: false, dapr: false }]);
  assert.deepEqual(reuseBuckets(ix, NPM).map((b) => [b.label, b.count, b.packages]),
    [["1", 0, []], ["2", 1, ["pkg:npm/left-pad"]], ["3–4", 0, []], ["5–9", 0, []], ["10–19", 0, []], ["20+", 0, []]]);
  assert.deepEqual(sharedCore(ix, { ...NPM, minRepos: 2 }), {
    ours: [],
    external: [{ id: "pkg:npm/left-pad", name: "left-pad", category: "external", ecosystem: "npm", repoCount: 2 }],
    externalTotal: 1,
  });
  assert.deepEqual(packageChord(ix, "Dapr .NET", NPM), { names: [], ids: [], repoCounts: [], repos: [], matrix: [] });
  assert.deepEqual(groupChord(ix, NPM), { groups: [], families: [], links: [] });
  assert.deepEqual(circleData(ix, NPM), { repos: [], packages: [], lines: [] });
});

// o2/d uses the Diagrid package only through another package, so only `indirect` shows it.
const indirectIx = buildIndex({
  ...fixture,
  uses: [...fixture.uses, { repo: "o2/d", package: "pkg:pypi/diagrid", version: "1.0", versionSpec: null, direct: false, source: "sbom" }],
});

test("diagridFlow adds repos that use a Diagrid package indirectly only when asked", () => {
  assert.deepEqual(diagridFlow(indirectIx).nodes.filter((n) => n.kind === "repo").map((n) => n.id), ["o1/a"]);
  const f = diagridFlow(indirectIx, { indirect: true });
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["repo", "o1/a"], ["repo", "o2/d"], ["diagrid", "pkg:pypi/diagrid"], ["dapr", "pkg:pypi/dapr"], ["dapr", "pkg:pypi/dapr-agents"]]);
  assert.deepEqual(f.links, [
    { source: "o1/a", target: "pkg:pypi/diagrid", value: 1 },
    { source: "o2/d", target: "pkg:pypi/diagrid", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr", value: 2 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr-agents", value: 2 }]);
});

test("diagridFlow with indirect on the plain fixture", () => {
  assert.deepEqual(diagridFlow(ix, { indirect: true }), diagridFlow(ix));
});

test("groupChord keeps a multi-repo group unmerged", () => {
  const repo = (id, language) => ({ id, org: "org", url: `https://github.com/${id}`, language, ref: "main", sha: id, status: "ok" });
  const use = (r, p) => ({ repo: r, package: p, version: "1", versionSpec: null, direct: true, source: "sbom" });
  const small = buildIndex({
    ...fixture,
    orgs: ["org"],
    repos: [repo("org/a", "Go"), repo("org/b", "Go"), repo("org/c", "Rust")],
    packages: [{ id: "pkg:golang/dapr", ecosystem: "golang", name: "dapr", category: "dapr", family: "Dapr Go" }],
    uses: [use("org/a", "pkg:golang/dapr"), use("org/b", "pkg:golang/dapr"), use("org/c", "pkg:golang/dapr")],
    links: [],
  });
  assert.deepEqual(groupChord(small), {
    groups: [{ name: "org · Go", repos: ["org/a", "org/b"] }, { name: "org · other", repos: ["org/c"] }],
    families: ["Dapr Go"],
    links: [{ group: "org · Go", family: "Dapr Go", value: 2 }, { group: "org · other", family: "Dapr Go", value: 1 }],
  });
});
