// Overview chart: Dapr packages (left) and Diagrid packages (right) per language, as butterfly bars.
// Bar length is the number of distinct packages used directly; the text adds the repos using them.
// A bar opens the Dapr or Diagrid tab for that language.
import { languageCounts } from "../insights.js";
import { format, liveLink } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { findMatches, litPackages, onFind, reportMatches } from "../find.js";

const packages = (n) => countLabel(n, "package", "packages");

function barTitle(label, name, cell) {
  const families = cell.families.length ? ` (${cell.families.join(", ")})` : "";
  return `${label} ${name}: ${packages(cell.packages)}, ${countLabel(cell.repos)}${families}`;
}

function bar(state, row, side, label, cell, max) {
  if (!cell.packages) return { el: h("div", { class: `bf-cell bf-${side}` }), key: null };
  const title = barTitle(label, row.name, cell);
  const next = (live) => ({ view: side, eco: [row.ecosystem], find: live.find });
  const el = h("a", {
    class: `bf-cell bf-${side} bf-bar`,
    href: format(next({ find: state.find })),
    onclick: liveLink(next),
    title, "aria-label": title,
  },
  h("span", { class: "bf-fill", style: `--bf-w:${cell.packages / max}`, "aria-hidden": "true" }),
  h("span", { class: "bf-text" },
    h("span", { class: "bf-long" }, `${packages(cell.packages)} · ${countLabel(cell.repos)}`),
    h("span", { class: "bf-short", "aria-hidden": "true" }, `${cell.packages} · ${cell.repos}r`)));
  return { el, key: `${row.ecosystem}\0${side}` };
}

// Cells holding a lit package that is used directly, as "ecosystem\0side" keys.
function litCells(index, lit) {
  const out = new Set();
  for (const id of lit) {
    const pkg = index.packages.get(id);
    if (!pkg || (pkg.category !== "dapr" && pkg.category !== "diagrid")) continue;
    if ((index.usesByPkg.get(id) || []).some((u) => u.direct)) out.add(`${pkg.ecosystem}\0${pkg.category}`);
  }
  return out;
}

// body gets the legend and the grid. Returns a dispose function; its `countFind(matches)` is the
// number of bars a find lights, for a caller that sums several charts.
export function butterflyView(body, state, index) {
  const rows = languageCounts(index, { ecosystems: state.eco });
  const section = h("section", { class: "butterfly" },
    h("h3", {}, "Dapr and Diagrid packages per language"),
    h("p", { class: "muted" }, "Packages used directly, by language. Select a bar to open that language's tab."));
  body.append(section);
  if (!rows.length) {
    section.append(h("p", { class: "muted" }, "No Dapr or Diagrid packages in the selected ecosystems."));
    const none = () => 0;
    const dispose = () => {};
    dispose.countFind = none;
    return dispose;
  }
  const max = Math.max(...rows.flatMap((r) => [r.dapr.packages, r.diagrid.packages]));
  const bars = [];
  const grid = h("div", { class: "bf-grid", role: "group", "aria-label": "Packages per language" },
    h("div", { class: "bf-head bf-dapr" }, h("span", { class: "cat cat-dapr", "aria-hidden": "true" }), "Dapr"),
    h("div", {}),
    h("div", { class: "bf-head bf-diagrid" }, h("span", { class: "cat cat-diagrid", "aria-hidden": "true" }), "Diagrid"),
    rows.flatMap((row) => {
      const d = bar(state, row, "dapr", "Dapr", row.dapr, max);
      const g = bar(state, row, "diagrid", "Diagrid", row.diagrid, max);
      for (const b of [d, g]) if (b.key) bars.push(b);
      return [d.el, h("div", { class: "bf-name" }, row.name), g.el];
    }));
  section.append(grid);

  // Lit bars for a find: bars whose cell holds a lit package. Null matches count none.
  const litBars = (matches) => {
    const lit = litPackages(index, matches);
    if (!lit) return null;
    const cells = litCells(index, lit);
    return new Set(bars.filter((b) => cells.has(b.key)));
  };
  const countFind = (matches) => (litBars(matches) ?? new Set()).size;
  const applyFind = (text) => {
    const on = litBars(findMatches(index, text, { ecosystems: state.eco }));
    for (const b of bars) {
      b.el.classList.toggle("lit", on != null && on.has(b));
      b.el.classList.toggle("dim", on != null && !on.has(b));
    }
    reportMatches(on ? on.size : null);
  };
  applyFind(state.find);
  const off = onFind(applyFind);
  const dispose = () => off();
  dispose.countFind = countFind;
  return dispose;
}
