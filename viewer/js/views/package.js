// Package view: pick a package, see which repos use it, grouped by org.
// "Why?" shows the chain of packages that leads from the repo to this package.
import { usersOf, viaOf, pathTo, resolvePackage } from "../data.js";
import { format } from "../state.js";
import { CATEGORY_LABELS, countLabel, formatVersions, groupByOrg, checkedEcosystems } from "../ui.js";
import { h } from "../dom.js";
import { pkgLabel } from "../labels.js";
import { picker } from "./picker.js";

function pkgName(index, id) {
  const pkg = index.packages.get(id);
  return pkg ? pkgLabel(pkg).text : id;
}

function pkgLink(index, state, id) {
  const pkg = index.packages.get(id);
  const label = pkg ? pkgLabel(pkg) : null;
  return h("a", { href: format({ view: "package", pkg: id, eco: state.eco }), title: label ? label.title : id }, label ? label.text : id);
}

function packagePicker(state, index) {
  const out = h("div", { class: "picker-out", "aria-live": "polite" });
  const allowed = new Set(checkedEcosystems(state.eco, [...new Set([...index.packages.values()].map((p) => p.ecosystem))]));
  const options = [...index.packages.values()].filter((p) => allowed.has(p.ecosystem))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((p) => ({ value: p.id, label: pkgLabel(p).text }));
  const go = (pkg) => { location.hash = format({ view: "package", pkg, eco: state.eco }); };
  return [picker({
    label: "Package",
    placeholder: "Name or purl, e.g. Dapr.Workflow",
    value: state.pkg ?? "",
    options,
    resolve: (text) => resolvePackage(index, text),
    onPick: (ids) => {
      if (ids.length === 1) { go(ids[0]); return; }
      out.replaceChildren(h("p", {}, "Several packages have that name. Pick one:"),
        h("ul", {}, ids.map((id) => h("li", {}, h("a", { href: format({ view: "package", pkg: id, eco: state.eco }) }, id)))));
    },
    onMiss: (text) => { out.replaceChildren(h("p", { class: "muted" }, `No package matches "${text}".`)); },
  }), out];
}

function whyRow(state, index, repo, pkgId, colspan) {
  const chain = pathTo(index, repo, pkgId, { ecosystems: state.eco });
  const body = chain
    ? h("ol", { class: "chain" },
      h("li", {}, h("a", { href: format({ view: "repo", repo, eco: state.eco }) }, repo)),
      chain.map((id) => h("li", {}, id === pkgId ? h("strong", {}, pkgName(index, id)) : pkgLink(index, state, id))))
    : h("span", { class: "muted" }, "No chain of recorded links leads from this repo's direct dependencies to this package.");
  return h("tr", { class: "why-row" }, h("td", { colspan }, body));
}

export function render(view, state, index, root) {
  root.append(h("h2", {}, "Package"), ...packagePicker(state, index));
  if (!state.pkg) {
    root.append(h("p", { class: "muted" }, "Pick a package to see which repos use it."));
    return undefined;
  }
  const pkg = index.packages.get(state.pkg);
  if (!pkg) {
    const ids = resolvePackage(index, state.pkg);
    if (ids.length === 1) {  // e.g. a hand-typed purl in another case: go to the stored id
      location.replace(format({ ...state, pkg: ids[0] }));
      return undefined;
    }
    root.append(h("p", { class: "notice" }, `No package ${state.pkg} in the data.`));
    return undefined;
  }
  const users = usersOf(index, pkg.id);
  root.append(h("header", { class: "pkg-head" },
    h("h3", {}, h("span", { class: `cat cat-${pkg.category}`, "aria-hidden": "true" }), pkgLabel(pkg).text),
    h("dl", {},
      h("dt", {}, "Package"), h("dd", {}, h("code", {}, pkg.id)),
      h("dt", {}, "Ecosystem"), h("dd", {}, pkg.ecosystem),
      h("dt", {}, "Category"), h("dd", {}, CATEGORY_LABELS[pkg.category] ?? pkg.category),
      h("dt", {}, "Used by"), h("dd", {}, countLabel(users.length))),
    h("p", { class: "open-in" }, "Open in ",
      h("a", { href: format({ view: "graph", pkg: pkg.id, eco: state.eco }) }, "Graph"), " · ",
      h("a", { href: format({ view: "orbit", pkg: pkg.id, eco: state.eco }) }, "Orbit"))));

  if (!users.length) {
    root.append(h("p", { class: "muted" }, "No repo in the data uses this package."));
    return undefined;
  }

  const COLS = 5;
  const tbody = [];
  for (const [org, list] of groupByOrg(users)) {
    tbody.push(h("tbody", {},
      h("tr", { class: "org-row" }, h("th", { colspan: COLS, scope: "rowgroup" }, `${org} (${countLabel(list.length)})`)),
      list.flatMap((u) => {
        const repo = index.repos.get(u.repo);
        const via = viaOf(index, u.repo, pkg.id);
        let open = null;
        const btn = h("button", { type: "button", class: "why", "aria-expanded": "false" }, "Why?");
        const tr = h("tr", {},
          h("td", {},
            h("a", { href: format({ view: "repo", repo: u.repo, eco: state.eco }) }, u.repo),
            typeof repo?.url === "string" && repo.url.startsWith("https://")
              ? [" ", h("a", { class: "ext", href: repo.url, target: "_blank", rel: "noopener", title: repo.url }, "GitHub")] : null),
          h("td", { class: "versions" }, formatVersions(u.versions)),
          h("td", {}, u.direct ? "Direct" : "Indirect"),
          h("td", {}, via.length
            ? [u.direct ? h("span", { class: "muted" }, "also ") : null,
              via.flatMap((id, i) => [i ? ", " : null, pkgLink(index, state, id)])]
            : h("span", { class: "muted" }, u.direct ? "" : "?")),
          h("td", {}, btn));
        btn.addEventListener("click", () => {
          if (open) { open.remove(); open = null; btn.setAttribute("aria-expanded", "false"); return; }
          open = whyRow(state, index, u.repo, pkg.id, COLS);
          tr.after(open);
          btn.setAttribute("aria-expanded", "true");
        });
        return [tr];
      })));
  }
  root.append(h("div", { class: "table-wrap" },
    h("table", { class: "users" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, "Repo"), h("th", { scope: "col" }, "Versions"), h("th", { scope: "col" }, "Use"),
        h("th", { scope: "col" }, "Via"), h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Why")))),
      tbody)));
  return undefined;
}
