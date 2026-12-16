import test from "node:test";
import assert from "node:assert/strict";
import { DOUBLE_CLICK_MS, clickTracker } from "../js/select.js";

test("two clicks on one node within the window are a double click", () => {
  let now = 1000;
  const click = clickTracker(() => now);
  assert.equal(DOUBLE_CLICK_MS, 300);
  assert.equal(click("a"), "single");
  now += 299;
  assert.equal(click("a"), "double");
  now += 10;
  assert.equal(click("a"), "single");
});
test("a slow second click or another node is a single click", () => {
  let now = 0;
  const click = clickTracker(() => now);
  click("a");
  now += 300;
  assert.equal(click("a"), "single");
  now += 10;
  assert.equal(click("b"), "single");
});
