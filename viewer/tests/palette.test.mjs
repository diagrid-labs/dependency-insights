import test from "node:test";
import assert from "node:assert/strict";
import { slotFor, colourVar, DAPR_FAMILIES, ECOSYSTEM_ORDER, DAPR_FAMILY_SLOTS, ECOSYSTEM_SLOTS } from "../js/palette.js";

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

test("ecosystems skip the Dapr and Diagrid slots", () => {
  const slots = ECOSYSTEM_ORDER.map((e) => slotFor(e, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS));
  assert.deepEqual(slots, [3, 4, 5, 6, 7, 8, null]);
  assert.equal(slotFor("nuget", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), 3);
  assert.equal(slotFor("cargo", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), 8);
  assert.equal(slotFor("githubactions", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), null);
  assert.equal(slotFor("unknown", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), null);
});

test("Dapr families use slot 1 and then 3 to 8, never the Diagrid slot", () => {
  const slots = DAPR_FAMILIES.map((f) => slotFor(f, DAPR_FAMILIES, DAPR_FAMILY_SLOTS));
  assert.deepEqual(slots, [1, 3, 4, 5, 6, 7, 8, null]);
  assert.ok(!slots.includes(2));
});

test("a slot list keeps the slot stable whatever else is present", () => {
  assert.equal(slotFor("Dapr Agents", DAPR_FAMILIES, DAPR_FAMILY_SLOTS), 4);
  assert.equal(slotFor("pypi", ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS), 4);
});
