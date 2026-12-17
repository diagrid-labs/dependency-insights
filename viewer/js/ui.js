// Pure helpers shared by the views. No DOM.
import { exportUrls } from "./data.js";

export const CATEGORIES = ["diagrid", "dapr", "external"];
export const CATEGORY_LABELS = { diagrid: "Diagrid", dapr: "Dapr", external: "External" };
const EXCLUDED_BY_DEFAULT = ["githubactions"];

// Versions as cell text: comma-separated, "?" for an unresolved version.
export function formatVersions(versions) {
  if (!versions || versions.length === 0) return "?";
  return versions.map((v) => (v == null ? "?" : String(v))).join(", ");
}

export function countLabel(n, one = "repo", many = "repos") {
  return `${n} ${n === 1 ? one : many}`;
}

// Which ecosystems are checked, given the hash value (null = default).
export function checkedEcosystems(eco, all) {
  if (eco == null) return all.filter((e) => !EXCLUDED_BY_DEFAULT.includes(e));
  const set = new Set(eco);
  return all.filter((e) => set.has(e));
}

// Hash value for a set of checked ecosystems: null when it equals the default.
export function ecoValue(checked, all) {
  const set = new Set(checked);
  const sorted = all.filter((e) => set.has(e));
  const def = checkedEcosystems(null, all);
  if (sorted.length === def.length && sorted.every((e, i) => e === def[i])) return null;
  return sorted;
}

// Whether every ecosystem, some of them or none is checked, for the select-all box.
export function allChecked(checked, all) {
  if (checked.length === 0) return "none";
  return checked.length === all.length ? "all" : "some";
}

// The ecosystems a click on the select-all box selects: nothing when everything was on, everything otherwise.
export function toggleAllValue(state, all) {
  return state === "all" ? [] : [...all];
}

export function checkedCategories(cat) {
  if (cat == null) return [...CATEGORIES];
  const set = new Set(cat);
  return CATEGORIES.filter((c) => set.has(c));
}

// Hash value for checked categories: null when all are checked.
export function catValue(checked) {
  const set = new Set(checked);
  const sorted = CATEGORIES.filter((c) => set.has(c));
  return sorted.length === CATEGORIES.length ? null : sorted;
}

// The connection range in the URL ("<start>-<end>"), clamped into `span` and ordered. Null when it
// cannot be read or when it covers the whole span, which is the same as no filter.
export function parseConn(text, span) {
  const m = /^(\d+)-(\d+)$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const clamp = (n) => Math.min(Math.max(n, span.min), span.max);
  const a = clamp(Number(m[1]));
  const b = clamp(Number(m[2]));
  const range = { min: Math.min(a, b), max: Math.max(a, b) };
  return formatConn(range, span) === null ? null : range;
}

// The URL value for a range: null when it covers the whole span, so the key is left out.
export function formatConn(range, span) {
  if (!range || (range.min <= span.min && range.max >= span.max)) return null;
  return `${range.min}-${range.max}`;
}

// What the Circle says when a connection range matches no repo. A range of one number reads
// "exactly N", never "between N and N".
export function connEmptyMessage(range) {
  if (range.min === range.max) return `No repo uses exactly ${countLabel(range.min, "Dapr package", "Dapr packages")}.`;
  return `No repo uses between ${range.min} and ${range.max} Dapr packages.`;
}

export function toggle(list, item, on) {
  const rest = list.filter((x) => x !== item);
  return on ? [...rest, item] : rest;
}

// The file the Export button downloads, or null when there is nothing to export.
export function exportFile(results) {
  const text = exportUrls(results);
  return text ? { filename: "repos.txt", type: "text/plain", text } : null;
}

// Delays fn until ms after the last call. cancel() drops a pending call;
// flush() runs a pending call now (and does nothing when none is pending).
export function debounce(fn, ms) {
  let t = null;
  let pending = null;
  const d = (...args) => {
    clearTimeout(t);
    pending = args;
    t = setTimeout(() => { t = null; const a = pending; pending = null; fn(...a); }, ms);
  };
  d.cancel = () => { clearTimeout(t); t = null; pending = null; };
  d.flush = () => {
    if (!pending) return;
    clearTimeout(t);
    t = null;
    const a = pending;
    pending = null;
    fn(...a);
  };
  return d;
}

// Users of a package grouped by org (the part of the repo id before "/"), orgs sorted,
// repo order kept. Returns [[org, users], ...].
export function groupByOrg(users) {
  const groups = new Map();
  for (const u of users) {
    const org = String(u.repo).split("/")[0];
    if (!groups.has(org)) groups.set(org, []);
    groups.get(org).push(u);
  }
  return [...groups].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// The drill-down path after selecting pkgId in column n: entries after n are dropped.
export function selectInColumn(path, n, pkgId) {
  return [...path.slice(0, n), pkgId];
}
