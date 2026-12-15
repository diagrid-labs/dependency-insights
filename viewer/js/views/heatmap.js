// The repo x package heatmap (the Dapr tab's Table sub-view): rows are repos, columns are
// Diagrid and Dapr packages used by two or more repos.
import { loadD3 } from "../d3.js";
import { heatmap } from "../data.js";
import { format } from "../state.js";
import { CATEGORY_LABELS, formatVersions, countLabel } from "../ui.js";
import { h } from "../dom.js";

// Draws the heatmap into container once D3 has loaded. Returns a dispose function.
export function drawHeatmap(container, state, index, { directOnly = false } = {}) {
  const { rows, cols, cells } = heatmap(index, { ecosystems: state.eco, directOnly });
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
