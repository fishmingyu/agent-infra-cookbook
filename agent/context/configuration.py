"""Typed request configuration and content-addressed snapshots stored with a session.

Configuration entries are history, not provider messages. A snapshot is immutable:
its SHA-256 identifies canonical JSON. Missing or altered content raises ValueError
before a caller can rebuild a request from it.
"""

from copy import deepcopy
import hashlib
import json
import re
import sqlite3

from agent.messages import CONFIGURATION_ROLES


def canonical(value) -> str:
    """Encode finite JSON deterministically; raise for values a session cannot preserve."""
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False, separators=(",", ":"))


def snapshot_id(value) -> str:
    """The content address of a JSON snapshot."""
    return "sha256:" + hashlib.sha256(canonical(value).encode()).hexdigest()


def check_record(entry: dict) -> None:
    """Validate one configuration entry crossing into storage; raise ValueError on invalid fields."""
    role = entry.get("role")
    if role not in CONFIGURATION_ROLES:
        raise ValueError("unknown configuration role")
    if role == "model":
        if not isinstance(entry.get("model"), str) or not entry["model"].strip():
            raise ValueError("a model entry needs a nonempty model")
    elif role == "context":
        if any(not isinstance(entry.get(name), str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", entry[name])
               for name in ("tools", "prompt")):
            raise ValueError("a context entry needs tool and prompt snapshot addresses")
        if 'model' in entry and (not isinstance(entry['model'], str) or not entry['model'].strip()):
            raise ValueError("a context entry needs a nonempty chosen model")
    elif role == "state":
        if not isinstance(entry.get("extension"), str) or not entry["extension"] or "value" not in entry:
            raise ValueError("a state entry needs an extension name and whole value")
    else:
        enabled = entry.get("enabled")
        if not isinstance(enabled, list):
            raise ValueError("an extensions entry needs an enabled list")
        names = set()
        for item in enabled:
            if (not isinstance(item, dict) or not isinstance(item.get("name"), str) or not item["name"]
                    or item["name"] in names or type(item.get("version")) is not int or item["version"] < 1
                    or type(item.get("security", False)) is not bool):
                raise ValueError("extensions need distinct names, positive versions and a boolean security flag")
            names.add(item["name"])
    canonical(entry)


def check_context(tools, prompt) -> None:
    """Check decoded snapshot bodies before trusting their persisted prompt and tool configuration."""
    if not isinstance(tools, list) or any(not isinstance(tool, dict) or tool.get('type') != 'function'
            or not isinstance(tool.get('function'), dict)
            or not isinstance(tool['function'].get('name'), str)
            or not isinstance(tool['function'].get('description'), str)
            or not isinstance(tool['function'].get('parameters'), dict) for tool in tools):
        raise ValueError('invalid tool configuration snapshot')
    if (not isinstance(prompt, dict) or not isinstance(prompt.get('base'), str)
            or not isinstance(prompt.get('system'), str) or not isinstance(prompt.get('sections'), list)
            or any(not isinstance(row, dict) or not isinstance(row.get('extension'), str)
                   or not isinstance(row.get('text'), str) for row in prompt['sections'])):
        raise ValueError('invalid prompt configuration snapshot')


def latest(entries: list[dict], role: str, *, extension: str | None = None) -> dict | None:
    """The last matching configuration entry at this history point, or None."""
    return next((deepcopy(item) for item in reversed(entries) if item.get("role") == role
                 and (extension is None or item.get("extension") == extension)), None)


class SnapshotStore:
    """SQLite snapshots in one namespace; transactions and connection lifetime belong to the caller."""

    def __init__(self, connection, namespace: str):
        self.connection, self.namespace = connection, namespace

    def put(self, value) -> str:
        """Store canonical JSON once and return its address; propagate storage errors."""
        digest, body = snapshot_id(value), canonical(value)
        self.connection.execute("CREATE TABLE IF NOT EXISTS configuration_snapshots "
            "(namespace TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(namespace, digest))")
        self.connection.execute("INSERT OR IGNORE INTO configuration_snapshots VALUES (?, ?, ?)",
                                (self.namespace, digest, body))
        self.get(digest)
        return digest

    def get(self, digest: str):
        """Read and validate immutable content; missing or corrupted snapshots raise ValueError."""
        try:
            row = self.connection.execute("SELECT body FROM configuration_snapshots WHERE namespace=? AND digest=?",
                                          (self.namespace, digest)).fetchone()
        except sqlite3.OperationalError as error:
            # A pre-configuration database has no table, which is a missing snapshot rather than old context.
            if "no such table" not in str(error):
                raise
            row = None
        if row is None:
            raise ValueError(f"missing configuration snapshot: {digest}")
        value = json.loads(row[0])
        if snapshot_id(value) != digest:
            raise ValueError(f"configuration snapshot digest mismatch: {digest}")
        return value
