// Export and Copy buttons with a summary line. get() returns
// { filename, type, text, summary } or null when there is nothing to export.
import { h } from "../dom.js";
import { copyText } from "../csv.js";

function download({ filename, type, text }) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function exportBar({ get, exportLabel = "Export CSV" }) {
  let copiedTimer = null;
  let note = "";
  const summary = h("span", { class: "muted" });
  const exportBtn = h("button", { type: "button", onclick: () => { const f = get(); if (f) download(f); } }, exportLabel);
  const copyBtn = h("button", {
    type: "button",
    onclick: async () => {
      const f = get();
      if (!f) return;
      const ok = await copyText(f.text);
      clearTimeout(copiedTimer);
      copyBtn.textContent = ok ? "Copied" : "Copy failed";
      note = ok ? "" : "Copy isn't available here; use Export instead.";
      paint();
      copiedTimer = setTimeout(() => { copyBtn.textContent = "Copy"; note = ""; paint(); }, 2000);
    },
  }, "Copy");

  function paint() {
    const f = get();
    exportBtn.disabled = !f;
    copyBtn.disabled = !f;
    summary.textContent = note || f?.summary || "";
  }

  const el = h("span", { class: "export-bar" }, exportBtn, copyBtn, summary);
  paint();
  return { el, refresh: paint };
}
