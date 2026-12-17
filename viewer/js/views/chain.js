// Shared Sankey chain for the Diagrid and Dapr tabs: repos on the left, then the packages they use and
// the packages those build on. Columns follow the node kinds present in the flow, in KIND_ORDER.
import { loadD3 } from "../d3.js";
import { loadSankey } from "../sankey.js";
import { format, parse } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { clamp, repoLabel, fitLabels, distinctEllipsis, ECOSYSTEM_NAMES } from "../labels.js";
import { ECOSYSTEM_ORDER, ecosystemColour } from "../palette.js";
import { chainExport, chainFindSet, chainNodeName, findMatches, linkSplitText, onFind, reportMatches } from "../find.js";
import { clickTracker, onEscape } from "../select.js";
import { exportBar } from "./export-bar.js";
import { withChart } from "./with-chart.js";

const KIND_COLOUR = {
  org: "var(--muted)", repo: "var(--muted)", diagrid: "var(--cat-diagrid)", dapr: "var(--cat-dapr)",
  via: "var(--cat-dapr-via)", external: "var(--cat-external)", more: "var(--other)",
};
const KIND_NOUN = {
  org: "org", repo: "repo", diagrid: "Diagrid package", dapr: "Dapr package", via: "Dapr package it depends on",
  external: "external package", more: "other external packages",
};
const LEGEND_TEXT = {
  org: "Orgs", repo: "Repos", diagrid: "Diagrid packages", dapr: "Dapr packages", via: "Dapr dependencies",
  external: "Builds on", more: "Other external packages",
};
// "more" folds into the external column.
const KIND_ORDER = ["org", "repo", "diagrid", "dapr", "via", "external"];
const columnKind = (kind) => (kind === "more" ? "external" : kind);
const NODE_WIDTH = 12;

// A bar's colour. By "ecosystem" (the Dapr and Diagrid chains) a package bar takes its ecosystem's colour, the
// same as the links into it, so a chain reads by language; by "kind" (the family flow) it takes its category's.
// Repos, orgs and the folded "more" node have no ecosystem and keep their kind's colour either way.
export function chainBarColour(n, by = "ecosystem") {
  return by === "ecosystem" && n.ecosystem ? ecosystemColour(n.ecosystem) : KIND_COLOUR[n.kind];
}
const NODE_GAP = 8;
const ROW_HEIGHT = 20;
const load = () => Promise.all([loadD3(), loadSankey()]);

// Links reachable from a node in one direction: "sourceLinks" walks to the right, "targetLinks" to the left.
function pathLinks(node, direction, found = new Set()) {
  for (const link of node[direction]) {
    if (found.has(link)) continue;
    found.add(link);
    pathLinks(direction === "sourceLinks" ? link.target : link.source, direction, found);
  }
  return found;
}

// Returns apply(): re-lights the chain (selection, else find) unless the pointer is on a node.
function drawSankey(libs, figure, flow, state, status, ariaLabel, ctl, open, words, nodeGap, barsBy) {
  const { getFind, getSelected, select } = ctl;
  const [d3, { sankey, sankeyLinkHorizontal }] = libs;
  d3.select(figure).selectAll("svg").remove();
  const present = new Set(flow.nodes.map((n) => columnKind(n.kind)));
  const columns = KIND_ORDER.filter((k) => present.has(k));
  // Every node sits in the column of its kind. sankeyJustify would pull a node with no onward link
  // into the last column.
  const columnOf = (n) => columns.indexOf(columnKind(n.kind));
  const width = clamp(figure.clientWidth || 720, 300, 1000);
  const narrow = width < 520;
  const side = Math.round(width * (narrow ? 0.27 : 0.2));
  const margin = { top: 6, bottom: 6, left: side, right: side };
  const rows = Math.max(...columns.map((k) => flow.nodes.filter((n) => columnKind(n.kind) === k).length));
  const height = Math.max(240, rows * ROW_HEIGHT);
  const layout = sankey().nodeId((n) => n.id).nodeAlign(columnOf).nodeWidth(NODE_WIDTH).nodePadding(nodeGap)
    .nodeSort(null).extent([[margin.left, margin.top], [width - margin.right, height - margin.bottom]]);
  const graph = layout({ nodes: flow.nodes.map((n) => ({ ...n })), links: flow.links.map((l) => ({ ...l })) });
  const colourOf = (n) => chainBarColour(n, barsBy);
  // A link takes the colour of the package it reaches, so the chain reads by language. The folded
  // "more" node stands for packages of several ecosystems and has none, so its links stay neutral.
  const linkColour = (n) => (n.ecosystem ? ecosystemColour(n.ecosystem) : "var(--other)");
  const fullOf = (n) => n.title ?? n.label;
  // Org and family titles carry counts; a link between them reads better with the plain names.
  const endOf = (n) => (n.kind === "org" || n.family ? n.label : fullOf(n));
  const charsFor = (room) => Math.max(6, Math.floor(room / 6.2));
  // The first column is labelled on the left, the last on the right, the ones between beside their node.
  const last = columns.length - 1;
  const labelLeft = (n) => columnOf(n) === 0;
  // Drawn text only; the full label is in the tooltip. Repos drop their org, and package labels drop the
  // prefix their column shares, so that narrow labels still differ from each other.
  const display = new Map();
  columns.forEach((kind, i) => {
    const column = graph.nodes.filter((n) => columnKind(n.kind) === kind);
    const room = i === 0 || i === last ? margin.left - 10 : (width - margin.right - margin.left) / last - NODE_WIDTH - 8;
    const drawn = kind === "repo"
      ? distinctEllipsis(column.map((n) => repoLabel(n.label)), charsFor(room))
      : fitLabels(column.map((n) => ({ name: narrow ? (n.short ?? n.label) : n.label, tag: n.tag ?? null })), charsFor(room));
    drawn.forEach((text, j) => display.set(column[j].id, text));
  });

  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [0, 0, width, height]).attr("class", "sankey-svg")
    .attr("role", "group").attr("aria-label", ariaLabel);
  const links = svg.append("g").attr("fill", "none").selectAll("path").data(graph.links).join("path")
    .attr("class", "sk-link").attr("d", sankeyLinkHorizontal())
    .attr("stroke-width", (l) => Math.max(1, l.width)).style("stroke", (l) => linkColour(l.target));
  links.append("title").text((l) => `${endOf(l.source)} → ${endOf(l.target)}: ${countLabel(l.value)}`);
  const nounOf = (n) => words.noun?.[n.kind] ?? KIND_NOUN[n.kind];
  // `open(n)` of a caller returns the state change a node opens, or null when it is not clickable.
  const openable = (n) => (open ? open(n) != null : n.kind !== "more");
  const nodes = svg.append("g").selectAll("g").data(graph.nodes).join("g").attr("class", "sk-node")
    .attr("tabindex", 0).attr("role", (n) => (openable(n) ? "link" : "img"))
    .attr("aria-label", (n) => `${nounOf(n)} ${fullOf(n)}`);
  nodes.append("rect").attr("x", (n) => n.x0).attr("y", (n) => n.y0).attr("width", (n) => n.x1 - n.x0)
    .attr("height", (n) => Math.max(1, n.y1 - n.y0)).style("fill", colourOf);
  nodes.append("title").text((n) => `${fullOf(n)} (${nounOf(n)})`);
  nodes.append("text").attr("class", "chord-label").attr("dy", "0.35em")
    .attr("x", (n) => (labelLeft(n) ? n.x0 - 6 : n.x1 + 6))
    .attr("y", (n) => (n.y0 + n.y1) / 2)
    .attr("text-anchor", (n) => (labelLeft(n) ? "end" : "start"))
    .text((n) => display.get(n.id));

  // One light for hover, selection and find: the paths through every node in `ids` (both ways), the rest fades.
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const light = (ids) => {
    const picked = ids ? [...ids].map((id) => byId.get(id)).filter(Boolean) : [];
    const hot = new Set();
    const ends = new Set(picked);
    for (const n of picked) { pathLinks(n, "sourceLinks", hot); pathLinks(n, "targetLinks", hot); }
    for (const l of hot) { ends.add(l.source); ends.add(l.target); }
    svg.classed("is-hovering", picked.length > 0);
    links.classed("hot", (l) => hot.has(l));
    nodes.classed("hot", (m) => ends.has(m));
    nodes.classed("selected", (m) => m.id === getSelected());
    return hot.size;
  };
  // The selected node's path split by side: links to its left lead in, links to its right lead on.
  const linkSplit = (n) => linkSplitText(pathLinks(n, "targetLinks").size, pathLinks(n, "sourceLinks").size);
  const plural = (c) => `${c} ${c === 1 ? "link" : "links"}`;
  let hoveredNode = null;
  // At rest the status line names the selection; the hover line replaces it while the pointer is on a node.
  const rest = () => {
    const n = byId.get(getSelected());
    light(n ? new Set([n.id]) : getFind());
    status.textContent = n ? `Selected: ${chainNodeName(n)} (${linkSplit(n)}).${openable(n) ? " Double-click to open." : ""}` : "";
  };
  const enter = (event, n) => {
    hoveredNode = n;
    const count = light(new Set([n.id]));
    status.textContent = `${fullOf(n)}: ${nounOf(n)}, ${plural(count)}`;
  };
  const leave = () => { hoveredNode = null; rest(); };
  const go = (n) => {
    if (!openable(n)) return;
    if (open) {
      // From the live hash, so that a find typed since the render is kept.
      location.hash = format({ eco: state.eco, ...open(n), find: parse(location.hash).find });
      return;
    }
    location.hash = n.kind === "repo"
      ? format({ view: "repo", repo: n.id, eco: state.eco })
      : format({ view: "package", pkg: n.kind === "via" ? n.id.slice(4) : n.id, eco: state.eco });
  };
  const clicks = clickTracker();
  const choose = (id) => select(id);
  const toggle = (n) => choose(getSelected() === n.id ? null : n.id);
  nodes.on("mouseenter focus", enter).on("mouseleave blur", leave)
    .on("click", (event, n) => {
      event.stopPropagation();
      if (clicks(n.id) === "double") go(n);
      else toggle(n);
    })
    .on("keydown", (event, n) => {
      if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); go(n); }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(n.id); }
    });
  svg.on("click", () => choose(null));
  // Hover wins while the pointer is on a node, unless that node is the selection (then the selection line
  // reads better). A selection made on an earlier draw is kept; the status line follows it.
  const apply = () => { if (hoveredNode && hoveredNode.id !== getSelected()) enter(null, hoveredNode); else rest(); };
  apply();
  return apply;
}

// By kind: one swatch per node kind drawn, then one per ecosystem the links are coloured by. By ecosystem:
// one swatch per kind that has no ecosystem (repos, orgs, "more"), then one per ecosystem for bars and links.
function legend(flow, words, barsBy) {
  const byEco = barsBy === "ecosystem";
  const kinds = new Set(flow.nodes.filter((n) => !byEco || !n.ecosystem).map((n) => n.kind));
  const item = (kind) => h("span", {},
    h("span", { class: "swatch-fill", style: `background:${KIND_COLOUR[kind]}`, "aria-hidden": "true" }), words.legend?.[kind] ?? LEGEND_TEXT[kind]);
  const present = new Set(flow.nodes.map((n) => n.ecosystem).filter(Boolean));
  const ecos = [...ECOSYSTEM_ORDER.filter((e) => present.has(e)), ...[...present].filter((e) => !ECOSYSTEM_ORDER.includes(e)).sort()];
  return h("div", {},
    h("div", { class: "legend", role: "group", "aria-label": byEco ? "Node colours" : "Column colours" },
      [...KIND_ORDER, "more"].filter((k) => kinds.has(k)).map(item)),
    ecos.length ? h("div", { class: "legend", role: "group", "aria-label": byEco ? "Package and link colours" : "Link colours" },
      ecos.map((e) => h("span", {},
        h("span", { class: "swatch-fill", style: `background:${ecosystemColour(e)}`, "aria-hidden": "true" }), ECOSYSTEM_NAMES[e] ?? e))) : null);
}

// Appends the chain (intro, figure, status line, legend) to body and returns a dispose function. Options:
//   open(node)    the state change a node opens, or null for a node that is not clickable (default: the
//                 repo or package page of the node)
//   findIds       (matches, nodes) -> Set of node ids a find lights (default chainFindSet)
//   onCount(n)    gets the number of nodes in the find set, or null without a find (default reportMatches)
//   fileName      CSV name without the extension, e.g. "dapr-chain"; a selection adds its name
//   words         { noun, legend }: per-kind text that replaces the package wording
//   nodeGap       vertical gap between nodes of a column (default NODE_GAP); a flow of small nodes needs more
//                 so that their labels do not touch
//   barsBy        "ecosystem" (default): package bars take their ecosystem's colour, like their links;
//                 "kind": bars take their category's colour
export function chainView(body, flow, state, index, { intro, ariaLabel, what, open, findIds = chainFindSet, onCount = reportMatches, fileName = "chain", words = {}, nodeGap = NODE_GAP, barsBy = "ecosystem" }) {
  const figure = h("figure", { class: "chord sankey" },
    h("figcaption", { class: "muted" }, barsBy === "ecosystem"
      ? "Packages are coloured by language, and a link takes the colour of the package it reaches. " : "A link takes the colour of the package it reaches. ", "Hover a node to highlight its paths. Click one to keep it selected, double-click to open it. With the keyboard, Enter or Space selects and Shift+Enter opens."));
  const status = h("p", { class: "chord-status", "aria-live": "polite" });
  // The export reads the flow, not the chart, so it works before the chart library has loaded.
  let selected = null;
  let findSet = null;
  let findText = "";
  let apply = null;
  const bar = exportBar({
    get: () => chainExport(flow, { selected, findSet, findText, fileName }),
  });
  body.append(h("p", { class: "muted" }, intro), h("div", { class: "chain-export" }, bar.el), figure, status, legend(flow, words, barsBy));
  const select = (id) => { selected = id; apply?.(); bar.refresh(); };
  const setFind = (text) => {
    findText = String(text ?? "").trim();
    findSet = findIds(findMatches(index, text, { ecosystems: state.eco }), flow.nodes);
    onCount(findSet ? new Set([...findSet].map((id) => (id.startsWith("via:") ? id.slice(4) : id))).size : null);
    apply?.();
    bar.refresh();
  };
  setFind(state.find);
  const offFind = onFind(setFind);
  // Esc clears the selection from anywhere on the page.
  const offEscape = onEscape(() => { if (selected) select(null); });
  const stop = withChart(figure, "D3 and d3-sankey", what, load, (libs) => {
    apply = drawSankey(libs, figure, flow, state, status, ariaLabel, { getFind: () => findSet, getSelected: () => selected, select }, open, words, nodeGap, barsBy);
  });
  return () => { offFind(); offEscape(); stop(); };
}
