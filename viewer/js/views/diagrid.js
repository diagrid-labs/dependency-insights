// Diagrid tab: a three-column Sankey of repos -> Diagrid packages -> Dapr packages.
// A link from a Diagrid package to a Dapr package follows the version-matched dependency, one hop.
// "indirect" (URL key) also counts repos that only use a Diagrid package transitively.
import { loadD3 } from "../d3.js";
import { loadSankey } from "../sankey.js";
import { diagridFlow } from "../insights.js";
import { format } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { clamp, repoLabel, columnLabels, distinctEllipsis } from "../labels.js";
import { withChart } from "./with-chart.js";

const KIND_COLOUR = { repo: "var(--muted)", diagrid: "var(--cat-diagrid)", dapr: "var(--cat-dapr)" };
const KIND_NOUN = { repo: "repo", diagrid: "Diagrid package", dapr: "Dapr package" };
// Every node sits in the column of its kind. sankeyJustify would pull a Diagrid package with no Dapr
// dependency into the Dapr column.
const COLUMN = { repo: 0, diagrid: 1, dapr: 2 };
const columnOf = (n) => COLUMN[n.kind];
const NODE_WIDTH = 12;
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

function drawSankey(libs, figure, flow, state, status) {
  const [d3, { sankey, sankeyLinkHorizontal }] = libs;
  d3.select(figure).selectAll("svg").remove();
  const width = clamp(figure.clientWidth || 720, 300, 1000);
  const narrow = width < 520;
  const margin = { top: 6, bottom: 6, left: Math.round(width * (narrow ? 0.27 : 0.2)), right: Math.round(width * (narrow ? 0.27 : 0.2)) };
  const rows = Math.max(...[...d3.rollup(flow.nodes, (g) => g.length, (n) => n.kind).values()]);
  const height = Math.max(240, rows * ROW_HEIGHT);
  const layout = sankey().nodeId((n) => n.id).nodeAlign(columnOf).nodeWidth(NODE_WIDTH).nodePadding(NODE_GAP)
    .nodeSort(null).extent([[margin.left, margin.top], [width - margin.right, height - margin.bottom]]);
  const graph = layout({ nodes: flow.nodes.map((n) => ({ ...n })), links: flow.links.map((l) => ({ ...l })) });
  const colourOf = (n) => KIND_COLOUR[n.kind];
  const sideRoom = margin.left - 10;
  const charsFor = (room) => Math.max(6, Math.floor(room / 6.2));
  // Drawn text only; the full label is in the tooltip. Repos drop their org, and package labels drop the
  // prefix their column shares, so that narrow labels still differ from each other.
  const display = new Map();
  for (const kind of ["repo", "diagrid", "dapr"]) {
    const column = graph.nodes.filter((n) => n.kind === kind);
    if (!column.length) continue;
    const room = kind === "diagrid" ? width - margin.right - column[0].x1 - 10 : sideRoom;
    const labels = column.map((n) => n.label);
    const drawn = kind === "repo" ? distinctEllipsis(labels.map(repoLabel), charsFor(room)) : columnLabels(labels, charsFor(room));
    drawn.forEach((text, i) => display.set(column[i].id, text));
  }

  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [0, 0, width, height]).attr("class", "sankey-svg")
    .attr("role", "group").attr("aria-label", "Repos, the Diagrid packages they use and the Dapr packages those depend on");
  const links = svg.append("g").attr("fill", "none").selectAll("path").data(graph.links).join("path")
    .attr("class", "sk-link").attr("d", sankeyLinkHorizontal())
    .attr("stroke-width", (l) => Math.max(1, l.width)).style("stroke", (l) => colourOf(l.source));
  links.append("title").text((l) => `${l.source.label} → ${l.target.label}: ${countLabel(l.value)}`);
  const nodes = svg.append("g").selectAll("g").data(graph.nodes).join("g").attr("class", "sk-node")
    .attr("tabindex", 0).attr("role", "link")
    .attr("aria-label", (n) => `${KIND_NOUN[n.kind]} ${n.label}`);
  nodes.append("rect").attr("x", (n) => n.x0).attr("y", (n) => n.y0).attr("width", (n) => n.x1 - n.x0)
    .attr("height", (n) => Math.max(1, n.y1 - n.y0)).style("fill", colourOf);
  nodes.append("title").text((n) => `${n.label} (${KIND_NOUN[n.kind]})`);
  // Repos are labelled on the left, Dapr packages on the right, Diagrid packages beside their node.
  const labelLeft = (n) => n.kind === "repo";
  nodes.append("text").attr("class", "chord-label").attr("dy", "0.35em")
    .attr("x", (n) => (labelLeft(n) ? n.x0 - 6 : n.x1 + 6))
    .attr("y", (n) => (n.y0 + n.y1) / 2)
    .attr("text-anchor", (n) => (labelLeft(n) ? "end" : "start"))
    .text((n) => display.get(n.id));

  const enter = (event, n) => {
    const hot = pathLinks(n, "sourceLinks");
    pathLinks(n, "targetLinks", hot);
    const ends = new Set([n]);
    for (const l of hot) { ends.add(l.source); ends.add(l.target); }
    svg.classed("is-hovering", true);
    links.classed("hot", (l) => hot.has(l));
    nodes.classed("hot", (m) => ends.has(m));
    status.textContent = `${n.label}: ${KIND_NOUN[n.kind]}, ${hot.size} ${hot.size === 1 ? "link" : "links"}`;
  };
  const leave = () => {
    svg.classed("is-hovering", false);
    links.classed("hot", false);
    nodes.classed("hot", false);
    status.textContent = "";
  };
  const open = (n) => {
    location.hash = n.kind === "repo"
      ? format({ view: "repo", repo: n.id, eco: state.eco })
      : format({ view: "package", pkg: n.id, eco: state.eco });
  };
  nodes.on("mouseenter focus", enter).on("mouseleave blur", leave).on("click", (event, n) => open(n))
    .on("keydown", (event, n) => { if (event.key === "Enter") open(n); });
}

function legend() {
  const item = (kind, text) => h("span", {},
    h("span", { class: "swatch-fill", style: `background:${KIND_COLOUR[kind]}`, "aria-hidden": "true" }), text);
  return h("div", { class: "legend", role: "group", "aria-label": "Column colours" },
    item("repo", "Repos"), item("diagrid", "Diagrid packages"), item("dapr", "Dapr packages"));
}

export function render(view, state, index, root) {
  const flow = diagridFlow(index, { ecosystems: state.eco, indirect: state.indirect });
  const indirect = h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: state.indirect,
      onchange: (e) => { location.hash = format({ ...state, indirect: e.target.checked }); },
    }), "Include indirect uses");
  const body = h("div", {});
  root.append(h("h2", {}, "Diagrid"), h("div", { class: "subbar" }, indirect), body);

  if (!flow.nodes.length) {
    body.append(h("p", { class: "muted" }, "No repo uses a Diagrid package in the selected ecosystems."));
    return undefined;
  }
  const hasDapr = flow.nodes.some((n) => n.kind === "dapr");
  const figure = h("figure", { class: "chord sankey" },
    h("figcaption", { class: "muted" }, "Hover a node to highlight its paths. Select one to open it."));
  const status = h("p", { class: "chord-status", "aria-live": "polite" });
  body.append(h("p", { class: "muted" },
    "Repos on the left, the Diagrid packages they use in the middle, and the Dapr packages those depend on, "
    + "at the version the repo uses, on the right."),
  figure, status, legend());
  if (!hasDapr) body.append(h("p", { class: "muted" }, "No Diagrid package here depends on a Dapr package."));
  return withChart(figure, "D3 and d3-sankey", "Diagrid flow", load, (libs) => drawSankey(libs, figure, flow, state, status));
}
