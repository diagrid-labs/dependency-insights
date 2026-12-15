// Search: find repos by package name or purl, filter, and export the repo URLs.
import { search, useDetail } from "../data.js";
import { format } from "../state.js";
import {
  CATEGORIES, CATEGORY_LABELS, checkedCategories, catValue, toggle, countLabel, formatVersions, exportFile, debounce,
} from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";

function download({ filename, type, text }) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function how(index, repo, pkgId) {
  const d = useDetail(index, repo, pkgId);
  const name = (id) => { const p = index.packages.get(id); return p ? pkgLabel(p).text : id; };
  const parts = [];
  if (d.directVersions.length) parts.push(`direct ${formatVersions(d.directVersions)}`);
  if (d.indirectVersions.length) {
    parts.push(`indirect ${formatVersions(d.indirectVersions)}${d.via.length ? ` via ${d.via.map(name).join(", ")}` : ""}`);
  }
  return parts.join("; ");
}

function renderResults(out, state, index) {
  const q = state.q.trim();
  const results = q ? search(index, q, { ecosystems: state.eco, categories: state.cat, directOnly: state.direct }) : [];
  const file = exportFile(results);
  const exportBtn = h("button", { type: "button", disabled: !file, onclick: () => file && download(file) }, "Export");
  out.replaceChildren(
    h("div", { class: "result-head" },
      h("span", { class: "result-count", "aria-live": "polite" }, countLabel(results.length)),
      exportBtn,
      h("span", { class: "muted" }, q ? "Export downloads repos.txt with one repo URL per line." : "Type part of a package name or purl.")),
    h("ul", { class: "results" }, results.map((r) => h("li", {},
      h("a", { class: "repo", href: format({ view: "repo", repo: r.repo, eco: state.eco }) }, r.repo),
      typeof r.url === "string" && r.url.startsWith("https://")
        ? h("a", { class: "url", href: r.url, target: "_blank", rel: "noopener" }, r.url)
        : h("span", { class: "url" }, r.repo),
      h("ul", { class: "matches" }, r.matches.map((m) => {
        const pkg = index.packages.get(m.package);
        const label = pkg ? pkgLabel(pkg) : { text: m.name, title: m.package };
        return h("li", {},
          h("span", { class: `cat cat-${pkg?.category}`, "aria-hidden": "true" }),
          h("a", { href: format({ view: "package", pkg: m.package, eco: state.eco }), title: label.title }, label.text),
          " ", h("span", { class: "versions" }, formatVersions(m.versions)),
          " ", h("span", { class: "how" }, `(${pkg?.ecosystem}, ${how(index, r.repo, m.package)})`));
      }))))));
}

export function render(view, state, index, root) {
  const results = h("section", { class: "search-results" });
  const cats = checkedCategories(state.cat);
  let current = state;
  let active = true;

  const onType = debounce((value) => {
    if (!active) return;
    current = { ...current, q: value };
    history.replaceState(null, "", format(current));
    renderResults(results, current, index);
  }, 200);

  const input = h("input", {
    type: "search", id: "q", value: state.q, placeholder: "Package name or purl, e.g. Dapr.Workflow",
    autocomplete: "off", spellcheck: "false", "aria-label": "Search packages",
    oninput: (e) => onType(e.target.value),
  });

  const setHash = (changes) => { onType.flush(); location.hash = format({ ...current, ...changes }); };

  root.append(
    h("h2", {}, "Search"),
    h("div", { class: "filters" },
      h("div", { class: "row" }, input),
      h("div", { class: "row" },
        h("fieldset", {}, h("legend", {}, "Categories"),
          CATEGORIES.map((c) => h("label", { class: "check" },
            h("input", {
              type: "checkbox", value: c, checked: cats.includes(c),
              onchange: (e) => setHash({ cat: catValue(toggle(cats, c, e.target.checked)) }),
            }),
            h("span", { class: `cat cat-${c}`, "aria-hidden": "true" }), CATEGORY_LABELS[c]))),
        h("label", { class: "check" },
          h("input", { type: "checkbox", checked: state.direct, onchange: (e) => setHash({ direct: e.target.checked }) }),
          "Direct dependencies only")),
      h("p", { class: "muted", style: "margin:0" }, "The ecosystem filter in the top bar also applies.")),
    results,
  );
  renderResults(results, state, index);

  // The shell calls this before the next render: drop any pending keystroke update.
  return () => { active = false; onType.cancel(); };
}
