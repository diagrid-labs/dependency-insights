import test from "node:test";
import assert from "node:assert/strict";
import { distinctEllipsis, narrowGroupNames, ellipsize, ellipsizeStart, repoLabel, sharedPrefix, columnLabels, clamp } from "../js/labels.js";

test("clamp and ellipsize", () => {
  assert.equal(clamp(5, 1, 3), 3);
  assert.equal(ellipsize("abcdef", 4), "abc…");
  assert.equal(ellipsize("abc", 4), "abc");
  assert.equal(ellipsize("abcdef", 1), "");
});
test("ellipsizeStart keeps the end", () => {
  assert.equal(ellipsizeStart("diagrid-agent-mastra", 13), "…agent-mastra");
  assert.equal(ellipsizeStart("short", 13), "short");
});
test("distinctEllipsis cuts colliding labels from the front", () => {
  assert.deepEqual(distinctEllipsis(["dapr-workflow-demos", "dapr-workflow-skills", "java-ai"], 12),
    ["…kflow-demos", "…flow-skills", "java-ai"]);
});
test("repoLabel drops the org", () => {
  assert.equal(repoLabel("diagrid-labs/dapr-stats"), "dapr-stats");
  assert.equal(repoLabel("plain"), "plain");
});
test("narrowGroupNames drops the org unless two groups share the rest", () => {
  const names = ["acme-labs · Python", "acme-labs · other", "acmeio · other", "Dapr .NET"];
  assert.deepEqual(narrowGroupNames(names), ["Python", "labs · other", "io · other", "Dapr .NET"]);
  assert.deepEqual(narrowGroupNames(["a · other", "b · other"]), ["a · other", "b · other"]);
});
test("sharedPrefix stops at a separator", () => {
  assert.equal(sharedPrefix(["diagrid", "diagrid-agent-mastra", "diagrid-agent-adk"]), "diagrid");
  assert.equal(sharedPrefix(["diagrid-a", "diagrid-b"]), "diagrid-");
  assert.equal(sharedPrefix(["diagrid-agent-mastra", "diagrid-agent-adk"]), "diagrid-agent-");
  assert.equal(sharedPrefix(["abc", "abd"]), "");
  assert.equal(sharedPrefix(["only"]), "");
});
test("columnLabels cuts the shared prefix, then the front", () => {
  const col = ["diagrid-agent-mastra", "diagrid-agent-adk", "diagrid-agent-langgraph"];
  assert.deepEqual(columnLabels(col, 12), ["…mastra", "…adk", "…langgraph"]);
  assert.deepEqual(columnLabels(col, 5), ["…stra", "…adk", "…raph"]);
  assert.deepEqual(columnLabels(col, 40), col);
});
test("columnLabels keeps distinct labels distinct when there is no shared prefix", () => {
  assert.deepEqual(columnLabels(["dapr-ext-workflow", "dapr-agents"], 8), ["…orkflow", "…agents"]);
});
