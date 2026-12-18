// Versions sub-view shared by the Dapr and Diagrid tabs: one row per package, with a row-local axis
// of its versions (equal spacing, unpinned first) and a marker for the newest version published on
// the registry. A dot is one repo at one version: filled when it is on the latest (or above it), a
// ring when it is behind, and a dashed ring when the version cannot be compared at all.
import { versionSpread } from "../insights.js";
import { compareVersions } from "../data.js";
import { DAPR_FAMILIES, ecosystemColour } from "../palette.js";
import { format, parse } from "../state.js";
import { countLabel } from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";
import { dotKey, findMatches, onFind, reportMatches, versionsExport, versionsLit } from "../find.js";
import { exportBar } from "./export-bar.js";

const famRank = (f) => { const i = DAPR_FAMILIES.indexOf(f); return i < 0 ? DAPR_FAMILIES.length : i; };

const STATE_WORD = { behind: "behind", current: "up to date", uncomparable: "not compared" };

// With no latest to compare against the label states the version and nothing more, because there
// is no claim the row can back up.
function dotLabel(label, dot, hasLatest) {
  const at = dot.version ?? (dot.spec ? `unpinned (${dot.spec})` : "unpinned");
  const state = hasLatest ? ` (${STATE_WORD[dot.state] ?? "not compared"})` : "";
  return `${dot.repo}: ${label.text} ${at}${state}`;
}

// "10 Nov 2026" from an ISO timestamp; the raw value when it will not parse.
function publishedOn(iso) {
  const when = iso ? new Date(iso) : null;
  if (!when || Number.isNaN(when.getTime())) return null;
  return when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// "4 of 12 repos behind · latest 1.19.1, published 10 Nov 2026 · 2 not compared", or null when
// there is no published version to compare against and the row says nothing it cannot back up.
// "all N repos current" is only ever said when every repo was actually compared: a row of unpinned
// ranges is not current, it is unknown.
export function rowSummary(row) {
  if (!row.latest) return null;
  const on = publishedOn(row.latest.publishedAt);
  const repos = `${row.repoCount} ${row.repoCount === 1 ? "repo" : "repos"}`;
  const head = row.behindRepos === 0 && row.uncomparable === 0
    ? `all ${repos} current`
    : `${row.behindRepos} of ${repos} behind`;
  const parts = [head, `latest ${row.latest.version}${on ? `, published ${on}` : ""}`];
  if (row.uncomparable) parts.push(`${row.uncomparable} not compared`);
  return parts.join(" \u00b7 ");
}

/** True when a used version is the same release as the row's latest, however it is spelled. */
const isLatestVersion = (version, latest) =>
  latest != null && version != null && compareVersions(version, latest.version) === 0;

// The row's used versions plus the latest one, kept in version order so that everything left of the
// marker is behind it. The latest usually lands last; a repo sitting above it pushes a column right.
// Matching is by version, not by spelling: deps.dev reports Go releases as v1.16.0 where a repo may
// pin 1.16.0, and two columns for one release would draw a current repo as if it were behind.
export function axisVersions(row) {
  const versions = [...row.versions];
  if (!row.latest || versions.some((v) => isLatestVersion(v, row.latest))) return versions;
  const at = versions.findIndex((v) => v != null && compareVersions(v, row.latest.version) > 0);
  versions.splice(at < 0 ? versions.length : at, 0, row.latest.version);
  return versions;
}

/** The rows the view draws: all of them, or only those with a repo behind. */
export function visibleRows(rows, { behind }) {
  return behind ? rows.filter((r) => r.behindRepos > 0) : rows;
}

const DOT_CLASS = { behind: " older", uncomparable: " unknown", current: "" };

// How one dot is drawn. With a latest to compare against, the dot's own state decides. Without one
// — an older data file, or a package no registry could answer for — the row falls back to what it
// drew before this feature existed: filled on the row's own newest version, a ring below it. A
// lookup failure must cost the reader the latest marker, not the whole row's meaning.
export function dotClass(row, dot) {
  if (row.latest) return DOT_CLASS[dot.state] ?? " unknown";
  const newest = [...row.versions].reverse().find((v) => v != null) ?? null;
  return newest != null && dot.version !== newest ? " older" : "";
}

// `drawn` collects { row, el, dots: [{ key, el }] } so find can dim them without a redraw.
function rowView(row, state, label, drawn) {
  const dotEls = [];
  const isLatest = (version) => isLatestVersion(version, row.latest);
  const columns = axisVersions(row).map((version) => {
    const dots = row.dots.filter((d) => d.version === version);
    const marks = dots.length
      ? h("span", { class: "vs-dots" }, dots.map((d) => {
        const el = h("a", {
          class: `vs-dot${dotClass(row, d)}`,
          href: format({ view: "repo", repo: d.repo, eco: state.eco }),
          title: dotLabel(label, d, row.latest != null), "aria-label": dotLabel(label, d, row.latest != null),
        });
        dotEls.push({ key: dotKey(row.id, d.repo, d.version), el });
        return el;
      }))
      // The latest version with nobody on it: a marker, not a dot, so it is never read as a repo.
      : h("span", { class: "vs-slot", title: "No repo is on this version", "aria-hidden": "true" });
    return h("li", { class: `vs-col${isLatest(version) ? " vs-latest" : ""}` }, marks,
      h("span", { class: "vs-version" }, version ?? "unpinned"),
      isLatest(version) ? h("span", { class: "vs-tag" }, "latest") : null);
  });
  const repos = row.repoCount;
  const summary = rowSummary(row);
  const axis = h("ol", { class: "vs-axis", style: `--vs-n:${columns.length}`, "aria-label": `Versions of ${label.text}` }, columns);
  // When the axis is wider than the screen it scrolls on its own, starting at the newest version.
  requestAnimationFrame(() => { axis.scrollLeft = axis.scrollWidth; });
  // The dot colour is the package's language; filled against hollow still means newest against older.
  const el = h("div", { class: "vs-row", style: `--vs-colour:${ecosystemColour(row.ecosystem)}` },
    h("div", { class: "vs-name" },
      h("a", { href: format({ view: "package", pkg: row.id, eco: state.eco }), title: label.title }, label.text),
      h("span", { class: "muted" }, ` ${countLabel(repos)}`),
      summary ? h("span", { class: `vs-summary${row.behindRepos ? " behind" : ""}` }, summary) : null),
    axis);
  drawn.push({ row, el, dots: dotEls });
  return el;
}

// The two controls the Versions sub-view adds to its tab's subbar. `hashFor(live, changes)` is the
// tab's own hash builder, so each tab keeps its sub-view and filters.
export function versionsChecks(state, hashFor) {
  const check = (key, text) => h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: Boolean(state[key]),
      onchange: (e) => { location.hash = hashFor(parse(location.hash), { [key]: e.target.checked }); },
    }), text);
  return [check("rc", "Include release candidates"), check("behind", "Only packages with a newer version")];
}

// body gets the legend and the rows. category is "dapr" or "diagrid"; Dapr rows sit under family headings.
export function versionsView(state, index, body, { category }) {
  const all = versionSpread(index, { category, ecosystems: state.eco, indirect: state.indirect, rc: state.rc });
  // "Only packages with a newer version" hides whole rows; the dots inside a kept row are untouched,
  // so a row still shows which of its repos are already current.
  const rows = visibleRows(all, { behind: state.behind });
  const label = category === "dapr" ? "Dapr" : "Diagrid";
  if (!rows.length) {
    body.append(h("p", { class: "muted" }, state.behind && all.length
      ? `No ${label} package has a repo behind its latest published version in the selected ecosystems.`
      : `No repo uses a ${label} package in the selected ecosystems.`));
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
    h("p", { class: "muted" }, "Each row is a package, including one used by a single repo. A dot is a repo at "
      + "one version, versions are spaced evenly within the row, and unpinned uses come first. The marked column "
      + "is the newest version published on the registry. A package a repo publishes itself is left out of that "
      + "repo's row. Select a dot to open the repo."),
    h("div", { class: `legend vs-${category}`, role: "group", "aria-label": "Dot key" },
      h("span", {}, h("span", { class: "vs-dot", "aria-hidden": "true" }), "On the latest published version"),
      h("span", {}, h("span", { class: "vs-dot older", "aria-hidden": "true" }), "Behind it"),
      h("span", {}, h("span", { class: "vs-dot unknown", "aria-hidden": "true" }), "Not compared: unpinned, unknown, a snapshot or a commit"),
      h("span", { class: "muted" }, "A dot takes the colour of the package's language.")),
    h("div", { class: `vs vs-${category}` }, order.map((key) => h("section", {},
      key ? h("h3", { class: "vs-family" }, key) : null,
      groups.get(key).map((row) => rowView(row, state, pkgLabel(index.packages.get(row.id)), drawn))))));

  // Find: matched packages light their rows, matched repos light their dots and those rows; the rest fade.
  const applyFind = (text) => {
    findText = String(text ?? "").trim();
    lit = versionsLit(ordered, findMatches(index, text, { ecosystems: state.eco }));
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
