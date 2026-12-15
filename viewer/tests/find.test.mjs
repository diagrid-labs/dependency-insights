import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { findMatches, onFind, notifyFind, reportMatches, countText } from "../js/find.js";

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
