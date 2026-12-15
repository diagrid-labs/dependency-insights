// Overview: totals, the most used Diagrid and Dapr packages, and the repo x package heatmap.
import { loadD3 } from "../d3.js";
import { totals, topPackages, heatmap } from "../data.js";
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

  root.append(
    h("h2", {}, "Overview"),
    h("div", { class: "cards" },
      card("Repos", [["With a dependency graph", t.repos.ok], ["Without a dependency graph", t.repos.noGraph], ["Could not be read", t.repos.error]]),
      card("Packages", CATEGORIES.map((c) => [CATEGORY_LABELS[c], t.packages[c]])),
      card("Uses by category", usesByCat),
      card("Uses by ecosystem", usesByEco.length ? usesByEco : [["None", 0]])),
    h("div", { class: "top-lists" }, topList(state, index, "diagrid"), topList(state, index, "dapr")),
    heat,
  );
  return drawHeatmap(heat, state, index);
}
