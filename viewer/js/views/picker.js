// Type-ahead picker: an <input> backed by a <datalist>. resolve(text) returns what the
// text refers to; onPick(value) is called with it. onMiss(text) handles text that
// resolves to nothing.
import { h } from "../dom.js";

let counter = 0;

export function picker({ label, placeholder, value = "", options, resolve, onPick, onMiss }) {
  const listId = `picker-list-${++counter}`;
  const input = h("input", {
    type: "search", value, placeholder, list: listId, autocomplete: "off", spellcheck: "false", "aria-label": label,
  });
  const datalist = h("datalist", { id: listId },
    options.map((o) => h("option", { value: o.value, label: o.label && o.label !== o.value ? o.label : null })));
  const pick = () => {
    const text = input.value;
    const hit = resolve(text);
    if (hit != null && !(Array.isArray(hit) && hit.length === 0)) onPick(hit);
    else if (text.trim()) onMiss(text);
  };
  input.addEventListener("change", pick);
  return h("form", {
    class: "picker", role: "search",
    onsubmit: (e) => { e.preventDefault(); pick(); },
  },
  h("label", {}, h("span", { class: "muted" }, label), input), datalist,
  h("button", { type: "submit" }, "Open"));
}
