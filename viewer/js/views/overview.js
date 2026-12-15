// Overview: the landscape of packages, totals, the most used Diagrid and Dapr packages,
// and the repo x package heatmap.
import { loadD3 } from "../d3.js";
import { totals, topPackages, heatmap } from "../data.js";
import { landscapeTree } from "../insights.js";
import { ECOSYSTEM_ORDER, slotFor, colourVar } from "../palette.js";
import { format } from "../state.js";
import { CATEGORIES, CATEGORY_LABELS, formatVersions, countLabel } from "../ui.js";
import { h } from "../dom.js";

function card(title, entries) {
  return h("section", { class: "card" }, h("h3", {}, title),
    h("dl", {}, entries.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))])));
}

function catLabel(cat) {
  return [h("span", { class: `cat cat-${cat}`, "aria-hidden": "true" }), CATEGORY_LABELS[cat] ?? cat];
}

function topList(state, index, category) {
  const rows = topPackages(index, category, 10, { ecosystems: state.eco });
  return h("section", {}, h("h3", {}, catLabel(category), " packages used by the most repos"),
    rows.length
      ? h("ol", {}, rows.map((r) => h("li", {},
        h("a", { href: format({ view: "package", pkg: r.package, eco: state.eco }), title: r.package }, r.name),
        h("span", { class: "n" }, countLabel(r.repoCount)))))
      : h("p", { class: "muted" }, "None in the selected ecosystems."));
}

const LABEL_MIN_RADIUS = 18; // px at the current zoom
const FONT_PX = 11;

const ellipsize = (text, max) => (text.length <= max ? text : max < 2 ? "" : `${text.slice(0, max - 1)}…`);

function leafCount(node) {
  return node.leaves().length;
}

// Packed circles: ecosystem > category > package. Zoom changes one transform on one <g>.
function drawLandscape(d3, figure, state, tree) {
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
  const leaf = (d) => d.depth === 3;
  const circleClass = (d) => (eco(d) ? "ls-eco" : leaf(d) ? `ls-pkg ls-pkg-${d.data.category}` : "ls-cat");

  const circles = g.selectAll("circle").data(nodes).join("circle")
    .attr("class", circleClass)
    .attr("cx", (d) => d.x).attr("cy", (d) => d.y).attr("r", (d) => d.r)
    .style("stroke", (d) => (eco(d) ? colourVar(slotFor(d.data.name, ECOSYSTEM_ORDER)) : null))
    .on("click", (event, d) => {
      event.stopPropagation();
      if (leaf(d)) location.hash = format({ view: "package", pkg: d.data.id, eco: state.eco });
      else zoomTo(focus === d ? d.parent : d);
    });
  circles.append("title").text((d) => {
    if (leaf(d)) return `${d.data.name} (${d.data.ecosystem}), ${countLabel(d.value)}`;
    const n = leafCount(d);
    return eco(d)
      ? `${d.data.name}: ${countLabel(n, "package", "packages")}`
      : `${CATEGORY_LABELS[d.data.category] ?? d.data.name} in ${d.parent.data.name}: ${countLabel(n, "package", "packages")}`;
  });

  const labelled = nodes.filter((d) => eco(d) || leaf(d));
  const labels = g.selectAll("text").data(labelled).join("text")
    .attr("class", (d) => (eco(d) ? "ls-label ls-label-eco" : "ls-label"))
    .attr("x", (d) => d.x);

  let focus = root;
  function paintLabels(k) {
    labels.attr("font-size", FONT_PX / k)
      .attr("y", (d) => (eco(d) ? d.y - d.r + (FONT_PX + 3) / k : d.y))
      .attr("dy", (d) => (eco(d) ? null : `${0.35 * FONT_PX / k}`))
      .style("display", (d) => (d.r * k >= LABEL_MIN_RADIUS ? null : "none"))
      .text((d) => {
        const max = Math.floor((2 * d.r * k * 0.9) / (FONT_PX * 0.58));
        return ellipsize(eco(d) ? `${d.data.name} · ${leafCount(d)}` : d.data.name, max);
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
  return () => { g.interrupt(); };
}

function landscapeSection(state, index) {
  const tree = landscapeTree(index, { ecosystems: state.eco });
  const figure = h("figure", { class: "landscape" });
  const legend = h("div", { class: "legend" },
    ...["diagrid", "dapr", "external"].map((c) => h("span", {}, catLabel(c))),
    ...[...new Set(tree.children.map((e) => e.name))].map((e) => h("span", {},
      h("span", { class: "ring", style: `border-color:${colourVar(slotFor(e, ECOSYSTEM_ORDER))}`, "aria-hidden": "true" }), e)));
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
  loadD3().then((d3) => {
    if (!disposed) stop = drawLandscape(d3, figure, state, tree);
  }).catch((err) => {
    if (!disposed) figure.prepend(h("p", { class: "notice" }, `Could not load D3 for the landscape: ${err.message}`));
  });
  return { section, dispose: () => { disposed = true; stop(); } };
}

// Draws the heatmap into container once D3 has loaded. Returns a dispose function.
function drawHeatmap(container, state, index) {
  const { rows, cols, cells } = heatmap(index, { ecosystems: state.eco });
  if (!rows.length || !cols.length) {
    container.append(h("p", { class: "muted" }, "No Diagrid or Dapr package is used by two or more repos in the selected ecosystems."));
    return () => {};
  }
  let disposed = false;
  loadD3().then((d3) => {
    if (!disposed) drawTable(d3, container, state, rows, cols, cells);
  }).catch((err) => {
    if (!disposed) container.append(h("p", { class: "notice" }, `Could not load D3 for the table: ${err.message}`));
  });
  return () => { disposed = true; };
}

function drawTable(d3, container, state, rows, cols, cells) {
  const wrap = d3.select(container).append("div").attr("class", "heatmap-wrap");
  const table = wrap.append("table").attr("class", "heatmap");
  table.append("caption").attr("class", "muted").style("text-align", "left").style("padding", "0.3rem 0.4rem")
    .text(`${countLabel(rows.length)} × ${countLabel(cols.length, "package", "packages")}`);

  const headRow = table.append("thead").append("tr");
  headRow.append("th").attr("class", "row corner").attr("scope", "col").text("Repo");
  const th = headRow.selectAll("th.col").data(cols).join("th")
    .attr("class", "col").attr("scope", "col")
    .attr("title", (c) => `${c.package} (${CATEGORY_LABELS[c.category]}, ${countLabel(c.repoCount)})`);
  th.append("a").attr("href", (c) => format({ view: "package", pkg: c.package, eco: state.eco })).text((c) => c.name);
  th.append("div").append("span").attr("class", (c) => `cat cat-${c.category}`).attr("aria-hidden", "true");

  const tr = table.append("tbody").selectAll("tr").data(rows).join("tr");
  tr.append("th").attr("class", "row").attr("scope", "row")
    .append("a").attr("href", (r) => format({ view: "repo", repo: r, eco: state.eco })).text((r) => r);
  tr.selectAll("td")
    .data((r) => cols.map((c) => ({ repo: r, col: c, cell: cells.get(`${r}\0${c.package}`) })))
    .join("td")
    .attr("class", (d) => (d.cell ? (d.cell.direct ? "direct" : "indirect") : null))
    .attr("title", (d) => (d.cell
      ? `${d.repo} → ${d.col.name} ${formatVersions(d.cell.versions)} (${d.cell.direct ? "direct" : "indirect"})`
      : null))
    .append("span").text((d) => (d.cell ? formatVersions(d.cell.versions) : ""));
}

export function render(view, state, index, root) {
  const t = totals(index, { ecosystems: state.eco });
  const usesByCat = CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.uses.byCategory[c] || 0]);
  const usesByEco = Object.entries(t.uses.byEcosystem).sort((a, b) => (a[0] < b[0] ? -1 : 1));

  const heat = h("section", {},
    h("h3", {}, "Diagrid and Dapr packages by repo"),
    h("p", { class: "muted" },
      "Columns: Diagrid and Dapr packages used by two or more repos. Rows: repos that use at least one of them. "
      + "Select a repo or a package name to open it."),
    h("div", { class: "legend" },
      h("span", {}, h("span", { class: "swatch direct" }), "direct dependency"),
      h("span", {}, h("span", { class: "swatch indirect" }), "indirect dependency (lighter, italic, dashed border)"),
      h("span", {}, h("code", {}, "?"), " version not resolved"),
      h("span", {}, catLabel("diagrid")), h("span", {}, catLabel("dapr"))));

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
    heat,
  );
  const disposeHeat = drawHeatmap(heat, state, index);
  return () => { land.dispose(); disposeHeat(); };
}
