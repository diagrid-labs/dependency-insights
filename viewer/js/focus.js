// Focus: the part of the dependency graph the graph views show. Pure; no DOM.
// It starts from one repo or one package and grows as the user expands nodes.
// Both the Cytoscape view and the p5 orbit view render from a Focus, so they show
// the same nodes for the same start and the same expands.
//
// Node ids: repos are "repo:<org/name>"; packages keep their purl id ("pkg:..."); the
// "+N more" placeholder is "more:<parent id>:<down|up>". The prefixes keep a repo and a
// package from ever sharing an id.
//
// Level rule: the start node is level 0. A node added by an expand, in either direction,
// gets the level of the node that was expanded plus 1. A node already in the focus keeps
// the level it got first. So level is the number of expand steps from the start, never
// negative, and the start is the only node at level 0. The orbit view draws one ring per
// level; the Cytoscape view uses the level only in its node data.
//
// Edges point from user to used: repo -> package, package -> package. A repo -> package
// edge carries direct: false when the repo uses the package only indirectly.
//
// Package children depend on the repo they are looked up in. Each package node keeps the
// set of repo contexts that reached it: a package added under a repo gets that repo, and
// passes it on to its own children. The null context means "every repo that uses it"
// (the start package, or one found from it). expandDown shows the union of the children
// over all contexts; when a new context reaches a package whose children are already
// shown, the children it adds are placed too. A package's versions are the union of the
// versions seen in its contexts.
import { compareVersions, dependenciesOf, usersOf } from "./data.js";

export const EXPAND_CAP = 60;
const CAT_ORDER = { diagrid: 0, dapr: 1, external: 2 };

export function repoNodeId(repoId) {
  return `repo:${repoId}`;
}

const byName = (a, b) => {
  const x = a.label.toLowerCase();
  const y = b.label.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};
const byCategoryThenName = (a, b) => (CAT_ORDER[a.category] ?? 9) - (CAT_ORDER[b.category] ?? 9) || byName(a, b);

export function createFocus(index, start = {}, { ecosystems = null } = {}) {
  const nodes = new Map(); // id -> node
  const edges = new Map(); // "from\0to" -> edge
  const contexts = new Map(); // package node id -> Set of repo ids (null = every repo using it)
  const versions = new Map(); // package node id -> Set of versions seen
  const expanded = new Set(); // "id\0down" / "id\0up"
  const pending = new Map(); // more node id -> {level, items}

  const addEdge = (from, to, extra = {}) => {
    const key = `${from}\0${to}`;
    if (!edges.has(key)) edges.set(key, { from, to, ...extra });
  };

  const repoNode = (repoId, level) => ({
    id: repoNodeId(repoId), kind: "repo", ref: repoId, label: repoId, category: null, ecosystem: null, level,
  });
  const pkgNode = (pkgId, level) => {
    const p = index.packages.get(pkgId);
    return {
      id: pkgId, kind: "package", ref: pkgId, label: p?.name ?? pkgId,
      category: p?.category ?? null, ecosystem: p?.ecosystem ?? null, level,
    };
  };

  const addVersions = (id, vs) => {
    if (!versions.has(id)) versions.set(id, new Set());
    for (const v of vs) if (v != null) versions.get(id).add(v);
  };

  // Records new repo contexts for a package node. If its children were already shown,
  // the children those contexts add are placed too.
  const addContexts = (id, ctxs) => {
    if (!contexts.has(id)) contexts.set(id, new Set());
    const set = contexts.get(id);
    const added = [];
    for (const c of ctxs) if (!set.has(c)) { set.add(c); added.push(c); }
    if (added.length && expanded.has(`${id}\0down`)) placeChildren(id, added);
  };

  // Candidate children of a package node for the given contexts.
  const childItems = (node, ctxs) => {
    const level = node.level + 1;
    const byPkg = new Map();
    for (const ctx of ctxs) {
      const repos = ctx != null ? [ctx] : usersOf(index, node.ref).map((u) => u.repo);
      for (const repo of repos) {
        for (const row of dependenciesOf(index, repo, node.ref, { ecosystems })) {
          let it = byPkg.get(row.package);
          if (!it) {
            it = { node: pkgNode(row.package, level), edge: { from: node.id, to: row.package }, ctxs: new Set(), versions: new Set() };
            byPkg.set(row.package, it);
          }
          it.ctxs.add(ctx);
          if (row.version != null) it.versions.add(row.version);
        }
      }
    }
    return [...byPkg.values()];
  };

  const placeChildren = (id, ctxs) => {
    const node = nodes.get(id);
    place(id, "down", node.level + 1, childItems(node, ctxs));
  };

  // Records what an item brings to a package node that is (or now is) in the focus.
  const absorb = (it) => {
    if (it.node.kind !== "package") return;
    addVersions(it.node.id, it.versions ?? []);
    addContexts(it.node.id, it.ctxs ?? []);
  };

  // Adds candidate items under parent: existing nodes only get an edge, new nodes are
  // capped at EXPAND_CAP with the rest parked behind one "+N more" node.
  // item: {node, edge: {from, to, extra}, ctxs?: Set, versions?: Set}
  const place = (parentId, dir, level, items, cap = EXPAND_CAP) => {
    const fresh = [];
    const known = [];
    for (const it of items) {
      if (nodes.has(it.node.id)) known.push(it);
      else fresh.push(it);
    }
    fresh.sort((a, b) => byCategoryThenName(a.node, b.node));
    const keep = fresh.slice(0, cap);
    const rest = fresh.slice(cap);
    for (const it of keep) {
      nodes.set(it.node.id, it.node);
      addEdge(it.edge.from, it.edge.to, it.edge.extra);
    }
    for (const it of known) addEdge(it.edge.from, it.edge.to, it.edge.extra);
    if (rest.length) {
      const id = `more:${parentId}:${dir}`;
      const p = pending.get(id) ?? { level, items: [] };
      for (const it of rest) {
        const same = p.items.find((x) => x.node.id === it.node.id);
        if (!same) { p.items.push(it); continue; }
        for (const c of it.ctxs ?? []) same.ctxs.add(c);
        for (const v of it.versions ?? []) same.versions.add(v);
      }
      pending.set(id, p);
      nodes.set(id, {
        id, kind: "more", ref: null, label: `+${p.items.length} more`, count: p.items.length,
        category: null, ecosystem: null, level: p.level,
      });
      addEdge(dir === "down" ? parentId : id, dir === "down" ? id : parentId);
    }
    // Contexts last: they can expand further, and the nodes above must be in place first.
    for (const it of keep) absorb(it);
    for (const it of known) absorb(it);
  };

  const expandMore = (id) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    nodes.delete(id);
    for (const key of [...edges.keys()]) {
      const e = edges.get(key);
      if (e.from === id || e.to === id) edges.delete(key);
    }
    place(id, "more", p.level, p.items, Infinity);
  };

  function expandDown(nodeId) {
    const node = nodes.get(nodeId);
    if (!node) return;
    if (node.kind === "more") { expandMore(nodeId); return; }
    const key = `${nodeId}\0down`;
    if (expanded.has(key)) return;
    expanded.add(key);
    if (node.kind === "repo") {
      const level = node.level + 1;
      const items = dependenciesOf(index, node.ref, null, { ecosystems }).map((row) => ({
        node: pkgNode(row.package, level),
        edge: { from: nodeId, to: row.package, extra: { direct: row.direct } },
        ctxs: new Set([node.ref]),
        versions: new Set(row.version != null ? [row.version] : []),
      }));
      place(nodeId, "down", level, items);
    } else {
      placeChildren(nodeId, [...(contexts.get(nodeId) ?? [null])]);
    }
  }

  function expandUp(nodeId) {
    const node = nodes.get(nodeId);
    if (!node) return;
    if (node.kind === "more") { expandMore(nodeId); return; }
    if (node.kind !== "package") return;
    const key = `${nodeId}\0up`;
    if (expanded.has(key)) return;
    expanded.add(key);
    const level = node.level + 1;
    const items = usersOf(index, node.ref).map((u) => ({
      node: repoNode(u.repo, level),
      edge: { from: repoNodeId(u.repo), to: nodeId, extra: { direct: u.direct } },
    }));
    place(nodeId, "up", level, items);
  }

  if (start.pkg != null && index.packages.has(start.pkg)) {
    nodes.set(start.pkg, pkgNode(start.pkg, 0));
    contexts.set(start.pkg, new Set([null]));
    addVersions(start.pkg, usersOf(index, start.pkg).flatMap((u) => u.versions));
    expandUp(start.pkg);
  } else if (start.repo != null && index.repos.has(start.repo)) {
    const id = repoNodeId(start.repo);
    nodes.set(id, repoNode(start.repo, 0));
    expandDown(id);
  }

  return {
    start: start.pkg != null && index.packages.has(start.pkg) ? start.pkg
      : start.repo != null && index.repos.has(start.repo) ? repoNodeId(start.repo) : null,
    expandDown,
    expandUp,
    nodes: () => [...nodes.values()].map((n) => (n.kind === "package"
      ? { ...n, versions: [...(versions.get(n.id) ?? [])].sort(compareVersions) }
      : { ...n })),
    edges: () => [...edges.values()].map((e) => ({ ...e })),
    has: (id) => nodes.has(id),
  };
}
