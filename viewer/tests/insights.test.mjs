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
