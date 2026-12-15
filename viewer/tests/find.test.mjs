import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { findMatches, onFind, notifyFind, reportMatches, countText, drawnFindSet, closedNeighbourhood } from "../js/find.js";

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
