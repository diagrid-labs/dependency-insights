// d3-sankey, loaded on first use from the CDN. A failed load is not cached, so the next view retries.
const SANKEY_URL = "https://cdn.jsdelivr.net/npm/d3-sankey@0.12.3/+esm";

let sankey = null;
export function loadSankey() {
  sankey ??= import(SANKEY_URL).catch((err) => { sankey = null; throw err; });
  return sankey;
}
