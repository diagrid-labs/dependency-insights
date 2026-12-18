import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIndex } from "../js/data.js";
import { languageCounts, fingerprints, reuseBuckets, sharedCore, circleData, languageGroups, diagridFlow, chainFlow, versionSpread, familyFlow, connectionSpan, filterByConnections } from "../js/insights.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/insights.json", import.meta.url), "utf8"));
const ix = buildIndex(fixture);

test("languageCounts counts direct Dapr and Diagrid use per language", () => {
  assert.deepEqual(languageCounts(ix), [
    { ecosystem: "nuget", name: ".NET",
      dapr: { packages: 1, repos: 2, families: ["Dapr .NET"] },
      diagrid: { packages: 0, repos: 0, families: [] } },
    { ecosystem: "pypi", name: "Python",
      dapr: { packages: 2, repos: 1, families: ["Dapr Agents", "Dapr Python"] },
      diagrid: { packages: 1, repos: 1, families: ["Diagrid Python"] } },
  ]);
});
test("languageCounts empty under an npm-only filter", () => {
  assert.deepEqual(languageCounts(ix, { ecosystems: ["npm"] }), []);
});
test("fingerprints", () => {
  const f = fingerprints(ix);
  assert.deepEqual(f.map((r) => [r.repo, r.total]), [["o1/a", 4], ["o1/b", 3], ["o1/c", 3], ["o2/d", 2], ["o2/e", 1]]);
  assert.deepEqual(f[0].byEcosystem, { pypi: 4 });
  assert.equal(f[0].diagrid, true); assert.equal(f[0].dapr, true);
  assert.equal(f[3].dapr, false);
});
test("reuseBuckets", () => {
  const b = reuseBuckets(ix);
  assert.deepEqual(b.map((x) => x.count), [2, 4, 1, 0, 0, 0]);
  assert.deepEqual(b[2].packages, ["pkg:pypi/httpx"]);
  assert.deepEqual(b.map((x) => x.label), ["1", "2", "3–4", "5–9", "10–19", "20+"]);
  assert.equal(b[5].max, Infinity);
});
test("sharedCore lists ours first", () => {
  const s = sharedCore(ix, { minRepos: 2 });
  assert.deepEqual(s.ours.map((r) => r.name), ["dapr", "dapr-agents", "Dapr.Client"]);
  assert.deepEqual(s.external.map((r) => r.name), ["httpx", "left-pad"]);
  assert.equal(s.externalTotal, 2);
  assert.equal(sharedCore(ix, { minRepos: 2, externalLimit: 1 }).external.length, 1);
  assert.deepEqual(sharedCore(ix).ours, []);
});

test("circleData", () => {
  const c = circleData(ix);
  assert.deepEqual(c.repos.map((r) => r.id), ["o1/b", "o1/c", "o2/e"]);
  assert.equal(c.lines.length, 4);
});

test("diagridFlow follows version-matched links one hop", () => {
  const f = diagridFlow(ix);
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["repo", "o1/a"], ["diagrid", "pkg:pypi/diagrid"], ["dapr", "pkg:pypi/dapr"], ["dapr", "pkg:pypi/dapr-agents"]]);
  assert.deepEqual(f.links, [
    { source: "o1/a", target: "pkg:pypi/diagrid", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr-agents", value: 1 }]);
});
test("diagridFlow empty under an npm-only filter", () => {
  assert.deepEqual(diagridFlow(ix, { ecosystems: ["npm"] }), { nodes: [], links: [] });
});

// ---- ecosystem filter and indirect flow regressions ----

const NPM = { ecosystems: ["npm"] };

test("an npm-only filter leaves npm usage and no Dapr data", () => {
  // npm has one package, left-pad (external), used by o1/b and o2/d.
  assert.deepEqual(fingerprints(ix, NPM), [
    { repo: "o1/b", total: 1, byEcosystem: { npm: 1 }, diagrid: false, dapr: false },
    { repo: "o2/d", total: 1, byEcosystem: { npm: 1 }, diagrid: false, dapr: false }]);
  assert.deepEqual(reuseBuckets(ix, NPM).map((b) => [b.label, b.count, b.packages]),
    [["1", 0, []], ["2", 1, ["pkg:npm/left-pad"]], ["3–4", 0, []], ["5–9", 0, []], ["10–19", 0, []], ["20+", 0, []]]);
  assert.deepEqual(sharedCore(ix, { ...NPM, minRepos: 2 }), {
    ours: [],
    external: [{ id: "pkg:npm/left-pad", name: "left-pad", family: null, category: "external", ecosystem: "npm", repoCount: 2 }],
    externalTotal: 1,
  });
  assert.deepEqual(circleData(ix, NPM), { repos: [], packages: [], lines: [] });
});

// o2/d uses the Diagrid package only through another package, so only `indirect` shows it.
const indirectIx = buildIndex({
  ...fixture,
  uses: [...fixture.uses, { repo: "o2/d", package: "pkg:pypi/diagrid", version: "1.0", versionSpec: null, direct: false, source: "sbom" }],
});

test("diagridFlow adds repos that use a Diagrid package indirectly only when asked", () => {
  assert.deepEqual(diagridFlow(indirectIx).nodes.filter((n) => n.kind === "repo").map((n) => n.id), ["o1/a"]);
  const f = diagridFlow(indirectIx, { indirect: true });
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["repo", "o1/a"], ["repo", "o2/d"], ["diagrid", "pkg:pypi/diagrid"], ["dapr", "pkg:pypi/dapr"], ["dapr", "pkg:pypi/dapr-agents"]]);
  assert.deepEqual(f.links, [
    { source: "o1/a", target: "pkg:pypi/diagrid", value: 1 },
    { source: "o2/d", target: "pkg:pypi/diagrid", value: 1 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr", value: 2 },
    { source: "pkg:pypi/diagrid", target: "pkg:pypi/dapr-agents", value: 2 }]);
});

test("diagridFlow with indirect on the plain fixture", () => {
  assert.deepEqual(diagridFlow(ix, { indirect: true }), diagridFlow(ix));
});

// ---- chainFlow ----

test("chainFlow dapr gives via nodes their own id", () => {
  const f = chainFlow(ix, { category: "dapr" });
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["repo", "o1/b"], ["repo", "o1/c"], ["repo", "o2/e"],
    ["dapr", "pkg:pypi/dapr"], ["dapr", "pkg:pypi/dapr-agents"], ["dapr", "pkg:nuget/dapr.client"],
    ["via", "via:pkg:nuget/dapr.common"]]);
  assert.deepEqual(f.links.find((l) => l.target === "via:pkg:nuget/dapr.common"),
    { source: "pkg:nuget/dapr.client", target: "via:pkg:nuget/dapr.common", value: 1 });
  assert.equal(f.nodes.find((n) => n.kind === "via").label, "Dapr.Common");
});
test("chainFlow dapr family filter", () => {
  assert.deepEqual(chainFlow(ix, { category: "dapr", family: "Dapr Python" }).nodes.map((n) => n.id),
    ["o1/c", "pkg:pypi/dapr"]);
});
test("chainFlow empty under an npm-only filter", () => {
  assert.deepEqual(chainFlow(ix, { category: "dapr", ecosystems: ["npm"] }), { nodes: [], links: [] });
});
test("chainFlow dapr counts indirect uses only when asked", () => {
  assert.equal(chainFlow(ix, { category: "dapr" }).nodes.some((n) => n.id === "o1/a"), false);
  assert.equal(chainFlow(ix, { category: "dapr", indirect: true }).nodes.some((n) => n.id === "o1/a"), true);
});
test("diagridFlow without buildsOnLimit has no external nodes", () => {
  assert.equal(chainFlow(ix, { category: "diagrid", buildsOnLimit: 5 }).nodes.some((n) => n.kind === "external"), false);
});

// One Diagrid package, used by two repos, that links to three external packages.
const ext = (id, name) => ({ id, ecosystem: "pypi", name, category: "external", family: null });
const buildsOnIx = buildIndex({
  ...fixture,
  packages: [...fixture.packages, ext("pkg:pypi/aaa", "aaa"), ext("pkg:pypi/bbb", "bbb"), ext("pkg:pypi/ccc", "ccc")],
  uses: [...fixture.uses, { repo: "o2/d", package: "pkg:pypi/diagrid", version: "1.0", versionSpec: null, direct: true, source: "sbom" }],
  links: [...fixture.links, ...["aaa", "bbb", "ccc"].map((n) => (
    { repo: null, from: "pkg:pypi/diagrid", fromVersion: "1.0", to: `pkg:pypi/${n}`, toVersion: "1", source: "deps.dev" }))],
});

test("chainFlow diagrid folds Builds-on packages past the limit into one more node", () => {
  const f = chainFlow(buildsOnIx, { category: "diagrid", buildsOnLimit: 2 });
  assert.deepEqual(f.nodes.filter((n) => n.kind === "external" || n.kind === "more").map((n) => [n.kind, n.id, n.label]), [
    ["external", "pkg:pypi/aaa", "aaa"], ["external", "pkg:pypi/bbb", "bbb"], ["more", "more:external", "+1 more"]]);
  assert.deepEqual(f.links.filter((l) => l.source === "pkg:pypi/diagrid" && !l.target.startsWith("pkg:pypi/dapr")).map((l) => [l.target, l.value]),
    [["pkg:pypi/aaa", 2], ["pkg:pypi/bbb", 2], ["more:external", 2]]);
});
test("chainFlow diagrid keeps every Builds-on package under the limit and none at 0", () => {
  const all = chainFlow(buildsOnIx, { category: "diagrid", buildsOnLimit: 5 });
  assert.equal(all.nodes.filter((n) => n.kind === "external").length, 3);
  assert.equal(all.nodes.some((n) => n.kind === "more"), false);
  assert.equal(chainFlow(buildsOnIx, { category: "diagrid" }).nodes.some((n) => n.kind === "external"), false);
});

test("versionSpread direct, including packages used by a single repo", () => {
  const v = versionSpread(ix, { category: "dapr" });
  assert.deepEqual(v.map((r) => [r.name, r.versions]),
    [["Dapr.Client", ["1.15", "1.16"]], ["dapr", ["1.16"]], ["dapr-agents", ["0.9"]]]);
});
test("versionSpread with indirect", () => {
  assert.deepEqual(versionSpread(ix, { category: "dapr", indirect: true }).map((r) => r.name),
    ["dapr", "dapr-agents", "Dapr.Client", "Dapr.Common"]);
});
test("versionSpread puts unpinned uses in their own column", () => {
  const mini = buildIndex({
    repos: [{ id: "o/a", org: "o" }, { id: "o/b", org: "o" }],
    packages: [{ id: "pkg:npm/x", ecosystem: "npm", name: "x", category: "dapr", family: "Dapr JS" }],
    uses: [
      { repo: "o/a", package: "pkg:npm/x", version: "1.0", versionSpec: null, direct: true, source: "sbom" },
      { repo: "o/b", package: "pkg:npm/x", version: null, versionSpec: "^1", direct: true, source: "sbom" },
    ],
    links: [],
  });
  const [row] = versionSpread(mini, { category: "dapr" });
  assert.deepEqual(row.versions, [null, "1.0"]);
  assert.deepEqual(row.dots.find((d) => d.version == null),
    { repo: "o/b", version: null, spec: "^1", state: "uncomparable" });
});
test("versionSpread empty under an npm-only filter", () => {
  assert.deepEqual(versionSpread(ix, { category: "dapr", ecosystems: ["npm"] }), []);
});

test("shared-core rows carry the family, so titles read name, family, id", () => {
  const core = sharedCore(ix, { ecosystems: null, externalLimit: Infinity });
  for (const r of [...core.ours, ...core.external]) assert.equal(r.family, ix.packages.get(r.id).family ?? null);
});

test("languageGroups: one box per ecosystem in order, packages only, repos left out", () => {
  const flow = chainFlow(ix, { category: "diagrid" });
  const groups = languageGroups(flow.nodes, ix);
  assert.ok(groups.length > 0);
  const order = ["nuget", "pypi", "npm", "maven", "golang", "cargo"];
  const seen = groups.map((g) => g.ecosystem);
  assert.deepEqual(seen, order.filter((e) => seen.includes(e)));
  const grouped = groups.flatMap((g) => g.ids);
  assert.deepEqual(grouped.sort(), flow.nodes.filter((n) => n.kind !== "repo").map((n) => n.id).sort());
  for (const g of groups) for (const id of g.ids) assert.equal(ix.packages.get(id).ecosystem, g.ecosystem);
  assert.ok(groups.every((g) => g.name && g.ids.length));
});

// ---- familyFlow ----

test("familyFlow links orgs to families and Diagrid to Dapr families, in repos", () => {
  const f = familyFlow(ix);
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.id]), [
    ["org", "org:o1"], ["org", "org:o2"],
    ["diagrid", "family:Diagrid Python"],
    ["dapr", "family:Dapr .NET"], ["dapr", "family:Dapr Agents"], ["dapr", "family:Dapr Python"]]);
  const v = (s, t) => f.links.find((l) => l.source === s && l.target === t)?.value;
  assert.equal(v("org:o1", "family:Diagrid Python"), 1);
  assert.equal(v("org:o1", "family:Dapr .NET"), 1);
  assert.equal(v("org:o2", "family:Dapr .NET"), 1);
  assert.equal(v("family:Diagrid Python", "family:Dapr Python"), 1);
});
test("familyFlow family nodes carry a short name that is unique within a column", () => {
  {
    const f = familyFlow(ix);
    const families = f.nodes.filter((n) => n.family);
    assert.ok(families.length);
    for (const n of families) assert.equal(n.short, n.label.replace(/^(Dapr|Diagrid) /, ""));
    for (const kind of ["diagrid", "dapr"]) {
      const shorts = families.filter((n) => n.kind === kind).map((n) => n.short);
      assert.equal(new Set(shorts).size, shorts.length);
    }
    assert.ok(f.nodes.filter((n) => n.kind === "org").every((n) => n.short === undefined));
  }
});
test("familyFlow reaches Dapr families through Diagrid packages", () => {
  const f = familyFlow(ix);
  assert.equal(f.links.find((l) => l.source === "family:Diagrid Python" && l.target === "family:Dapr Agents")?.value, 1);
});
test("familyFlow empty under an npm-only filter", () => {
  assert.deepEqual(familyFlow(ix, { ecosystems: ["npm"] }), { nodes: [], links: [] });
});
test("familyFlow nodes carry direct package and repo counts", () => {
  const n = (id) => familyFlow(ix).nodes.find((x) => x.id === id);
  assert.deepEqual([n("family:Dapr .NET").packages, n("family:Dapr .NET").repos], [1, 2]);
  assert.deepEqual([n("org:o1").packages, n("org:o1").repos], [undefined, 3]);
  assert.equal(n("family:Diagrid Python").ecosystem, "pypi");
});

test("familyFlow explains a Dapr family reached only through a Diagrid package", () => {
  const pkg = (eco, name, category, family) => ({ id: `pkg:${eco}/${name}`, ecosystem: eco, name, category, family });
  const use = (repo, p, direct) => ({ repo, package: p, version: "1.0", versionSpec: null, direct, source: "sbom" });
  const only = buildIndex({
    generatedAt: "2026-12-15T00:00:00Z",
    orgs: ["o1"],
    repos: [{ id: "o1/a", org: "o1", url: "https://github.com/o1/a", language: "Python", ref: "main", sha: "a", status: "ok" }],
    packages: [pkg("pypi", "diagrid", "diagrid", "Diagrid Python"), pkg("pypi", "dapr-agents", "dapr", "Dapr Agents")],
    uses: [use("o1/a", "pkg:pypi/diagrid", true), use("o1/a", "pkg:pypi/dapr-agents", false)],
    links: [{ repo: null, from: "pkg:pypi/diagrid", fromVersion: "1.0", to: "pkg:pypi/dapr-agents", toVersion: "1.0", source: "deps.dev" }],
  });
  const f = familyFlow(only);
  const node = f.nodes.find((x) => x.id === "family:Dapr Agents");
  assert.equal(node.kind, "dapr");
  assert.equal(node.title, "Dapr Agents · used only through Diagrid packages");
  assert.equal(f.links.some((l) => l.target === node.id && l.source.startsWith("org:")), false);
  assert.equal(f.links.find((l) => l.target === node.id)?.value, 1);
  assert.equal(f.nodes.find((x) => x.id === "family:Diagrid Python").title, "Diagrid Python · 1 package · 1 repo");
});
test("familyFlow skips the org node and link for a repo without an org", () => {
  const raw = JSON.parse(JSON.stringify(fixture));
  for (const r of raw.repos) if (r.id === "o1/b") r.org = null;
  const f = familyFlow(buildIndex(raw));
  assert.equal(f.nodes.some((n) => n.id.includes("undefined") || n.id.includes("null")), false);
  assert.equal(f.nodes.find((n) => n.id === "org:o1").repos, 2);
  assert.equal(f.nodes.find((n) => n.id === "family:Dapr .NET").repos, 2);
});

// ---- ecosystem on flow nodes and version rows ----

test("chainFlow package nodes carry their ecosystem", () => {
  const flow = chainFlow(ix, { category: "dapr" });
  const pkg = flow.nodes.find((n) => n.kind === "dapr");
  assert.equal(pkg.ecosystem, ix.packages.get(pkg.id).ecosystem);
  const via = flow.nodes.find((n) => n.kind === "via");
  assert.equal(via.ecosystem, ix.packages.get(via.id.slice(4)).ecosystem);
  assert.equal(flow.nodes.find((n) => n.kind === "repo").ecosystem, undefined);
});

test("the folded external node has no ecosystem", () => {
  const flow = chainFlow(buildsOnIx, { category: "diagrid", buildsOnLimit: 2 });
  const more = flow.nodes.find((n) => n.kind === "more");
  assert.equal(more.ecosystem, undefined);
  assert.equal(flow.nodes.find((n) => n.kind === "external").ecosystem, "pypi");
});

test("versionSpread rows carry their ecosystem", () => {
  const rows = versionSpread(ix, { category: "dapr" });
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.ecosystem === ix.packages.get(r.id).ecosystem));
});

// ---- Circle connection range ----

const countsOf = (data) => data.repos.map((r) => new Set(data.lines.filter(([x]) => x === r.id).map(([, y]) => y)).size);

test("connectionSpan is 1 to the highest package count of a repo", () => {
  const data = circleData(ix);
  assert.deepEqual(connectionSpan(data), { min: 1, max: Math.max(...countsOf(data)) });
});

test("connectionSpan of no repos is 1 to 1", () => {
  assert.deepEqual(connectionSpan({ repos: [], packages: [], lines: [] }), { min: 1, max: 1 });
});

test("filterByConnections keeps repos in range and drops packages left with no line", () => {
  const data = circleData(ix);
  const out = filterByConnections(data, { min: 1, max: 1 });
  assert.ok(out.repos.length > 0);
  assert.ok(countsOf(out).every((n) => n === 1));
  assert.ok(out.packages.every((p) => out.lines.some(([, y]) => y === p.id)));
  assert.ok(out.lines.every(([r]) => out.repos.some((x) => x.id === r)));
});

test("filterByConnections with no range returns the data unchanged", () => {
  const data = circleData(ix);
  assert.deepEqual(filterByConnections(data, null), data);
});

test("filterByConnections can empty the circle", () => {
  const data = circleData(ix);
  const out = filterByConnections(data, { min: 99, max: 99 });
  assert.deepEqual([out.repos, out.packages, out.lines], [[], [], []]);
});

// ---- versionSpread: latest published version, who is behind, and packages a repo publishes ----

const use = (repo, pkg, version, spec = null, direct = true) =>
  ({ repo, package: pkg, version, versionSpec: spec, direct, source: "sbom" });
const daprPkg = (name, latest) => ({
  id: `pkg:pypi/${name}`, ecosystem: "pypi", name, category: "dapr", family: "Dapr Python",
  ...(latest ? { latest } : {}),
});
const release = (version, publishedAt = null) => ({ version, publishedAt });

const WF_LATEST = { stable: release("1.19.1", "2026-11-10T00:00:00Z"), prerelease: release("1.20.0-rc.1", "2026-12-09T00:00:00Z") };

const spreadIx = buildIndex({
  repos: [
    { id: "o/a", org: "o", status: "ok" }, { id: "o/b", org: "o", status: "ok" },
    { id: "o/c", org: "o", status: "ok" }, { id: "o/d", org: "o", status: "ok" },
    { id: "o/pub", org: "o", status: "ok", produces: ["pkg:pypi/own"] },
  ],
  packages: [
    daprPkg("wf", WF_LATEST),
    daprPkg("solo", { stable: release("2.0.0"), prerelease: release("2.0.0") }),
    daprPkg("nolatest", null),
    daprPkg("own", { stable: release("9.0.0"), prerelease: null }),
  ],
  uses: [
    use("o/a", "pkg:pypi/wf", "1.18.0"), use("o/b", "pkg:pypi/wf", "1.19.1"),
    use("o/c", "pkg:pypi/wf", null, "^1"), use("o/d", "pkg:pypi/wf", "0.5.0-SNAPSHOT"),
    use("o/a", "pkg:pypi/solo", "1.0.0"),
    use("o/a", "pkg:pypi/nolatest", "1.0.0"), use("o/b", "pkg:pypi/nolatest", "2.0.0"),
    use("o/pub", "pkg:pypi/own", "0.1.0"),
  ],
  links: [],
});
const rowFor = (name, opts = {}) => versionSpread(spreadIx, { category: "dapr", ...opts }).find((r) => r.name === name);
const stateOf = (row, repo) => row.dots.find((d) => d.repo === repo).state;

test("versionSpread counts repos behind the stable latest", () => {
  const row = rowFor("wf");
  assert.deepEqual(row.latest, release("1.19.1", "2026-11-10T00:00:00Z"));
  assert.equal(row.behindRepos, 1);
  assert.equal(row.repoCount, 4);
  assert.equal(stateOf(row, "o/a"), "behind");
});

test("versionSpread calls a dot on the latest current", () => {
  assert.equal(stateOf(rowFor("wf"), "o/b"), "current");
});

test("versionSpread will not compare an unpinned dot", () => {
  assert.equal(stateOf(rowFor("wf"), "o/c"), "uncomparable");
});

test("versionSpread will not compare a snapshot dot", () => {
  assert.equal(stateOf(rowFor("wf"), "o/d"), "uncomparable");
});

test("versionSpread counts the uncomparable dots on the row", () => {
  assert.equal(rowFor("wf").uncomparable, 2);
});

test("versionSpread rc moves the latest to the pre-release", () => {
  const row = rowFor("wf", { rc: true });
  assert.deepEqual(row.latest, release("1.20.0-rc.1", "2026-12-09T00:00:00Z"));
  assert.equal(row.behindRepos, 2);
  assert.equal(stateOf(row, "o/b"), "behind");
});

test("versionSpread keeps a package used by one repo", () => {
  assert.equal(rowFor("solo").repoCount, 1);
});

test("versionSpread leaves a row without a latest uncounted", () => {
  const row = rowFor("nolatest");
  assert.equal(row.latest, null);
  assert.equal(row.behindRepos, 0);
  assert.deepEqual(row.dots.map((d) => d.state), ["uncomparable", "uncomparable"]);
});

test("versionSpread drops a row when its only repo publishes the package", () => {
  assert.equal(rowFor("own"), undefined);
});

test("versionSpread sorts by repos behind, then by repos using", () => {
  // wf and solo both have one repo behind; wf has four repos, so it comes first.
  assert.deepEqual(versionSpread(spreadIx, { category: "dapr" }).map((r) => [r.name, r.behindRepos]),
    [["wf", 1], ["solo", 1], ["nolatest", 0]]);
});

test("versionSpread will not compare a go pseudo-version", () => {
  const ix = buildIndex({
    repos: [{ id: "o/a", org: "o", status: "ok" }],
    packages: [{ id: "pkg:golang/github.com/dapr/go-sdk", ecosystem: "golang", name: "github.com/dapr/go-sdk",
                 category: "dapr", family: "Dapr Go", latest: { stable: release("v1.16.0"), prerelease: null } }],
    uses: [use("o/a", "pkg:golang/github.com/dapr/go-sdk", "v0.0.0-20261210092814-440a6acce2c3")],
    links: [],
  });
  const [row] = versionSpread(ix, { category: "dapr" });
  assert.equal(row.dots[0].state, "uncomparable");
  assert.equal(row.behindRepos, 0);
});

test("versionSpread counts a repo on two versions behind once", () => {
  const ix = buildIndex({
    repos: [{ id: "o/a", org: "o", status: "ok" }],
    packages: [daprPkg("wf", WF_LATEST)],
    uses: [use("o/a", "pkg:pypi/wf", "1.18.0"), use("o/a", "pkg:pypi/wf", "1.19.1")],
    links: [],
  });
  const [row] = versionSpread(ix, { category: "dapr" });
  assert.equal(row.behindRepos, 1);
  assert.equal(row.repoCount, 1);
  assert.deepEqual(row.dots.map((d) => d.state), ["behind", "current"]);
});

test("versionSpread calls a dot above the active latest current", () => {
  const ix = buildIndex({
    repos: [{ id: "o/a", org: "o", status: "ok" }],
    packages: [daprPkg("wf", WF_LATEST)],
    uses: [use("o/a", "pkg:pypi/wf", "1.20.0-rc.1")],
    links: [],
  });
  assert.equal(versionSpread(ix, { category: "dapr" })[0].dots[0].state, "current");
});

test("versionSpread counts indirect dots when indirect is on", () => {
  const ix = buildIndex({
    repos: [{ id: "o/a", org: "o", status: "ok" }],
    packages: [daprPkg("wf", WF_LATEST)],
    uses: [use("o/a", "pkg:pypi/wf", "1.18.0", null, false)],
    links: [],
  });
  assert.equal(versionSpread(ix, { category: "dapr" }).length, 0);
  assert.equal(versionSpread(ix, { category: "dapr", indirect: true })[0].behindRepos, 1);
});

test("versionSpread drops only the publishing repo's dot, keeping the row", () => {
  const ix = buildIndex({
    repos: [{ id: "o/a", org: "o", status: "ok" }, { id: "o/pub", org: "o", status: "ok", produces: ["pkg:pypi/wf"] }],
    packages: [daprPkg("wf", WF_LATEST)],
    uses: [use("o/a", "pkg:pypi/wf", "1.18.0"), use("o/pub", "pkg:pypi/wf", "1.0.0")],
    links: [],
  });
  const [row] = versionSpread(ix, { category: "dapr" });
  assert.deepEqual(row.dots.map((d) => d.repo), ["o/a"]);
  assert.equal(row.repoCount, 1);
});
