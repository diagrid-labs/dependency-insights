import test from "node:test";
import assert from "node:assert/strict";
import {
  formatVersions, countLabel, checkedEcosystems, ecoValue, checkedCategories, catValue, toggle, exportFile, debounce,
  allChecked, toggleAllValue, parseConn, formatConn, connEmptyMessage,
} from "../js/ui.js";

const ALL = ["cargo", "githubactions", "npm", "nuget"];

test("formatVersions joins with commas and shows ? for null", () => {
  assert.equal(formatVersions(["1.0.0", null]), "1.0.0, ?");
  assert.equal(formatVersions([null]), "?");
  assert.equal(formatVersions([]), "?");
});

test("countLabel", () => {
  assert.equal(countLabel(0), "0 repos");
  assert.equal(countLabel(1), "1 repo");
  assert.equal(countLabel(12), "12 repos");
});

test("default ecosystems are all but githubactions", () => {
  assert.deepEqual(checkedEcosystems(null, ALL), ["cargo", "npm", "nuget"]);
  assert.deepEqual(checkedEcosystems(["nuget", "githubactions"], ALL), ["githubactions", "nuget"]);
});

test("ecoValue is null for the default selection and a sorted list otherwise", () => {
  assert.equal(ecoValue(["nuget", "npm", "cargo"], ALL), null);
  assert.deepEqual(ecoValue(["nuget", "githubactions"], ALL), ["githubactions", "nuget"]);
  assert.deepEqual(ecoValue([], ALL), []);
});

test("categories default to all; catValue null when all checked", () => {
  assert.deepEqual(checkedCategories(null), ["diagrid", "dapr", "external"]);
  assert.deepEqual(checkedCategories(["external", "dapr"]), ["dapr", "external"]);
  assert.equal(catValue(["external", "dapr", "diagrid"]), null);
  assert.deepEqual(catValue(["external", "diagrid"]), ["diagrid", "external"]);
});

test("toggle adds and removes without duplicates", () => {
  assert.deepEqual(toggle(["a", "b"], "b", false), ["a"]);
  assert.deepEqual(toggle(["a"], "a", true), ["a"]);
  assert.deepEqual(toggle(["a"], "c", true), ["a", "c"]);
});

test("exportFile is repos.txt, text/plain, one URL per line; null with no results", () => {
  const f = exportFile([
    { repo: "o/b", url: "https://github.com/o/b", matches: [] },
    { repo: "o/a", url: "https://github.com/o/a", matches: [] },
  ]);
  assert.deepEqual(f, { filename: "repos.txt", type: "text/plain", text: "https://github.com/o/a\nhttps://github.com/o/b\n" });
  assert.equal(exportFile([]), null);
});

test("debounce calls once with the last arguments", async () => {
  const calls = [];
  const d = debounce((x) => calls.push(x), 20);
  d(1); d(2); d(3);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, [3]);
});

test("debounce cancel drops the pending call", async () => {
  const calls = [];
  const d = debounce((x) => calls.push(x), 20);
  d(1);
  d.cancel();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, []);
});

test("debounce flush runs the pending call once, now", async () => {
  const calls = [];
  const d = debounce((x) => calls.push(x), 20);
  d.flush();
  assert.deepEqual(calls, []);
  d(1); d(2);
  d.flush();
  assert.deepEqual(calls, [2]);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, [2]);
});

test("groupByOrg groups by org, orgs sorted, repo order kept", async () => {
  const { groupByOrg } = await import("../js/ui.js");
  const g = groupByOrg([{ repo: "z/1" }, { repo: "a/2" }, { repo: "z/0" }]);
  assert.deepEqual(g.map(([o, us]) => [o, us.map((u) => u.repo)]), [["a", ["a/2"]], ["z", ["z/1", "z/0"]]]);
});

test("selectInColumn drops entries after the column", async () => {
  const { selectInColumn } = await import("../js/ui.js");
  assert.deepEqual(selectInColumn(["a", "b", "c"], 1, "x"), ["a", "x"]);
  assert.deepEqual(selectInColumn([], 0, "x"), ["x"]);
  assert.deepEqual(selectInColumn(["a"], 1, "b"), ["a", "b"]);
});

test("allChecked reports all, some or none", () => {
  assert.equal(allChecked(["cargo", "githubactions", "npm", "nuget"], ALL), "all");
  assert.equal(allChecked(["nuget"], ALL), "some");
  assert.equal(allChecked([], ALL), "none");
});

test("toggleAllValue clears when everything is on and fills otherwise", () => {
  assert.deepEqual(toggleAllValue("all", ALL), []);
  assert.deepEqual(toggleAllValue("some", ALL), ALL);
  assert.deepEqual(toggleAllValue("none", ALL), ALL);
});

const SPAN = { min: 1, max: 9 };

test("parseConn clamps, orders and rejects nonsense", () => {
  assert.deepEqual(parseConn("3-5", SPAN), { min: 3, max: 5 });
  assert.deepEqual(parseConn("9-2", SPAN), { min: 2, max: 9 });
  assert.deepEqual(parseConn("2-99", SPAN), { min: 2, max: 9 });
  assert.equal(parseConn("0-99", SPAN), null);
  assert.equal(parseConn("abc", SPAN), null);
  assert.equal(parseConn("", SPAN), null);
  assert.equal(parseConn(null, SPAN), null);
});

test("formatConn drops a range that covers the whole span", () => {
  assert.equal(formatConn({ min: 1, max: 9 }, SPAN), null);
  assert.equal(formatConn({ min: 3, max: 5 }, SPAN), "3-5");
});

test("connEmptyMessage says 'exactly' when the range is one number", () => {
  assert.equal(connEmptyMessage({ min: 8, max: 8 }), "No repo uses exactly 8 Dapr packages.");
  assert.equal(connEmptyMessage({ min: 1, max: 1 }), "No repo uses exactly 1 Dapr package.");
  assert.equal(connEmptyMessage({ min: 3, max: 5 }), "No repo uses between 3 and 5 Dapr packages.");
});
