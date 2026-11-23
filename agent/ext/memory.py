"""Long-term memory: short facts the agent keeps between conversations, in a JSON file.

The model saves and drops facts with two tools, `remember` and `forget`, and a hook
lists the saved facts in a message of their own, after the system prompt and before
the conversation. The list holds the facts as they stood when the messages the model
sees began: one saved or forgotten in those messages shows as that tool call, not in
the list. So the list stays the same through a conversation, the requests keep one
prefix, and it changes when a new conversation starts or a compaction replaces the
start. Facts are kept per scope: one for every run by default, or one per person with
`scope`, a function of the run's context. See docs/phase6-context-engineering.md.
"""

from dataclasses import replace
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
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
    first, since a saved fact reaches every later conversation: text the model read in a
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
        self._key = None  # signs what forget returns; made by the first forget and kept in the file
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
        """Drop a fact of the current run's scope by its id; return the id, the text it had and a receipt.

        The receipt is a digest of the scope, id and text, keyed by a secret the memory keeps, so a later
        request can tell this scope's forget from another's while the conversation never holds the scope.
        """
        if type(id) is not int:  # from the model: true or 1.0 would match fact 1
            raise ValueError("id must be an integer")
        scope = self.scope_of()
        with self._lock:
            scopes = self._read()
            facts = scopes.get(scope, [])
            kept = [fact for fact in facts if fact["id"] != id]
            if len(kept) == len(facts):
                raise ValueError(f"no fact has id {id}; one forgotten in this conversation stays listed until it ends")
            self._key = self._key or secrets.token_hex(16)
            self._write({**scopes, scope: kept})
            text = next(fact["text"] for fact in facts if fact["id"] == id)
            return {"forgot": id, "text": text, "receipt": self._receipt(scope, id, text)}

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
        """List the scope's facts as the hook does, and register the memory tools once."""
        memory = self
        class Facts(Extension):
            name = "memory"
            def transform(self, messages, view):
                listed = _listing(memory, memory.scope_of(view.context), messages)
                return [listed, *messages] if listed else messages
            def tools(self, view): return memory.tools()
        return Facts()

    def hook(self) -> Hook:
        """A hook that lists the facts of the run's scope in a message after the system prompt."""
        return _ShowFacts(self)

    def _receipt(self, scope: str, id: int, text: str) -> str | None:
        """What forget returns for fact `id` of `scope`, or None before any forget made a key."""
        if self._key is None:
            return None
        return hmac.new(self._key.encode(), json.dumps([scope, id, text]).encode(), hashlib.sha256).hexdigest()[:32]

    def _read(self) -> dict[str, list[dict]]:
        """The scopes as the file holds them now, or as this process keeps them without a path."""
        if self.path is None:
            return {scope: [dict(fact) for fact in facts] for scope, facts in self._scopes.items()}
        if not self.path.exists():
            return {}
        scopes, self._next_id, key = _load(self.path)
        self._key = key or self._key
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
                data = {"version": 1, "scopes": scopes, "next_id": next_id, **({"key": self._key} if self._key else {})}
                json.dump(data, file, ensure_ascii=False, indent=1)
            os.replace(temporary, self.path)
            self._next_id = next_id
        except BaseException:
            if temporary is not None:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
            raise


def _listing(memory: Memory, scope: str, messages: list[dict]) -> dict | None:
    """The message that lists the facts as they stood when `messages` began, or None when there were none.

    That is the scope's facts saved now, without those `messages` show being saved, and with those they show
    being forgotten in this scope, by a receipt that matches it. While the memory changes only through calls in
    the messages, every request of a conversation gets the same list; once a compaction has replaced the start of
    a conversation, the list holds what was saved before it. A change made anywhere else, or by a call after the
    messages, shows at once.
    """
    names, saved, forgotten = {}, set(), {}
    for message in messages:
        for call in message.get("tool_calls") or ():
            names[call.get("id")] = call.get("function", {}).get("name")
        if message.get("role") != "tool" or names.get(message.get("tool_call_id")) not in ("remember", "forget"):
            continue
        try:
            result = json.loads(message.get("content") or "")
        except (TypeError, ValueError):
            continue  # a refusal or an error: nothing was saved or forgotten
        if isinstance(result, dict) and type(result.get("id")) is int and "text" in result:
            saved.add(result["id"])
        elif isinstance(result, dict) and type(result.get("forgot")) is int and isinstance(result.get("text"), str):
            forgotten[result["forgot"]] = result
    facts = [fact for fact in memory.facts(scope) if fact["id"] not in saved]  # reads the file, and its key
    for id, result in forgotten.items():
        receipt, expected = result.get("receipt"), memory._receipt(scope, id, result["text"])
        if (id not in saved and expected is not None and isinstance(receipt, str)
                and hmac.compare_digest(receipt.encode(), expected.encode())):  # not someone else's forget
            facts.append({"id": id, "text": result["text"]})
    if not facts:
        return None
    listed = "\n".join(f"[{fact['id']}] {fact['text']}" for fact in sorted(facts, key=lambda fact: fact["id"]))
    return {"role": "user", "content": f"{HEADING}\n{listed}"}


class _ShowFacts(Hook):
    def __init__(self, memory: Memory):
        self.memory = memory

    def before_request(self, request: Request) -> Request:
        listed = _listing(self.memory, self.memory.scope_of(request.context), request.messages)
        return replace(request, messages=[listed, *request.messages]) if listed else request


def _load(path: Path) -> tuple[dict[str, list[dict]], int, str | None]:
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
        key = data.get("key")
        if key is not None and (not isinstance(key, str) or not key):
            raise ValueError("key must be a nonempty string")
        return data["scopes"], next_id, key
    except (OSError, ValueError) as error:
        raise ConfigError(f"cannot load memory {path}: {error}") from error
