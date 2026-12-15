import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { landscapeTree, fingerprints, reuseBuckets, sharedCore } from "../js/insights.js";

const ix = buildIndex(JSON.parse(readFileSync(new URL("./fixtures/insights.json", import.meta.url), "utf8")));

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
