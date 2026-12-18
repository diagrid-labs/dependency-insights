// Diagrid tab. Sub-views: Chain (repos -> Diagrid packages -> Dapr packages -> what those build on),
// Network and Versions. The sub-view is a URL key (sub); unknown values show the chain.
// A link from a Diagrid package to a Dapr package follows the version-matched dependency, one hop.
// "indirect" (URL key) also counts repos that only use a Diagrid package transitively.
import { chainFlow, languageGroups } from "../insights.js";
import { format, parse, liveLink } from "../state.js";
import { h } from "../dom.js";
import { chainView } from "./chain.js";
import { versionsView, versionsChecks } from "./versions.js";
import { networkView, swatchLegend } from "./network.js";

const SUBS = [["chain", "Chain"], ["network", "Network"], ["versions", "Versions"]];
const BUILDS_ON_LIMIT = 15;

const PAINT = { repo: "var(--muted)", diagrid: "var(--cat-diagrid)", dapr: "var(--cat-dapr)" };

// Repos, the Diagrid packages they use and the Dapr packages those depend on, as a force-directed graph.
function networkTab(state, index, body) {
  const flow = chainFlow(index, { category: "diagrid", ecosystems: state.eco, indirect: state.indirect });
  if (!flow.nodes.length) {
    body.append(h("p", { class: "muted" }, "No repo uses a Diagrid package in the selected ecosystems."));
    return undefined;
  }
  body.append(h("p", { class: "muted" },
    "Repos, the Diagrid packages they use and the Dapr packages those depend on. A line runs from a repo to a package it uses, and from a Diagrid package to a Dapr package it depends on."));
  return networkView(body, state, {
    nodes: flow.nodes.map((n) => ({
      id: n.id, label: n.kind === "repo" ? n.label.split("/").pop() : n.text ?? n.label, title: n.title ?? n.label,
      kind: n.kind === "repo" ? "repo" : "package", ref: n.id, paint: PAINT[n.kind],
    })),
    edges: flow.links.map((l) => ({ source: l.source, target: l.target })),
    layout: "grouped", index,
    groups: languageGroups(flow.nodes, index).map((g) => ({ name: g.name, paint: PAINT.repo, ids: g.ids })),
    ariaLabel: "Repos, the Diagrid packages they use and the Dapr packages those depend on",
    what: "Diagrid network",
    legend: swatchLegend("Node colours", [
      { name: "Repo", paint: PAINT.repo }, { name: "Diagrid package", paint: PAINT.diagrid }, { name: "Dapr package", paint: PAINT.dapr },
    ]),
  });
}

export function render(view, state, index, root) {
  const sub = SUBS.some(([key]) => key === state.sub) ? state.sub : "chain";
  const subNav = h("nav", { class: "subnav", "aria-label": "Diagrid views" },
    SUBS.map(([key, label]) => h("a", {
      href: format({ ...state, view: "diagrid", sub: key === "chain" ? null : key }),
      onclick: liveLink((live) => ({ ...live, view: "diagrid", sub: key === "chain" ? null : key })),
      "aria-current": key === sub ? "page" : null,
    }, label)));
  const indirect = h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: state.indirect,
      onchange: (e) => { location.hash = format({ ...parse(location.hash), indirect: e.target.checked }); },
    }), "Include indirect uses");
  const hashFor = (live, changes) => format({ ...live, ...changes });
  const body = h("div", {});
  root.append(h("h2", {}, "Diagrid"),
    h("div", { class: "subbar" }, subNav,
      h("span", { class: "subbar-tools" }, sub === "versions" ? versionsChecks(state, hashFor) : null, indirect)),
    body);

  if (sub === "versions") return versionsView(state, index, body, { category: "diagrid" });
  if (sub === "network") return networkTab(state, index, body);
  const flow = chainFlow(index, { category: "diagrid", ecosystems: state.eco, indirect: state.indirect, buildsOnLimit: BUILDS_ON_LIMIT });
  if (!flow.nodes.length) {
    body.append(h("p", { class: "muted" }, "No repo uses a Diagrid package in the selected ecosystems."));
    return undefined;
  }
  if (!flow.nodes.some((n) => n.kind === "dapr")) {
    body.append(h("p", { class: "muted" }, "No Diagrid package here depends on a Dapr package."));
  }
  return chainView(body, flow, state, index, {
    intro: "Repos on the left, the Diagrid packages they use next, the Dapr packages those depend on, "
      + "at the version the repo uses, and on the right the external packages the Diagrid packages build on.",
    ariaLabel: "Repos, the Diagrid packages they use, the Dapr packages those depend on and the external packages they build on",
    what: "Diagrid chain",
    fileName: "diagrid-chain",
  });
}
