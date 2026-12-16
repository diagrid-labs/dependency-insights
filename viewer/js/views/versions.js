// Versions sub-view shared by the Dapr and Diagrid tabs: one row per package used by two or more
// repos, with a row-local axis of its versions (equal spacing, unpinned first). A dot is one repo at
// one version. Dots on the row's newest version are filled and the rest are rings, so laggards stand out.
import { versionSpread } from "../insights.js";
import { DAPR_FAMILIES, ecosystemColour } from "../palette.js";
import { format } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";
import { dotKey, findMatches, onFind, reportMatches, versionsExport, versionsLit } from "../find.js";
import { exportBar } from "./export-bar.js";

const famRank = (f) => { const i = DAPR_FAMILIES.indexOf(f); return i < 0 ? DAPR_FAMILIES.length : i; };

function dotLabel(label, dot) {
  const at = dot.version ?? (dot.spec ? `unpinned (${dot.spec})` : "unpinned");
  return `${dot.repo}: ${label.text} ${at}`;
}

// `drawn` collects { row, el, dots: [{ key, el }] } so find can dim them without a redraw.
function rowView(row, state, newest, label, drawn) {
  const dotEls = [];
  const columns = row.versions.map((version) => {
    const dots = row.dots.filter((d) => d.version === version);
    const older = newest != null && version !== newest;
    return h("li", { class: "vs-col" },
      h("span", { class: "vs-dots" }, dots.map((d) => {
        const el = h("a", {
          class: `vs-dot${older ? " older" : ""}`,
          href: format({ view: "repo", repo: d.repo, eco: state.eco }),
          title: dotLabel(label, d), "aria-label": dotLabel(label, d),
        });
        dotEls.push({ key: dotKey(row.id, d.repo, d.version), el });
        return el;
      })),
      h("span", { class: "vs-version" }, version ?? "unpinned"));
  });
  const repos = new Set(row.dots.map((d) => d.repo)).size;
  const axis = h("ol", { class: "vs-axis", style: `--vs-n:${row.versions.length}`, "aria-label": `Versions of ${label.text}` }, columns);
  // When the axis is wider than the screen it scrolls on its own, starting at the newest version.
  requestAnimationFrame(() => { axis.scrollLeft = axis.scrollWidth; });
  // The dot colour is the package's language; filled against hollow still means newest against older.
  const el = h("div", { class: "vs-row", style: `--vs-colour:${ecosystemColour(row.ecosystem)}` },
    h("div", { class: "vs-name" },
      h("a", { href: format({ view: "package", pkg: row.id, eco: state.eco }), title: label.title }, label.text),
      h("span", { class: "muted" }, ` ${countLabel(repos)}`)),
    axis);
  drawn.push({ row, el, dots: dotEls });
  return el;
}

// body gets the legend and the rows. category is "dapr" or "diagrid"; Dapr rows sit under family headings.
export function versionsView(state, index, body, { category }) {
  const rows = versionSpread(index, { category, ecosystems: state.eco, indirect: state.indirect });
  if (!rows.length) {
    body.append(h("p", { class: "muted" }, "No package is used by two or more repos in the selected ecosystems."));
    return undefined;
  }
  const groups = new Map();
  for (const row of rows) {
    const key = category === "dapr" ? (row.family ?? "Other") : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const order = [...groups.keys()].sort((a, b) =>
    (a === "Other") - (b === "Other") || famRank(a) - famRank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const newestOf = (row) => [...row.versions].reverse().find((v) => v != null) ?? null;

  const drawn = [];
  // The rows in the order the table draws them, which is what the export follows.
  const ordered = order.flatMap((key) => groups.get(key));
  const nameOf = (row) => pkgLabel(index.packages.get(row.id)).text;
  let lit = null;
  let findText = "";
  const bar = exportBar({
    get: () => versionsExport(ordered, lit, { findText, fileName: `${category}-versions`, nameOf }),
  });
  body.append(
    h("div", { class: "vs-export" }, bar.el),
    h("p", { class: "muted" }, "Each row is a package used by two or more repos. A dot is a repo at one version, "
      + "versions are spaced evenly within the row, and unpinned uses come first. Select a dot to open the repo."),
    h("div", { class: `legend vs-${category}`, role: "group", "aria-label": "Dot key" },
      h("span", {}, h("span", { class: "vs-dot", "aria-hidden": "true" }), "Newest version in the row"),
      h("span", {}, h("span", { class: "vs-dot older", "aria-hidden": "true" }), "Older version"),
      h("span", { class: "muted" }, "A dot takes the colour of the package's language.")),
    h("div", { class: `vs vs-${category}` }, order.map((key) => h("section", {},
      key ? h("h3", { class: "vs-family" }, key) : null,
      groups.get(key).map((row) => rowView(row, state, newestOf(row), pkgLabel(index.packages.get(row.id)), drawn))))));

  // Find: matched packages light their rows, matched repos light their dots and those rows; the rest fade.
  const applyFind = (text) => {
    findText = String(text ?? "").trim();
    lit = versionsLit(rows, findMatches(index, text, { ecosystems: state.eco }));
    reportMatches(lit ? lit.count : null);
    const on = lit != null && lit.rows.size > 0;
    for (const { row, el, dots } of drawn) {
      const rowLit = on && lit.rows.has(row.id);
      el.classList.toggle("dim", on && !rowLit);
      for (const d of dots) d.el.classList.toggle("dim", rowLit && !lit.dots.has(d.key));
    }
    bar.refresh();
  };
  applyFind(state.find);
  return onFind(applyFind);
}
