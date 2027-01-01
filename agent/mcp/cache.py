"""Each lazily started server's last tool list, kept in a JSON file between processes.

A server with `lazy_start` offers the tools it listed last time and starts on the
first call that needs it. The file holds, per server, a fingerprint of how it is
started, when its tools were listed, and the list itself. A server started another
way, by a changed command, arguments, directory, environment, URL or headers, has
another fingerprint and finds no entry. Values that may hold secrets, such as
environment values and headers, reach the file only inside that hash. The hash is a
fast one, so a secret short enough to guess could be found from it: the file is
created readable by its owner alone.

How long a list holds is the server's to say: a server of protocol 2026-07-28 gives
`ttlMs` with every tools/list page, and its list is used for the shortest of them, so
0 means never. An older server says nothing, and `max_age` bounds its list instead.
A list the server marks `private` belongs to one authorization; it is kept only when
that authorization is part of the fingerprint, as a header or a token variable is.

The file is read when the cache is made, and again before each write, which replaces
it whole through a temporary file: an entry another process wrote meanwhile is kept. An unreadable file, or an entry
of the wrong shape, counts as no entry: the server then starts with the others and
its list is written again. A cached list is only ever a catalog: each call made
from it is checked against the list the server gives once it starts.
"""

import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
import time

VERSION = 1
MAX_AGE = 24 * 3600  # seconds a list is used when its server named no time of its own


class ToolCache:
    """Tool lists kept in `path`. A list is used for the `ttlMs` its server gave with it, or, from a server
    that gave none, for `max_age` seconds."""

    def __init__(self, path: str | Path, *, max_age: float = MAX_AGE):
        if not max_age > 0:  # NaN too, which would keep nothing
            raise ValueError("max_age must be a positive number of seconds")
        self.path, self.max_age = Path(path), max_age
        self._lock = threading.Lock()
        self._entries = self._read()

    def get(self, server) -> dict | None:
        """The entry for `server`, `{"tools", "capabilities", "server_info", "listed_at"}`, when one was kept
        for the way it is started now and is not out of date; None otherwise."""
        with self._lock:
            entry = self._entries.get(server.name)
        if not _valid(entry) or entry["fingerprint"] != server.fingerprint():  # None never matches
            return None
        expires = entry["expires_at"] if entry["expires_at"] is not None else entry["listed_at"] + self.max_age
        return entry if time.time() < expires else None

    def put(self, server) -> None:
        """Keep `server`'s current tool list, for as long as its `list_ttl_ms` says. A server with no fingerprint,
        whose list may not be kept, is skipped. A file that cannot be written is left as it was: the server will
        start with the others next time."""
        identity = server.fingerprint()
        if identity is None:
            return
        now, ttl_ms = time.time(), server.list_ttl_ms
        entry = {"fingerprint": identity, "listed_at": now,
                 "expires_at": now + ttl_ms / 1000 if ttl_ms is not None else None,
                 "server_info": server.server_info, "capabilities": server.capabilities,
                 "tools": server.listed()}
        with self._lock:
            self._entries = {**self._entries, **self._read(), server.name: entry}  # what others wrote meanwhile
            try:
                self._write()
            except (OSError, TypeError, ValueError):
                pass  # a cache that cannot be kept costs a start, nothing else

    def _read(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if not isinstance(data, dict) or data.get("version") != VERSION or not isinstance(data.get("servers"), dict):
            return {}
        return {name: entry for name, entry in data["servers"].items() if _valid(entry)}

    def _write(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps({"version": VERSION, "servers": self._entries}, ensure_ascii=False, indent=1)
        handle, temporary = tempfile.mkstemp(dir=self.path.parent, prefix=self.path.name + ".")
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as file:
                file.write(text)
            os.replace(temporary, self.path)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise


def fingerprint(identity: dict) -> str:
    """A SHA-256 of how a server is started, so a changed configuration misses the cache."""
    return hashlib.sha256(json.dumps(identity, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _valid(entry) -> bool:
    """Whether an entry read from the file has the shape `get()` returns."""
    number = (int, float)
    return (isinstance(entry, dict) and isinstance(entry.get("fingerprint"), str)
            and type(entry.get("listed_at")) in number
            and (entry.get("expires_at") is None or type(entry.get("expires_at")) in number)
            and isinstance(entry.get("server_info"), dict) and isinstance(entry.get("capabilities"), dict)
            and isinstance(entry.get("tools"), list)
            and all(isinstance(tool, dict) and isinstance(tool.get("name"), str) for tool in entry["tools"]))
