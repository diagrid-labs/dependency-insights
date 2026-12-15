// URL hash state: pure functions, no DOM.
const DEFAULTS = { view: "overview", repo: null, pkg: null, q: "", eco: null, cat: null, direct: false, path: [],
  sub: null, family: null, indirect: false, log: false, find: "" };

const enc = encodeURIComponent;
const dec = (s) => {
  try { return decodeURIComponent(s); } catch { return s; }
};
const list = (s) => (s === "" ? [] : s.split(",").map(dec));

export function parse(hash = "") {
  const out = { ...DEFAULTS, path: [] };
  const body = String(hash).replace(/^#/, "");
  for (const part of body.split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const key = i < 0 ? part : part.slice(0, i);
    const raw = i < 0 ? "" : part.slice(i + 1);
    switch (key) {
      case "view": case "repo": case "pkg": case "q": case "sub": case "family": case "find":
        out[key] = dec(raw);
        break;
      case "eco": case "cat": case "path":
        out[key] = list(raw);
        break;
      case "direct": case "indirect": case "log":
        out[key] = raw === "1";
        break;
    }
  }
  if (!out.view) out.view = DEFAULTS.view;
  return out;
}

export function format(s) {
  const o = { ...DEFAULTS, ...s };
  const parts = [`view=${enc(o.view || DEFAULTS.view)}`];
  if (o.repo != null) parts.push(`repo=${enc(o.repo)}`);
  if (o.pkg != null) parts.push(`pkg=${enc(o.pkg)}`);
  if (o.sub != null) parts.push(`sub=${enc(o.sub)}`);
  if (o.family != null) parts.push(`family=${enc(o.family)}`);
  if (o.q) parts.push(`q=${enc(o.q)}`);
  if (o.find) parts.push(`find=${enc(o.find)}`);
  if (o.eco != null) parts.push(`eco=${o.eco.map(enc).join(",")}`);
  if (o.cat != null) parts.push(`cat=${o.cat.map(enc).join(",")}`);
  if (o.direct) parts.push("direct=1");
  if (o.indirect) parts.push("indirect=1");
  if (o.log) parts.push("log=1");
  if (o.path && o.path.length) parts.push(`path=${o.path.map(enc).join(",")}`);
  return `#${parts.join("&")}`;
}

// Click handler for a hash link whose target is built from the hash as it is when the click happens, not as it
// was at render time: typing in the find box rewrites the hash without re-rendering. `change(live)` returns the
// next state. Modified clicks fall through to the link's own href.
export function liveLink(change) {
  return (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    location.hash = format(change(parse(location.hash)));
  };
}
