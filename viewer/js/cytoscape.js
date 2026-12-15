// Shared lazy loader for Cytoscape.js and its layouts. fCoSE is always registered; CiSE only
// when asked for, because only the Dapr Clusters view uses it. A failed load is not cached.
const CYTOSCAPE_URL = "https://cdn.jsdelivr.net/npm/cytoscape@3.30.4/dist/cytoscape.esm.min.mjs";
const FCOSE_URL = "https://cdn.jsdelivr.net/npm/cytoscape-fcose@2.2.0/+esm";
const CISE_URL = "https://cdn.jsdelivr.net/npm/cytoscape-cise@2.0.1/+esm";

let base = null;
let ciseLoad = null;

const loadBase = () => {
  base ??= Promise.all([import(CYTOSCAPE_URL), import(FCOSE_URL)]).then(([cy, fcose]) => {
    const cytoscape = cy.default;
    cytoscape.use(fcose.default);
    return cytoscape;
  }).catch((err) => { base = null; throw err; });
  return base;
};

const loadCise = (cytoscape) => {
  ciseLoad ??= import(CISE_URL).then((mod) => {
    cytoscape.use(mod.default ?? mod);
    return true;
  }).catch(() => { ciseLoad = null; return false; });
  return ciseLoad;
};

// Resolves to { cytoscape, cise }. `cise` is true when the CiSE layout is registered, and false
// when it was not asked for or could not be loaded; Cytoscape.js itself failing rejects.
export async function loadCytoscape({ cise = false } = {}) {
  const cytoscape = await loadBase();
  return { cytoscape, cise: cise ? await loadCise(cytoscape) : false };
}
