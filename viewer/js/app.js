// Viewer shell: loads the graph, draws the top bar and routes the URL hash to a view.
//
// View contract: every view module exports
//   render(view, state, index, root)
// where `view` is the view name from the hash, `state` is state.parse(location.hash),
// `index` is buildIndex(graph) and `root` is the <main> element the view owns.
// The shell empties `root` before each call. Views change state only by writing the
// hash (location.hash = format({...state, ...changes})); the shell re-renders on
// hashchange. A view may return a dispose function from render(); the shell calls it
// before the next render, so the view can cancel timers. A view may use history.replaceState for keystroke-level updates and
// refresh its own DOM in place, since replaceState does not fire hashchange.
import { loadGraph, buildIndex, ecosystemsOf } from "./data.js";
import { parse, format } from "./state.js";
import { checkedEcosystems, ecoValue, toggle, debounce, allChecked, toggleAllValue } from "./ui.js";
import { notifyFind, reportMatches, FIND_PAUSE_MS } from "./find.js";
import { h } from "./dom.js";
import { ecosystemColour } from "./palette.js";
import * as dapr from "./views/dapr.js";
import * as diagrid from "./views/diagrid.js";
import * as repos from "./views/repos.js";
import * as reuse from "./views/reuse.js";
import * as overview from "./views/overview.js";
import * as search from "./views/search.js";
import * as repo from "./views/repo.js";
import * as pkg from "./views/package.js";
import * as graphView from "./views/graph.js";
import * as orbit from "./views/orbit.js";

const VIEWS = {
  overview: { label: "Overview", module: overview },
  dapr: { label: "Dapr", module: dapr },
  diagrid: { label: "Diagrid", module: diagrid },
  repos: { label: "Repos", module: repos },
  reuse: { label: "Reuse", module: reuse },
  search: { label: "Search", module: search },
  repo: { label: "Repo", module: repo },
  package: { label: "Package", module: pkg },
  graph: { label: "Graph", module: graphView },
  orbit: { label: "Orbit", module: orbit },
};

const nav = document.getElementById("nav");
const ecoFilter = document.getElementById("eco-filter");
const findBox = document.getElementById("find");
const findInput = document.getElementById("find-input");
const content = document.getElementById("content");
const footer = document.getElementById("footer");

// Returned by the current view's render(), if any; called before the next render.
let disposeView = null;

function renderNav(state) {
  nav.replaceChildren(...Object.entries(VIEWS).map(([name, { label }]) =>
    h("a", {
      href: format({ view: name, eco: state.eco, q: state.q, cat: state.cat, direct: state.direct, indirect: state.indirect, find: state.find }),
      "aria-current": state.view === name ? "page" : null,
    }, label)));
}

// The ecosystem filter bar: a select-all box, then one box per ecosystem with its colour swatch.
function renderEcoFilter(state, all) {
  const checked = checkedEcosystems(state.eco, all);
  const legend = h("legend", {}, "Ecosystems");
  const setEco = (next) => { location.hash = format({ ...parse(location.hash), eco: ecoValue(next, all) }); };
  const state3 = allChecked(checked, all);
  const allBox = h("input", {
    type: "checkbox", checked: state3 === "all",
    "aria-label": "All ecosystems",
    onchange: () => setEco(toggleAllValue(state3, all)),
  });
  // Neither an attribute nor a property h() can set: the dash is a DOM property only.
  allBox.indeterminate = state3 === "some";
  const boxes = all.map((eco) => h("label", { class: "check" },
    h("input", {
      type: "checkbox", value: eco, checked: checked.includes(eco),
      onchange: (e) => setEco(toggle(checked, eco, e.target.checked)),
    }),
    h("span", { class: "swatch-fill", style: `background:${ecosystemColour(eco)}`, "aria-hidden": "true" }),
    eco));
  ecoFilter.replaceChildren(legend, h("label", { class: "check eco-all" }, allBox, "All"), ...boxes);
}

const FIND_VIEWS = ["overview", "dapr", "diagrid", "repos", "reuse", "graph", "orbit"];

function syncFind(state) {
  findBox.hidden = !FIND_VIEWS.includes(state.view);
  if (findInput.value !== state.find) findInput.value = state.find;
  reportMatches(null);
}

// Typing rewrites the hash in place (no hashchange, no re-render) and tells the view.
const applyFind = debounce((text) => {
  const next = { ...parse(location.hash), find: text };
  history.replaceState(null, "", format(next));
  renderNav(next);
  notifyFind(text);
}, FIND_PAUSE_MS);
findInput.addEventListener("input", () => applyFind(findInput.value));

function route(index, allEcos) {
  if (disposeView) { disposeView(); disposeView = null; }
  // Text typed just before this navigation is written to the hash first, so it is not lost.
  applyFind.flush();
  const state = parse(location.hash);
  const entry = VIEWS[state.view];
  renderNav(state);
  renderEcoFilter(state, allEcos);
  syncFind(state);
  content.replaceChildren();
  if (!entry) {
    content.append(h("p", {}, "Unknown view. ", h("a", { href: format({ view: "overview" }) }, "Go to the overview.")));
    return;
  }
  const dispose = entry.module.render(state.view, state, index, content);
  disposeView = typeof dispose === "function" ? dispose : null;
}

async function main() {
  let graph;
  try {
    graph = await loadGraph();
  } catch (err) {
    content.replaceChildren(h("p", { class: "notice" }, `Could not load the data: ${err.message}`));
    return;
  }
  if (graph === null) {
    nav.replaceChildren();
    ecoFilter.hidden = true;
    content.replaceChildren(h("p", { class: "notice" },
      "No data yet. Run ", h("code", {}, "uv run collect"), " in the repo root, then reload."));
    return;
  }
  const index = buildIndex(graph);
  const allEcos = ecosystemsOf(index);
  footer.textContent = `Data generated at ${graph.generatedAt}`;
  window.addEventListener("hashchange", () => route(index, allEcos));
  route(index, allEcos);
}

main();
