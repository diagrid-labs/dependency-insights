// Shared find: matching and listener plumbing. Pure apart from reportMatches.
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
