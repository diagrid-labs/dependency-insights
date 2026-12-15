// Shared by the Graph (Cytoscape.js) and Orbit (p5.js) views: the start pickers, the
// shared Focus, colours read from the stylesheet, node shapes and the legend.
import { createFocus } from "../focus.js";
import { resolvePackage, resolveRepo, ecosystemsOf } from "../data.js";
import { format, parse } from "../state.js";
import { CATEGORIES, CATEGORY_LABELS, checkedEcosystems } from "../ui.js";
import { h } from "../dom.js";
import { picker } from "./picker.js";
import { pkgLabel } from "../labels.js";

// One shape per ecosystem. Names are Cytoscape.js shape names; points() gives the same
// outline in unit coordinates (-1..1, y down) for the canvas legend and the p5 view.
export const SHAPES = {
  repo: "rectangle",
  npm: "ellipse",
  pypi: "diamond",
  maven: "hexagon",
  nuget: "pentagon",
  golang: "triangle",
  cargo: "octagon",
  githubactions: "star",
  more: "rhomboid",
  other: "round-rectangle",
};

export function shapeOf(node) {
  if (node.kind === "repo") return SHAPES.repo;
  if (node.kind === "more") return SHAPES.more;
  return SHAPES[node.ecosystem] ?? SHAPES.other;
}

function ngon(n, rotation = -Math.PI / 2) {
  return Array.from({ length: n }, (_, i) => {
    const a = rotation + (2 * Math.PI * i) / n;
    return [Math.cos(a), Math.sin(a)];
  });
}

// Outline of a shape as [[x, y], ...], or null for an ellipse.
export function points(shape) {
  switch (shape) {
    case "ellipse": return null;
    case "rectangle": case "round-rectangle": return [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    case "diamond": return [[0, -1], [1, 0], [0, 1], [-1, 0]];
    case "triangle": return [[0, -1], [1, 1], [-1, 1]];
    case "pentagon": return ngon(5);
    case "hexagon": return ngon(6, 0);
    case "octagon": return ngon(8, Math.PI / 8);
    case "rhomboid": return [[-0.6, -1], [1, -1], [0.6, 1], [-1, 1]];
    case "star": return Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + (Math.PI * i) / 5;
      const r = i % 2 ? 0.45 : 1;
      return [r * Math.cos(a), r * Math.sin(a)];
    });
    default: return [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  }
}

// Colours from the stylesheet custom properties, read at render time so both views
// use the same values in light and dark mode. Colour encodes category only.
export function colours() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return {
    category: {
      diagrid: v("--cat-diagrid", "#eb6834"),
      dapr: v("--cat-dapr", "#2a78d6"),
      external: v("--cat-external", "#767b85"),
    },
    bg: v("--bg", "#fcfcfb"),
    surface: v("--surface", "#fcfcfb"),
    text: v("--text", "#0b0b0b"),
    muted: v("--muted", "#52514e"),
    border: v("--border", "#d7dbe2"),
    focus: v("--focus", "#1c5cab"),
    // Resolves "var(--name)" or "--name" to its current colour, for the --slot-N, --other and so on.
    of: (name) => v(name.replace(/^var\((.*)\)$/, "$1"), "#767b85"),
  };
}

export function fillOf(node, c) {
  if (node.kind === "package") return c.category[node.category] ?? c.category.external;
  return c.surface;
}

// The package label of a Focus node ({ name, tag, text, title }), or null for repos and "more" nodes.
export function nodePkgLabel(index, node) {
  const pkg = node.kind === "package" ? index.packages.get(node.ref) : null;
  return pkg ? pkgLabel(pkg) : null;
}

// The start of the graph views: pkg if set, else repo.
export function startOf(state) {
  if (state.pkg) return { pkg: state.pkg };
  if (state.repo) return { repo: state.repo };
  return null;
}

// One Focus is kept for the last start and ecosystem filter, so switching between the
// Graph and Orbit views keeps the expands made in either.
let cached = null;
export function sharedFocus(index, start, ecosystems, { reset = false } = {}) {
  const key = JSON.stringify([start, ecosystems]);
  if (reset || !cached || cached.key !== key || cached.index !== index) {
    cached = { key, index, focus: createFocus(index, start, { ecosystems }) };
  }
  return cached.focus;
}

// The hash for opening a node in its own view, or for re-centring a graph view on it.
export function hashFor(node, state, view) {
  if (node.kind === "repo") return format({ view: view ?? "repo", repo: node.ref, eco: state.eco });
  if (node.kind === "package") return format({ view: view ?? "package", pkg: node.ref, eco: state.eco });
  return null;
}

// Repo and package pickers, both writing the start into the hash for this view.
export function startPickers(view, state, index) {
  const out = h("div", { class: "picker-out", "aria-live": "polite" });
  const allowed = new Set(checkedEcosystems(state.eco, ecosystemsOf(index)));
  const goPkg = (pkg) => { location.hash = format({ view, pkg, eco: state.eco, find: parse(location.hash).find }); };
  const repoPick = picker({
    label: "Start from a repo",
    placeholder: "org/repo",
    value: state.pkg ? "" : state.repo ?? "",
    options: [...index.repos.keys()].sort().map((id) => ({ value: id })),
    resolve: (text) => resolveRepo(index, text),
    onPick: (repo) => { location.hash = format({ view, repo, eco: state.eco, find: parse(location.hash).find }); },
    onMiss: (text) => { out.replaceChildren(h("p", { class: "muted" }, `No repo matches "${text}".`)); },
  });
  const pkgPick = picker({
    label: "Or from a package",
    placeholder: "Name or purl, e.g. Dapr.Workflow",
    value: state.pkg ?? "",
    options: [...index.packages.values()].filter((p) => allowed.has(p.ecosystem))
      .sort((a, b) => (a.id < b.id ? -1 : 1)).map((p) => ({ value: p.id, label: pkgLabel(p).text })),
    resolve: (text) => resolvePackage(index, text),
    onPick: (ids) => {
      if (ids.length === 1) { goPkg(ids[0]); return; }
      out.replaceChildren(h("p", {}, "Several packages have that name. Pick one:"),
        h("ul", {}, ids.map((id) => h("li", {}, h("a", { href: format({ view, pkg: id, eco: state.eco }) }, id)))));
    },
    onMiss: (text) => { out.replaceChildren(h("p", { class: "muted" }, `No package matches "${text}".`)); },
  });
  return h("div", { class: "graph-pickers" }, repoPick, pkgPick, out);
}

// Draws a shape outline on a 2D canvas context, centred at (x, y) with radius r.
function drawShape(ctx, shape, x, y, r) {
  ctx.beginPath();
  const pts = points(shape);
  if (!pts) ctx.ellipse(x, y, r, r, 0, 0, 2 * Math.PI);
  else pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * r, y + py * r) : ctx.moveTo(x + px * r, y + py * r)));
  ctx.closePath();
}

function shapeIcon(shape, c, dashed = false) {
  const size = 16;
  const ratio = window.devicePixelRatio || 1;
  const canvas = h("canvas", { width: size * ratio, height: size * ratio, class: "shape-icon", "aria-hidden": "true" });
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(ratio, ratio);
    drawShape(ctx, shape, size / 2, size / 2, size / 2 - 2);
    ctx.fillStyle = c.surface;
    ctx.fill();
    ctx.strokeStyle = c.text;
    ctx.lineWidth = 1.2;
    if (dashed) ctx.setLineDash([2, 2]);
    ctx.stroke();
  }
  return canvas;
}

// Legend: category colours and one shape per ecosystem in the data.
export function legend(index, c) {
  const ecos = ecosystemsOf(index);
  return h("div", { class: "legend graph-legend" },
    h("span", { class: "legend-group" }, h("strong", {}, "Colour: "),
      CATEGORIES.map((cat) => h("span", { class: "legend-item" },
        h("span", { class: `cat cat-${cat}`, "aria-hidden": "true" }), CATEGORY_LABELS[cat]))),
    h("span", { class: "legend-group" }, h("strong", {}, "Shape: "),
      h("span", { class: "legend-item" }, shapeIcon(SHAPES.repo, c), "repo"),
      ecos.map((eco) => h("span", { class: "legend-item" }, shapeIcon(SHAPES[eco] ?? SHAPES.other, c), eco)),
      h("span", { class: "legend-item" }, shapeIcon(SHAPES.more, c, true), "more (click to show)")));
}

export { drawShape };
