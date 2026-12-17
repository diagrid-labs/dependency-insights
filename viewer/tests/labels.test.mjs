import test from "node:test";
import assert from "node:assert/strict";
import { ECOSYSTEM_ORDER } from "../js/palette.js";
import { distinctEllipsis, ellipsize, ellipsizeStart, repoLabel, sharedPrefix, columnLabels, clamp, pkgLabel, fitLabels, ECOSYSTEM_TAGS, ECOSYSTEM_NAMES } from "../js/labels.js";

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
test("pkgLabel tags Dapr and Diagrid packages by ecosystem", () => {
  assert.equal(pkgLabel({ id: "pkg:pypi/dapr", ecosystem: "pypi", name: "dapr", category: "dapr", family: "Dapr Python" }).text, "dapr · py");
  assert.equal(pkgLabel({ id: "pkg:maven/io.dapr.spring/x", ecosystem: "maven", name: "x", category: "dapr", family: "Dapr Spring" }).tag, "java");
  assert.equal(pkgLabel({ id: "pkg:npm/left-pad", ecosystem: "npm", name: "left-pad", category: "external", family: null }).text, "left-pad");
});
test("pkgLabel title has name, family and id", () => {
  assert.equal(pkgLabel({ id: "pkg:pypi/dapr", ecosystem: "pypi", name: "dapr", category: "dapr", family: "Dapr Python" }).title,
    "dapr · Dapr Python · pkg:pypi/dapr");
});
test("fitLabels keeps the tag when the name is cut", () => {
  const [out] = fitLabels([{ name: "Dapr.Workflow.Abstractions", tag: ".NET" }], 16);
  assert.ok(out.length <= 16);
  assert.ok(out.endsWith(" · .NET"));
});
test("fitLabels tells the four dapr packages apart", () => {
  const out = fitLabels([["dapr", "rust"], ["github.com/dapr/dapr", "go"], ["@dapr/dapr", "js"], ["dapr", "py"]].map(([name, tag]) => ({ name, tag })), 14);
  assert.equal(new Set(out).size, 4);
});
test("fitLabels drops a tag that does not fit, and leaves untagged names alone", () => {
  assert.deepEqual(fitLabels([{ name: "abcdefghij", tag: ".NET" }], 8), columnLabels(["abcdefghij"], 8));
  assert.deepEqual(fitLabels([{ name: "left-pad", tag: null }], 20), ["left-pad"]);
});
test("ecosystem tag and name maps", () => {
  assert.equal(ECOSYSTEM_TAGS.nuget, ".NET");
  assert.equal(ECOSYSTEM_NAMES.pypi, "Python");
});
test("every ecosystem drawn in a legend has a name", () => {
  for (const eco of ECOSYSTEM_ORDER) assert.equal(typeof ECOSYSTEM_NAMES[eco], "string", eco);
  assert.equal(ECOSYSTEM_NAMES.githubactions, "GitHub Actions");
});
