// Shared find: matching and listener plumbing. Pure apart from reportMatches.
import { ecoAllowed } from "./data.js";
import { toCsv, fileSlug } from "./csv.js";

export const MIN_FIND = 2;
export const FIND_PAUSE_MS = 150;

export function findMatches(index, text, { ecosystems = null } = {}) {
  const needle = String(text ?? "").trim().toLowerCase();
  if (needle.length < MIN_FIND) return null;
  const allowed = ecosystems == null ? null : new Set(ecosystems);
  const repos = new Set();
  const packages = new Set();
  for (const id of index.repos.keys()) {
    if (id.toLowerCase().includes(needle)) repos.add(id);
  }
  for (const p of index.packages.values()) {
    if (allowed && !allowed.has(p.ecosystem)) continue;
    const hay = [p.name, p.id, p.family];
    if (hay.some((s) => s != null && String(s).toLowerCase().includes(needle))) packages.add(p.id);
  }
  return { repos, packages };
}

const listeners = new Set();

export function onFind(callback) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function notifyFind(text) {
  for (const cb of [...listeners]) cb(text);
}

export function countText(n) {
  if (n == null) return "";
  if (n === 0) return "No matches in this view";
  return n === 1 ? "1 match in this view" : `${n} matches in this view`;
}

export function reportMatches(n) {
  if (typeof document === "undefined") return;
  const el = document.getElementById("find-status");
  if (el) el.textContent = countText(n);
}

// The drawn nodes ({ id, kind, ref }) that the matches name: a repo node by its repo id, a package node
// by its package id. Null when there is no find, so a view can tell "no find" from "no matches".
export function drawnFindSet(matches, nodes) {
  if (!matches) return null;
  const out = new Set();
  for (const n of nodes) {
    if ((n.kind === "repo" && matches.repos.has(n.ref)) || (n.kind === "package" && matches.packages.has(n.ref))) out.add(n.id);
  }
  return out;
}

// The ids in `ids` plus every node joined to one of them by an edge ({ from, to }): what a hover lights.
export function closedNeighbourhood(ids, edges) {
  const out = new Set(ids);
  for (const e of edges) {
    if (ids.has(e.from)) out.add(e.to);
    if (ids.has(e.to)) out.add(e.from);
  }
  return out;
}

// ---- Helpers for the chain, versions, overview, repos and reuse views ----

// Ids of the packages that any repo in `repoIds` uses.
export function packagesOfRepos(index, repoIds) {
  const out = new Set();
  for (const repo of repoIds) for (const u of index.usesByRepo.get(repo) || []) out.add(u.package);
  return out;
}

// Ids of the repos that use any package in `pkgIds`.
export function reposOfPackages(index, pkgIds) {
  const out = new Set();
  for (const pkg of pkgIds) for (const u of index.usesByPkg.get(pkg) || []) out.add(u.repo);
  return out;
}

// Matched packages plus the packages of matched repos. Null when there is no find.
export function litPackages(index, matches) {
  if (!matches) return null;
  return new Set([...matches.packages, ...packagesOfRepos(index, matches.repos)]);
}

// Matched packages plus the packages that a matched repo uses directly (the Overview counts direct uses only).
// Null when there is no find.
export function litPackagesDirect(index, matches) {
  if (!matches) return null;
  const out = new Set(matches.packages);
  for (const repo of matches.repos) for (const u of index.usesByRepo.get(repo) || []) if (u.direct) out.add(u.package);
  return out;
}

// Family-flow nodes ({ id, kind, family?, org? }) the matches name: a family node when a matched package belongs
// to it or a matched repo uses one of its packages directly; an org node when it holds a matched repo.
// Null when there is no find.
export function familyFindSet(index, matches, nodes, { ecosystems = null } = {}) {
  if (!matches) return null;
  const allowed = ecoAllowed(ecosystems);
  const families = new Set();
  const orgs = new Set();
  for (const id of matches.packages) {
    const family = index.packages.get(id)?.family;
    if (family) families.add(family);
  }
  for (const repo of matches.repos) {
    const org = index.repos.get(repo)?.org;
    if (org != null) orgs.add(org);
    for (const u of index.usesByRepo.get(repo) || []) {
      const pkg = u.direct ? index.packages.get(u.package) : null;
      if (pkg?.family && allowed(pkg.ecosystem)) families.add(pkg.family);
    }
  }
  const out = new Set();
  for (const n of nodes) {
    if (n.kind === "org" ? orgs.has(n.org) : families.has(n.family)) out.add(n.id);
  }
  return out;
}

// Matched repos plus the repos that use a matched package. Null when there is no find.
export function litRepos(index, matches) {
  if (!matches) return null;
  return new Set([...matches.repos, ...reposOfPackages(index, matches.packages)]);
}

// Chain nodes the matches name. A repo node id is the repo id and a package node id is the package id,
// except "via:<package id>", which is the same package one column on. Null when there is no find.
export function chainFindSet(matches, nodes) {
  if (!matches) return null;
  const out = new Set();
  for (const n of nodes) {
    const pkg = n.id.startsWith("via:") ? n.id.slice(4) : n.id;
    if (n.kind === "repo" ? matches.repos.has(n.id) : matches.packages.has(pkg)) out.add(n.id);
  }
  return out;
}

// Indices into flow.links of every link on a path through one of `ids`: from each node forwards along
// source -> target and backwards along target -> source. Pure, so a chain exports without the chart library.
export function chainPathLinks(flow, ids) {
  return new Set([...walkLinks(flow, ids, "forward"), ...walkLinks(flow, ids, "backward")]);
}

// Indices of the links reached from `ids` in one direction: "forward" follows source -> target, "backward"
// follows target -> source.
function walkLinks(flow, ids, direction) {
  const from = direction === "forward" ? "source" : "target";
  const to = direction === "forward" ? "target" : "source";
  const byNode = new Map();
  flow.links.forEach((l, i) => {
    if (!byNode.has(l[from])) byNode.set(l[from], []);
    byNode.get(l[from]).push(i);
  });
  const seen = new Set();
  const walk = (id) => {
    for (const i of byNode.get(id) || []) {
      if (seen.has(i)) continue;
      seen.add(i);
      walk(flow.links[i][to]);
    }
  };
  for (const id of ids) walk(id);
  return seen;
}

// A node's whole path split by side: `incoming` holds the links to its left (every link that leads into it),
// `outgoing` the links to its right (every link that leads on from it). Together they are chainPathLinks.
export function chainPathSplit(flow, id) {
  return { incoming: walkLinks(flow, [id], "backward"), outgoing: walkLinks(flow, [id], "forward") };
}

export const linkSplitText = (incoming, outgoing) => `${incoming} in, ${outgoing} out`;

const CHAIN_COLUMNS = ["org", "repo", "diagrid", "dapr", "via", "external", "more"];

// The text a chain shows for a node: the package name with its language tag, or the plain label.
export const chainNodeName = (n) => n.text ?? n.label;

// CSV rows [from_id, from_name, from_type, to_id, to_name, to_type, repos] for the links at `linkIdx`
// (a Set of indices; null for all), in drawing order: source column, source name, target name.
export function chainRows(flow, linkIdx = null) {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const col = (n) => CHAIN_COLUMNS.indexOf(n.kind);
  const lower = (n) => chainNodeName(n).toLowerCase();
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return flow.links
    .map((l, i) => ({ l, i, s: byId.get(l.source), t: byId.get(l.target) }))
    .filter(({ i }) => linkIdx == null || linkIdx.has(i))
    .sort((a, b) => col(a.s) - col(b.s) || cmp(lower(a.s), lower(b.s)) || cmp(lower(a.t), lower(b.t)) || a.i - b.i)
    .map(({ l, s, t }) => [s.id, chainNodeName(s), s.kind, t.id, chainNodeName(t), t.kind, l.value]);
}

const CHAIN_HEADER = ["from_id", "from_name", "from_type", "to_id", "to_name", "to_type", "repos"];

// What the chain exports: a selected node wins over a find, a find over the whole chart. `text` is null when
// there are no links to export, so that the buttons stay disabled while the summary still says why.
export function chainExport(flow, { selected = null, findSet = null, findText = "", fileName = "chain" } = {}) {
  const node = selected ? flow.nodes.find((n) => n.id === selected) : null;
  const plural = (c) => `${c} ${c === 1 ? "link" : "links"}`;
  let idx = null;
  let summary;
  let suffix = "";
  if (node) {
    const { incoming, outgoing } = chainPathSplit(flow, node.id);
    idx = new Set([...incoming, ...outgoing]);
    summary = `${plural(idx.size)} (${linkSplitText(incoming.size, outgoing.size)}): selection ${chainNodeName(node)}`;
    suffix = `-${fileSlug(chainNodeName(node))}`;
  } else if (findSet) {
    idx = chainPathLinks(flow, findSet);
    summary = `${plural(idx.size)}: find "${findText}"`;
  } else {
    summary = `${plural(flow.links.length)} shown`;
  }
  const rows = chainRows(flow, idx);
  return { filename: `${fileName}${suffix}.csv`, type: "text/csv", summary, text: rows.length ? toCsv(CHAIN_HEADER, rows) : null };
}

// Labels of the reuse buckets that hold a package in `lit`. Null when there is no find.
export function litBuckets(buckets, lit) {
  if (!lit) return null;
  return new Set(buckets.filter((b) => b.packages.some((id) => lit.has(id))).map((b) => b.label));
}

export const dotKey = (rowId, repo, version) => `${rowId}\0${repo}\0${version}`;

// What the matches light in the Versions rows ({ id, dots: [{ repo, version }] }): a matched package lights its
// whole row; a matched repo lights its dots and their rows. `count` is the matched packages plus matched repos drawn.
export function versionsLit(rows, matches) {
  if (!matches) return null;
  const litRows = new Set();
  const litDots = new Set();
  const repos = new Set();
  let packages = 0;
  for (const row of rows) {
    const byPackage = matches.packages.has(row.id);
    if (byPackage) { litRows.add(row.id); packages++; }
    for (const d of row.dots) {
      const byRepo = matches.repos.has(d.repo);
      if (byRepo) repos.add(d.repo);
      if (byPackage || byRepo) { litRows.add(row.id); litDots.add(dotKey(row.id, d.repo, d.version)); }
    }
  }
  return { rows: litRows, dots: litDots, count: packages + repos.size };
}

const VERSIONS_HEADER = ["package_id", "package_name", "family", "repo", "version", "version_spec",
  "latest", "latest_published_at", "behind"];
// "unknown" keeps "nothing to compare against" apart from "up to date": an unpinned range, an
// unknown version, a snapshot, a commit, or a package no registry could answer for.
const BEHIND = { behind: "yes", current: "no", uncomparable: "unknown" };

// CSV rows [package_id, package_name, family, repo, version, version_spec, latest, latest_published_at,
// behind] for the dots of `rows`, in the order given (the order the table draws them). An unpinned dot has an
// empty version and its range in version_spec. `latest` is the one the view is showing, so it follows the
// release-candidate toggle. Filter on `behind` to get the list of updates to make.
// With `lit` (a versionsLit result) only lit dots are kept. `nameOf` gives the name the table shows for a row.
export function versionRows(rows, lit = null, nameOf = (r) => r.name) {
  const out = [];
  for (const row of rows) {
    for (const d of row.dots) {
      if (lit && !lit.dots.has(dotKey(row.id, d.repo, d.version))) continue;
      out.push([row.id, nameOf(row), row.family ?? "", d.repo, d.version ?? "",
        d.version == null ? (d.spec ?? "") : "",
        row.latest?.version ?? "", row.latest?.publishedAt ?? "", BEHIND[d.state] ?? "unknown"]);
    }
  }
  return out;
}

// What a Versions view exports: the lit dots under a find, otherwise every dot shown. `text` is null when
// there is nothing to export, so that the buttons stay disabled while the summary still says why.
export function versionsExport(rows, lit = null, { findText = "", fileName = "versions", nameOf } = {}) {
  const data = versionRows(rows, lit, nameOf);
  const noun = `${data.length} ${data.length === 1 ? "row" : "rows"}`;
  const summary = lit ? `${noun}: find "${findText}"` : `${noun} shown`;
  return { filename: `${fileName}.csv`, type: "text/csv", summary, text: data.length ? toCsv(VERSIONS_HEADER, data) : null };
}
