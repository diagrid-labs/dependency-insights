// The pure helpers behind the Versions sub-view: what a row says about itself, which columns its
// axis has, how a dot is drawn, and which rows the "newer version" filter keeps.
import test from "node:test";
import assert from "node:assert/strict";
import { rowSummary, axisVersions, dotClass, visibleRows } from "../js/views/versions.js";

const row = (over = {}) => ({
  id: "pkg:pypi/x", name: "x", family: "Dapr Python", ecosystem: "pypi",
  versions: ["1.0.0", "2.0.0"], dots: [], latest: { version: "2.0.0", publishedAt: "2026-07-15T00:00:00Z" },
  behindRepos: 0, repoCount: 2, uncomparable: 0, ...over,
});

test("rowSummary does not call repos current when it never compared them", () => {
  assert.equal(rowSummary(row({ behindRepos: 0, repoCount: 2, uncomparable: 2 })),
    "0 of 2 repos behind · latest 2.0.0, published 15 Jul 2026 · 2 not compared");
});

test("rowSummary says all current only when every repo was compared", () => {
  assert.equal(rowSummary(row({ behindRepos: 0, repoCount: 2, uncomparable: 0 })),
    "all 2 repos current · latest 2.0.0, published 15 Jul 2026");
});

test("rowSummary counts the repos behind", () => {
  assert.equal(rowSummary(row({ behindRepos: 1, repoCount: 2, uncomparable: 0 })),
    "1 of 2 repos behind · latest 2.0.0, published 15 Jul 2026");
});

test("rowSummary says nothing when there is no published version", () => {
  assert.equal(rowSummary(row({ latest: null })), null);
});

test("rowSummary leaves out a date it does not have", () => {
  assert.equal(rowSummary(row({ latest: { version: "2.0.0", publishedAt: null } })),
    "all 2 repos current · latest 2.0.0");
});

test("axisVersions puts the latest in version order, not at the end", () => {
  const r = row({ versions: [null, "1.0.0", "3.0.0-rc.1"], latest: { version: "2.0.0", publishedAt: null } });
  assert.deepEqual(axisVersions(r), [null, "1.0.0", "2.0.0", "3.0.0-rc.1"]);
});

test("axisVersions adds no column when a repo is already on the latest", () => {
  assert.deepEqual(axisVersions(row({ versions: ["1.0.0", "2.0.0"] })), ["1.0.0", "2.0.0"]);
});

test("axisVersions matches the latest by version, not by spelling", () => {
  // deps.dev reports Go versions with a leading v; a repo may pin the same release without one.
  const r = row({ versions: ["0.13.0", "1.16.0"], latest: { version: "v1.16.0", publishedAt: null } });
  assert.deepEqual(axisVersions(r), ["0.13.0", "1.16.0"]);
});

test("axisVersions keeps the row unchanged when there is no latest", () => {
  assert.deepEqual(axisVersions(row({ versions: ["1.0.0"], latest: null })), ["1.0.0"]);
});

test("dotClass draws by state when the row has a latest", () => {
  const r = row();
  assert.equal(dotClass(r, { version: "1.0.0", state: "behind" }), " older");
  assert.equal(dotClass(r, { version: "2.0.0", state: "current" }), "");
  assert.equal(dotClass(r, { version: null, state: "uncomparable" }), " unknown");
});

test("dotClass falls back to the row's own newest when there is no latest", () => {
  // A deps.dev outage must leave the row drawn the way it is drawn without this feature.
  const r = row({ versions: [null, "1.0.0", "2.0.0"], latest: null });
  assert.equal(dotClass(r, { version: "2.0.0", state: "uncomparable" }), "");
  assert.equal(dotClass(r, { version: "1.0.0", state: "uncomparable" }), " older");
  assert.equal(dotClass(r, { version: null, state: "uncomparable" }), " older");
});

test("visibleRows hides rows with nobody behind, including all-uncompared ones", () => {
  const rows = [row({ name: "behind", behindRepos: 1 }), row({ name: "current" }),
    row({ name: "uncompared", uncomparable: 2 })];
  assert.deepEqual(visibleRows(rows, { behind: true }).map((r) => r.name), ["behind"]);
  assert.equal(visibleRows(rows, { behind: false }).length, 3);
});
