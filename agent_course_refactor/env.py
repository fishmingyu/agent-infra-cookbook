"""Provided.

Load settings from a `.env` file into the environment.

A `.env` file holds one `KEY=value` per line:

    # comments and blank lines are ignored
    OPENROUTER_API_KEY=sk-or-...
    export OPENROUTER_MODEL="openrouter/auto"   # `export` and quotes are allowed

Variables already set in the environment win over the file, so a one-off
`OPENROUTER_MODEL=... python -m examples.01_chat` still works.
"""

import os
from pathlib import Path


def load_env(path: str | Path = ".env") -> None:
    """Read `path` if it exists and set any variables not already set."""
    try:
        text = Path(path).read_text(encoding="utf-8-sig")  # -sig drops a BOM some editors add
    except FileNotFoundError:
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        line = line.removeprefix("export ").strip()
        key, sep, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not sep or not key:
            continue
        if value[:1] in ("'", '"') and (end := value.find(value[0], 1)) != -1:
            value = value[1:end]
        else:
            value = value.split(" #", 1)[0].rstrip()
        os.environ.setdefault(key, value)
