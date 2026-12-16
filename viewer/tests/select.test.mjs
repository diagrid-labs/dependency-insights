import test from "node:test";
import assert from "node:assert/strict";
import { DOUBLE_CLICK_MS, clickTracker, onEscape } from "../js/select.js";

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

test("onEscape calls fn for Escape only and stops after it is removed", () => {
  const listeners = new Set();
  const doc = { addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) };
  const fire = (key) => listeners.forEach((f) => f({ key }));
  let calls = 0;
  const off = onEscape(() => { calls += 1; }, doc);
  fire("a");
  fire("Escape");
  assert.equal(calls, 1);
  off();
  fire("Escape");
  assert.equal(calls, 1);
  assert.equal(listeners.size, 0);
});
