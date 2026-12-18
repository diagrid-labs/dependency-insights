import test from "node:test";
import assert from "node:assert/strict";
import { parse, format } from "../js/state.js";

test("state round-trips", () => {
  const s = {
    view: "search", repo: "org/a", pkg: "pkg:maven/com.x:y", q: "Dapr & co=1,#", eco: ["npm", "pypi"],
    cat: ["dapr"], direct: true, path: ["pkg:pypi/diagrid", "pkg:pypi/dapr"],
    sub: "table", family: "Dapr .NET", indirect: true, log: true, find: "ag&ents", conn: "3-5",
    rc: true, behind: true,
  };
  assert.deepEqual(parse(format(s)), s);
});

test("state round-trips defaults and empty arrays", () => {
  const d = parse("");
  assert.deepEqual(d, { view: "overview", repo: null, pkg: null, q: "", eco: null, cat: null, direct: false, path: [],
    sub: null, family: null, indirect: false, log: false, find: "", conn: null, rc: false, behind: false });
  assert.deepEqual(parse(format(d)), d);
  const e = { ...d, eco: [], cat: [] };
  assert.deepEqual(parse(format(e)), e);
});

test("parse accepts a leading hash", () => {
  assert.equal(parse("#view=repo&repo=org%2Fa").repo, "org/a");
});

test("parse ignores unknown keys and keeps the last of a repeated key", () => {
  const s = parse("#__proto__=x&constructor=y&toString=z&view=dapr&find=a&find=b");
  assert.deepEqual(Object.keys(s).sort(), Object.keys(parse("")).sort());
  assert.equal(Object.getPrototypeOf(s), Object.prototype);
  assert.equal(typeof s.toString, "function");
  assert.equal(s.view, "dapr");
  assert.equal(s.find, "b");
});

test("parse survives malformed percent-encoding", () => {
  assert.equal(parse("#q=100%").q, "100%");
  assert.equal(parse("#repo=%E0%A4").repo, "%E0%A4");
  assert.deepEqual(parse("#eco=%E0%A4,npm").eco, ["%E0%A4", "npm"]);
});

test("state carries sub, indirect and log", () => {
  assert.deepEqual(parse("#view=dapr&sub=table&indirect=1&log=1"),
    { ...parse("#view=dapr"), sub: "table", indirect: true, log: true });
  assert.equal(format({ view: "dapr", sub: "table", indirect: true }), "#view=dapr&sub=table&indirect=1");
  assert.equal(format({ view: "dapr", log: true }), "#view=dapr&log=1");
  assert.equal(parse("#view=dapr").indirect, false);
  assert.equal(parse("#view=search&direct=1").indirect, false);
  const s = { ...parse("#view=dapr"), sub: "a b", indirect: true, log: true };
  assert.deepEqual(parse(format(s)), s);
});

test("state carries family", () => {
  assert.equal(parse("#view=dapr&family=Dapr%20.NET").family, "Dapr .NET");
  assert.equal(format({ view: "dapr", family: "Dapr .NET" }), "#view=dapr&family=Dapr%20.NET");
  assert.equal(format({ view: "dapr", family: null }), "#view=dapr");
  assert.equal(parse("#view=dapr").family, null);
});

test("state round-trips find", () => {
  assert.equal(parse(format({ view: "dapr", find: "agents" })).find, "agents");
  assert.equal(format({ view: "dapr" }).includes("find="), false);
});

test("liveLink builds the next hash from the hash at click time", async () => {
  const { liveLink } = await import("../js/state.js");
  globalThis.location = { hash: format({ view: "dapr", find: "agents" }) };
  const click = liveLink((live) => ({ ...live, sub: "network" }));
  let prevented = false;
  click({ defaultPrevented: false, button: 0, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual({ sub: parse(location.hash).sub, find: parse(location.hash).find }, { sub: "network", find: "agents" });
  // A modified click is left to the browser.
  const before = location.hash;
  click({ defaultPrevented: false, button: 0, metaKey: true, preventDefault: () => { throw new Error("no"); } });
  assert.equal(location.hash, before);
  delete globalThis.location;
});

test("rc and behind round-trip through the hash", () => {
  assert.equal(format({ view: "dapr", sub: "versions", rc: true, behind: true }),
    "#view=dapr&sub=versions&rc=1&behind=1");
  const s = parse("#view=dapr&sub=versions&rc=1&behind=1");
  assert.equal(s.rc, true);
  assert.equal(s.behind, true);
});

test("rc and behind stay out of the hash when off", () => {
  assert.equal(format({ view: "dapr", sub: "versions" }), "#view=dapr&sub=versions");
  assert.equal(parse("#view=dapr").rc, false);
  assert.equal(parse("#view=dapr").behind, false);
});
