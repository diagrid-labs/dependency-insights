// Pure data functions for the views built on the index. No DOM.
//   Overview, Repos, Reuse   landscapeTree, fingerprints, reuseBuckets, sharedCore
//   Dapr tab                 familyChord, packageChord, groupChord, circleData (and repoGroup)
//   Diagrid tab              diagridFlow
import { ecoAllowed, dependenciesOf } from "./data.js";
import { DAPR_FAMILIES } from "./palette.js";

const CATEGORY_ORDER = ["diagrid", "dapr", "external"];
const lower = (s) => s.toLowerCase();
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Distinct repos with any use (direct or indirect) of each allowed package, with value > 0.
function packageRepoCounts(index, ecosystems) {
  const allowed = ecoAllowed(ecosystems);
  const rows = [];
  for (const pkg of index.packages.values()) {
    if (!allowed(pkg.ecosystem)) continue;
    const repoCount = new Set((index.usesByPkg.get(pkg.id) || []).map((u) => u.repo)).size;
    if (repoCount > 0) rows.push({ pkg, repoCount });
  }
  return rows;
}

const byCountThenName = (a, b) => b.repoCount - a.repoCount || cmp(lower(a.name), lower(b.name));

export function landscapeTree(index, { ecosystems = null } = {}) {
  const ecoMap = new Map();
  for (const { pkg, repoCount } of packageRepoCounts(index, ecosystems)) {
    if (!ecoMap.has(pkg.ecosystem)) ecoMap.set(pkg.ecosystem, new Map());
    const cats = ecoMap.get(pkg.ecosystem);
    if (!cats.has(pkg.category)) cats.set(pkg.category, []);
    cats.get(pkg.category).push({
      id: pkg.id, name: pkg.name, category: pkg.category, ecosystem: pkg.ecosystem, value: repoCount,
    });
  }
  const children = [...ecoMap]
    .map(([eco, cats]) => ({
      name: eco,
      children: [...cats]
        .map(([cat, leaves]) => ({
          name: cat,
          category: cat,
          children: leaves.sort((a, b) => b.value - a.value || cmp(lower(a.name), lower(b.name))),
        }))
        .sort((a, b) => (CATEGORY_ORDER.indexOf(a.category) + 1 || 9) - (CATEGORY_ORDER.indexOf(b.category) + 1 || 9)),
    }))
    .sort((a, b) => cmp(a.name, b.name));
  return { name: "all", children };
}

export function fingerprints(index, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const out = [];
  for (const repo of index.repos.keys()) {
    const pkgs = new Set();
    const byEcosystem = {};
    let diagrid = false;
    let dapr = false;
    for (const u of index.usesByRepo.get(repo) || []) {
      const pkg = index.packages.get(u.package);
      if (!pkg || !allowed(pkg.ecosystem) || pkgs.has(pkg.id)) continue;
      pkgs.add(pkg.id);
      byEcosystem[pkg.ecosystem] = (byEcosystem[pkg.ecosystem] || 0) + 1;
      if (pkg.category === "diagrid") diagrid = true;
      else if (pkg.category === "dapr") dapr = true;
    }
    if (pkgs.size) out.push({ repo, total: pkgs.size, byEcosystem, diagrid, dapr });
  }
  return out.sort((a, b) => b.total - a.total || cmp(a.repo, b.repo));
}

const BUCKETS = [
  ["1", 1, 1], ["2", 2, 2], ["3–4", 3, 4], ["5–9", 5, 9], ["10–19", 10, 19], ["20+", 20, Infinity],
];

export function reuseBuckets(index, { ecosystems = null } = {}) {
  const buckets = BUCKETS.map(([label, min, max]) => ({ label, min, max, count: 0, packages: [] }));
  for (const { pkg, repoCount } of packageRepoCounts(index, ecosystems)) {
    const b = buckets.find((x) => repoCount >= x.min && repoCount <= x.max);
    b.packages.push({ id: pkg.id, repoCount });
    b.count++;
  }
  return buckets.map(({ label, min, max, count, packages }) => ({
    label, min, max, count,
    packages: packages.sort((a, b) => b.repoCount - a.repoCount || cmp(a.id, b.id)).map((p) => p.id),
  }));
}

export function sharedCore(index, { ecosystems = null, minRepos = 10, externalLimit = 50 } = {}) {
  const rows = packageRepoCounts(index, ecosystems)
    .filter(({ repoCount }) => repoCount >= minRepos)
    .map(({ pkg, repoCount }) => ({
      id: pkg.id, name: pkg.name, category: pkg.category, ecosystem: pkg.ecosystem, repoCount,
    }))
    .sort(byCountThenName);
  const ofCategory = (c) => rows.filter((r) => r.category === c);
  const external = ofCategory("external");
  return {
    ours: [...ofCategory("diagrid"), ...ofCategory("dapr")],
    external: external.slice(0, externalLimit),
    externalTotal: external.length,
  };
}

// ---- Dapr tab ----

export const repoGroup = (repo) => `${repo.org} · ${repo.language ?? "other"}`;

// Uses of Dapr packages (category dapr, non-null family) as [{ repo, pkg }], one per repo and package.
function daprUses(index, { ecosystems = null, indirect = false } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const seen = new Set();
  const out = [];
  for (const [repo, uses] of index.usesByRepo) {
    for (const u of uses) {
      if (!indirect && !u.direct) continue;
      const pkg = index.packages.get(u.package);
      if (!pkg || pkg.category !== "dapr" || !pkg.family || !allowed(pkg.ecosystem)) continue;
      const key = `${repo}\0${pkg.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ repo, pkg });
    }
  }
  return out;
}

// Chord data from repo -> Set(arc key). Arcs sorted by repo count desc, then label.
function chordOf(arcsByRepo, label) {
  const repoSets = new Map();
  for (const [repo, keys] of arcsByRepo) {
    for (const k of keys) {
      if (!repoSets.has(k)) repoSets.set(k, []);
      repoSets.get(k).push(repo);
    }
  }
  const keys = [...repoSets.keys()].sort(
    (a, b) => repoSets.get(b).length - repoSets.get(a).length || cmp(lower(label(a)), lower(label(b))),
  );
  const n = keys.length;
  const matrix = keys.map(() => new Array(n).fill(0));
  for (const set of arcsByRepo.values()) {
    const idx = keys.filter((k) => set.has(k)).map((k) => keys.indexOf(k));
    if (idx.length === 1) matrix[idx[0]][idx[0]]++;
    for (const i of idx) for (const j of idx) if (i !== j) matrix[i][j]++;
  }
  return {
    keys,
    names: keys.map(label),
    repoCounts: keys.map((k) => repoSets.get(k).length),
    repos: keys.map((k) => repoSets.get(k).sort()),
    matrix,
  };
}

function groupByRepo(uses, keyOf) {
  const m = new Map();
  for (const { repo, pkg } of uses) {
    if (!m.has(repo)) m.set(repo, new Set());
    m.get(repo).add(keyOf(pkg));
  }
  return m;
}

export function familyChord(index, opts = {}) {
  const c = chordOf(groupByRepo(daprUses(index, opts), (p) => p.family), (k) => k);
  return { names: c.names, repoCounts: c.repoCounts, repos: c.repos, matrix: c.matrix };
}

export function packageChord(index, family, { maxArcs = 20, ...opts } = {}) {
  const uses = daprUses(index, opts).filter(({ pkg }) => pkg.family === family);
  const perPkg = new Map();
  for (const { repo, pkg } of uses) {
    if (!perPkg.has(pkg.id)) perPkg.set(pkg.id, new Set());
    perPkg.get(pkg.id).add(repo);
  }
  const ranked = [...perPkg.keys()].sort(
    (a, b) => perPkg.get(b).size - perPkg.get(a).size
      || cmp(lower(index.packages.get(a).name), lower(index.packages.get(b).name)),
  );
  const kept = new Set(ranked.length > maxArcs ? ranked.slice(0, maxArcs - 1) : ranked);
  const OTHER = "\0other";
  const c = chordOf(groupByRepo(uses, (p) => (kept.has(p.id) ? p.id : OTHER)),
    (k) => (k === OTHER ? "Other" : index.packages.get(k).name));
  // "Other" always last, whatever its count.
  const order = c.keys.map((_, i) => i).sort((a, b) => (c.keys[a] === OTHER) - (c.keys[b] === OTHER) || a - b);
  const pick = (arr) => order.map((i) => arr[i]);
  return {
    names: pick(c.names),
    ids: pick(c.keys).map((k) => (k === OTHER ? null : k)),
    repoCounts: pick(c.repoCounts),
    repos: pick(c.repos),
    matrix: order.map((i) => order.map((j) => c.matrix[i][j])),
  };
}

export function groupChord(index, opts = {}) {
  const uses = daprUses(index, opts);
  const repoFamilies = groupByRepo(uses, (p) => p.family);
  const initial = new Map();
  for (const repo of repoFamilies.keys()) {
    const g = repoGroup(index.repos.get(repo));
    if (!initial.has(g)) initial.set(g, []);
    initial.get(g).push(repo);
  }
  const merged = new Map();
  for (const [name, repos] of initial) {
    const target = repos.length === 1 ? `${index.repos.get(repos[0]).org} · other` : name;
    if (!merged.has(target)) merged.set(target, []);
    merged.get(target).push(...repos);
  }
  const groups = [...merged].map(([name, repos]) => ({ name, repos: repos.sort() }))
    .sort((a, b) => b.repos.length - a.repos.length || cmp(lower(a.name), lower(b.name)));
  const familyRepos = new Map();
  for (const [repo, fams] of repoFamilies) {
    for (const f of fams) familyRepos.set(f, (familyRepos.get(f) || 0) + 1);
  }
  const families = [...familyRepos.keys()].sort((a, b) => familyRepos.get(b) - familyRepos.get(a) || cmp(lower(a), lower(b)));
  const links = [];
  for (const g of groups) {
    for (const family of families) {
      const value = g.repos.filter((r) => repoFamilies.get(r).has(family)).length;
      if (value > 0) links.push({ group: g.name, family, value });
    }
  }
  return { groups, families, links };
}

export function circleData(index, opts = {}) {
  const uses = daprUses(index, opts);
  const repoIds = new Set(uses.map((u) => u.repo));
  const pkgs = new Map(uses.map(({ pkg }) => [pkg.id, pkg]));
  const famRank = (f) => { const i = DAPR_FAMILIES.indexOf(f); return i < 0 ? DAPR_FAMILIES.length : i; };
  return {
    repos: [...repoIds].map((id) => ({ id, org: index.repos.get(id).org }))
      .sort((a, b) => cmp(a.org, b.org) || cmp(a.id, b.id)),
    packages: [...pkgs.values()].map((p) => ({ id: p.id, name: p.name, family: p.family }))
      .sort((a, b) => famRank(a.family) - famRank(b.family) || cmp(lower(a.name), lower(b.name)) || cmp(a.id, b.id)),
    lines: uses.map(({ repo, pkg }) => [repo, pkg.id]),
  };
}

// Sankey data: repos -> Diagrid packages -> Dapr packages. A repo uses a Diagrid package directly, or
// indirectly too when `indirect`. The Diagrid -> Dapr step is the version-matched one hop of
// dependenciesOf, so a link is added once per repo that uses the Diagrid package.
export function diagridFlow(index, { ecosystems = null, indirect = false } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const kinds = new Map(); // node id -> kind
  const linkValues = new Map(); // "source\0target" -> value
  const bump = (source, target) => {
    const key = `${source}\0${target}`;
    linkValues.set(key, (linkValues.get(key) || 0) + 1);
  };
  for (const [repo, uses] of index.usesByRepo) {
    const seen = new Set();
    for (const u of uses) {
      if (!indirect && !u.direct) continue;
      const pkg = index.packages.get(u.package);
      if (!pkg || pkg.category !== "diagrid" || !allowed(pkg.ecosystem) || seen.has(pkg.id)) continue;
      seen.add(pkg.id);
      kinds.set(repo, "repo");
      kinds.set(pkg.id, "diagrid");
      bump(repo, pkg.id);
      for (const dep of dependenciesOf(index, repo, pkg.id, { ecosystems })) {
        if (dep.category !== "dapr") continue;
        kinds.set(dep.package, "dapr");
        bump(pkg.id, dep.package);
      }
    }
  }
  const labelOf = (id, kind) => (kind === "repo" ? id : index.packages.get(id).name);
  const rank = { repo: 0, diagrid: 1, dapr: 2 };
  const nodes = [...kinds].map(([id, kind]) => ({ id, kind, label: labelOf(id, kind) }))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || cmp(lower(a.label), lower(b.label)) || cmp(a.id, b.id));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const links = [...linkValues].map(([key, value]) => {
    const [source, target] = key.split("\0");
    return { source, target, value };
  }).sort((a, b) => order.get(a.source) - order.get(b.source) || order.get(a.target) - order.get(b.target));
  return { nodes, links };
}
