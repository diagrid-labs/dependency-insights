// A Cytoscape.js view for a given set of nodes and edges, laid out with CiSE (circles per group)
// or fCoSE (force-directed). Used by the Dapr Clusters and Diagrid Network views.
// Hover highlights a node's neighbourhood and double-click opens its repo or package view.
// Labels are Cytoscape text, never HTML.
//   nodes     [{ id, label, title, kind: "repo" | "package", ref, paint }]  paint is a CSS colour, e.g. "var(--slot-3)"
//   edges     [{ source, target, indirect? }]
//   groups    [{ name, paint, ids }]  CiSE clusters; with layout "grouped" (or as the CiSE fallback) compound parents
//   layout    "cise" | "grouped" | "fcose"
import { h } from "../dom.js";
import { loadCytoscape } from "../cytoscape.js";
import { colours, hashFor } from "./graph-common.js";
import { drawnFindSet, findMatches, onFind, reportMatches } from "../find.js";
import { withChart } from "./with-chart.js";

const DOUBLE_CLICK_MS = 350;
const FALLBACK_NOTE = "Circular layout unavailable; showing grouped layout.";

// A colour key: one swatch and name per item. Swatches use the CSS variables, so they follow the theme.
export function swatchLegend(label, items) {
  return h("div", { class: "legend", role: "group", "aria-label": label },
    items.map(({ name, paint }) => h("span", {},
      h("span", { class: "swatch-fill", style: `background:${paint}`, "aria-hidden": "true" }), name)));
}

function style(c) {
  const paint = (ele) => c.of(ele.data("paint"));
  return [
    {
      selector: "node",
      style: {
        "background-color": paint, label: "data(label)", width: 14, height: 14,
        "border-width": 1, "border-color": c.text, color: c.text, "font-size": 11,
        "text-valign": "bottom", "text-margin-y": 3, "text-outline-color": c.bg,
        "text-outline-width": 2, "min-zoomed-font-size": 8, shape: "ellipse",
      },
    },
    { selector: "node[kind = 'repo']", style: { shape: "rectangle", width: 18, height: 12 } },
    {
      selector: "node[?group]",
      style: {
        shape: "round-rectangle", "background-color": paint, "background-opacity": 0.08,
        "border-style": "dashed", "border-color": paint, "border-width": 1, padding: 12,
        "text-valign": "top", "text-margin-y": -4, "font-size": 11, "font-weight": "bold",
        "min-zoomed-font-size": 0,
      },
    },
    // The language boxes of the grouped layout are the main structure there, so their labels are larger.
    { selector: "node[?group][?boxed]", style: { "font-size": 18 } },
    {
      selector: "node[?ring]",
      style: {
        shape: "ellipse", "background-color": paint, "background-opacity": 0.07,
        "border-style": "dashed", "border-color": paint, "border-width": 1,
        width: "data(size)", height: "data(size)", "z-index": -1, "z-index-compare": "manual",
        events: "no", "text-valign": "top", "text-margin-y": -4, "font-size": 11,
        "font-weight": "bold", "min-zoomed-font-size": 0,
      },
    },
    {
      selector: "edge",
      style: {
        width: 1, "line-color": c.muted, "curve-style": "bezier", opacity: 0.35,
        "target-arrow-shape": "triangle", "target-arrow-color": c.muted, "arrow-scale": 0.6,
      },
    },
    { selector: "edge[?indirect]", style: { "line-style": "dashed" } },
    { selector: ".faded", style: { opacity: 0.12, "text-opacity": 0.2 } },
  ];
}

export function networkView(body, state, opts) {
  const { nodes, edges, layout, groups = [], ariaLabel, what, legend, index } = opts;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const status = h("p", { class: "graph-status muted", "aria-live": "polite" }, " ");
  const box = h("div", { class: "net-canvas", role: "img", "aria-label": ariaLabel });
  const note = h("p", { class: "muted", hidden: true }, FALLBACK_NOTE);
  body.append(
    h("p", { class: "muted graph-help" },
      `${nodes.length} nodes, ${edges.length} edges. Hover a node to highlight what it connects to. `,
      "Double-click a node to open its repo or package view."),
    legend, note, box, status);

  let cy = null;
  let drawRings = null; // set only when CiSE runs
  let disposed = false;
  let last = { id: null, at: 0 };
  const scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const restyle = () => { if (cy) cy.style(style(colours())); };

  // One fade for hover and find: everything but the closed neighbourhood of `ids` fades; null fades nothing.
  // Rings and group boxes never fade.
  const light = (ids) => {
    if (!cy) return;
    cy.batch(() => {
      const fadable = cy.elements().not("[?ring]").not("[?group]");
      if (!ids || !ids.size) { fadable.removeClass("faded"); return; }
      fadable.addClass("faded");
      for (const id of ids) cy.getElementById(id).closedNeighborhood().removeClass("faded");
    });
  };
  let hovered = false;
  let findText = state.find;
  let findSet = null;
  const applyFind = () => {
    findSet = drawnFindSet(index ? findMatches(index, findText, { ecosystems: state.eco }) : null, nodes);
    reportMatches(findSet ? findSet.size : null);
    if (!hovered) light(findSet);
  };
  const offFind = onFind((text) => { findText = text; applyFind(); });
  applyFind();
  scheme?.addEventListener("change", restyle);

  const create = ({ cytoscape, cise }) => {
    const circular = layout === "cise" && cise;
    // Groups become compound parents, laid out by fCoSE: always for "grouped", and as the fallback when CiSE is missing.
    const parents = layout === "grouped" || (layout === "cise" && !cise);
    if (layout === "cise" && !cise) note.hidden = false;
    const parentOf = new Map();
    if (parents) for (const g of groups) for (const id of g.ids) parentOf.set(id, `group:${g.name}`);
    const els = [
      ...(parents ? groups.map((g) => ({ group: "nodes", data: { id: `group:${g.name}`, label: g.name, paint: g.paint, group: true, boxed: layout === "grouped" } })) : []),
      ...nodes.map((n) => ({ group: "nodes", data: { id: n.id, label: n.label, kind: n.kind, paint: n.paint, parent: parentOf.get(n.id) } })),
      ...edges.map((e, i) => ({ group: "edges", data: { id: `e${i}`, source: e.source, target: e.target, indirect: Boolean(e.indirect) } })),
    ];
    // One dashed ring per family of three or more, centred on its packages, so each circle is easy to trace.
    drawRings = () => {
      cy.remove("node[?ring]");
      for (const g of groups) {
        const members = cy.nodes().filter((n) => g.ids.includes(n.id()));
        if (members.length < 3) continue;
        const pts = members.map((n) => n.position());
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
        const cy0 = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        const mean = pts.reduce((a, p) => a + Math.hypot(p.x - cx, p.y - cy0), 0) / pts.length;
        cy.add({ group: "nodes", data: { id: `ring:${g.name}`, label: g.name, paint: g.paint, ring: true, size: 2 * mean + 12 }, position: { x: cx, y: cy0 }, selectable: false, grabbable: false });
      }
    };
    cy = cytoscape({
      container: box, elements: els, style: style(colours()), minZoom: 0.1, maxZoom: 4,
      boxSelectionEnabled: false,
    });
    const common = { fit: true, padding: 30, animate: false, nodeDimensionsIncludeLabels: true };
    const run = (options) => cy.layout({ ...common, ...options }).run();
    if (circular) {
      run({
        name: "cise", clusters: groups.map((g) => g.ids), nodeSeparation: 20, idealInterClusterEdgeLengthCoefficient: 3,
        nodeRepulsion: 12000, nodeDimensionsIncludeLabels: false,
      });
      drawRings();
    } else {
      run({ name: "fcose", randomize: true, idealEdgeLength: 70, nodeRepulsion: 6000 });
    }
    applyFind();
    cy.on("mouseover", "node[!group]", (evt) => {
      const node = evt.target;
      hovered = true;
      light(new Set([node.id()]));
      status.textContent = byId.get(node.id())?.title ?? " ";
    });
    cy.on("mouseout", "node[!group]", () => { hovered = false; light(findSet); status.textContent = " "; });
    // Cytoscape's dbltap also fires for quick taps on two different nodes, so it is told apart here.
    cy.on("tap", "node[!group]", (evt) => {
      const id = evt.target.id();
      const now = Date.now();
      if (last.id === id && now - last.at < DOUBLE_CLICK_MS) {
        last = { id: null, at: 0 };
        const n = byId.get(id);
        const href = n && hashFor({ kind: n.kind, ref: n.ref }, state);
        if (href) location.hash = href;
      } else {
        last = { id, at: now };
      }
    });
  };

  const stop = withChart(box, "Cytoscape.js", what, () => loadCytoscape({ cise: layout === "cise" }), (libs) => {
    if (disposed) return;
    if (cy) { cy.resize(); if (drawRings) drawRings(); cy.fit(undefined, 30); } else create(libs);
  });
  return () => {
    disposed = true;
    stop();
    offFind();
    scheme?.removeEventListener("change", restyle);
    if (cy) cy.destroy();
    cy = null;
  };
}
