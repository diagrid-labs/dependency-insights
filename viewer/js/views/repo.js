// Repo view: pick a repo, then drill into its dependencies column by column.
// The drill-down path lives in the hash (path=pkg1,pkg2), so each step is a history
// entry and Back retraces it. A sunburst of the direct dependencies sits beside it.
import { browserColumns, resolveRepo, specsOf } from "../data.js";
import { format } from "../state.js";
import { CATEGORY_LABELS, countLabel, selectInColumn } from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";
import { picker } from "./picker.js";
import { drawSunburst } from "./sunburst.js";

// Column filter text survives re-renders of the same repo (keyed by column parent).
let filterRepo = null;
const filters = new Map();

function repoPicker(state, index, root) {
  const miss = h("p", { class: "muted", "aria-live": "polite" });
  return [picker({
    label: "Repo",
    placeholder: "org/repo",
    value: state.repo ?? "",
    options: [...index.repos.keys()].sort().map((id) => ({ value: id })),
    resolve: (text) => resolveRepo(index, text),
    onPick: (repo) => { location.hash = format({ view: "repo", repo, eco: state.eco }); },
    onMiss: (text) => { miss.textContent = `No repo matches "${text}".`; },
  }), miss];
}

function pkgName(index, id) {
  const pkg = index.packages.get(id);
  return pkg ? pkgLabel(pkg).text : id;
}

function pkgTitle(index, id) {
  const pkg = index.packages.get(id);
  return pkg ? pkgLabel(pkg).title : id;
}

function column(n, col, state, index, path) {
  const key = col.parent ?? "";
  const selected = path[n] ?? null;
  const heading = col.parent == null ? "Direct dependencies" : pkgName(index, col.parent);
  const count = h("span", { class: "col-count", "aria-live": "polite" });
  const list = h("ul", { class: "col-rows" });

  const rowsFor = (text) => {
    const q = text.trim().toLowerCase();
    return q ? col.rows.filter((r) => pkgName(index, r.package).toLowerCase().includes(q) || r.package.toLowerCase().includes(q))
      : col.rows;
  };
  const fill = (text) => {
    const rows = rowsFor(text);
    count.textContent = rows.length === col.rows.length
      ? countLabel(col.rows.length, "package", "packages")
      : `${rows.length} of ${col.rows.length}`;
    list.replaceChildren(...rows.map((r) => {
      const specs = specsOf(index, state.repo, r.package);
      const title = [pkgTitle(index, r.package), r.direct ? "direct" : "indirect", specs.length ? `range ${specs.join(", ")}` : null]
        .filter(Boolean).join(" · ");
      return h("li", { class: r.package === selected ? "selected" : null },
        h("button", {
          type: "button", class: "col-row", title, "aria-pressed": r.package === selected ? "true" : "false",
          onclick: () => { location.hash = format({ ...state, path: selectInColumn(path, n, r.package) }); },
        },
        h("span", { class: `cat cat-${r.category}`, role: "img", "aria-label": CATEGORY_LABELS[r.category] ?? r.category }),
        h("span", { class: "row-name" }, pkgName(index, r.package)),
        h("span", { class: "row-version" }, r.version == null ? "?" : r.version),
        h("span", { class: "row-more", "aria-hidden": "true" }, r.childCount > 0 ? "›" : "")),
        h("a", {
          class: "row-pkg", href: format({ view: "package", pkg: r.package, eco: state.eco }),
          title: `Package view: ${r.package}`, "aria-label": `Package view for ${pkgName(index, r.package)}`,
        }, "pkg"));
    }));
    if (!rows.length) {
      list.append(h("li", { class: "muted col-empty" },
        col.rows.length ? "No package matches the filter." : "No dependencies recorded for this package."));
    }
  };

  const filter = h("input", {
    type: "search", placeholder: "Filter", value: filters.get(key) ?? "", "aria-label": `Filter ${heading}`,
    autocomplete: "off", spellcheck: "false",
    oninput: (e) => { filters.set(key, e.target.value); fill(e.target.value); },
  });
  fill(filter.value);
  return h("section", { class: "col", "aria-label": heading },
    h("header", { class: "col-head" },
      h("h3", { title: col.parent ?? state.repo }, heading), count, filter),
    list);
}

export function render(view, state, index, root) {
  root.append(h("h2", {}, "Repo"), ...repoPicker(state, index, root));
  if (!state.repo) {
    root.append(h("p", { class: "muted" }, "Pick a repo to browse its dependencies."));
    return undefined;
  }
  const repo = index.repos.get(state.repo);
  if (!repo) {
    root.append(h("p", { class: "notice" }, `No repo named ${state.repo} in the data.`));
    return undefined;
  }
  if (filterRepo !== state.repo) { filters.clear(); filterRepo = state.repo; }

  const { columns, path } = browserColumns(index, state.repo, state.path, { ecosystems: state.eco });
  const head = h("div", { class: "repo-head" },
    h("h3", {}, repo.id),
    typeof repo.url === "string" && repo.url.startsWith("https://")
      ? h("a", { href: repo.url, target: "_blank", rel: "noopener" }, repo.url) : null,
    repo.status !== "ok" ? h("span", { class: "muted" }, `Status: ${repo.status}`) : null,
    h("span", { class: "open-in" }, "Open in ",
      h("a", { href: format({ view: "graph", repo: repo.id, eco: state.eco }) }, "Graph"), " · ",
      h("a", { href: format({ view: "orbit", repo: repo.id, eco: state.eco }) }, "Orbit")));

  const crumbs = h("nav", { class: "crumbs", "aria-label": "Drill-down path" },
    h("a", { href: format({ ...state, path: [] }) }, repo.id),
    path.map((id, i) => [" › ", h("a", { href: format({ ...state, path: path.slice(0, i + 1) }), title: pkgTitle(index, id) }, pkgName(index, id))]));

  const browser = h("div", { class: "columns" }, columns.map((col, n) => column(n, col, state, index, path)));
  const side = h("div", { class: "repo-side" });
  root.append(head, crumbs, h("div", { class: "repo-layout" }, browser, side));

  // Show the newest column.
  browser.scrollLeft = browser.scrollWidth;
  for (const sel of browser.querySelectorAll("li.selected")) {
    const ul = sel.parentElement;
    if (sel.offsetTop < ul.scrollTop || sel.offsetTop + sel.offsetHeight > ul.scrollTop + ul.clientHeight) {
      ul.scrollTop = Math.max(0, sel.offsetTop - 40);
    }
  }

  return drawSunburst(side, index, state.repo, {
    ecosystems: state.eco,
    packageHref: (id) => format({ view: "package", pkg: id, eco: state.eco }),
  });
}
