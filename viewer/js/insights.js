// Pure data functions for the views built on the index. No DOM.
//   Overview, Repos, Reuse   landscapeTree, fingerprints, reuseBuckets, sharedCore
//   Dapr tab                 circleData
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
