// D3, loaded on first use from the CDN. A failed load is not cached, so the next view retries.
// Loading it lazily keeps the rest of the viewer working when the CDN is unreachable.
const D3_URL = "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm";

let d3 = null;
export function loadD3() {
  d3 ??= import(D3_URL).catch((err) => { d3 = null; throw err; });
  return d3;
}
