// Pure data functions for the views built on the index. No DOM.
//   Overview, Repos, Reuse   languageCounts, fingerprints, reuseBuckets, sharedCore
//   Dapr tab                 circleData
//   Diagrid and Dapr chains  chainFlow, diagridFlow
//   Overview family flow     familyFlow
//   Versions views           versionSpread
import { ecoAllowed, dependenciesOf, compareVersions, isPseudoVersion } from "./data.js";
import { DAPR_FAMILIES, ECOSYSTEM_ORDER } from "./palette.js";
import { pkgLabel, ECOSYSTEM_NAMES } from "./labels.js";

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

// Direct Dapr and Diagrid use per language: distinct packages, distinct repos using them directly,
// and the families of the packages. Rows follow ECOSYSTEM_ORDER; a language with neither is left out.
export function languageCounts(index, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const cells = new Map();
  for (const [repo, uses] of index.usesByRepo) {
    for (const u of uses) {
      if (!u.direct) continue;
      const pkg = index.packages.get(u.package);
      if (!pkg || (pkg.category !== "dapr" && pkg.category !== "diagrid") || !allowed(pkg.ecosystem)) continue;
      const key = `${pkg.ecosystem}\0${pkg.category}`;
      if (!cells.has(key)) cells.set(key, { packages: new Set(), repos: new Set(), families: new Set() });
      const c = cells.get(key);
      c.packages.add(pkg.id);
      c.repos.add(repo);
      if (pkg.family) c.families.add(pkg.family);
    }
  }
  const cell = (eco, cat) => {
    const c = cells.get(`${eco}\0${cat}`);
    return { packages: c ? c.packages.size : 0, repos: c ? c.repos.size : 0, families: c ? [...c.families].sort() : [] };
  };
  return ECOSYSTEM_ORDER
    .map((ecosystem) => ({ ecosystem, name: ECOSYSTEM_NAMES[ecosystem] ?? ecosystem, dapr: cell(ecosystem, "dapr"), diagrid: cell(ecosystem, "diagrid") }))
    .filter((r) => r.dapr.packages > 0 || r.diagrid.packages > 0);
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
      id: pkg.id, name: pkg.name, family: pkg.family ?? null, category: pkg.category, ecosystem: pkg.ecosystem, repoCount,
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
    packages: [...pkgs.values()].map((p) => ({ id: p.id, name: p.name, family: p.family, ecosystem: p.ecosystem, category: p.category }))
      .sort((a, b) => famRank(a.family) - famRank(b.family) || cmp(lower(a.name), lower(b.name)) || cmp(a.id, b.id)),
    lines: uses.map(({ repo, pkg }) => [repo, pkg.id]),
  };
}

// How many distinct packages each repo of a circleData result joins.
function connectionCounts(data) {
  const counts = new Map(data.repos.map((r) => [r.id, new Set()]));
  for (const [repo, pkg] of data.lines) counts.get(repo)?.add(pkg);
  return new Map([...counts].map(([id, pkgs]) => [id, pkgs.size]));
}

// The range the Circle's connection filter spans: 1 to the busiest repo's count, 1 to 1 when empty.
export function connectionSpan(data) {
  const counts = [...connectionCounts(data).values()];
  return { min: 1, max: counts.length ? Math.max(...counts) : 1 };
}

// A circleData result with only the repos whose connection count is within `range` (inclusive), only
// their lines, and only the packages those lines still reach. A null range changes nothing.
export function filterByConnections(data, range) {
  if (!range) return data;
  const counts = connectionCounts(data);
  const repos = data.repos.filter((r) => counts.get(r.id) >= range.min && counts.get(r.id) <= range.max);
  const keep = new Set(repos.map((r) => r.id));
  const lines = data.lines.filter(([repo]) => keep.has(repo));
  const reached = new Set(lines.map(([, pkg]) => pkg));
  return { repos, packages: data.packages.filter((p) => reached.has(p.id)), lines };
}

// Sankey data for the Diagrid and Dapr chains. A repo uses a middle-column package (of `category`)
// directly, or indirectly too when `indirect`. Each middle package links on to the packages it depends
// on at the version the repo uses (one hop of dependenciesOf), so a link is added once per repo.
//   diagrid  repo -> Diagrid package -> Dapr package, then external packages when buildsOnLimit > 0
//   dapr     repo -> Dapr package -> the Dapr packages it depends on ("via" nodes, id "via:<pkgId>")
// `family` keeps only middle packages of that family. The external column keeps the buildsOnLimit
// packages reached from the most middle packages; the rest fold into one "more:external" node.
export function chainFlow(index, { category, ecosystems = null, indirect = false, family = null, buildsOnLimit = 0 } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const daprChain = category === "dapr";
  const kinds = new Map(); // node id -> kind
  const linkValues = new Map(); // "source\0target" -> value
  const bump = (source, target) => {
    const key = `${source}\0${target}`;
    linkValues.set(key, (linkValues.get(key) || 0) + 1);
  };
  const external = new Map(); // external pkg id -> { middles: Set, counts: Map middle -> repos }
  for (const [repo, uses] of index.usesByRepo) {
    const seen = new Set();
    for (const u of uses) {
      if (!indirect && !u.direct) continue;
      const pkg = index.packages.get(u.package);
      if (!pkg || pkg.category !== category || !allowed(pkg.ecosystem) || seen.has(pkg.id)) continue;
      if (family != null && pkg.family !== family) continue;
      seen.add(pkg.id);
      kinds.set(repo, "repo");
      kinds.set(pkg.id, category);
      bump(repo, pkg.id);
      for (const dep of dependenciesOf(index, repo, pkg.id, { ecosystems })) {
        if (dep.category === "dapr" && dep.package !== pkg.id) {
          const id = daprChain ? `via:${dep.package}` : dep.package;
          kinds.set(id, daprChain ? "via" : "dapr");
          bump(pkg.id, id);
        } else if (dep.category === "external" && !daprChain && buildsOnLimit > 0) {
          if (!external.has(dep.package)) external.set(dep.package, { middles: new Set(), counts: new Map() });
          const e = external.get(dep.package);
          e.middles.add(pkg.id);
          e.counts.set(pkg.id, (e.counts.get(pkg.id) || 0) + 1);
        }
      }
    }
  }
  const nameOf = (id) => index.packages.get(id).name;
  const labels = new Map();
  const ranked = [...external].sort(([a, x], [b, y]) => y.middles.size - x.middles.size || cmp(lower(nameOf(a)), lower(nameOf(b))) || cmp(a, b));
  ranked.forEach(([id, e], i) => {
    const target = i < buildsOnLimit ? id : "more:external";
    kinds.set(target, i < buildsOnLimit ? "external" : "more");
    for (const [middle, n] of e.counts) {
      const key = `${middle}\0${target}`;
      linkValues.set(key, (linkValues.get(key) || 0) + n);
    }
  });
  if (ranked.length > buildsOnLimit) labels.set("more:external", `+${ranked.length - buildsOnLimit} more`);

  const labelOf = (id, kind) => {
    if (labels.has(id)) return labels.get(id);
    if (kind === "repo") return id;
    return nameOf(kind === "via" ? id.slice(4) : id);
  };
  const rank = { repo: 0, diagrid: 1, dapr: 1, via: 2, external: 3, more: 4 };
  if (!daprChain) rank.dapr = 2;
  // Package nodes also carry the language tag of Dapr and Diagrid packages, their drawn text, the full
  // tooltip text and their ecosystem, which is what the chain colours its links by. Repo nodes and the
  // folded "more" node have no ecosystem: "more" stands for packages of several.
  const extra = (id, kind) => {
    if (kind === "repo" || kind === "more") return {};
    const pkg = index.packages.get(kind === "via" ? id.slice(4) : id);
    const { tag, text, title } = pkgLabel(pkg);
    return { tag, text, title, ecosystem: pkg.ecosystem };
  };
  const nodes = [...kinds].map(([id, kind]) => ({ id, kind, label: labelOf(id, kind), ...extra(id, kind) }))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || cmp(lower(a.label), lower(b.label)) || cmp(a.id, b.id));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const links = [...linkValues].map(([key, value]) => {
    const [source, target] = key.split("\0");
    return { source, target, value };
  }).sort((a, b) => order.get(a.source) - order.get(b.source) || order.get(a.target) - order.get(b.target));
  return { nodes, links };
}

// Sankey data for the Overview: orgs -> Diagrid families -> Dapr families, in distinct repos. An org links to a
// family for its repos that use a package of it directly. A Diagrid family links to a Dapr family for repos whose
// direct use of a Diagrid package reaches a Dapr package of that family (one hop of dependenciesOf, as chainFlow).
// Node counts (`packages`, `repos`) are direct uses; org nodes have `repos` only. Every node has a hover `title`;
// a family reached only through a Diagrid package (no direct use) says so instead of showing zero counts.
export function familyFlow(index, { ecosystems = null } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const families = new Map(); // node id -> node under construction
  const orgs = new Map();
  const linkRepos = new Map(); // "source\0target" -> Set of repos
  const touch = (pkg) => {
    const id = `family:${pkg.family}`;
    if (!families.has(id)) {
      families.set(id, { id, kind: pkg.category, label: pkg.family, family: pkg.family, ecosystem: pkg.ecosystem, packages: new Set(), repos: new Set() });
    }
    return families.get(id);
  };
  const link = (source, target, repo) => {
    const key = `${source}\0${target}`;
    if (!linkRepos.has(key)) linkRepos.set(key, new Set());
    linkRepos.get(key).add(repo);
  };
  const ours = (pkg) => pkg && (pkg.category === "dapr" || pkg.category === "diagrid") && pkg.family && allowed(pkg.ecosystem);
  for (const [repo, uses] of index.usesByRepo) {
    const org = index.repos.get(repo)?.org;
    const orgId = org != null ? `org:${org}` : null;
    const diagrid = [];
    for (const u of uses) {
      const pkg = u.direct ? index.packages.get(u.package) : null;
      if (!ours(pkg)) continue;
      const node = touch(pkg);
      node.packages.add(pkg.id);
      node.repos.add(repo);
      if (orgId != null) {
        if (!orgs.has(orgId)) orgs.set(orgId, { id: orgId, kind: "org", label: org, org, repos: new Set() });
        orgs.get(orgId).repos.add(repo);
        link(orgId, node.id, repo);
      }
      if (pkg.category === "diagrid") diagrid.push(pkg);
    }
    for (const pkg of diagrid) {
      for (const dep of dependenciesOf(index, repo, pkg.id, { ecosystems })) {
        const target = dep.category === "dapr" ? index.packages.get(dep.package) : null;
        if (ours(target)) link(`family:${pkg.family}`, touch(target).id, repo);
      }
    }
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const rank = { org: 0, diagrid: 1, dapr: 2 };
  const nodes = [...orgs.values(), ...families.values()]
    .map((n) => {
      if (n.kind === "org") {
        return { id: n.id, kind: n.kind, label: n.label, org: n.org, repos: n.repos.size,
          title: `${n.label} · ${plural(n.repos.size, "repo", "repos")}` };
      }
      const title = n.repos.size === 0
        ? `${n.label} · used only through Diagrid packages`
        : `${n.label} · ${plural(n.packages.size, "package", "packages")} · ${plural(n.repos.size, "repo", "repos")}`;
      return { id: n.id, kind: n.kind, label: n.label, short: n.label.replace(/^(Dapr|Diagrid) /, ""), family: n.family, ecosystem: n.ecosystem, packages: n.packages.size, repos: n.repos.size, title };
    })
    .sort((a, b) => rank[a.kind] - rank[b.kind] || cmp(lower(a.label), lower(b.label)) || cmp(a.id, b.id));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const links = [...linkRepos].map(([key, repos]) => {
    const [source, target] = key.split("\0");
    return { source, target, value: repos.size };
  }).sort((a, b) => order.get(a.source) - order.get(b.source) || order.get(a.target) - order.get(b.target));
  return { nodes, links };
}

// One box per language for a network: the package nodes of each ecosystem, in ECOSYSTEM_ORDER.
// Repos get no box and ecosystems without a name or packages are left out.
export function languageGroups(nodes, index) {
  const byEco = new Map();
  for (const n of nodes) {
    const eco = index.packages.get(n.id)?.ecosystem;
    if (!eco || !ECOSYSTEM_NAMES[eco]) continue;
    if (!byEco.has(eco)) byEco.set(eco, []);
    byEco.get(eco).push(n.id);
  }
  return ECOSYSTEM_ORDER.filter((e) => byEco.has(e)).map((e) => ({ ecosystem: e, name: ECOSYSTEM_NAMES[e], ids: byEco.get(e) }));
}

export const diagridFlow = (index, opts = {}) => chainFlow(index, { ...opts, category: "diagrid" });

// Version spread for the Versions views: one row per package of `category` used by at least
// `minRepos` distinct repos (direct uses, or indirect too when `indirect`). `versions` holds the
// distinct versions, unpinned (null) first and then ascending. `dots` has one entry per repo and
// version; `spec` is the version range when the version is null. Rows sort by repo count, then name.
// A Maven snapshot is a moving build, not a release: it sorts below its own release but may be
// ahead of it. Like an unpinned range, it cannot honestly be placed against a point version.
const SNAPSHOT = /-snapshot$/i;

/** "behind", "current" (on or above the latest) or "uncomparable" for one use of a package. */
function dotState(version, latest) {
  if (latest == null || version == null) return "uncomparable";
  if (isPseudoVersion(version) || SNAPSHOT.test(version)) return "uncomparable";
  return compareVersions(version, latest.version) < 0 ? "behind" : "current";
}

/** The latest the reader asked for: the pre-release one when rc is on, otherwise the stable one. */
function activeLatest(pkg, rc) {
  const latest = pkg.latest;
  if (!latest) return null;
  const chosen = rc ? (latest.prerelease ?? latest.stable) : latest.stable;
  return chosen ? { version: chosen.version, publishedAt: chosen.publishedAt ?? null } : null;
}

export function versionSpread(index, { category, ecosystems = null, indirect = false, rc = false, minRepos = 1 } = {}) {
  const allowed = ecoAllowed(ecosystems);
  const rows = [];
  for (const pkg of index.packages.values()) {
    if (pkg.category !== category || !allowed(pkg.ecosystem)) continue;
    const latest = activeLatest(pkg, rc);
    const dots = [];
    const seen = new Set();
    for (const u of index.usesByPkg.get(pkg.id) || []) {
      if (!indirect && !u.direct) continue;
      // A repo cannot bump a package it publishes itself, so that dot is not work to do.
      if ((index.repos.get(u.repo)?.produces ?? []).includes(pkg.id)) continue;
      const version = u.version ?? null;
      const key = `${u.repo}\0${version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dots.push({ repo: u.repo, version, spec: version == null ? (u.versionSpec ?? null) : null,
                  state: dotState(version, latest) });
    }
    const repos = new Set(dots.map((d) => d.repo));
    if (repos.size < minRepos) continue;
    const versions = [...new Set(dots.map((d) => d.version))]
      .sort((a, b) => (a == null ? (b == null ? 0 : -1) : b == null ? 1 : compareVersions(a, b)));
    dots.sort((a, b) => versions.indexOf(a.version) - versions.indexOf(b.version) || cmp(a.repo, b.repo));
    const behindRepos = new Set(dots.filter((d) => d.state === "behind").map((d) => d.repo)).size;
    // A repo counts as not compared only when none of its dots could be placed, so the three
    // numbers never double-count a repo that sits on two versions.
    const uncomparable = [...repos].filter((repo) =>
      dots.every((d) => d.repo !== repo || d.state === "uncomparable")).length;
    rows.push({ id: pkg.id, name: pkg.name, family: pkg.family ?? null, ecosystem: pkg.ecosystem,
                versions, dots, latest, behindRepos, repoCount: repos.size, uncomparable });
  }
  return rows.sort((a, b) => b.behindRepos - a.behindRepos || b.repoCount - a.repoCount
    || cmp(lower(a.name), lower(b.name)) || cmp(a.id, b.id));
}
