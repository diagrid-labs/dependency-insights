// Overview: totals, Dapr and Diagrid packages per language, and the most used Diagrid and Dapr packages.
import { totals, topPackages } from "../data.js";
import { pkgLabel } from "../labels.js";
import { format } from "../state.js";
import { CATEGORIES, CATEGORY_LABELS, countLabel } from "../ui.js";
import { h } from "../dom.js";
import { butterflyView } from "./butterfly.js";

function card(title, entries) {
  return h("section", { class: "card" }, h("h3", {}, title),
    h("dl", {}, entries.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))])));
}

function catLabel(cat) {
  return [h("span", { class: `cat cat-${cat}`, "aria-hidden": "true" }), CATEGORY_LABELS[cat] ?? cat];
}

function pkgLink(index, state, r) {
  const label = pkgLabel(index.packages.get(r.package));
  return h("a", { href: format({ view: "package", pkg: r.package, eco: state.eco }), title: label.title }, label.text);
}

function topList(state, index, category) {
  const rows = topPackages(index, category, 10, { ecosystems: state.eco });
  return h("section", {}, h("h3", {}, catLabel(category), " packages used by the most repos"),
    rows.length
      ? h("ol", {}, rows.map((r) => h("li", {},
        pkgLink(index, state, r),
        h("span", { class: "n" }, countLabel(r.repoCount)))))
      : h("p", { class: "muted" }, "None in the selected ecosystems."));
}

export function render(view, state, index, root) {
  const t = totals(index, { ecosystems: state.eco });
  const usesByCat = CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.uses.byCategory[c] || 0]);
  const usesByEco = Object.entries(t.uses.byEcosystem).sort((a, b) => (a[0] < b[0] ? -1 : 1));

  root.append(
    h("h2", {}, "Overview"),
    h("div", { class: "cards" },
      card("Repos", [["With a dependency graph", t.repos.ok], ["Without a dependency graph", t.repos.noGraph], ["Could not be read", t.repos.error]]),
      card("Packages", CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.packages[c]])),
      card("Uses by category", usesByCat),
      card("Uses by ecosystem", usesByEco.length ? usesByEco : [["None", 0]])),
  );
  const disposeButterfly = butterflyView(root, state, index);
  root.append(h("div", { class: "top-lists" }, topList(state, index, "diagrid"), topList(state, index, "dapr")));
  return () => { disposeButterfly(); };
}
