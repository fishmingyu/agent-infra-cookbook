"""Provided: the parts of memory.py that lesson 11 · memory does not write.

Long-term memory: short facts the agent keeps between conversations, in a JSON file.

The model saves and drops facts with two tools, `remember` and `forget`, and a hook
lists the saved facts at the end of each request's system prompt. Facts are kept
per scope: one for every run by default, or one per person with `scope`, a
function of the run's context. See docs/phase6-context-engineering.md.
"""

import json
import os
from pathlib import Path
import tempfile
import threading
from typing import Callable

from agent.errors import ConfigError
from agent.loop.base import Hook
from agent.tools.tool import Tool


MAX_FACTS = 50  # per scope; remember refuses more until one is forgotten
MAX_FACT_CHARS = 500
HEADING = "What you remember from earlier conversations (forget a fact by its id when it no longer holds):"


class MemoryBase:
    """Facts by scope, kept in `path` after every change, or only in this process when `path` is None.

    `scope(context)` names the scope of a run from its context, such as the user it
    acts for; without it every run shares one. `needs_approval` makes each save ask
    first, since a saved fact reaches every later request: text the model read in a
    web page or a file could otherwise plant one. Tools and the hook may run in
    several threads, as subagents do; a lock keeps the file whole. Each read and
    change starts from the file, so what another process saved is kept, though
    two saves at the same moment can still lose one.
    """

    def __init__(self, path: str | Path | None = None, *, scope: Callable[[object], str] | None = None,
                 max_facts: int = MAX_FACTS, needs_approval: bool = False):
        if max_facts < 1:
            raise ValueError("max_facts must be a positive integer")
        self.path, self.scope, self.max_facts = (Path(path) if path is not None else None), scope, max_facts
        self.needs_approval = needs_approval
        self._lock = threading.Lock()
        self._scopes: dict[str, list[dict]] = {}  # without a path, the facts themselves
        self._next_id = 1  # persisted even after every fact has been forgotten
        self.read_scopes()  # an unreadable file stops the start

    def tools(self) -> list[Tool]:
        """remember and forget, for the agent's registry."""
        remember = Tool("remember", (
            "Save a short fact worth knowing in later conversations, such as a preference, a decision or a "
            "name. It is shown to you at the start of every later conversation. Never save secrets."),
            {"type": "object", "properties": {"text": {"type": "string", "description": "One fact, in a sentence"}},
             "required": ["text"], "additionalProperties": False}, self.remember, self.needs_approval)
        forget = Tool("forget", "Drop a saved fact that no longer holds, by its id.",
                      {"type": "object", "properties": {"id": {"type": "integer"}},
                       "required": ["id"], "additionalProperties": False}, self.forget)
        return [remember, forget]

    def read_scopes(self) -> dict[str, list[dict]]:
        """The scopes as the file holds them now, or as this process keeps them without a path."""
        if self.path is None:
            return {scope: [dict(fact) for fact in facts] for scope, facts in self._scopes.items()}
        if not self.path.exists():
            return {}
        scopes, self._next_id = _load(self.path)
        return scopes

    def write_scopes(self, scopes: dict[str, list[dict]]) -> None:
        """Keep `scopes`: written to a new file renamed over the old one, so a crash never leaves half a
        file; a write that fails changes nothing."""
        next_id = max(self._next_id, max((f["id"] + 1 for facts in scopes.values() for f in facts), default=1))
        if self.path is None:
            self._scopes = scopes
            self._next_id = next_id
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.path.parent, delete=False,
                                             prefix=self.path.name, suffix=".tmp") as file:
                temporary = file.name
                json.dump({"version": 1, "scopes": scopes, "next_id": next_id}, file, ensure_ascii=False, indent=1)
            os.replace(temporary, self.path)
            self._next_id = next_id
        except BaseException:
            if temporary is not None:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
            raise


class ShowFactsBase(Hook):
    def __init__(self, memory: "Memory"):
        self.memory = memory



def _load(path: Path) -> tuple[dict[str, list[dict]], int]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("scopes"), dict):
            raise ValueError("expected {\"version\": 1, \"scopes\": {...}}")
        for scope, facts in data["scopes"].items():
            if not isinstance(facts, list) or not all(
                    isinstance(fact, dict) and type(fact.get("id")) is int and isinstance(fact.get("text"), str)
                    for fact in facts):
                raise ValueError(f"scope {scope} must list facts with an integer id and a text")
        first_unused = max((f["id"] + 1 for facts in data["scopes"].values() for f in facts), default=1)
        next_id = data.get("next_id", first_unused)
        if type(next_id) is not int or next_id < first_unused:
            raise ValueError("next_id must be an integer larger than every fact id")
        return data["scopes"], next_id
    except (OSError, ValueError) as error:
        raise ConfigError(f"cannot load memory {path}: {error}") from error
