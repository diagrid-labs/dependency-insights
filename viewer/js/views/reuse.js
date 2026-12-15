// Reuse: how many repos use each package (a bar per bucket), and the shared core.
// Selecting a bar lists that bucket's packages. Both are local state, not URL keys.
import { loadD3 } from "../d3.js";
import { reuseBuckets, sharedCore } from "../insights.js";
import { format } from "../state.js";
import { CATEGORY_LABELS, countLabel } from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";
import { findMatches, litBuckets, litPackages, onFind, reportMatches } from "../find.js";
import { withChart } from "./with-chart.js";

const BUCKET_LIST_LIMIT = 200;
const HEIGHT = 220;
const M = { top: 22, right: 8, bottom: 26, left: 8 };

function packageList(rows, state) {
  return h("ul", { class: "pkg-list" }, rows.map((r) => h("li", { dataset: { id: r.id } },
    h("span", { class: `cat cat-${r.category}`, title: CATEGORY_LABELS[r.category], "aria-hidden": "true" }),
    h("a", { href: format({ view: "package", pkg: r.id, eco: state.eco }), title: pkgLabel(r).title }, pkgLabel(r).text),
    h("span", { class: "muted eco" }, r.ecosystem),
    h("span", { class: "n" }, countLabel(r.repoCount)))));
}

function bucketRows(index, bucket) {
  return bucket.packages.map((id) => {
    const p = index.packages.get(id);
    return {
      id, name: p.name, family: p.family ?? null, category: p.category, ecosystem: p.ecosystem,
      repoCount: new Set((index.usesByPkg.get(id) || []).map((u) => u.repo)).size,
    };
  });
}

function drawChart(d3, figure, buckets, selected, onSelect) {
  const width = Math.max(280, Math.min(720, figure.clientWidth || 640));
  const x = d3.scaleBand().domain(buckets.map((b) => b.label)).range([M.left, width - M.right]).padding(0.2);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const y = d3.scaleLinear().domain([0, max]).range([HEIGHT - M.bottom, M.top]);
  const svg = d3.select(figure).selectAll("svg").data([0]).join("svg")
    .attr("viewBox", [0, 0, width, HEIGHT]).attr("class", "reuse-svg")
    .attr("role", "group").attr("aria-label", "Packages by number of repos that use them");
  svg.selectAll("*").remove();
  const col = svg.selectAll("g.bar").data(buckets).join("g").attr("class", "bar");
  col.append("rect")
    .attr("class", (b) => `reuse-bar${b.label === selected ? " selected" : ""}`)
    .attr("x", (b) => x(b.label)).attr("width", x.bandwidth())
    .attr("y", (b) => y(b.count)).attr("height", (b) => y(0) - y(b.count))
    .attr("tabindex", 0).attr("role", "button")
    .attr("aria-pressed", (b) => String(b.label === selected))
    .attr("aria-label", (b) => `${b.label} repos: ${countLabel(b.count, "package", "packages")}`)
    .on("click", (event, b) => onSelect(b.label))
    .on("keydown", (event, b) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(b.label); }
    })
    .append("title").text((b) => `${b.label} repos: ${countLabel(b.count, "package", "packages")}`);
  col.append("text").attr("class", "reuse-count").attr("text-anchor", "middle")
    .attr("x", (b) => x(b.label) + x.bandwidth() / 2).attr("y", (b) => y(b.count) - 5)
    .text((b) => b.count);
  col.append("text").attr("class", "reuse-axis").attr("text-anchor", "middle")
    .attr("x", (b) => x(b.label) + x.bandwidth() / 2).attr("y", HEIGHT - 8)
    .text((b) => b.label);
}

export function render(view, state, index, root) {
  const buckets = reuseBuckets(index, { ecosystems: state.eco });
  const chartBox = h("figure", { class: "reuse" });
  const bucketBox = h("div", { "aria-live": "polite" });
  const coreBox = h("section", {});
  root.append(h("h2", {}, "Reuse"),
    h("p", { class: "muted" }, "Packages grouped by how many repos use them. Select a bar to list its packages."),
    chartBox, bucketBox, coreBox);

  let selected = null;
  let showAllExternal = false;
  let redraw = () => {};

  function renderBucket() {
    const b = buckets.find((x) => x.label === selected);
    if (!b) { bucketBox.replaceChildren(); return; }
    const shown = bucketRows(index, { packages: b.packages.slice(0, BUCKET_LIST_LIMIT) });
    bucketBox.replaceChildren(h("h3", {}, `Packages used by ${b.label} repos`),
      packageList(shown, state),
      b.count > shown.length
        ? h("p", { class: "muted" }, `Showing the first ${shown.length} of ${b.count} packages.`)
        : null);
    applyFind();
  }
  // Find: bars whose bucket holds a matched package, or a package of a matched repo, stay lit, and so do the
  // matching rows of the open list. The bars are restyled in place, so no redraw is needed.
  let lit = null;
  const applyFind = () => {
    const litLabels = litBuckets(buckets, lit);
    const on = litLabels != null && litLabels.size > 0;
    chartBox.querySelectorAll(".reuse-bar").forEach((el, i) => el.classList.toggle("dim", on && !litLabels.has(buckets[i].label)));
    const rowsLit = on && lit.size > 0;
    bucketBox.querySelectorAll("li[data-id]").forEach((el) => el.classList.toggle("dim", rowsLit && !lit.has(el.dataset.id)));
  };
  const setFind = (text) => {
    lit = litPackages(index, findMatches(index, text, { ecosystems: state.eco }));
    const litLabels = litBuckets(buckets, lit);
    reportMatches(litLabels ? litLabels.size : null);
    applyFind();
  };
  function onSelect(label) {
    selected = selected === label ? null : label;
    renderBucket();
    redraw();
    // The redraw replaced the bar that had focus; give focus to the new bar for the same bucket.
    const i = buckets.findIndex((b) => b.label === label);
    chartBox.querySelectorAll(".reuse-bar")[i]?.focus();
  }

  function renderCore() {
    const core = sharedCore(index, { ecosystems: state.eco, externalLimit: showAllExternal ? Infinity : 50 });
    coreBox.replaceChildren(h("h3", {}, "Shared core"),
      h("p", { class: "muted" }, "Packages used by 10 or more repos."),
      ...(core.ours.length + core.externalTotal === 0
        ? [h("p", { class: "muted" }, "No package is used by 10 or more repos in the selected ecosystems.")]
        : [
          h("h4", {}, "Diagrid and Dapr"),
          core.ours.length ? packageList(core.ours, state) : h("p", { class: "muted" }, "None."),
          h("h4", {}, core.externalTotal > core.external.length
            ? `External (top ${core.external.length} of ${core.externalTotal})` : `External (${core.externalTotal})`),
          core.external.length ? packageList(core.external, state) : h("p", { class: "muted" }, "None."),
          core.externalTotal > core.external.length
            ? h("button", { type: "button", onclick: () => { showAllExternal = true; renderCore(); } }, "Show all")
            : null,
        ]));
  }
  renderCore();

  setFind(state.find);
  const offFind = onFind(setFind);
  if (buckets.every((b) => b.count === 0)) {
    chartBox.append(h("p", { class: "muted" }, "No packages in the selected ecosystems."));
    return offFind;
  }
  const stop = withChart(chartBox, "D3", "chart", loadD3, (d3) => {
    redraw = () => { drawChart(d3, chartBox, buckets, selected, onSelect); applyFind(); };
    redraw();
  });
  return () => { offFind(); stop(); };
}
