// Pure data functions for the Landscape, Repos and Reuse views. No DOM.
import { ecoAllowed } from "./data.js";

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
