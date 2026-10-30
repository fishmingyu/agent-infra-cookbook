"""Long-term memory: short facts the agent keeps between conversations, in a JSON file.

The model saves and drops facts with two tools, `remember` and `forget`, and a hook
lists the saved facts at the end of each request's system prompt. Facts are kept
per scope: one for every run by default, or one per person with `scope`, a
function of the run's context. See docs/phase6-context-engineering.md.
"""

from dataclasses import replace
import json
import os
from pathlib import Path
import tempfile
import threading
from typing import Callable

from agent.errors import ConfigError
from agent.loop import Hook, Request
from agent.tools.registry import Tool, run_context

MAX_FACTS = 50  # per scope; remember refuses more until one is forgotten
MAX_FACT_CHARS = 500
HEADING = "What you remember from earlier conversations (forget a fact by its id when it no longer holds):"


class Memory:
    """Facts by scope, kept in `path` after every change, or only in this process when `path` is None.

    `scope(context)` names the scope of a run from its context, such as the user it
    acts for; without it every run shares one. `needs_approval` makes each save ask
    first, since a saved fact reaches every later request: text the model read in a
    web page or a file could otherwise plant one. Tools and the hook may run in
    several threads, as subagents do; a lock keeps the file whole.
    """

    def __init__(self, path: str | Path | None = None, *, scope: Callable[[object], str] | None = None,
                 max_facts: int = MAX_FACTS, needs_approval: bool = False):
        if max_facts < 1:
            raise ValueError("max_facts must be a positive integer")
        self.path, self.scope, self.max_facts = (Path(path) if path is not None else None), scope, max_facts
        self.needs_approval = needs_approval
        self._lock = threading.Lock()
        self._scopes: dict[str, list[dict]] = {}
        if self.path is not None and self.path.exists():
            self._scopes = _load(self.path)

    def scope_of(self, context=None) -> str:
        """The scope for a run's `context`, by default that of the run whose tool is executing."""
        context = run_context() if context is None else context
        return self.scope(context) if self.scope is not None else "default"

    def facts(self, scope: str = "default") -> list[dict]:
        """The facts of one scope, oldest first: `{"id": ..., "text": ...}`."""
        with self._lock:
            return [dict(fact) for fact in self._scopes.get(scope, ())]

    def remember(self, text: str) -> dict:
        """Save a fact in the current run's scope and return it with its id."""
        if not isinstance(text, str) or not text.strip():
            raise ValueError("text must be a nonempty string")
        if len(text) > MAX_FACT_CHARS:
            raise ValueError(f"a fact is at most {MAX_FACT_CHARS} characters; save a shorter one")
        scope = self.scope_of()
        with self._lock:
            facts = self._scopes.setdefault(scope, [])
            if len(facts) >= self.max_facts:
                raise ValueError(f"the memory is full at {self.max_facts}; forget a fact first")
            fact = {"id": max((f["id"] for f in facts), default=0) + 1, "text": text.strip()}
            facts.append(fact)
            self._save()
        return fact

    def forget(self, id: int) -> dict:
        """Drop a fact of the current run's scope by its id."""
        scope = self.scope_of()
        with self._lock:
            facts = self._scopes.get(scope, [])
            kept = [fact for fact in facts if fact["id"] != id]
            if len(kept) == len(facts):
                raise ValueError(f"no fact has id {id}")
            self._scopes[scope] = kept
            self._save()
        return {"forgot": id}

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

    def hook(self) -> Hook:
        """A hook that lists the facts of the run's scope after each request's system prompt."""
        return _ShowFacts(self)

    def _save(self) -> None:
        if self.path is None:
            return
        # Write a new file and rename it over the old one, so a crash never leaves half a file.
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.path.parent, delete=False,
                                         prefix=self.path.name, suffix=".tmp") as file:
            json.dump({"version": 1, "scopes": self._scopes}, file, ensure_ascii=False, indent=1)
        os.replace(file.name, self.path)


class _ShowFacts(Hook):
    def __init__(self, memory: Memory):
        self.memory = memory

    def before_request(self, request: Request) -> Request:
        facts = self.memory.facts(self.memory.scope_of(request.context))
        if not facts:
            return request
        listed = "\n".join(f"[{fact['id']}] {fact['text']}" for fact in facts)
        return replace(request, system=f"{request.system}\n\n{HEADING}\n{listed}".strip())


def _load(path: Path) -> dict[str, list[dict]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("scopes"), dict):
            raise ValueError("expected {\"version\": 1, \"scopes\": {...}}")
        for scope, facts in data["scopes"].items():
            if not isinstance(facts, list) or not all(
                    isinstance(fact, dict) and type(fact.get("id")) is int and isinstance(fact.get("text"), str)
                    for fact in facts):
                raise ValueError(f"scope {scope} must list facts with an integer id and a text")
        return data["scopes"]
    except (OSError, ValueError) as error:
        raise ConfigError(f"cannot load memory {path}: {error}") from error
