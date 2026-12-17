import test from "node:test";
import assert from "node:assert/strict";
import { chainBarColour } from "../js/views/chain.js";
import { ecosystemColour } from "../js/palette.js";

test("chainBarColour gives a package bar its ecosystem's colour, so it matches its links", () => {
  assert.equal(chainBarColour({ kind: "dapr", ecosystem: "pypi" }), ecosystemColour("pypi"));
  assert.equal(chainBarColour({ kind: "diagrid", ecosystem: "nuget" }), ecosystemColour("nuget"));
  assert.equal(chainBarColour({ kind: "via", ecosystem: "maven" }), ecosystemColour("maven"));
  assert.equal(chainBarColour({ kind: "external", ecosystem: "golang" }), ecosystemColour("golang"));
});

test("chainBarColour keeps the kind colour for nodes without an ecosystem", () => {
  assert.equal(chainBarColour({ kind: "repo" }), "var(--muted)");
  assert.equal(chainBarColour({ kind: "org" }), "var(--muted)");
  assert.equal(chainBarColour({ kind: "more" }), "var(--other)");
});

test("chainBarColour by kind keeps the category colours", () => {
  assert.equal(chainBarColour({ kind: "dapr", ecosystem: "pypi" }, "kind"), "var(--cat-dapr)");
  assert.equal(chainBarColour({ kind: "diagrid", ecosystem: "nuget" }, "kind"), "var(--cat-diagrid)");
});
