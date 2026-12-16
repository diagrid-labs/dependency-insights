// Export and Copy buttons with a summary line. get() returns
// { filename, type, text, summary }. It is null, or has no text, when there is nothing to export: the buttons
// are then disabled, and the summary of a get() without text is still shown.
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
  const exportBtn = h("button", { type: "button", onclick: () => { const f = get(); if (f?.text != null) download(f); } }, exportLabel);
  const copyBtn = h("button", {
    type: "button",
    onclick: async () => {
      const f = get();
      if (f?.text == null) return;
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
    const empty = f?.text == null;
    exportBtn.disabled = empty;
    copyBtn.disabled = empty;
    const text = note || f?.summary || "";
    summary.textContent = text;
    summary.title = text;
  }

  const el = h("span", { class: "export-bar" }, exportBtn, copyBtn, summary);
  paint();
  return { el, refresh: paint };
}
