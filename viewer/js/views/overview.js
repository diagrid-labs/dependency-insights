// Overview: totals, Dapr and Diagrid packages per language, and the most used Diagrid and Dapr packages.
import { totals, topPackages } from "../data.js";
import { pkgLabel } from "../labels.js";
import { format } from "../state.js";
import { familyFlow } from "../insights.js";
import { familyFindSet, findMatches, onFind, reportMatches } from "../find.js";
import { chainView } from "./chain.js";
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

const packages = (n) => countLabel(n, "package", "packages");

function nodeTitle(n) {
  return n.kind === "org" ? `${n.label} · ${countLabel(n.repos)}` : `${n.label} · ${packages(n.packages)} · ${countLabel(n.repos)}`;
}

// Orgs -> Diagrid families -> Dapr families, counted in repos. Returns a dispose function (or undefined when
// there is nothing to draw). `onCount(n)` gets the number of nodes a find lights.
function familyFlowView(body, state, index, onCount) {
  const section = h("section", { class: "family-flow" }, h("h3", {}, "Diagrid and Dapr package families"));
  body.append(section);
  const flow = familyFlow(index, { ecosystems: state.eco });
  if (!flow.nodes.length) {
    section.append(h("p", { class: "muted" }, "No Dapr or Diagrid packages in the selected ecosystems."));
    return undefined;
  }
  const titled = { nodes: flow.nodes.map((n) => ({ ...n, title: nodeTitle(n) })), links: flow.links };
  return chainView(section, titled, state, index, {
    intro: "Which families build on which, counted in repos.",
    ariaLabel: "Orgs, the Diagrid package families their repos use and the Dapr package families those build on",
    what: "family flow",
    // A family opens its chain; an org has no page of its own.
    open: (n) => {
      if (n.kind === "dapr") return { view: "dapr", sub: null, family: n.family };
      if (n.kind === "diagrid") return { view: "diagrid", sub: null, eco: [n.ecosystem] };
      return null;
    },
    findIds: (matches, nodes) => familyFindSet(index, matches, nodes, { ecosystems: state.eco }),
    onCount,
    words: {
      noun: { diagrid: "Diagrid family", dapr: "Dapr family", org: "org" },
      legend: { org: "Orgs", diagrid: "Diagrid families", dapr: "Dapr families" },
    },
  });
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
  // One count for both charts: each reports its own, and this sums them after both have updated.
  const counts = { bars: 0, flow: 0 };
  const disposeButterfly = butterflyView(root, state, index, { onCount: (n) => { counts.bars = n ?? 0; } });
  const disposeFlow = familyFlowView(root, state, index, (n) => { counts.flow = n ?? 0; });
  const report = (text) => {
    reportMatches(findMatches(index, text, { ecosystems: state.eco }) ? counts.bars + counts.flow : null);
  };
  report(state.find);
  const offFind = onFind(report);
  root.append(h("div", { class: "top-lists" }, topList(state, index, "diagrid"), topList(state, index, "dapr")));
  return () => { offFind(); disposeButterfly(); disposeFlow?.(); };
}
