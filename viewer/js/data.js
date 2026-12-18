// Pure data layer for the viewer. No DOM; fetch is used only in loadGraph.
const EXCLUDED_BY_DEFAULT = ["githubactions"];

export async function loadGraph(url = "../data/graph.json") {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  return res.json();
}

function push(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildIndex(graph) {
  const repos = new Map(graph.repos.map((r) => [r.id, r]));
  const packages = new Map(graph.packages.map((p) => [p.id, p]));
  const usesByRepo = new Map();
  const usesByPkg = new Map();
  const usesByRepoPkg = new Map(); // "repo\0pkg" -> uses
  for (const u of graph.uses) {
    push(usesByRepo, u.repo, u);
    push(usesByPkg, u.package, u);
    push(usesByRepoPkg, `${u.repo}\0${u.package}`, u);
  }
  const repoLinks = new Map(); // "repo\0from" -> links
  const globalLinks = new Map(); // from -> links with repo null
  const linksTo = new Map(); // to -> links (any repo)
  for (const l of graph.links) {
    if (l.repo == null) push(globalLinks, l.from, l);
    else push(repoLinks, `${l.repo}\0${l.from}`, l);
    push(linksTo, l.to, l);
  }
  return { graph, repos, packages, usesByRepo, usesByPkg, usesByRepoPkg, repoLinks, globalLinks, linksTo };
}

export function ecoAllowed(ecosystems) {
  if (ecosystems == null) return (eco) => !EXCLUDED_BY_DEFAULT.includes(eco);
  const set = new Set(ecosystems);
  return (eco) => set.has(eco);
}

// ---- version comparison ----
// The same rule as collector/versions.py: numeric release parts compared as numbers, a release
// above its own pre-releases, build metadata ignored. tests/test_versions.py and
// viewer/tests/data.test.mjs share one table of real version strings to keep the two in step.

const RELEASE_PARTS = 4;
// A Go pseudo-version ends in a 14-digit UTC timestamp and a 12-character commit.
const PSEUDO = /(?:^|[.-])\d{14}-[0-9a-f]{12}$/;
// PEP 440 pre-release and development suffixes written without a "-": 1.19.0rc1, 2.0.0a3, 1.0.0.dev4.
const PEP440_PRE = /[._]?(?:a|b|c|rc|alpha|beta|pre|preview|dev)\d*$/i;
const RELEASE = /^\d+(?:\.\d+)*/;

/** Drop a leading "v" and anything from "+": v1.19.1+incompatible -> 1.19.1. */
export function stripMetadata(version) {
  const text = String(version ?? "").trim().split("+")[0];
  return /^[vV]\d/.test(text) ? text.slice(1) : text;
}

/** [release, pre-release] of a version, with metadata and the leading "v" already gone. */
function splitVersion(version) {
  const text = stripMetadata(version);
  const dash = text.indexOf("-");
  if (dash >= 0) return [text.slice(0, dash), text.slice(dash + 1)];
  const match = PEP440_PRE.exec(text);
  if (match && RELEASE.test(text)) return [text.slice(0, match.index), match[0].replace(/^[._]/, "")];
  return [text, ""];
}

/** True for a Go pseudo-version: a commit, not a release. */
export function isPseudoVersion(version) {
  return PSEUDO.test(splitVersion(version)[1]);
}

/** True for anything that is not a final release: -rc.6, -rc-1, rc1, a3, .dev4, -SNAPSHOT, -M1. */
export function isPrerelease(version) {
  return splitVersion(version)[1] !== "";
}

/** Pre-release identifiers, split on "." and "-". Numeric ones compare as numbers and below text. */
function identifiers(pre) {
  if (!pre) return [];
  return pre.split(/[.-]/).filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? [0, Number(part)] : [1, part.toLowerCase()]));
}

function versionKey(version) {
  const [release, pre] = splitVersion(version);
  const match = RELEASE.exec(release);
  const numbers = match ? match[0].split(".").map(Number) : [];
  while (numbers.length < RELEASE_PARTS) numbers.push(0);
  return { numbers, stable: pre === "", pre: identifiers(pre) };
}

const cmpNumber = (x, y) => (x < y ? -1 : x > y ? 1 : 0);

function cmpIdentifiers(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    const [ka, va] = a[i];
    const [kb, vb] = b[i];
    if (ka !== kb) return cmpNumber(ka, kb);
    if (va !== vb) return va < vb ? -1 : 1;
  }
  return 0;
}

/** -1 when a is older than b, 1 when newer, 0 when the same release. A null version sorts last. */
export function compareVersions(a, b) {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const ka = versionKey(a);
  const kb = versionKey(b);
  for (let i = 0; i < RELEASE_PARTS; i++) {
    const out = cmpNumber(ka.numbers[i] ?? 0, kb.numbers[i] ?? 0);
    if (out !== 0) return out;
  }
  if (ka.numbers.length !== kb.numbers.length) {
    for (let i = RELEASE_PARTS; i < Math.max(ka.numbers.length, kb.numbers.length); i++) {
      const out = cmpNumber(ka.numbers[i] ?? 0, kb.numbers[i] ?? 0);
      if (out !== 0) return out;
    }
  }
  if (ka.stable !== kb.stable) return ka.stable ? 1 : -1;
  return cmpIdentifiers(ka.pre, kb.pre);
}

function repoUse(index, repoId, pkgId) {
  return index.usesByRepoPkg.get(`${repoId}\0${pkgId}`) || null;
}

// Children of parentPkg inside one repo, as Map<pkgId, {version}>.
// parentPkg null means the repo's direct dependencies.
function childMap(index, repoId, parentPkg, allowed) {
  const out = new Map();
  const add = (pkgId, fallbackVersion) => {
    const pkg = index.packages.get(pkgId);
    if (!pkg || !allowed(pkg.ecosystem) || out.has(pkgId)) return;
    const used = (repoUse(index, repoId, pkgId) || [])
      .map((u) => u.version).filter((v) => v != null).sort(compareVersions);
    out.set(pkgId, { version: used.length ? used[0] : fallbackVersion ?? null });
  };
  if (parentPkg == null) {
    for (const u of index.usesByRepo.get(repoId) || []) if (u.direct) add(u.package, u.version);
    return out;
  }
  const versions = new Set((repoUse(index, repoId, parentPkg) || []).map((u) => u.version).filter((v) => v != null));
  for (const l of index.repoLinks.get(`${repoId}\0${parentPkg}`) || []) add(l.to, l.toVersion);
  for (const l of index.globalLinks.get(parentPkg) || []) {
    if (l.fromVersion && versions.has(l.fromVersion)) add(l.to, l.toVersion);
  }
  return out;
}

export function dependenciesOf(index, repoId, parentPkg = null, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const rows = [];
  for (const [pkgId, { version }] of childMap(index, repoId, parentPkg, allowed)) {
    const pkg = index.packages.get(pkgId);
    const uses = repoUse(index, repoId, pkgId) || [];
    rows.push({
      package: pkgId,
      version,
      direct: uses.some((u) => u.direct),
      category: pkg.category,
      ecosystem: pkg.ecosystem,
      childCount: childMap(index, repoId, pkgId, allowed).size,
    });
  }
  return rows.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0));
}

export function usersOf(index, pkgId, { directOnly = false } = {}) {
  const byRepo = new Map();
  for (const u of index.usesByPkg.get(pkgId) || []) push(byRepo, u.repo, u);
  const out = [];
  for (const [repo, uses] of byRepo) {
    const direct = uses.some((u) => u.direct);
    if (directOnly && !direct) continue;
    const versions = [...new Set(uses.map((u) => u.version))].sort(compareVersions);
    out.push({ repo, versions, direct, via: direct ? [] : viaOf(index, repo, pkgId) });
  }
  return out.sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0));
}

// Packages in this repo that link to pkgId (repo links, or registry links at a version the repo uses).
export function viaOf(index, repo, pkgId) {
  const via = new Set();
  const usedHere = new Map();
  for (const u of index.usesByRepo.get(repo) || []) push(usedHere, u.package, u.version);
  for (const l of index.linksTo.get(pkgId) || []) {
    if (l.repo === repo) {
      if (usedHere.has(l.from)) via.add(l.from);
    } else if (l.repo == null && l.fromVersion && usedHere.get(l.from)?.includes(l.fromVersion)) {
      via.add(l.from);
    }
  }
  return [...via].sort();
}

// How one repo uses one package: versions it uses directly, versions it gets indirectly,
// and the packages the indirect use comes through. A repo can have both.
export function useDetail(index, repo, pkgId) {
  const uses = repoUse(index, repo, pkgId) || [];
  const uniq = (list) => [...new Set(list)].sort(compareVersions);
  const directVersions = uniq(uses.filter((u) => u.direct).map((u) => u.version));
  const indirectVersions = uniq(uses.filter((u) => !u.direct).map((u) => u.version));
  return { directVersions, indirectVersions, via: indirectVersions.length ? viaOf(index, repo, pkgId) : [] };
}

export function pathTo(index, repoId, pkgId, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const visited = new Set();
  let queue = [];
  for (const id of childMap(index, repoId, null, allowed).keys()) {
    visited.add(id);
    queue.push([id]);
  }
  while (queue.length) {
    const next = [];
    for (const path of queue) {
      const last = path[path.length - 1];
      if (last === pkgId) return path;
      for (const id of childMap(index, repoId, last, allowed).keys()) {
        if (visited.has(id)) continue;
        visited.add(id);
        next.push([...path, id]);
      }
    }
    queue = next;
  }
  return null;
}

// Version ranges (versionSpec) one repo declares for one package, sorted, nulls dropped.
export function specsOf(index, repoId, pkgId) {
  return [...new Set((repoUse(index, repoId, pkgId) || []).map((u) => u.versionSpec).filter((s) => s != null))].sort();
}

// Columns of the repo browser for a drill-down path. Column 0 is the repo's direct
// dependencies; column i+1 holds the children of path[i]. The path is cut at the first
// entry that is not a row of the column before it, so a stale hash cannot open a column
// that the browser would not have offered. Returns {columns: [{parent, rows}], path}.
export function browserColumns(index, repoId, path = [], { ecosystems = null } = {}) {
  const columns = [{ parent: null, rows: dependenciesOf(index, repoId, null, { ecosystems }) }];
  const kept = [];
  for (const pkgId of path) {
    const last = columns[columns.length - 1];
    if (!last.rows.some((r) => r.package === pkgId)) break;
    kept.push(pkgId);
    columns.push({ parent: pkgId, rows: dependenciesOf(index, repoId, pkgId, { ecosystems }) });
  }
  return { columns, path: kept };
}

// Sunburst hierarchy of a repo's direct dependencies: repo -> ecosystem -> category -> package.
// Leaves carry value 1 so arc size counts packages. Children are sorted by name.
export function sunburstTree(index, repoId, { ecosystems = null } = {}) {
  const ecoMap = new Map();
  for (const row of dependenciesOf(index, repoId, null, { ecosystems })) {
    if (!ecoMap.has(row.ecosystem)) ecoMap.set(row.ecosystem, new Map());
    const cats = ecoMap.get(row.ecosystem);
    if (!cats.has(row.category)) cats.set(row.category, []);
    const pkg = index.packages.get(row.package);
    cats.get(row.category).push({
      name: pkg?.name ?? row.package, family: pkg?.family ?? null, ecosystem: row.ecosystem,
      id: row.package, category: row.category, version: row.version, value: 1,
    });
  }
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const catOrder = { diagrid: 0, dapr: 1, external: 2 };
  return {
    name: repoId,
    children: [...ecoMap].map(([eco, cats]) => ({
      name: eco,
      children: [...cats].map(([cat, leaves]) => ({ name: cat, category: cat, children: leaves.sort(byName) }))
        .sort((a, b) => (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9)),
    })).sort(byName),
  };
}

// Package ids a picker entry refers to: the exact id, else every package whose display
// name equals the text (case-insensitive). Empty when nothing matches.
export function resolvePackage(index, text) {
  const t = String(text ?? "").trim();
  if (!t) return [];
  if (index.packages.has(t)) return [t];
  const lower = t.toLowerCase();
  return [...index.packages.values()].filter((p) => p.id.toLowerCase() === lower || p.name.toLowerCase() === lower)
    .map((p) => p.id).sort();
}

// Repo id a picker entry refers to: the exact id, else a case-insensitive match on the
// id or on the name after the org, when that match is unique. null otherwise.
export function resolveRepo(index, text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  if (index.repos.has(t)) return t;
  const lower = t.toLowerCase();
  const hits = [...index.repos.keys()].filter((id) => id.toLowerCase() === lower || id.split("/").pop().toLowerCase() === lower);
  return hits.length === 1 ? hits[0] : null;
}

// Literal, case-insensitive substring match; the query never becomes a RegExp.
export function search(index, query, { ecosystems = null, categories = null, directOnly = false } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const cats = categories == null ? null : new Set(categories);
  const q = String(query ?? "").toLowerCase();
  const byRepo = new Map();
  for (const pkg of index.packages.values()) {
    if (!allowed(pkg.ecosystem)) continue;
    if (cats && !cats.has(pkg.category)) continue;
    if (!pkg.name.toLowerCase().includes(q) && !pkg.id.toLowerCase().includes(q)) continue;
    const perRepo = new Map();
    for (const u of index.usesByPkg.get(pkg.id) || []) {
      if (directOnly && !u.direct) continue;
      push(perRepo, u.repo, u.version);
    }
    for (const [repo, versions] of perRepo) {
      push(byRepo, repo, { package: pkg.id, name: pkg.name, versions: [...new Set(versions)].sort(compareVersions) });
    }
  }
  return [...byRepo]
    .map(([repo, matches]) => ({
      repo,
      url: index.repos.get(repo)?.url ?? `https://github.com/${repo}`,
      matches: matches.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0)),
    }))
    .sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0));
}

export function exportUrls(results) {
  const urls = [...new Set(results.map((r) => r.url))].sort();
  return urls.length ? urls.join("\n") + "\n" : "";
}

export function totals(index, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const repos = { ok: 0, noGraph: 0, error: 0 };
  for (const r of index.repos.values()) {
    if (r.status === "ok") repos.ok++;
    else if (r.status === "no-graph") repos.noGraph++;
    else if (r.status === "error") repos.error++;
  }
  const packages = { diagrid: 0, dapr: 0, external: 0 };
  for (const p of index.packages.values()) if (allowed(p.ecosystem)) packages[p.category]++;
  const byCategory = {};
  const byEcosystem = {};
  for (const u of index.graph.uses) {
    const p = index.packages.get(u.package);
    if (!p || !allowed(p.ecosystem)) continue;
    byCategory[p.category] = (byCategory[p.category] || 0) + 1;
    byEcosystem[p.ecosystem] = (byEcosystem[p.ecosystem] || 0) + 1;
  }
  return { repos, packages, uses: { byCategory, byEcosystem } };
}

export function topPackages(index, category, n = 10, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const rows = [];
  for (const p of index.packages.values()) {
    if (p.category !== category || !allowed(p.ecosystem)) continue;
    const repoCount = new Set((index.usesByPkg.get(p.id) || []).map((u) => u.repo)).size;
    if (repoCount) rows.push({ package: p.id, name: p.name, repoCount });
  }
  rows.sort((a, b) => b.repoCount - a.repoCount || (a.package < b.package ? -1 : 1));
  return rows.slice(0, n);
}

// Ecosystems present in the graph, sorted.
export function ecosystemsOf(index) {
  return [...new Set([...index.packages.values()].map((p) => p.ecosystem))].sort();
}
