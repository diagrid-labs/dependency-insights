// Overview: the landscape of packages, totals, and the most used Diagrid and Dapr packages.
import { loadD3 } from "../d3.js";
import { totals, topPackages } from "../data.js";
import { landscapeTree } from "../insights.js";
import { ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS, slotFor, colourVar } from "../palette.js";
import { ellipsize, fitLabels, pkgLabel } from "../labels.js";
import { format } from "../state.js";
import { CATEGORIES, CATEGORY_LABELS, countLabel } from "../ui.js";
import { h } from "../dom.js";
import { findMatches, litPackages, onFind, reportMatches } from "../find.js";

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

const LABEL_MIN_RADIUS = 18; // px at the current zoom
const FONT_PX = 11;

const ecoColour = (name) => colourVar(slotFor(name, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS));

function leafCount(node) {
  return node.leaves().length;
}

// Packed circles: ecosystem > category > package. Zoom changes one transform on one <g>.
// Returns { stop, apply }: apply() dims the package circles and labels that are not in getLit().
function drawLandscape(d3, figure, state, tree, getLit) {
  const size = Math.max(280, Math.min(800, figure.clientWidth || 720));
  const root = d3.hierarchy(tree).sum((d) => d.value || 0).sort((a, b) => b.value - a.value);
  d3.pack().size([size, size]).padding(3)(root);

  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [0, 0, size, size]).attr("class", "ls-svg")
    .attr("role", "img").attr("aria-label", "Packages grouped by ecosystem and category");
  svg.append("rect").attr("class", "ls-bg").attr("width", size).attr("height", size)
    .on("click", () => zoomTo(root));
  const g = svg.append("g");

  const nodes = root.descendants().filter((d) => d.depth > 0);
  const eco = (d) => d.depth === 1;
  const cat = (d) => d.depth === 2;
  const leaf = (d) => d.depth === 3;
  const circleClass = (d) => (eco(d) ? "ls-eco" : leaf(d) ? `ls-pkg ls-pkg-${d.data.category}` : "ls-cat");

  const circles = g.selectAll("circle").data(nodes).join("circle")
    .attr("class", circleClass)
    .attr("cx", (d) => d.x).attr("cy", (d) => d.y).attr("r", (d) => d.r)
    .style("stroke", (d) => (eco(d) ? ecoColour(d.data.name) : null))
    .on("click", (event, d) => {
      event.stopPropagation();
      if (leaf(d)) location.hash = format({ view: "package", pkg: d.data.id, eco: state.eco });
      else zoomTo(focus === d ? d.parent : d);
    });
  circles.append("title").text((d) => {
    if (leaf(d)) return `${pkgLabel(d.data).title}, ${countLabel(d.value)}`;
    const n = leafCount(d);
    return eco(d)
      ? `${d.data.name}: ${countLabel(n, "package", "packages")}`
      : `${CATEGORY_LABELS[d.data.category] ?? d.data.name} in ${d.parent.data.name}: ${countLabel(n, "package", "packages")}`;
  });

  const labels = g.selectAll("text").data(nodes).join("text")
    .attr("class", (d) => (leaf(d) ? "ls-label" : "ls-label ls-label-eco"))
    .attr("x", (d) => d.x);
  // Category circles are labelled once the focus is their ecosystem or deeper; at the root their
  // label would sit on top of the ecosystem label.
  const inFocus = (d) => focus === d.parent || focus === d || focus.parent === d.parent;
  const labelText = (d) => (leaf(d) ? d.data.name
    : eco(d) ? `${d.data.name} · ${leafCount(d)}`
      : `${CATEGORY_LABELS[d.data.category] ?? d.data.name} · ${leafCount(d)}`);

  let focus = root;
  function paintLabels(k) {
    labels.attr("font-size", FONT_PX / k)
      .attr("y", (d) => (leaf(d) ? d.y : d.y - d.r + (FONT_PX + 3) / k))
      .attr("dy", (d) => (leaf(d) ? `${0.35 * FONT_PX / k}` : null))
      .style("display", (d) => (d.r * k >= LABEL_MIN_RADIUS && (!cat(d) || inFocus(d)) ? null : "none"))
      .text((d) => {
        const max = Math.floor((2 * d.r * k * 0.9) / (FONT_PX * 0.58));
        return leaf(d) ? fitLabels([pkgLabel(d.data)], max)[0] : ellipsize(labelText(d), max);
      });
  }
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function zoomTo(d, animate = true) {
    focus = d;
    const k = size / (2 * d.r + 6);
    const t = `translate(${size / 2 - d.x * k},${size / 2 - d.y * k}) scale(${k})`;
    if (reduced || !animate) g.attr("transform", t);
    else g.transition().duration(450).attr("transform", t);
    paintLabels(k);
  }
  zoomTo(root, false);
  const apply = () => {
    const lit = getLit();
    const on = lit != null && lit.size > 0;
    const dim = (d) => on && leaf(d) && !lit.has(d.data.id);
    circles.classed("ls-dim", dim);
    labels.classed("ls-dim", dim);
  };
  apply();
  return { stop: () => { g.interrupt(); }, apply };
}

function landscapeSection(state, index) {
  const tree = landscapeTree(index, { ecosystems: state.eco });
  const figure = h("figure", { class: "landscape" });
  const legend = h("div", { class: "legend" },
    ...["diagrid", "dapr", "external"].map((c) => h("span", {}, catLabel(c))),
    ...[...new Set(tree.children.map((e) => e.name))].map((e) => h("span", {},
      h("span", { class: "ring", style: `border-color:${ecoColour(e)}`, "aria-hidden": "true" }), e)));
  const section = h("section", {}, h("h3", {}, "Landscape"),
    h("p", { class: "muted" }, "One circle per package, sized by the number of repos that use it."),
    legend, figure);
  if (!tree.children.length) {
    figure.append(h("p", { class: "muted" }, "No packages in the selected ecosystems."));
    return { section, dispose: () => {} };
  }
  figure.append(h("figcaption", { class: "muted" },
    "Select an ecosystem or category to zoom in, the background to zoom out, and a package to open it."));
  let disposed = false;
  let stop = () => {};
  let apply = () => {};
  // The drawn packages are the leaves of the tree, so the count is right before D3 has loaded.
  const drawn = new Set(tree.children.flatMap((e) => e.children.flatMap((c) => c.children.map((p) => p.id))));
  let lit = null;
  const setFind = (text) => {
    const l = litPackages(index, findMatches(index, text, { ecosystems: state.eco }));
    lit = l ? new Set([...l].filter((id) => drawn.has(id))) : null;
    reportMatches(lit ? lit.size : null);
    apply();
  };
  setFind(state.find);
  const offFind = onFind(setFind);
  loadD3().then((d3) => {
    if (disposed) return;
    const api = drawLandscape(d3, figure, state, tree, () => lit);
    stop = api.stop;
    apply = api.apply;
  }).catch((err) => {
    if (!disposed) figure.prepend(h("p", { class: "notice" }, `Could not load D3 for the landscape: ${err.message}`));
  });
  return { section, dispose: () => { disposed = true; offFind(); stop(); } };
}

export function render(view, state, index, root) {
  const t = totals(index, { ecosystems: state.eco });
  const usesByCat = CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.uses.byCategory[c] || 0]);
  const usesByEco = Object.entries(t.uses.byEcosystem).sort((a, b) => (a[0] < b[0] ? -1 : 1));

  const land = landscapeSection(state, index);
  root.append(
    h("h2", {}, "Overview"),
    land.section,
    h("div", { class: "cards" },
      card("Repos", [["With a dependency graph", t.repos.ok], ["Without a dependency graph", t.repos.noGraph], ["Could not be read", t.repos.error]]),
      card("Packages", CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.packages[c]])),
      card("Uses by category", usesByCat),
      card("Uses by ecosystem", usesByEco.length ? usesByEco : [["None", 0]])),
    h("div", { class: "top-lists" }, topList(state, index, "diagrid"), topList(state, index, "dapr")),
  );
  return () => { land.dispose(); };
}
