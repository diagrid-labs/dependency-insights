# dependency-insights

Shows what the public repositories of Diagrid depend on. It covers the public, non-archived, non-fork repos in the `diagridio` and `diagrid-labs` GitHub organizations. Every package is sorted into one of three groups: Diagrid, Dapr or external.

A Python collector reads each repo's dependencies from GitHub and writes one file, `data/graph.json`. A static viewer loads that file in the browser and shows how repos and packages connect. The tool gives insight only. It makes no judgements: there are no "outdated" labels, warnings or scores.

## Requirements

- Python 3.12 or newer and [`uv`](https://docs.astral.sh/uv/)
- The `gh` CLI logged in (`gh auth login`), or a `GITHUB_TOKEN` environment variable. `GITHUB_TOKEN` is used first. The token is never printed, cached or written to a file.
- A browser
- Node 22 or newer, only to run the viewer tests

## Collect

```bash
uv run collect
```

| Option | Meaning |
|---|---|
| `--org ORG` | Collect only this organization. Repeat it for several. Default: `diagridio` and `diagrid-labs`. |
| `--repo OWNER/NAME` | Collect only this one repo, for example `diagrid-labs/dapr-stats`. |
| `--refresh` | Ignore the cache and fetch everything again. |
| `--out FILE` | Output file. Default: `data/graph.json`. |
| `--cache DIR` | Cache folder. Default: `.cache`. |

A run with an empty cache takes about 3 to 8 minutes, depending on the network. With a warm cache it takes under a minute.

Progress lines (`[12/80] owner/name ok`) go to stderr. When the run ends it prints a summary:

- `repos`: how many repos were found, split into `ok` (dependencies read), `no-graph` (GitHub has no dependency graph for the repo) and `error` (reading failed; the repo is kept in the file, without dependencies).
- `repos with dependencies`, `repos using a Diagrid package` and `repos using a Dapr package`: repo counts.
- `unique packages`, split by category.
- `package uses`: one row per repo, package and version, also split by category and by ecosystem.
- `links`: package-to-package dependencies.
- `unknown versions`: uses where no version could be found. `range-only versions`: uses where only a range is known.
- `failed registry lookups`: package registry requests that failed, so some versions or links may be missing.

The exit code is 0 when at least one repo was read successfully, and 1 otherwise.

### What is cached

The cache (`.cache/`, gitignored) holds response bodies only. It keeps files read from a repo at a given commit, and registry data per package version. Repo lists, repo commits and the dependency graph SBOMs are always fetched live, so a normal run sees new commits and dependency changes without `--refresh`.

## Where the data comes from

- **GitHub's dependency graph.** For each repo the collector downloads the SBOM that GitHub builds from the repo's manifests. This gives the packages and their versions.
- **.NET versions.** Many .NET repos set versions centrally or implicitly. The collector reads `Directory.Packages.props` and `Directory.Build.props` and the `Sdk` attributes of project files to fill them in.
- **Maven versions.** Versions inherited from parent POMs and BOMs are resolved from the repo's own POMs first, then from Maven Central.
- **Package-to-package links.** For Maven and Cargo these come from [deps.dev](https://deps.dev). deps.dev has no NuGet dependency data, so for NuGet the collector reads each package's `.nuspec` on nuget.org. It uses only the dependencies listed for the newest target framework in the nuspec (modern .NET over .NET Core, .NET Standard and .NET Framework), so older frameworks' dependencies don't inflate the counts. Where a dependency has a version range, it uses the lowest version the range allows.

Every row in `uses` and `links` has a `source` field that says which of these produced it: `sbom`, `cpm`, `maven`, `project-sdk`, `deps.dev` or `nuget.org`.

## View

From the repo root:

```bash
python -m http.server
```

Open `http://localhost:8000/viewer/`. The viewer has ten views:

- **Overview**: totals, then two charts and a table. The bars put Dapr and Diagrid packages side by side per language (bar length is the number of packages used directly, the label gives packages and repos); select a language to open that tab's chain filtered to it. The family flow runs from orgs to Diagrid families to the Dapr families they build on, counted in repos; double-click a Dapr family to open the Dapr chain filtered to it, or a Diagrid family to open the Diagrid chain filtered to its language. Both charts respond to find. Below them are the most used Diagrid and Dapr packages and a table of which repos use them.
- **Dapr**: how repos use Dapr packages. Four sub-views:
  - **Chain** (the default): repos on the left, the Dapr packages they use in the middle, and the Dapr packages those bring in on the right, in a second shade of blue. A family filter narrows it to one package family.
  - **Clusters**: each package family is a circle of packages, with the repos placed between the families they use. If the layout module can't load, the packages fall back to a grouped layout.
  - **Circle**: repos on one half, packages on the other and a bundled line per use.
  - **Versions**: one row per package used by two or more repos, with a dot per repo at the version it uses. A hollow dot means the repo is not on the newest version. Repos without a pinned version are in an "unpinned" column.
- **Diagrid**: how repos use Diagrid packages. Three sub-views:
  - **Chain** (the default): repos, the Diagrid packages they use, the Dapr packages those depend on, and a "Builds on" column with the external packages the Diagrid packages build on. It shows the 15 external packages used by the most Diagrid packages and folds the rest into "+N more".
  - **Network**: a force-directed graph of repos, Diagrid packages and Dapr packages. The packages sit in one box per language (.NET, Python, Java, Go, JS and Rust), holding that language's Diagrid and Dapr packages. Repos stay outside the boxes.
  - **Versions**: the same version view as in the Dapr tab.
- **Repos**: one row per repo with a stacked bar of its packages per ecosystem. The scale is shared, so bar length compares repos. A log scale option helps when a few repos are much larger than the rest.
- **Reuse**: how many repos use each package, as a bar per bucket (used by 1 repo, 2 repos, and so on). Select a bar to list its packages. The shared core lists the packages used by the most repos.
- **Search**: find packages by part of a name or purl, filter them, and export the matching repos to `repos.txt` (one URL per line).
- **Repo**: the dependencies of one repo, browsable level by level.
- **Package**: which repos use a package, in which versions, whether directly or through another package ("Via"), and the chain of packages that brings it in ("Why?").
- **Graph**: a network of repos and packages.
- **Orbit**: a repo with its dependencies orbiting around it.

The Dapr and Diagrid views count direct uses only. Turn on **Include indirect uses** to also count repos that reach a package through another package. It applies to every sub-view of both tabs.

Colours follow the entity: each package family and ecosystem keeps the same colour in every view, in light and dark mode. The colours come from one fixed set of eight slots in `viewer/styles.css`. Slots 1 and 2 are the Dapr and Diagrid category colours, so ecosystems use slots 3 to 8 (GitHub Actions is grey) and Dapr families use slot 1 and then 3 to 8 (Dapr Rust is grey). Anything without a slot is grey.

Package labels in the Dapr and Diagrid views carry a short language tag from the package's ecosystem: `.NET`, `py`, `java`, `go`, `js` or `rust`, for example `dapr · py`. Hovering a label shows the name, the family and the package id. When a label is too long for its space, the name is cut and the tag stays.

The current view, search and filters are kept in the URL, so any view can be bookmarked or shared. The ecosystem filter leaves out GitHub Actions by default; turn it on to include them.

### Find

The top bar has a find box on Overview, Dapr, Diagrid, Repos, Reuse, Graph and Orbit. It is hidden on Search, Repo and Package. Type part of a repo name, package name, package id or family (at least 2 characters, case is ignored). Each match is lit up together with what it connects to, the same way a hover does it, and everything else fades. Hovering still works, and the find highlight comes back when the pointer leaves. Next to the box, a count shows "N matches in this view". It counts the matched items drawn in the view; on Repos and Overview it counts the lit rows or packages (the matches plus what they connect to), and on Reuse the lit bars. The text is kept in the URL as `find`, so links and tab switches keep it.

### Select, drill down, export

Click a node in the Dapr and Diagrid chains, the Overview family flow, Clusters, Circle or Network to select it: it and its connections stay highlighted. Click it again, click empty space or press Esc to clear. Double-click to drill down in any of them, or press Shift+Enter on a focused node in the chains, the family flow and Circle: a repo opens the Repo page, a package opens the Package page, and on the Overview a family opens its chain. Graph and Orbit keep their click to expand or re-centre.

The Dapr and Diagrid chains, the Overview family flow and both Versions tables have **Export CSV** and **Copy** buttons. They take the selection if there is one, otherwise only what find highlights, otherwise everything shown. The ecosystem, indirect and family filters always apply. The line next to the buttons says what you will get. Copy puts the same CSV on the clipboard. The Export (repo URLs) on Search has a Copy button too.

| View | Columns | One row per |
|---|---|---|
| Chains and family flow | `from_id, from_name, from_type, to_id, to_name, to_type, repos` | link |
| Versions | `package_id, package_name, family, repo, version, version_spec` | dot (an unpinned use has an empty `version` and the range in `version_spec`) |

A value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so spreadsheets read it as text.

## Package families

A family groups the Diagrid or Dapr packages of one language, for example "Dapr .NET" or "Diagrid Python". The collector sets `family` on every package in `data/graph.json`, and the Dapr and Diagrid views read it from there.

The rules live in `FAMILY_RULES` in [`collector/config.py`](collector/config.py), per ecosystem, as ordered `(category, prefix, label)` entries. A rule matches when the package has that category and its display name starts with the prefix (case-insensitive). The first matching rule wins, so a more specific prefix goes before a general one (`io.dapr.spring` before `io.dapr`). A package that matches no rule gets its category plus the ecosystem's label from `ECOSYSTEM_LABELS`, for example "Dapr Go" or "Diagrid JS". External packages have no family.

Rules are applied when the collector runs. After changing them, run `uv run collect` again to update `data/graph.json`.

## The data file

`data/graph.json` has these top-level fields: `generatedAt`, `orgs`, `repos`, `packages`, `uses` (which repo uses which package version) and `links` (which package depends on which). The full shape is in [`schema/graph.schema.json`](schema/graph.schema.json).

The file is gitignored. Run the collector to create it.

## Known limits

- Public repos only. Private repos are not read.
- A version shows as `?` when it cannot be found. When only a range is known, the range is kept as a range and is not turned into a version.
- NuGet versions of transitive dependencies are the lowest version each range allows. They are lower bounds, not the versions a build would resolve.
- NuGet transitive dependencies follow the newest target framework of each package. A repo that builds for an older framework may pull in packages that aren't shown.
- Dev and runtime dependencies are not told apart.
- Dapr runtime versions are not included when they are set in code, Dockerfiles or YAML. Only packages found in dependency manifests are listed.
- GitHub's SBOM does not say which manifest file a dependency came from, so the viewer cannot show a file path per dependency.

## Test

```bash
uv run pytest
node --test "viewer/tests/**/*.test.mjs"
```

## Licence

MIT, see [LICENSE](LICENSE).
