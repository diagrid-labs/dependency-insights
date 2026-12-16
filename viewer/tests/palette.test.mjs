import test from "node:test";
import assert from "node:assert/strict";
import { slotFor, colourVar, ecosystemColour, DAPR_FAMILIES, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS } from "../js/palette.js";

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

test("every ecosystem has a slot, and none takes the Diagrid slot", () => {
  const slots = ECOSYSTEM_ORDER.map((e) => slotFor(e, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS));
  assert.deepEqual(slots, [1, 3, 4, 5, 6, 7, 8]);
  assert.ok(!slots.includes(2));
});

test("ecosystemColour is a slot variable, and var(--other) for an unknown ecosystem", () => {
  assert.equal(ecosystemColour("nuget"), "var(--slot-1)");
  assert.equal(ecosystemColour("maven"), "var(--slot-5)");
  assert.equal(ecosystemColour("githubactions"), "var(--slot-8)");
  assert.equal(ecosystemColour("conda"), "var(--other)");
  assert.equal(ecosystemColour(undefined), "var(--other)");
});

test("a slot list keeps the slot stable whatever else is present", () => {
  assert.equal(slotFor("cargo", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), 7);
});
