// Dapr tab. Sub-views:
//   Chain     repos -> Dapr packages -> the Dapr packages those depend on, filterable by family
//   Clusters  repos and packages as a graph, each family's packages on a circle (CiSE)
//   Versions  how far apart the repos are on each package's versions
//   Circle    repos on one half, packages on the other, a bundled line per use
// The sub-view is a URL key (sub); "indirect" adds transitive uses. Unknown sub values show the chain.
import { loadD3 } from "../d3.js";
import { circleData, chainFlow, connectionSpan, filterByConnections } from "../insights.js";
import { ecoAllowed } from "../data.js";
import { DAPR_FAMILIES, ECOSYSTEM_ORDER, ecosystemColour, sharedEcosystemColour } from "../palette.js";
import { format, parse, liveLink } from "../state.js";
import { connEmptyMessage, countLabel, parseConn, formatConn } from "../ui.js";
import { chainView } from "./chain.js";
import { versionsView, versionsChecks } from "./versions.js";
import { h } from "../dom.js";
import { clamp, ellipsize, fitLabels, pkgLabel, ECOSYSTEM_NAMES } from "../labels.js";
import { closedNeighbourhood, drawnFindSet, findMatches, onFind, reportMatches } from "../find.js";
import { clickTracker, onEscape } from "../select.js";
import { withChart } from "./with-chart.js";
import { networkView, swatchLegend } from "./network.js";

const SUBS = [["chain", "Chain"], ["clusters", "Clusters"], ["circle", "Circle"], ["versions", "Versions"]];
// Colour encodes the ecosystem, not the family: Dapr Java and Dapr Spring are both maven, so they
// share a colour, as do Dapr Python and Dapr Agents.
const ecoName = (eco) => ECOSYSTEM_NAMES[eco] ?? eco;
const hashFor = (state, changes) => format({ ...state, ...changes });

// Runs draw(d3) once D3 has loaded and again whenever the box changes width.
// Returns a dispose function.
const withD3 = (box, what, draw) => withChart(box, "D3", what, loadD3, draw);

// A figure for a diagram, with a hint under it, and a status line for the hovered item.
function diagramBox(hint) {
  const figure = h("figure", { class: "chord" }, h("figcaption", { class: "muted" }, hint));
  const status = h("p", { class: "chord-status", "aria-live": "polite" });
  return { figure, status };
}

const emptyState = (msg) => h("p", { class: "muted" }, msg);

// ---- Circle ----

// Returns apply(): re-lights the circle (hover, then selection, then find) and re-words the status line.
function drawCircle(d3, figure, data, state, status, { getFind, getSelected, select }) {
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
      { name: "Packages", children: [...byFamily].map(([name, ps]) => ({ name, children: ps.map((p) => ({ kind: "pkg", id: p.id, name: p.name, family: p.family, ecosystem: p.ecosystem, ...pkgLabel(p) })) })) },
    ],
  };
  const root = d3.hierarchy(tree);
  d3.cluster().size([2 * Math.PI, radius]).separation((a, b) => (a.parent === b.parent ? 1 : 2))(root);
  const leaves = root.leaves();
  const leafById = new Map(leaves.map((l) => [l.data.id, l]));
  const pairs = data.lines.map(([r, p]) => ({ s: leafById.get(r), t: leafById.get(p) })).filter((d) => d.s && d.t);
  const line = d3.lineRadial().curve(d3.curveBundle.beta(0.85)).radius((d) => d.y).angle((d) => d.x);
  const colourOf = (leaf) => (leaf.data.kind === "pkg" ? ecosystemColour(leaf.data.ecosystem) : "var(--muted)");

  const svg = d3.select(figure).insert("svg", "figcaption")
    .attr("viewBox", [-width / 2, -width / 2, width, width]).attr("class", "circle-svg")
    .attr("role", "group").attr("aria-label", "Repos and the Dapr packages they use");
  const lines = svg.append("g").selectAll("path").data(pairs).join("path")
    .attr("class", "cl-line").attr("d", (d) => line(d.s.path(d.t))).style("stroke", (d) => colourOf(d.t));
  const marks = svg.append("g").selectAll("g").data(leaves).join("g").attr("class", "cl-leaf")
    .attr("transform", (d) => `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y})`)
    .attr("tabindex", 0).attr("role", "link")
    .attr("aria-label", (d) => (d.data.kind === "repo" ? `Repo ${d.data.name}` : `Package ${d.data.text}`));
  marks.append("circle").attr("r", 3).style("fill", colourOf);
  marks.append("title").text((d) => (d.data.kind === "pkg" ? d.data.title : d.data.name));
  if (roomy) {
    marks.append("text").attr("class", "chord-label").attr("font-size", font).attr("dy", "0.32em")
      .attr("x", (d) => (d.x > Math.PI ? -7 : 7))
      .attr("text-anchor", (d) => (d.x > Math.PI ? "end" : "start"))
      .attr("transform", (d) => (d.x > Math.PI ? "rotate(180)" : null))
      .text((d) => {
        const max = Math.floor((margin - 10) / (font * 0.58));
        return d.data.kind === "pkg" ? fitLabels([d.data], max)[0] : ellipsize(d.data.name, max);
      });
  }

  // One light for hover, selection and find: the leaves in `ids`, the lines at them and the leaves those join; the rest fades.
  const joins = pairs.map((p) => ({ from: p.s.data.id, to: p.t.data.id }));
  const light = (ids) => {
    const on = ids && ids.size > 0;
    const near = on ? closedNeighbourhood(ids, joins) : null;
    svg.classed("is-hovering", on);
    lines.classed("hot", (p) => on && (ids.has(p.s.data.id) || ids.has(p.t.data.id)));
    marks.classed("hot", (m) => on && near.has(m.data.id));
    marks.classed("selected", (m) => m.data.id === getSelected());
    return near;
  };
  const nameOf = (d) => d.data.text ?? d.data.name;
  const linkCount = (near) => countLabel(near.size - 1, "link", "links");
  let hoveredLeaf = null;
  // At rest the status line names the selection; the hover line replaces it while the pointer is on a leaf.
  const rest = () => {
    const d = leafById.get(getSelected());
    const near = light(d ? new Set([d.data.id]) : getFind());
    status.textContent = d ? `Selected: ${nameOf(d)} (${linkCount(near)}). Double-click to open.` : "";
  };
  const enter = (event, d) => {
    hoveredLeaf = d;
    const near = light(new Set([d.data.id]));
    status.textContent = `${nameOf(d)}: ${d.data.kind === "repo" ? countLabel(near.size - 1, "package", "packages") : countLabel(near.size - 1)}`;
  };
  const leave = () => { hoveredLeaf = null; rest(); };
  const open = (d) => {
    location.hash = d.data.kind === "repo"
      ? format({ view: "repo", repo: d.data.id, eco: state.eco })
      : format({ view: "package", pkg: d.data.id, eco: state.eco });
  };
  const clicks = clickTracker();
  marks.on("mouseenter focus", enter).on("mouseleave blur", leave)
    .on("click", (event, d) => {
      event.stopPropagation();
      if (clicks(d.data.id) === "double") open(d);
      else select(getSelected() === d.data.id ? null : d.data.id);
    })
    .on("keydown", (event, d) => {
      if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); open(d); }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(d.data.id); }
    });
  svg.on("click", () => select(null));
  // Hover wins while the pointer is on a leaf, unless that leaf is the selection (then the selection line reads better).
  const apply = () => { if (hoveredLeaf && hoveredLeaf.data.id !== getSelected()) enter(null, hoveredLeaf); else rest(); };
  apply();
  return apply;
}

// Ecosystems of the packages in `data`: the known ones in their fixed order, then the rest.
function ecosystemsIn(data) {
  const present = new Set(data.packages.map((p) => p.ecosystem));
  return [...ECOSYSTEM_ORDER.filter((e) => present.has(e)), ...[...present].filter((e) => !ECOSYSTEM_ORDER.includes(e)).sort()];
}

// Language colour key under the circle: the line and package colours encode ecosystem, and
// leaf labels are hidden when the circle is dense, so the key shows at every width.
function circleLegend(data) {
  return h("div", { class: "legend", role: "group", "aria-label": "Package language colours" },
    ecosystemsIn(data).map((e) => h("span", {},
      h("span", { class: "swatch-fill", style: `background:${ecosystemColour(e)}`, "aria-hidden": "true" }), ecoName(e))));
}

// Families of the packages in `data`: the known ones in their fixed order, then the rest.
function familiesIn(data) {
  const present = new Set(data.packages.map((p) => p.family ?? "Other"));
  return [...DAPR_FAMILIES.filter((f) => present.has(f)), ...[...present].filter((f) => !DAPR_FAMILIES.includes(f)).sort()];
}

// ---- Clusters ----

function clustersView(state, index, body, opts) {
  const data = circleData(index, opts);
  const families = familiesIn(data);
  const nodes = [
    ...data.repos.map((r) => ({ id: r.id, label: r.id.split("/").pop(), title: r.id, kind: "repo", ref: r.id, paint: "var(--muted)" })),
    ...data.packages.map((p) => ({
      id: p.id, label: pkgLabel(p).text, title: pkgLabel(p).title, kind: "package", ref: p.id,
      paint: ecosystemColour(p.ecosystem),
    })),
  ];
  // A family still gets its own circle, in the colour of the ecosystem its packages share. A family
  // whose packages span ecosystems has no language of its own, so its circle stays neutral.
  const groups = families.map((name) => {
    const members = data.packages.filter((p) => (p.family ?? "Other") === name);
    return { name, paint: sharedEcosystemColour(members.map((p) => p.ecosystem)), ids: members.map((p) => p.id) };
  });
  body.append(h("p", { class: "muted" },
    "Each Dapr package family sits on its own circle. Repos are placed between the families they use. A line joins a repo to a package it uses."));
  return networkView(body, state, {
    nodes, groups, layout: "cise", index,
    edges: data.lines.map(([source, target]) => ({ source, target })),
    ariaLabel: "Repos and the Dapr packages they use, with each package family on its own circle",
    what: "Dapr clusters",
    legend: swatchLegend("Package language colours", [
      ...ecosystemsIn(data).map((e) => ({ name: ecoName(e), paint: ecosystemColour(e) })),
      { name: "Repo", paint: "var(--muted)" },
    ]),
  });
}

// Which slider the keyboard was on when it last moved. Writing the hash re-renders the whole view, so
// the element being used is destroyed and focus would fall back to the body: a range input fires change
// on every arrow key, which would cost a keyboard user one step per tab traversal. The next draw puts
// focus back on the same slider.
let focusAfterDraw = null;

// Two sliders over the number of packages a repo uses: a start and an end, inclusive. They clamp
// against each other, and the range goes in the URL as conn=<start>-<end>, left out at the full span.
function connectionRange(span, range) {
  const current = range ?? { min: span.min, max: span.max };
  const commit = (which, next) => {
    focusAfterDraw = which;
    location.hash = hashFor(parse(location.hash), { conn: formatConn(next, span) });
  };
  const slider = (which, value, onInput) => {
    const input = h("input", {
      type: "range", min: String(span.min), max: String(span.max), step: "1", value: String(value),
      "aria-label": which === "min" ? "Fewest package connections" : "Most package connections",
      onchange: (e) => onInput(Number(e.target.value)),
    });
    if (focusAfterDraw === which) {
      focusAfterDraw = null;
      requestAnimationFrame(() => input.focus());
    }
    return h("label", { class: "check" }, which === "min" ? "From" : "To", input);
  };
  return h("div", { class: "conn-range", role: "group", "aria-label": "Package connections per repo" },
    slider("min", current.min, (n) => commit("min", { min: Math.min(n, current.max), max: current.max })),
    slider("max", current.max, (n) => commit("max", { min: current.min, max: Math.max(n, current.min) })),
    h("span", { class: "muted" }, `${current.min}\u2013${current.max} package connections`));
}

function circleView(state, index, body, opts) {
  const all = circleData(index, opts);
  const span = connectionSpan(all);
  const range = parseConn(state.conn, span);
  const data = filterByConnections(all, range);
  const box = diagramBox("Hover a repo or package to highlight its lines. Click one to keep it selected, double-click to open it. With the keyboard, Enter or Space selects and Shift+Enter opens.");
  body.append(h("p", { class: "muted" },
    "Repos on one half, grouped by org, and packages on the other, grouped by family. A line joins a repo to a package it uses. "
    + "A package takes the colour of its language."),
  // h() drops a null child; the native append() would write the word "null" into the page, so the
  // control is wrapped rather than passed as a bare conditional.
  h("div", {}, span.max > 1 ? connectionRange(span, range) : null),
  h("p", { class: "muted" }, `Showing ${countLabel(data.repos.length)} of ${all.repos.length}.`));
  if (!data.repos.length) {
    body.append(emptyState(range
      ? connEmptyMessage(range)
      : "No Dapr packages in the selected ecosystems."));
    return undefined;
  }
  body.append(box.figure, box.status, circleLegend(data));
  const leaves = [
    ...data.repos.map((r) => ({ id: r.id, kind: "repo", ref: r.id })),
    ...data.packages.map((p) => ({ id: p.id, kind: "package", ref: p.id })),
  ];
  let findSet = null;
  let selected = null;
  let apply = null;
  const select = (id) => { selected = id; apply?.(); };
  const setFind = (text) => {
    findSet = drawnFindSet(findMatches(index, text, { ecosystems: state.eco }), leaves);
    reportMatches(findSet ? findSet.size : null);
    apply?.();
  };
  setFind(state.find);
  const offFind = onFind(setFind);
  // Esc clears the selection from anywhere on the page.
  const offEscape = onEscape(() => { if (selected) select(null); });
  const stop = withD3(box.figure, "circle", (d3) => {
    apply = drawCircle(d3, box.figure, data, state, box.status, { getFind: () => findSet, getSelected: () => selected, select });
  });
  return () => { offFind(); offEscape(); stop(); };
}

// ---- Chain ----

// Families of the Dapr packages in the selected ecosystems: the known ones in their fixed order, then the rest.
function familiesPresent(index, ecosystems, current) {
  const allowed = ecoAllowed(ecosystems);
  const present = new Set([...index.packages.values()]
    .filter((p) => p.category === "dapr" && p.family && allowed(p.ecosystem)).map((p) => p.family));
  if (current) present.add(current);
  return [...DAPR_FAMILIES.filter((f) => present.has(f)), ...[...present].filter((f) => !DAPR_FAMILIES.includes(f)).sort()];
}

function familyFilter(state, index) {
  const families = familiesPresent(index, state.eco, state.family);
  if (!families.length) return null;
  return h("label", { class: "family-filter" }, "Family",
    h("select", { onchange: (e) => { location.hash = hashFor(parse(location.hash), { family: e.target.value || null }); } },
      h("option", { value: "", selected: state.family == null }, "All families"),
      families.map((f) => h("option", { value: f, selected: f === state.family }, f))));
}

function chainTab(state, index, body) {
  const flow = chainFlow(index, { category: "dapr", ecosystems: state.eco, indirect: state.indirect, family: state.family });
  if (!flow.nodes.length) {
    body.append(emptyState(state.family
      ? `No repo uses a ${state.family} package in the selected ecosystems.`
      : "No repo uses a Dapr package in the selected ecosystems."));
    return undefined;
  }
  return chainView(body, flow, state, index, {
    intro: "Repos on the left, the Dapr packages they use in the middle, and the Dapr packages those depend on, "
      + "at the version the repo uses, on the right.",
    ariaLabel: "Repos, the Dapr packages they use and the Dapr packages those depend on",
    what: "Dapr chain",
    fileName: "dapr-chain",
  });
}

export function render(view, state, index, root) {
  const sub = SUBS.some(([key]) => key === state.sub) ? state.sub : "chain";
  const opts = { ecosystems: state.eco, indirect: state.indirect };

  const subNav = h("nav", { class: "subnav", "aria-label": "Dapr views" },
    SUBS.map(([key, label]) => h("a", {
      href: hashFor(state, { view: "dapr", sub: key === "chain" ? null : key }),
      onclick: liveLink((live) => ({ ...live, view: "dapr", sub: key === "chain" ? null : key })),
      "aria-current": key === sub ? "page" : null,
    }, label)));
  const indirect = h("label", { class: "check" },
    h("input", {
      type: "checkbox", checked: state.indirect,
      onchange: (e) => { location.hash = hashFor(parse(location.hash), { indirect: e.target.checked }); },
    }), "Include indirect uses");
  const versionsTools = sub === "versions" ? versionsChecks(state, hashFor) : null;
  const body = h("div", {});
  root.append(h("h2", {}, "Dapr"),
    h("div", { class: "subbar" }, subNav, h("span", { class: "subbar-tools" }, sub === "chain" ? familyFilter(state, index) : null, versionsTools, indirect)),
    body);

  if (sub === "chain") return chainTab(state, index, body);
  if (sub === "versions") return versionsView(state, index, body, { category: "dapr" });

  // The circle and the clusters need package families, which older data files do not have.
  if (!circleData(index, opts).packages.length) {
    const unfamilied = [...index.packages.values()].some((p) => p.category === "dapr" && !p.family);
    body.append(emptyState(unfamilied
      ? "Re-run the collector to get package families."
      : "No Dapr packages in the selected ecosystems."));
    return undefined;
  }
  return (sub === "clusters" ? clustersView : circleView)(state, index, body, opts);
}
