// Dapr tab: four views of how repos use Dapr packages, grouped by package family.
//   Families    chord of families that share repos; select a family to see its packages
//   Repo groups chord between repo groups (org and language) and families
//   Circle      repos on one half, packages on the other, a bundled line per use
//   Table       the repo x package heatmap
// The sub-view and the drilled-down family are URL keys (sub, family); "indirect" adds transitive uses.
import { loadD3 } from "../d3.js";
import { familyChord, packageChord, groupChord, circleData } from "../insights.js";
import { DAPR_FAMILIES, slotFor, colourVar } from "../palette.js";
import { format } from "../state.js";
import { countLabel } from "../ui.js";
import { drawHeatmap } from "./heatmap.js";
import { h } from "../dom.js";

const SUBS = [["families", "Families"], ["groups", "Repo groups"], ["circle", "Circle"], ["table", "Table"]];
const REPO_LIST_LIMIT = 40;
const familyColour = (name) => colourVar(slotFor(name, DAPR_FAMILIES));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const ellipsize = (text, max) => (text.length <= max ? text : max < 2 ? "" : `${text.slice(0, max - 1)}…`);
const hashFor = (state, changes) => format({ ...state, ...changes });

// Runs draw(d3) once D3 has loaded and again whenever the box changes width.
// Returns a dispose function.
function withD3(box, what, draw) {
  let disposed = false;
  let observer = null;
  loadD3().then((d3) => {
    if (disposed) return;
    draw(d3);
    if (typeof ResizeObserver === "function") {
      let last = box.clientWidth;
      observer = new ResizeObserver(() => { if (box.clientWidth !== last) { last = box.clientWidth; draw(d3); } });
      observer.observe(box);
    }
  }).catch((err) => {
    if (!disposed) box.append(h("p", { class: "notice" }, `Could not load D3 for the ${what}: ${err.message}`));
  });
  return () => { disposed = true; observer?.disconnect(); };
}

// Repo names for the status line of the hovered chord arc, cut off after a limit.
function repoNames(repos) {
  const shown = repos.slice(0, REPO_LIST_LIMIT).join(", ");
  return repos.length > REPO_LIST_LIMIT ? `${shown} and ${repos.length - REPO_LIST_LIMIT} more` : shown;
}

// Chord diagram with a label per arc. spec: { matrix, labels: [{name, count, title}], arcFill(i),
// ribbonFill(chord), sortGroups, centreOn, enter(i), leave(), select(i), canSelect(i), aria }.
// centreOn: number of leading arcs to centre on the top of the circle.
function drawChord(d3, figure, spec) {
  d3.select(figure).selectAll("svg").remove();
  const width = clamp(figure.clientWidth || 640, 280, 760);
  const margin = Math.round(width * 0.24);
  const outer = width / 2 - margin;
  const inner = outer - 14;
  const layout = d3.chord().padAngle(0.04).sortSubgroups(d3.descending);
  layout.sortGroups("sortGroups" in spec ? spec.sortGroups : d3.descending);
  const chords = layout(spec.matrix);
  if (spec.centreOn) {
    const lead = chords.groups.filter((g) => g.index < spec.centreOn);
    const shift = -(lead[0].startAngle + lead[lead.length - 1].endAngle) / 2;
    for (const g of chords.groups) { g.startAngle += shift; g.endAngle += shift; }
    for (const c of chords) {
      for (const end of [c.source, c.target]) { end.startAngle += shift; end.endAngle += shift; }
    }
  }
  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [-width / 2, -width / 2, width, width]).attr("class", "chord-svg")
    .attr("role", "group").attr("aria-label", spec.aria);
  const ribbons = svg.append("g").selectAll("path").data(chords).join("path")
    .attr("class", "chord-ribbon").attr("d", d3.ribbon().radius(inner - 1))
    .style("fill", spec.ribbonFill);
  const groups = svg.append("g").selectAll("g").data(chords.groups).join("g");
  const arcs = groups.append("path").attr("class", "chord-arc")
    .attr("d", d3.arc().innerRadius(inner).outerRadius(outer))
    .style("fill", (g) => spec.arcFill(g.index))
    .classed("clickable", (g) => spec.canSelect(g.index))
    .attr("tabindex", (g) => (spec.canSelect(g.index) ? 0 : null))
    .attr("role", (g) => (spec.canSelect(g.index) ? "button" : null))
    .attr("aria-label", (g) => spec.labels[g.index].title);
  arcs.append("title").text((g) => spec.labels[g.index].title);

  // Narrow charts have no room beside the arcs for the count: it stays in the tooltip and the status line.
  const withCount = width >= 520;
  const maxChars = Math.max(6, Math.floor((margin - 12) / 6.2));
  groups.append("text").attr("class", "chord-label").attr("dy", "0.35em")
    .attr("transform", (g) => {
      const mid = (g.startAngle + g.endAngle) / 2;
      return `rotate(${(mid * 180) / Math.PI - 90}) translate(${outer + 6})${mid > Math.PI ? " rotate(180)" : ""}`;
    })
    .attr("text-anchor", (g) => ((g.startAngle + g.endAngle) / 2 > Math.PI ? "end" : "start"))
    .each(function eachLabel(g) {
      const l = spec.labels[g.index];
      const text = d3.select(this);
      text.append("tspan").text(ellipsize(l.name, maxChars));
      if (withCount) text.append("tspan").attr("class", "muted").text(` ${l.count}`);
    });

  const clear = () => { ribbons.classed("dim", false); spec.leave(); };
  arcs.on("mouseenter focus", (event, g) => {
    ribbons.classed("dim", (c) => c.source.index !== g.index && c.target.index !== g.index);
    spec.enter(g.index);
  })
    .on("mouseleave blur", clear)
    .on("click", (event, g) => { if (spec.canSelect(g.index)) spec.select(g.index); })
    .on("keydown", (event, g) => {
      if ((event.key === "Enter" || event.key === " ") && spec.canSelect(g.index)) { event.preventDefault(); spec.select(g.index); }
    });
}

// A figure for a diagram, with a hint under it, and a status line for the hovered item.
function diagramBox(hint) {
  const figure = h("figure", { class: "chord" }, h("figcaption", { class: "muted" }, hint));
  const status = h("p", { class: "chord-status", "aria-live": "polite" });
  return { figure, status };
}

const emptyState = (msg) => h("p", { class: "muted" }, msg);

// ---- Families ----

const arcLabels = (names, counts) => names.map((name, i) => ({
  name, count: countLabel(counts[i]), title: `${name}: ${countLabel(counts[i])}`,
}));

function familiesView(state, index, body, opts) {
  const chord = familyChord(index, opts);
  const box = diagramBox("Select a family to see its packages. Hover to see the repos.");
  body.append(h("p", { class: "muted" },
    "A ribbon joins two Dapr package families when repos use both. An arc is sized by the repos that use the family."),
  box.figure, box.status);
  const spec = {
    matrix: chord.matrix,
    labels: arcLabels(chord.names, chord.repoCounts),
    arcFill: (i) => familyColour(chord.names[i]),
    ribbonFill: (c) => familyColour(chord.names[c.source.index]),
    canSelect: () => true,
    enter: (i) => { box.status.textContent = `${chord.names[i]}: ${repoNames(chord.repos[i])}`; },
    leave: () => { box.status.textContent = ""; },
    select: (i) => { location.hash = hashFor(state, { family: chord.names[i] }); },
    aria: "Dapr package families that are used together",
  };
  return withD3(box.figure, "family chart", (d3) => drawChord(d3, box.figure, spec));
}

function packagesView(state, index, body, opts) {
  const family = state.family;
  const chord = packageChord(index, family, opts);
  body.append(h("p", {}, h("a", { href: hashFor(state, { family: null }) }, "Back to all families")),
    h("h3", {}, `${family} packages`));
  if (!chord.names.length) {
    body.append(emptyState(`No ${family} package is used under the current filter.`));
    return () => {};
  }
  const box = diagramBox("Select a package to open it. Hover to see the repos.");
  body.append(h("p", { class: "muted" },
    "A ribbon joins two packages when repos use both. Packages used by few repos are grouped as Other."),
  box.figure, box.status);
  const fill = (i) => (chord.ids[i] == null ? "var(--other)" : familyColour(family));
  const spec = {
    matrix: chord.matrix,
    labels: arcLabels(chord.names, chord.repoCounts),
    arcFill: fill,
    ribbonFill: (c) => fill(c.source.index),
    canSelect: (i) => chord.ids[i] != null,
    enter: (i) => { box.status.textContent = `${chord.names[i]}: ${repoNames(chord.repos[i])}`; },
    leave: () => { box.status.textContent = ""; },
    select: (i) => { location.hash = format({ view: "package", pkg: chord.ids[i], eco: state.eco }); },
    aria: `Packages in ${family} that are used together`,
  };
  return withD3(box.figure, "package chart", (d3) => drawChord(d3, box.figure, spec));
}

// ---- Repo groups ----

function groupsView(state, index, body, opts) {
  const data = groupChord(index, opts);
  const G = data.groups.length;
  const size = G + data.families.length;
  // Square matrix, groups first and then families; only group-family cells are filled.
  const matrix = Array.from({ length: size }, () => new Array(size).fill(0));
  const gi = new Map(data.groups.map((g, i) => [g.name, i]));
  const fi = new Map(data.families.map((f, i) => [f, G + i]));
  const familyTotal = new Map(data.families.map((f) => [f, 0]));
  for (const l of data.links) {
    matrix[gi.get(l.group)][fi.get(l.family)] = l.value;
    matrix[fi.get(l.family)][gi.get(l.group)] = l.value;
    familyTotal.set(l.family, familyTotal.get(l.family) + l.value);
  }
  const labels = [
    ...arcLabels(data.groups.map((g) => g.name), data.groups.map((g) => g.repos.length)),
    ...arcLabels(data.families, data.families.map((f) => familyTotal.get(f))),
  ];
  const box = diagramBox("Repo groups are on the top, families on the bottom. Select a group to list its repos, a family to see its packages.");
  const list = h("div", { "aria-live": "polite" });
  body.append(h("p", { class: "muted" },
    "A ribbon joins a repo group to a family, sized by the repos in the group that use the family."),
  box.figure, box.status, list);
  const spec = {
    matrix, labels, sortGroups: null, centreOn: G,
    arcFill: (i) => (i < G ? "var(--muted)" : familyColour(data.families[i - G])),
    ribbonFill: (c) => familyColour(data.families[Math.max(c.source.index, c.target.index) - G]),
    canSelect: () => true,
    enter: (i) => { box.status.textContent = labels[i].title; },
    leave: () => { box.status.textContent = ""; },
    select: (i) => {
      if (i >= G) { location.hash = format({ ...state, sub: null, family: data.families[i - G] }); return; }
      const g = data.groups[i];
      list.replaceChildren(h("h3", {}, `${g.name}: ${countLabel(g.repos.length)}`),
        h("ul", { class: "pkg-list" }, g.repos.map((r) => h("li", {},
          h("a", { href: format({ view: "repo", repo: r, eco: state.eco }) }, r)))));
    },
    aria: "Repo groups and the Dapr package families they use",
  };
  return withD3(box.figure, "group chart", (d3) => drawChord(d3, box.figure, spec));
}

// ---- Circle ----

function drawCircle(d3, figure, data, state, status) {
  d3.select(figure).selectAll("svg").remove();
  const width = clamp(figure.clientWidth || 640, 280, 900);
  const n = data.repos.length + data.packages.length;
  // Labels only when each leaf gets enough arc length to be readable.
  const roomy = (2 * Math.PI * (width / 2 - width * 0.22)) / n >= 9;
  const margin = roomy ? Math.round(width * 0.22) : 10;
  const radius = width / 2 - margin;
  const font = roomy ? Math.min(11, ((2 * Math.PI * radius) / n) * 0.9) : 0;

  const byOrg = d3.group(data.repos, (r) => r.org);
  const byFamily = d3.group(data.packages, (p) => p.family ?? "Other");
  const tree = {
    name: "root",
    children: [
      { name: "Repos", children: [...byOrg].map(([name, rs]) => ({ name, children: rs.map((r) => ({ kind: "repo", id: r.id, name: r.id })) })) },
      { name: "Packages", children: [...byFamily].map(([name, ps]) => ({ name, children: ps.map((p) => ({ kind: "pkg", id: p.id, name: p.name, family: p.family })) })) },
    ],
  };
  const root = d3.hierarchy(tree);
  d3.cluster().size([2 * Math.PI, radius]).separation((a, b) => (a.parent === b.parent ? 1 : 2))(root);
  const leaves = root.leaves();
  const leafById = new Map(leaves.map((l) => [l.data.id, l]));
  const pairs = data.lines.map(([r, p]) => ({ s: leafById.get(r), t: leafById.get(p) })).filter((d) => d.s && d.t);
  const line = d3.lineRadial().curve(d3.curveBundle.beta(0.85)).radius((d) => d.y).angle((d) => d.x);
  const colourOf = (leaf) => (leaf.data.kind === "pkg" ? familyColour(leaf.data.family) : "var(--muted)");

  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [-width / 2, -width / 2, width, width]).attr("class", "circle-svg")
    .attr("role", "group").attr("aria-label", "Repos and the Dapr packages they use");
  const lines = svg.append("g").selectAll("path").data(pairs).join("path")
    .attr("class", "cl-line").attr("d", (d) => line(d.s.path(d.t))).style("stroke", (d) => colourOf(d.t));
  const marks = svg.append("g").selectAll("g").data(leaves).join("g").attr("class", "cl-leaf")
    .attr("transform", (d) => `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y})`)
    .attr("tabindex", 0).attr("role", "link")
    .attr("aria-label", (d) => (d.data.kind === "repo" ? `Repo ${d.data.name}` : `Package ${d.data.name}`));
  marks.append("circle").attr("r", 3).style("fill", colourOf);
  marks.append("title").text((d) => d.data.name);
  if (roomy) {
    marks.append("text").attr("class", "chord-label").attr("font-size", font).attr("dy", "0.32em")
      .attr("x", (d) => (d.x > Math.PI ? -7 : 7))
      .attr("text-anchor", (d) => (d.x > Math.PI ? "end" : "start"))
      .attr("transform", (d) => (d.x > Math.PI ? "rotate(180)" : null))
      .text((d) => ellipsize(d.data.name, Math.floor((margin - 10) / (font * 0.58))));
  }

  const connected = (leaf) => {
    const set = new Set([leaf]);
    for (const p of pairs) { if (p.s === leaf) set.add(p.t); else if (p.t === leaf) set.add(p.s); }
    return set;
  };
  const enter = (event, d) => {
    const near = connected(d);
    svg.classed("is-hovering", true);
    lines.classed("hot", (p) => p.s === d || p.t === d);
    marks.classed("hot", (m) => near.has(m));
    status.textContent = `${d.data.name}: ${near.size - 1} ${d.data.kind === "repo" ? "packages" : "repos"}`;
  };
  const leave = () => {
    svg.classed("is-hovering", false);
    lines.classed("hot", false);
    marks.classed("hot", false);
    status.textContent = "";
  };
  const open = (d) => {
    location.hash = d.data.kind === "repo"
      ? format({ view: "repo", repo: d.data.id, eco: state.eco })
      : format({ view: "package", pkg: d.data.id, eco: state.eco });
  };
  marks.on("mouseenter focus", enter).on("mouseleave blur", leave).on("click", (event, d) => open(d))
    .on("keydown", (event, d) => { if (event.key === "Enter") open(d); });
}

// Family colour key under the circle: the line and package colours encode family, and
// leaf labels are hidden when the circle is dense, so the key shows at every width.
function circleLegend(data) {
  const present = new Set(data.packages.map((p) => p.family ?? "Other"));
  const known = DAPR_FAMILIES.filter((f) => present.has(f));
  const rest = [...present].filter((f) => !DAPR_FAMILIES.includes(f)).sort();
  return h("div", { class: "legend", "aria-label": "Package family colours" },
    [...known, ...rest].map((f) => h("span", {},
      h("span", { class: "swatch-fill", style: `background:${familyColour(f)}`, "aria-hidden": "true" }), f)));
}

function circleView(state, index, body, opts) {
  const data = circleData(index, opts);
  const box = diagramBox("Hover a repo or package to highlight its lines. Select one to open it.");
  body.append(h("p", { class: "muted" },
    "Repos on one half, grouped by org, and packages on the other, grouped by family. A line joins a repo to a package it uses."),
  box.figure, box.status, circleLegend(data));
  return withD3(box.figure, "circle", (d3) => drawCircle(d3, box.figure, data, state, box.status));
}

// ---- Table ----

function tableView(state, index, body) {
  const catLabel = (cat, text) => h("span", {}, h("span", { class: `cat cat-${cat}`, "aria-hidden": "true" }), text);
  const heat = h("div", {});
  body.append(
    h("p", { class: "muted" },
      "Columns: Diagrid and Dapr packages used by two or more repos. Rows: repos that use at least one of them. "
      + "Select a repo or a package name to open it."),
    h("div", { class: "legend" },
      h("span", {}, h("span", { class: "swatch direct" }), "direct dependency"),
      h("span", {}, h("span", { class: "swatch indirect" }), "indirect dependency (lighter, italic, dashed border)"),
      h("span", {}, h("code", {}, "?"), " version not resolved"),
      catLabel("diagrid", "Diagrid"), catLabel("dapr", "Dapr")),
    heat);
  return drawHeatmap(heat, state, index, { directOnly: !state.indirect });
}

export function render(view, state, index, root) {
  const sub = SUBS.some(([key]) => key === state.sub) ? state.sub : "families";
  const opts = { ecosystems: state.eco, indirect: state.indirect };

  const subNav = h("nav", { class: "subnav", "aria-label": "Dapr views" },
    SUBS.map(([key, label]) => h("a", {
      href: hashFor(state, { view: "dapr", sub: key === "families" ? null : key, family: null }),
      "aria-current": key === sub ? "page" : null,
    }, label)));
  const indirect = h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: state.indirect,
      onchange: (e) => { location.hash = hashFor(state, { indirect: e.target.checked }); },
    }), "Include indirect uses");
  const body = h("div", {});
  root.append(h("h2", {}, "Dapr"), h("div", { class: "subbar" }, subNav, indirect), body);

  if (sub === "table") return tableView(state, index, body);

  // The chord and circle views need package families, which older data files do not have.
  if (!familyChord(index, opts).names.length) {
    const unfamilied = [...index.packages.values()].some((p) => p.category === "dapr" && !p.family);
    body.append(emptyState(unfamilied
      ? "Re-run the collector to get package families."
      : "No Dapr packages in the selected ecosystems."));
    return undefined;
  }
  if (sub === "groups") return groupsView(state, index, body, opts);
  if (sub === "circle") return circleView(state, index, body, opts);
  return state.family ? packagesView(state, index, body, opts) : familiesView(state, index, body, opts);
}
