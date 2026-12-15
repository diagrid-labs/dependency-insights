// Repos: one row per repo with a stacked bar of its packages per ecosystem.
// The scale is shared across rows, so bar length compares repos. Log scale is the log=1 hash key;
// it sets the length of the whole bar and the ecosystem segments split that length in proportion.
import { loadD3 } from "../d3.js";
import { fingerprints } from "../insights.js";
import { ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS, slotFor, colourVar } from "../palette.js";
import { format, parse } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { findMatches, litRepos, onFind, reportMatches } from "../find.js";
import { withChart } from "./with-chart.js";

const BAR_HEIGHT = 14;
const GAP = 2;

const ecoColour = (eco) => colourVar(slotFor(eco, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS));

// Ecosystems in palette order first, then any others alphabetically.
function ecoSegments(byEcosystem) {
  const known = ECOSYSTEM_ORDER.filter((e) => byEcosystem[e]);
  const rest = Object.keys(byEcosystem).filter((e) => !ECOSYSTEM_ORDER.includes(e)).sort();
  return [...known, ...rest].map((eco) => ({ eco, n: byEcosystem[eco] }));
}

function drawBars(d3, list, rows, log) {
  const slots = [...list.querySelectorAll(".fp-bar")];
  const width = slots[0]?.clientWidth;
  if (!width) return;
  const max = Math.max(...rows.map((r) => r.total));
  const x = (log ? d3.scaleSymlog().constant(1) : d3.scaleLinear()).domain([0, max]).range([0, width]);
  slots.forEach((slot, i) => {
    const row = rows[i];
    const segs = ecoSegments(row.byEcosystem);
    const length = x(row.total);
    let sum = 0;
    const placed = segs.map((s, j) => {
      const x0 = (length * sum) / row.total;
      sum += s.n;
      const w = (length * sum) / row.total - x0 - (j < segs.length - 1 ? GAP : 0);
      return { ...s, x0, w: Math.max(1, w) };
    });
    const svg = d3.select(slot).selectAll("svg").data([0]).join("svg")
      .attr("width", width).attr("height", BAR_HEIGHT).attr("role", "img")
      .attr("aria-label", segs.map((s) => `${s.eco} ${s.n}`).join(", "));
    svg.selectAll("rect").data(placed).join("rect")
      .attr("x", (d) => d.x0).attr("y", 0).attr("width", (d) => d.w).attr("height", BAR_HEIGHT)
      .style("fill", (d) => ecoColour(d.eco))
      .selectAll("title").data((d) => [d]).join("title")
      .text((d) => `${d.eco}: ${countLabel(d.n, "package", "packages")}`);
  });
}

export function render(view, state, index, root) {
  const rows = fingerprints(index, { ecosystems: state.eco });
  const ecos = [...new Set(rows.flatMap((r) => Object.keys(r.byEcosystem)))];
  const legendEcos = [...ECOSYSTEM_ORDER.filter((e) => ecos.includes(e)), ...ecos.filter((e) => !ECOSYSTEM_ORDER.includes(e)).sort()];

  const toggleLog = h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: state.log,
      onchange: (e) => { location.hash = format({ ...parse(location.hash), log: e.target.checked }); },
    }), "Log scale");
  const legend = h("div", { class: "legend" },
    legendEcos.map((e) => h("span", {}, h("span", { class: "swatch-fill", style: `background:${ecoColour(e)}`, "aria-hidden": "true" }), e)),
    h("span", {}, h("span", { class: "cat cat-diagrid", "aria-hidden": "true" }), "uses Diagrid packages"),
    h("span", {}, h("span", { class: "cat cat-dapr", "aria-hidden": "true" }), "uses Dapr packages"));

  root.append(h("h2", {}, "Repos"),
    h("p", { class: "muted" }, "Each bar is the number of distinct packages a repo uses, split by ecosystem. Bars share one scale."),
    h("div", { class: "graph-bar" }, toggleLog, legend));
  if (!rows.length) {
    root.append(h("p", { class: "muted" }, "No repo uses a package in the selected ecosystems."));
    return;
  }
  const list = h("ul", { class: "fp-list" }, rows.map((r) => h("li", { class: "fp-row" },
    h("a", { class: "fp-repo", href: format({ view: "repo", repo: r.repo, eco: state.eco }) }, r.repo),
    h("span", { class: "fp-bar" }),
    h("span", { class: "fp-total" }, String(r.total)),
    h("span", { class: "fp-marks" },
      r.diagrid ? h("span", { class: "cat cat-diagrid", title: "Uses Diagrid packages" }, h("span", { class: "visually-hidden" }, "Diagrid")) : null,
      r.dapr ? h("span", { class: "cat cat-dapr", title: "Uses Dapr packages" }, h("span", { class: "visually-hidden" }, "Dapr")) : null))));
  const box = h("div", {}, list);
  root.append(box);

  // Find: matched repos and the repos that use a matched package stay lit, the other rows fade.
  const rowEls = [...list.children];
  const applyFind = (text) => {
    const lit = litRepos(index, findMatches(index, text, { ecosystems: state.eco }));
    const hits = lit ? rows.filter((r) => lit.has(r.repo)).length : 0;
    reportMatches(lit ? hits : null);
    rowEls.forEach((el, i) => el.classList.toggle("dim", hits > 0 && !lit.has(rows[i].repo)));
  };
  applyFind(state.find);
  const offFind = onFind(applyFind);
  const stop = withChart(box, "D3", "bars", loadD3, (d3) => drawBars(d3, list, rows, state.log));
  return () => { offFind(); stop(); };
}
