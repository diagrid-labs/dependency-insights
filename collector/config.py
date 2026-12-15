"""Collector settings. The category prefix table lives here and nowhere else."""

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
