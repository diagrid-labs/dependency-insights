import test from "node:test";
import assert from "node:assert/strict";
import { slotFor, colourVar, DAPR_FAMILIES, ECOSYSTEM_ORDER } from "../js/palette.js";

test("slotFor is stable regardless of what else is present", () => {
  assert.equal(slotFor("Dapr Agents", DAPR_FAMILIES), 3);
  assert.equal(slotFor("pypi", ECOSYSTEM_ORDER), 2);
  assert.equal(slotFor("Unknown", DAPR_FAMILIES), null);
});

test("slotFor is null past the eighth position", () => {
  assert.equal(slotFor("i", ["a", "b", "c", "d", "e", "f", "g", "h", "i"]), null);
  assert.equal(slotFor("h", ["a", "b", "c", "d", "e", "f", "g", "h", "i"]), 8);
});

test("colourVar", () => {
  assert.equal(colourVar(3), "var(--slot-3)");
  assert.equal(colourVar(null), "var(--other)");
});
