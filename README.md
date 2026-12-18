# dependency-insights

Shows what the public, non-archived, non-fork repos in the `diagridio` and `diagrid-labs` GitHub organizations depend on. Every package is grouped as Diagrid, Dapr or external.

A Python collector reads each repo's dependencies from GitHub into `data/graph.json`, and a static viewer shows how repos and packages connect. The Versions views also report the newest version published on each registry and which repos are behind it. Everything else is insight only: the tool measures distance, it does not judge whether an update is safe, urgent or breaking.

## Requirements

- Python 3.12+ and [`uv`](https://docs.astral.sh/uv/)
- `gh` logged in (`gh auth login`) or a `GITHUB_TOKEN` environment variable (used first; never printed, cached or written)
- Node 22+, only for the viewer tests

## Collect

```bash
uv run collect [--org ORG]... [--repo OWNER/NAME] [--refresh] [--out data/graph.json] [--cache .cache]
```

By default it collects `diagridio` and `diagrid-labs`. A cold run takes 3 to 8 minutes, a warm one under a minute. Progress goes to stderr and a summary of repos, packages, uses and links is printed at the end. The exit code is 0 when at least one repo was read.

The cache (`.cache/`, gitignored) only holds files read at a given commit and registry data per package version. Repo lists, commits and SBOMs are always fetched live, so new commits show up without `--refresh`.

**Sources** (recorded per row in the `source` field):

- `sbom`: GitHub's dependency graph, for packages and versions.
- `cpm`, `project-sdk`: .NET versions from `Directory.Packages.props`, `Directory.Build.props` and project `Sdk` attributes.
- `maven`: versions inherited from parent POMs and BOMs, from the repo first, then Maven Central.
- `deps.dev`, `nuget.org`: package-to-package links. NuGet links come from each package's `.nuspec`, using the newest target framework and the lowest version a range allows.
- `deps.dev` again, for the newest published version of every Dapr and Diagrid package: one endpoint covers all six ecosystems. The stable version is deps.dev's own default, never the newest publish date, because Maven Central takes backports to old branches on the same day as a new release. The newest version including pre-releases comes from our own comparison and can never rank below the stable one. Go pseudo-versions are ignored. These lookups are never cached, because a version list changes.
- The repo's own `pyproject.toml`, `pom.xml`, `*.csproj`, `package.json`, `go.mod` and `Cargo.toml`, for the packages that repo publishes. A repo's dependency graph lists what it builds next to what it consumes, and you cannot bump a package to a version you are writing, so those are left out of its Versions rows.

## View

**<https://diagrid-labs.github.io/dependency-insights/>** — the published viewer. The data is
recollected every Monday and after every merge to `main`; the footer says when the graph it is
showing was generated. A run whose graph does not pass `check-graph` fails before the site is
built, so the previous page stays up rather than being replaced by a thin one.

To look at uncommitted changes, serve the repo yourself:

```bash
python -m http.server
```

Open `http://localhost:8000/viewer/`.

| Tab | What it shows |
|---|---|
| Overview | Totals; Dapr and Diagrid packages per language (bar length = packages used directly; select a bar to open that tab's chain for the language); a family flow from orgs to Diagrid families to the Dapr families they build on, in repos; the most used Diagrid and Dapr packages |
| Dapr | **Chain** (repos → Dapr packages → the Dapr packages they bring in, with a family filter), **Clusters** (one circle per family, repos between them), **Circle** (with a range on how many Dapr packages a repo uses), **Versions** (see below) |
| Diagrid | **Chain** (repos → Diagrid packages → Dapr packages → the top 15 external packages they build on, the rest as "+N more"), **Network** (one box per language), **Versions** |
| Repos | A stacked bar of packages per ecosystem for each repo, with a shared or log scale |
| Reuse | How many repos use each package, and the shared core |
| Search | Packages by name or purl, with an export of the matching repo URLs |
| Repo, Package | One repo's dependencies level by level; who uses one package, in which versions, directly or via another package, and why |
| Graph, Orbit | An explorable network around a repo or package |

### Versions

One row per package, including a package used by a single repo. A dot is one repo at one version, versions are spaced evenly within the row, and unpinned uses come first. The marked column is the newest version published on the registry; when no repo is on it, it draws as a tick rather than a dot.

| Dot | Means |
|---|---|
| Filled | On the latest published version, or above it |
| Ring | Behind it |
| Dashed ring | Not compared: unpinned, unknown, a snapshot or a commit |

Each row says how many of its repos are behind, what the latest version is and when it was published, and how many dots could not be compared. Rows with the most repos behind come first.

Two controls, both kept in the URL:

- **Include release candidates** (`rc=1`) moves the marker to the newest version including pre-releases.
- **Only packages with a newer version** (`behind=1`) hides rows where no repo is behind. It hides whole rows, not dots, so a row you keep still shows which of its repos are already current — filter the CSV on `behind` to get just the updates to make.

A package a repo publishes itself is left out of that repo's row, because there is nothing to bump.

The Dapr and Diagrid tabs count direct uses; **Include indirect uses** adds repos that reach a package through another one. The ecosystem filter leaves out GitHub Actions by default, and the **All** box turns every ecosystem on, or off when they are all on. The view, search and filters are kept in the URL, the Circle's range as `conn=<start>-<end>`.

Package labels carry a language tag (`dapr · py`, `Dapr.Client · .NET`); the hover shows the name, family and package id.

**Colour means language.** Wherever a view draws packages by language, one ecosystem has one colour, light and dark (`viewer/styles.css`): the ecosystem filter, the Dapr Clusters and Circle, both chains, Versions and the Repos bars. The Diagrid Network, Graph and Orbit views colour by category instead, as does the Overview family flow. A Dapr family takes its ecosystem's colour, so Dapr Java and Dapr Spring share one, as do Dapr Python and Dapr Agents; a family whose packages span languages stays neutral. In the Dapr and Diagrid chains a package bar and the links into it share its ecosystem's colour (repos and "+N more" stay neutral); on Versions a dot takes its package's colour, and filled against hollow still means newest against older.

**Find.** The find box (all tabs except Search, Repo and Package) matches part of a repo name, package name, package id or family (2+ characters). Matches light up with what they connect to, like a hover, and a count shows how many the view has. It is kept in the URL as `find`.

**Select and drill down.** In the chains, the family flow, Clusters, Circle and Network, a click selects a node and keeps it and its connections highlighted; click it again, click empty space or press Esc to clear. The status line splits the selection's links into in (to its left) and out (to its right); in the chains this counts the whole highlighted path, in the Network the direct neighbours. A double-click opens the Repo or Package page (a family opens its chain). With the keyboard, Enter or Space selects and Shift+Enter opens (chains, family flow and Circle). Graph and Orbit keep their click to expand or re-centre.

**Export CSV and Copy.** On the chains, the family flow and both Versions tables. They take the selection, otherwise what find highlights, otherwise everything shown, always within the active filters. Copy puts the same CSV on the clipboard; Search's URL export has Copy too.

| View | Columns (one row per) |
|---|---|
| Chains, family flow | `from_id, from_name, from_type, to_id, to_name, to_type, repos` (link) |
| Versions | `package_id, package_name, family, repo, version, version_spec, latest, latest_published_at, behind` (dot; unpinned uses have an empty `version` and the range in `version_spec`) |

Values starting with `=`, `+`, `-`, `@`, a tab or a carriage return get a leading `'` so spreadsheets read them as text.

## Package families

A family groups the Diagrid or Dapr packages of one language, such as "Dapr .NET". The rules are `FAMILY_RULES` in [`collector/config.py`](collector/config.py): ordered `(category, prefix, label)` entries per ecosystem, first match wins (put `io.dapr.spring` before `io.dapr`). Unmatched packages get their category plus the language from `ECOSYSTEM_LABELS`. Re-run `uv run collect` after changing them.

## The data file

`data/graph.json` (gitignored) has `generatedAt`, `orgs`, `repos`, `packages`, `uses` and `links`. The shape is in [`schema/graph.schema.json`](schema/graph.schema.json).

## Known limits

- Public repos only.
- An unknown version shows as `?`; a range-only version stays a range.
- The latest published version is whatever deps.dev knows. A package it has never heard of has none, and that row simply says nothing about being behind.
- Go pseudo-versions (`v0.0.0-20261210092814-440a6acce2c3`) are ignored on both sides: never offered as the latest, never called behind.
- An unpinned range, an unknown version, a pseudo-version and a `-SNAPSHOT` are never called behind. None of them can be placed against a point release, and a confident wrong count would be worse than no count.
- A repo is read as publishing a package only when one of the six manifests above names it. A `.csproj` with no `<PackageId>` is taken to publish a package named after the file, so a project file named exactly after a package the repo consumes would hide that repo's dot. A repo that publishes a package without declaring it in any of those files still shows a dot.
- NuGet transitive versions are lower bounds and follow the newest target framework.
- Dev and runtime dependencies aren't told apart.
- Dapr runtime versions set in code, Dockerfiles or YAML aren't included.
- The SBOM doesn't say which manifest a dependency came from.

## Test

```bash
uv run pytest
node --test "viewer/tests/**/*.test.mjs"
```

## Licence

MIT, see [LICENSE](LICENSE).
