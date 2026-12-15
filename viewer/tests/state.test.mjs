import test from "node:test";
import assert from "node:assert/strict";
import { parse, format } from "../js/state.js";

test("state round-trips", () => {
  const s = {
    view: "search", repo: "org/a", pkg: "pkg:maven/com.x:y", q: "Dapr & co=1,#", eco: ["npm", "pypi"],
    cat: ["dapr"], direct: true, path: ["pkg:pypi/diagrid", "pkg:pypi/dapr"],
  };
  assert.deepEqual(parse(format(s)), s);
});

test("state round-trips defaults and empty arrays", () => {
  const d = parse("");
  assert.deepEqual(d, { view: "overview", repo: null, pkg: null, q: "", eco: null, cat: null, direct: false, path: [] });
  assert.deepEqual(parse(format(d)), d);
  const e = { ...d, eco: [], cat: [] };
  assert.deepEqual(parse(format(e)), e);
});

test("parse accepts a leading hash", () => {
  assert.equal(parse("#view=repo&repo=org%2Fa").repo, "org/a");
});

test("parse survives malformed percent-encoding", () => {
  assert.equal(parse("#q=100%").q, "100%");
  assert.equal(parse("#repo=%E0%A4").repo, "%E0%A4");
  assert.deepEqual(parse("#eco=%E0%A4,npm").eco, ["%E0%A4", "npm"]);
});
