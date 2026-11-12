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
from agent.loop import Extension, Hook, Request
from agent.tools.registry import ToolRequestContext, Tool, run_context

MAX_FACTS = 50  # per scope; remember refuses more until one is forgotten
MAX_FACT_CHARS = 500
HEADING = "What you remember from earlier conversations (forget a fact by its id when it no longer holds):"


class Memory:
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
        self._read()  # an unreadable file stops the start

    def scope_of(self, context=None) -> str:
        """The scope for a run's `context`, by default that of the run whose tool is executing."""
        context = run_context() if context is None else context
        context = context.value if isinstance(context, ToolRequestContext) else context
        return self.scope(context) if self.scope is not None else "default"

    def facts(self, scope: str = "default") -> list[dict]:
        """The facts of one scope, oldest first: `{"id": ..., "text": ...}`."""
        with self._lock:
            return [dict(fact) for fact in self._read().get(scope, ())]

    def remember(self, text: str) -> dict:
        """Save a fact in the current run's scope and return it with its id."""
        if not isinstance(text, str) or not text.strip():
            raise ValueError("text must be a nonempty string")
        if len(text) > MAX_FACT_CHARS:
            raise ValueError(f"a fact is at most {MAX_FACT_CHARS} characters; save a shorter one")
        scope = self.scope_of()
        with self._lock:
            scopes = self._read()
            facts = scopes.get(scope, [])
            if len(facts) >= self.max_facts:
                raise ValueError(f"the memory is full at {self.max_facts}; forget a fact first")
            fact = {"id": self._next_id, "text": text.strip()}
            self._write({**scopes, scope: [*facts, fact]})
        return fact

    def forget(self, id: int) -> dict:
        """Drop a fact of the current run's scope by its id."""
        if type(id) is not int:  # from the model: true or 1.0 would match fact 1
            raise ValueError("id must be an integer")
        scope = self.scope_of()
        with self._lock:
            scopes = self._read()
            facts = scopes.get(scope, [])
            kept = [fact for fact in facts if fact["id"] != id]
            if len(kept) == len(facts):
                raise ValueError(f"no fact has id {id}")
            self._write({**scopes, scope: kept})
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

    def extension(self):
        """Contribute scoped facts before context sizing, and register the memory tools once."""
        memory = self
        class Facts(Extension):
            name = "memory"
            def prompt(self, view):
                facts = memory.facts(memory.scope_of(view.context))
                return HEADING + "\n" + "\n".join(f"[{f['id']}] {f['text']}" for f in facts) if facts else None
            def tools(self, view): return memory.tools()
        return Facts()

    def hook(self) -> Hook:
        """A hook that lists the facts of the run's scope after each request's system prompt."""
        return _ShowFacts(self)

    def _read(self) -> dict[str, list[dict]]:
        """The scopes as the file holds them now, or as this process keeps them without a path."""
        if self.path is None:
            return {scope: [dict(fact) for fact in facts] for scope, facts in self._scopes.items()}
        if not self.path.exists():
            return {}
        scopes, self._next_id = _load(self.path)
        return scopes

    def _write(self, scopes: dict[str, list[dict]]) -> None:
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


class _ShowFacts(Hook):
    def __init__(self, memory: Memory):
        self.memory = memory

    def before_request(self, request: Request) -> Request:
        facts = self.memory.facts(self.memory.scope_of(request.context))
        if not facts:
            return request
        listed = "\n".join(f"[{fact['id']}] {fact['text']}" for fact in facts)
        return replace(request, system=f"{request.system}\n\n{HEADING}\n{listed}".strip())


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
