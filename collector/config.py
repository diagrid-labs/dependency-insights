"""Collector settings. The category prefix table (CATEGORY_PREFIXES) and the package family
tables (FAMILY_RULES, ECOSYSTEM_LABELS) live here and nowhere else."""

ORGS = ("diagridio", "diagrid-labs")
CONCURRENCY = 8

# Matched case-insensitively against the display name of a package.
CATEGORY_PREFIXES: dict[str, dict[str, tuple[str, ...]]] = {
    "pypi": {"diagrid": ("diagrid",), "dapr": ("dapr",)},
    "npm": {"diagrid": ("@diagrid/",), "dapr": ("@dapr/",)},
    "nuget": {"diagrid": ("diagrid.",), "dapr": ("dapr.",)},
    "maven": {"diagrid": ("io.diagrid",), "dapr": ("io.dapr",)},
    "golang": {
        "diagrid": ("github.com/diagridio/",),
        "dapr": ("github.com/dapr/",),
    },
    "cargo": {"diagrid": ("diagrid-",), "dapr": ("dapr",)},
}

# Ordered (category, prefix, label) rules per ecosystem, matched case-insensitively
# against the display name. The first rule of the package's category that matches
# wins, so a more specific prefix goes before a general one. A package that matches
# no rule gets "<Category> <ECOSYSTEM_LABELS entry>".
FAMILY_RULES: dict[str, tuple[tuple[str, str, str], ...]] = {
    "nuget": (
        ("dapr", "dapr.", "Dapr .NET"),
        ("diagrid", "diagrid.", "Diagrid .NET"),
    ),
    "pypi": (
        ("dapr", "dapr-agents", "Dapr Agents"),
        ("dapr", "dapr", "Dapr Python"),
        ("diagrid", "diagrid", "Diagrid Python"),
    ),
    "maven": (
        ("dapr", "io.dapr.spring", "Dapr Spring"),
        ("dapr", "io.dapr", "Dapr Java"),
        ("diagrid", "io.diagrid", "Diagrid Java"),
    ),
}

ECOSYSTEM_LABELS = {"nuget": ".NET", "pypi": "Python", "maven": "Java", "golang": "Go", "npm": "JS", "cargo": "Rust"}
