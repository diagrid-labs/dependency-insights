// Repos view: placeholder until the view is built.
import { h } from "../dom.js";

export function render(view, state, index, root) {
  root.append(h("h2", {}, "Repos"), h("p", { class: "muted" }, "Coming soon"));
}
