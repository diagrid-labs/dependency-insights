import test from "node:test";
import assert from "node:assert/strict";
import { csvCell, toCsv, fileSlug, copyText } from "../js/csv.js";

test("csvCell guards formula starts", () => {
  assert.equal(csvCell("@dapr/dapr"), "'@dapr/dapr");
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("-x"), "'-x");
  assert.equal(csvCell("+x"), "'+x");
  assert.equal(csvCell("dapr"), "dapr");
  assert.equal(csvCell(12), "12");
  assert.equal(csvCell(null), "");
});
test("toCsv quotes commas, quotes and line breaks", () => {
  assert.equal(toCsv(["a", "b"], [["x,y", 'say "hi"'], ["line\nbreak", 3]]),
    'a,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",3\r\n');
});
test("fileSlug", () => {
  assert.equal(fileSlug("Dapr.Workflow · .NET"), "dapr.workflow-.net");
  assert.equal(fileSlug("@dapr/dapr"), "dapr-dapr");
});
test("copyText reports failure when the clipboard is missing", async () => {
  assert.equal(await copyText("x", undefined), false);
  assert.equal(await copyText("x", { writeText: () => Promise.reject(new Error("no")) }), false);
  assert.equal(await copyText("x", { writeText: () => Promise.resolve() }), true);
});
