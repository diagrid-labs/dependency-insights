// Orbit view: the shared Focus drawn with p5.js (instance mode). The start node sits in
// the centre and each level gets its own ring, nodes evenly spaced on it, coloured by
// category with the same shapes and colours as the Graph view. Click a node to re-centre
// on it; click a "+N more" node to show the rest. Text is drawn on the canvas.
import { format, liveLink } from "../state.js";
import { closedNeighbourhood, drawnFindSet, findMatches, onFind, reportMatches } from "../find.js";
import { h } from "../dom.js";
import { colours, fillOf, hashFor, legend, nodePkgLabel, points, shapeOf, sharedFocus, startOf, startPickers } from "./graph-common.js";

const P5_URL = "https://cdn.jsdelivr.net/npm/p5@1.11.3/lib/p5.min.js";
const NODE_R = 7;
const START_R = 12;
const FADE = 0.15; // alpha of what is not lit
const LABEL_LIMIT = 24; // label every node on a ring with at most this many nodes

let p5Loading = null;
function loadP5() {
  if (window.p5) return Promise.resolve(window.p5);
  p5Loading ??= new Promise((resolve, reject) => {
    const script = h("script", {
      src: P5_URL, async: true,
      onload: () => resolve(window.p5),
      onerror: () => { p5Loading = null; script.remove(); reject(new Error(`failed to load ${P5_URL}`)); },
    });
    document.head.append(script);
  });
  return p5Loading;
}

function describe(node, index) {
  if (node.kind === "more") return `${node.label}: click to show them`;
  if (node.kind === "repo") return `${node.label} · repo · level ${node.level}`;
  const label = nodePkgLabel(index, node);
  return [...(label ? [label.title] : [node.label, node.ref]), node.ecosystem, node.versions?.length ? node.versions.join(", ") : null, `level ${node.level}`].filter((x) => x != null).join(" · ");
}

// Positions: start in the centre, ring k for level k, nodes in Focus order on each ring.
export function orbitLayout(nodes, startId, width, height) {
  const cx = width / 2;
  const cy = height / 2;
  const levels = new Map();
  for (const n of nodes) {
    if (n.id === startId) continue;
    if (!levels.has(n.level)) levels.set(n.level, []);
    levels.get(n.level).push(n);
  }
  const maxLevel = Math.max(1, ...levels.keys());
  const step = Math.max(20, (Math.min(width, height) / 2 - 50) / maxLevel);
  const out = new Map();
  out.set(startId, { x: cx, y: cy, r: START_R, ring: 0, angle: 0 });
  for (const [level, list] of levels) {
    const radius = step * level;
    list.forEach((n, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / list.length;
      out.set(n.id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle), r: NODE_R, ring: level, angle, crowded: list.length > LABEL_LIMIT });
    });
  }
  return { positions: out, rings: [...levels.keys()].sort((a, b) => a - b).map((l) => step * l), cx, cy };
}

export function render(view, state, index, root) {
  root.append(h("h2", {}, "Orbit"), startPickers(view, state, index));
  const start = startOf(state);
  if (!start) {
    root.append(h("p", { class: "muted" }, "Pick a repo or a package to put in the centre."));
    return undefined;
  }
  const focus = sharedFocus(index, start, state.eco);
  const textOf = (n) => nodePkgLabel(index, n)?.text ?? n.label;
  if (!focus.start) {
    root.append(h("p", { class: "notice" }, `No ${start.pkg ? "package" : "repo"} named ${start.pkg ?? start.repo} in the data.`));
    return undefined;
  }

  const c = colours();
  const count = h("span", { class: "muted" });
  const status = h("p", { class: "graph-status muted", "aria-live": "polite" }, " ");
  const box = h("div", { class: "graph-canvas orbit-canvas", role: "img", "aria-label": `Orbit of ${start.pkg ?? start.repo}` });
  root.append(
    h("div", { class: "graph-bar" }, count,
      h("a", {
        href: format({ view: "graph", repo: state.repo, pkg: state.pkg, eco: state.eco, find: state.find }),
        onclick: liveLink((live) => ({ view: "graph", repo: state.repo, pkg: state.pkg, eco: state.eco, find: live.find })),
      }, "Same start in Graph")),
    h("p", { class: "muted graph-help" }, "Clicking a node re-centres the orbit on it. Click a +N more node to show the rest. One ring per level."),
    legend(index, c), box, status);

  let instance = null;
  let disposed = false;
  let findText = state.find;
  let refind = null; // set once the sketch exists
  const offFind = onFind((text) => { findText = text; if (refind) refind(); });
  // Show the count now; the sketch takes over once the library has loaded.
  const early = drawnFindSet(findMatches(index, findText, { ecosystems: state.eco }), focus.nodes());
  reportMatches(early ? early.size : null);

  const sketch = (p) => {
    let nodes = [];
    let edges = [];
    let layout = null;
    let hover = null;
    let findSet = null;
    let keys = null; // ids whose closed neighbourhood is lit: the hovered node, else the find matches
    let near = null; // the lit neighbourhood

    // One light for hover and find. Hover wins while the pointer is on a node.
    const light = () => {
      keys = hover ? new Set([hover.id]) : findSet && findSet.size ? findSet : null;
      near = keys ? closedNeighbourhood(keys, edges) : null;
    };
    const computeFind = () => {
      findSet = drawnFindSet(findMatches(index, findText, { ecosystems: state.eco }), nodes);
      reportMatches(findSet ? findSet.size : null);
      light();
    };

    const relayout = () => {
      nodes = focus.nodes();
      edges = focus.edges();
      layout = orbitLayout(nodes, focus.start, p.width, p.height);
      count.textContent = `${nodes.length} nodes, ${edges.length} edges`;
      computeFind();
    };
    refind = () => { computeFind(); p.redraw(); };
    const inside = () => p.mouseX >= 0 && p.mouseY >= 0 && p.mouseX <= p.width && p.mouseY <= p.height;
    const hit = () => {
      if (!inside()) return null;
      let best = null;
      let bestD = Infinity;
      for (const n of nodes) {
        const pos = layout.positions.get(n.id);
        const d = Math.hypot(pos.x - p.mouseX, pos.y - p.mouseY);
        if (d <= pos.r + 4 && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    const shape = (n, pos) => {
      const pts = points(shapeOf(n));
      const r = n.kind === "repo" ? pos.r * 0.9 : pos.r;
      if (!pts) { p.circle(pos.x, pos.y, r * 2); return; }
      p.beginShape();
      for (const [x, y] of pts) p.vertex(pos.x + x * r, pos.y + y * r);
      p.endShape(p.CLOSE);
    };

    p.setup = () => {
      p.createCanvas(Math.max(300, box.clientWidth), Math.max(300, box.clientHeight));
      p.pixelDensity(window.devicePixelRatio || 1);
      p.textFont("sans-serif");
      p.noLoop();
      relayout();
    };

    p.windowResized = () => {
      if (!box.clientWidth) return;
      p.resizeCanvas(Math.max(300, box.clientWidth), Math.max(300, box.clientHeight));
      relayout();
      p.redraw();
    };

    p.draw = () => {
      p.background(c.bg);
      const { positions, rings, cx, cy } = layout;
      p.noFill();
      p.stroke(c.border);
      p.strokeWeight(1);
      for (const r of rings) p.circle(cx, cy, r * 2);

      for (const e of edges) {
        const a = positions.get(e.from);
        const b = positions.get(e.to);
        if (!a || !b) continue;
        const lit = keys && (keys.has(e.from) || keys.has(e.to));
        p.drawingContext.globalAlpha = keys && !lit ? FADE : 1;
        p.stroke(lit ? c.text : c.border);
        p.strokeWeight(lit ? 1.5 : 1);
        if (e.direct === false) p.drawingContext.setLineDash([4, 3]);
        p.line(a.x, a.y, b.x, b.y);
        p.drawingContext.setLineDash([]);
        p.drawingContext.globalAlpha = 1;
      }

      p.textSize(10);
      for (const n of nodes) {
        const pos = positions.get(n.id);
        p.drawingContext.globalAlpha = near && !near.has(n.id) ? FADE : 1;
        p.fill(fillOf(n, c));
        p.stroke(n.id === focus.start ? c.focus : c.text);
        p.strokeWeight(n.id === focus.start ? 3 : n.kind === "repo" ? 2 : 1);
        if (n.kind === "more") p.drawingContext.setLineDash([2, 2]);
        shape(n, pos);
        p.drawingContext.setLineDash([]);
        const showLabel = n.id === focus.start || n.kind === "more" || !pos.crowded || (keys && keys.has(n.id));
        if (!showLabel) { p.drawingContext.globalAlpha = 1; continue; }
        p.noStroke();
        p.fill(n.kind === "more" ? c.muted : c.text);
        if (n.id === focus.start) {
          p.textAlign(p.CENTER, p.TOP);
          p.textStyle(p.BOLD);
          p.text(textOf(n), pos.x, pos.y + pos.r + 5);
          p.textStyle(p.NORMAL);
        } else {
          const right = Math.cos(pos.angle) >= 0;
          p.textAlign(right ? p.LEFT : p.RIGHT, p.CENTER);
          p.text(textOf(n), pos.x + Math.cos(pos.angle) * (pos.r + 4), pos.y + Math.sin(pos.angle) * (pos.r + 4));
        }
        p.drawingContext.globalAlpha = 1;
      }
    };

    p.mouseMoved = () => {
      const n = hit();
      if ((n && n.id) !== (hover && hover.id)) {
        hover = n;
        light();
        status.textContent = n ? describe(n, index) : " ";
        box.style.cursor = n ? "pointer" : "";
        p.redraw();
      }
    };

    p.mouseClicked = () => {
      const n = hit();
      if (!n) return;
      if (n.kind === "more") {
        focus.expandDown(n.id);
        hover = null;
        status.textContent = " ";
        box.style.cursor = "";
        relayout();
        p.redraw();
        return;
      }
      if (n.id === focus.start) return;
      const href = hashFor(n, state, "orbit");
      if (href) location.hash = href;
    };
  };

  loadP5().then((P5) => {
    if (disposed) return;
    instance = new P5(sketch, box);
  }).catch((err) => {
    if (disposed) return;
    box.replaceWith(h("p", { class: "notice" }, `Could not load p5.js: ${err.message}`));
  });

  return () => {
    disposed = true;
    offFind();
    if (instance) instance.remove();
    instance = null;
  };
}
