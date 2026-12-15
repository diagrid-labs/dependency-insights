// Graph view: the shared Focus drawn with Cytoscape.js and the fcose layout.
// Colour by category, shape by ecosystem. Click a node to add what it uses, shift-click a
// package to add the repos that use it, double-click to open its repo or package view.
// Labels are Cytoscape text, never HTML.
import { format, liveLink } from "../state.js";
import { h } from "../dom.js";
import { loadCytoscape } from "../cytoscape.js";
import { drawnFindSet, findMatches, onFind, reportMatches } from "../find.js";
import { colours, fillOf, hashFor, legend, nodePkgLabel, shapeOf, sharedFocus, startOf, startPickers } from "./graph-common.js";

const DOUBLE_CLICK_MS = 250;

function describe(node, index) {
  if (node.kind === "more") return `${node.label}: click to show them`;
  const label = nodePkgLabel(index, node);
  const parts = [label ? label.title : node.label];
  if (node.kind === "package") {
    if (!label) parts.push(node.ref);
    parts.push(node.ecosystem);
    if (node.versions && node.versions.length) parts.push(node.versions.join(", "));
  } else {
    parts.push("repo");
  }
  return parts.join(" · ");
}

function style(c) {
  return [
    {
      selector: "node",
      style: {
        "background-color": "data(fill)", shape: "data(shape)", label: "data(label)",
        width: 18, height: 18, "border-width": 1, "border-color": c.text,
        color: c.text, "font-size": 10, "text-valign": "bottom", "text-margin-y": 3,
        "text-outline-color": c.bg, "text-outline-width": 2, "min-zoomed-font-size": 6,
      },
    },
    { selector: "node[kind = 'repo']", style: { width: 28, height: 18, "border-width": 2, "font-weight": "bold" } },
    { selector: "node[kind = 'more']", style: { width: 26, height: 16, "border-style": "dashed", color: c.muted } },
    { selector: "node[?start]", style: { "border-width": 3, "border-color": c.focus } },
    {
      selector: "edge",
      style: {
        width: 1, "line-color": c.border, "curve-style": "bezier",
        "target-arrow-shape": "triangle", "target-arrow-color": c.border, "arrow-scale": 0.7,
      },
    },
    { selector: "edge[?indirect]", style: { "line-style": "dashed" } },
    { selector: ".faded", style: { opacity: 0.12, "text-opacity": 0.2 } },
  ];
}

export function render(view, state, index, root) {
  root.append(h("h2", {}, "Graph"), startPickers(view, state, index));
  const start = startOf(state);
  if (!start) {
    root.append(h("p", { class: "muted" }, "Pick a repo or a package to start the graph."));
    return undefined;
  }
  let focus = sharedFocus(index, start, state.eco);
  if (!focus.start) {
    root.append(h("p", { class: "notice" }, `No ${start.pkg ? "package" : "repo"} named ${start.pkg ?? start.repo} in the data.`));
    return undefined;
  }

  const c = colours();
  const count = h("span", { class: "muted" });
  const status = h("p", { class: "graph-status muted", "aria-live": "polite" }, " ");
  const box = h("div", { class: "graph-canvas", role: "img", "aria-label": `Dependency graph starting from ${start.pkg ?? start.repo}` });
  const reset = h("button", { type: "button" }, "Reset");
  root.append(
    h("div", { class: "graph-bar" }, count, reset,
      h("a", {
        href: format({ view: "orbit", repo: state.repo, pkg: state.pkg, eco: state.eco, find: state.find }),
        onclick: liveLink((live) => ({ view: "orbit", repo: state.repo, pkg: state.pkg, eco: state.eco, find: live.find })),
      }, "Same start in Orbit")),
    h("p", { class: "muted graph-help" },
      "Click a node to add what it uses. Shift-click a package to add the repos that use it. ",
      "Double-click a node to open its repo or package view."),
    legend(index, c), box, status);

  let cy = null;
  let layout = null;
  let disposed = false;
  const tapTimers = new Map(); // node id -> pending single-click timer

  const elementsFor = () => {
    const els = [];
    const nodes = focus.nodes();
    const edges = focus.edges();
    for (const n of nodes) {
      els.push({
        group: "nodes",
        data: { id: n.id, label: nodePkgLabel(index, n)?.text ?? n.label, kind: n.kind, shape: shapeOf(n), fill: fillOf(n, c), start: n.id === focus.start },
      });
    }
    for (const e of edges) {
      els.push({ group: "edges", data: { id: `${e.from}\u0000${e.to}`, source: e.from, target: e.to, indirect: e.direct === false } });
    }
    return { els, nodes };
  };

  const sync = (initial = false) => {
    const wanted = new Set();
    const { els, nodes } = elementsFor();
    for (const el of els) wanted.add(el.data.id);
    cy.batch(() => {
      cy.elements().filter((el) => !wanted.has(el.id())).remove();
      const anchor = new Map();
      for (const e of focus.edges()) {
        if (cy.getElementById(e.from).nonempty()) anchor.set(e.to, e.from);
        if (cy.getElementById(e.to).nonempty()) anchor.set(e.from, e.to);
      }
      for (const el of els) {
        if (cy.getElementById(el.data.id).nonempty()) continue;
        if (el.group === "nodes") {
          const a = anchor.get(el.data.id);
          const p = a ? cy.getElementById(a).position() : { x: 0, y: 0 };
          cy.add({ ...el, position: { x: p.x + (Math.random() - 0.5) * 40, y: p.y + (Math.random() - 0.5) * 40 } });
        }
      }
      for (const el of els) if (el.group === "edges" && cy.getElementById(el.data.id).empty()) cy.add(el);
    });
    count.textContent = `${nodes.length} nodes, ${focus.edges().length} edges`;
    if (layout) layout.stop();
    layout = cy.layout({
      name: "fcose", randomize: initial, animate: !initial, animationDuration: 400, fit: true, padding: 30,
      nodeDimensionsIncludeLabels: true, idealEdgeLength: 70, nodeRepulsion: 6000,
    });
    layout.run();
    applyFind();
  };

  const nodeById = (id) => focus.nodes().find((n) => n.id === id);

  // One fade for hover and find: everything but the closed neighbourhood of `ids` fades; null fades nothing.
  const light = (ids) => {
    if (!cy) return;
    cy.batch(() => {
      if (!ids || !ids.size) { cy.elements().removeClass("faded"); return; }
      cy.elements().addClass("faded");
      for (const id of ids) cy.getElementById(id).closedNeighborhood().removeClass("faded");
    });
  };
  let findText = state.find;
  let findSet = null;
  const applyFind = () => {
    findSet = drawnFindSet(findMatches(index, findText, { ecosystems: state.eco }), focus.nodes());
    reportMatches(findSet ? findSet.size : null);
    if (!hovered) light(findSet);
  };
  let hovered = false;
  const offFind = onFind((text) => { findText = text; applyFind(); });
  applyFind();

  loadCytoscape().then(({ cytoscape }) => {
    if (disposed) return;
    cy = cytoscape({
      container: box, style: style(c), minZoom: 0.1, maxZoom: 4,
      boxSelectionEnabled: false, autoungrabify: false,
    });
    sync(true);
    // Single and double clicks are told apart per node: a second tap on the same node
    // within DOUBLE_CLICK_MS opens its view, otherwise the tap expands it. Cytoscape's own
    // dbltap is not used, because it also fires for two quick taps on different nodes.
    cy.on("tap", "node", (evt) => {
      const id = evt.target.id();
      if (tapTimers.has(id)) {
        clearTimeout(tapTimers.get(id));
        tapTimers.delete(id);
        const node = nodeById(id);
        const href = node && hashFor(node, state);
        if (href) location.hash = href;
        return;
      }
      const shift = Boolean(evt.originalEvent && evt.originalEvent.shiftKey);
      tapTimers.set(id, setTimeout(() => {
        tapTimers.delete(id);
        if (disposed) return;
        if (shift) focus.expandUp(id);
        else focus.expandDown(id);
        sync();
      }, DOUBLE_CLICK_MS));
    });
    cy.on("mouseover", "node", (evt) => {
      const node = nodeById(evt.target.id());
      if (node) status.textContent = describe(node, index);
      hovered = true;
      light(new Set([evt.target.id()]));
    });
    cy.on("mouseout", "node", () => { hovered = false; status.textContent = " "; light(findSet); });
    reset.addEventListener("click", () => {
      for (const t of tapTimers.values()) clearTimeout(t);
      tapTimers.clear();
      focus = sharedFocus(index, start, state.eco, { reset: true });
      cy.elements().remove();
      sync(true);
    });
  }).catch((err) => {
    if (disposed) return;
    box.replaceWith(h("p", { class: "notice" }, `Could not load Cytoscape.js: ${err.message}`));
  });

  return () => {
    disposed = true;
    offFind();
    for (const t of tapTimers.values()) clearTimeout(t);
    tapTimers.clear();
    if (layout) layout.stop();
    if (cy) cy.destroy();
    cy = null;
  };
}
