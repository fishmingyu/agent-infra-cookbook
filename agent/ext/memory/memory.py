"""Long-term memory: short facts the agent keeps between conversations, in a JSON file.

The model saves and drops facts with two tools, `remember` and `forget`, and a hook
lists the saved facts in a message of their own, after the system prompt and before
the conversation. The list holds the facts as they stood when the messages the model
sees began: one saved or forgotten in those messages shows as that tool call, not in
the list. So the list stays the same through a conversation, the requests keep one
prefix, and it changes when a new conversation starts or a compaction replaces the
start. Facts are kept per scope: one for every run by default, or one per person with
`scope`, a function of the run's context. Before a compaction replaces older turns,
`flush_reminder(at)` asks the model once to save what a later conversation needs from
them. See docs/phase6-context-engineering.md.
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
from agent.messages import estimate_tokens
from agent.runtime import output_tokens
from agent.tools.registry import ToolRequestContext, Tool, run_context

MAX_FACTS = 50  # per scope; remember refuses more until one is forgotten
MAX_FACT_CHARS = 500
HEADING = "What you remember from earlier conversations (forget a fact by its id when it no longer holds):"
FLUSH = ("Older turns of this conversation will soon be replaced by a summary. If they hold a fact a later "
         "conversation will need, save it now with remember; if not, carry on.")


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
        self._forgotten: dict[str, list[int]] = {}  # the ids each scope forgot, so a list can tell whose they were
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
        """Drop a fact of the current run's scope by its id; return the id and the text it had."""
        if type(id) is not int:  # from the model: true or 1.0 would match fact 1
            raise ValueError("id must be an integer")
        scope = self.scope_of()
        with self._lock:
            scopes = self._read()
            facts = scopes.get(scope, [])
            kept = [fact for fact in facts if fact["id"] != id]
            if len(kept) == len(facts):
                raise ValueError(f"no fact has id {id}; one forgotten in this conversation stays listed until it ends")
            self._write({**scopes, scope: kept}, {**self._forgotten, scope: [*self._forgotten.get(scope, ()), id]})
        return {"forgot": id, "text": next(fact["text"] for fact in facts if fact["id"] == id)}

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

    def flush_reminder(self, at: float) -> Hook:
        """A hook that ends one request with FLUSH, a reminder to save facts, as the conversation reaches `at` of
        the model's context window: the first request at or above it since the conversation started or was last
        compacted. Pass an `at` below the Agent's `compact_at`, so the model can save before the summary comes;
        it works beside `hook()` or the extension alike. ValueError unless 0 < `at` < 1."""
        return _FlushReminder(at)

    def _read(self) -> dict[str, list[dict]]:
        """The scopes as the file holds them now, or as this process keeps them without a path."""
        if self.path is None:
            return {scope: [dict(fact) for fact in facts] for scope, facts in self._scopes.items()}
        if not self.path.exists():
            return {}
        scopes, self._next_id, self._forgotten = _load(self.path)
        return scopes

    def _write(self, scopes: dict[str, list[dict]], forgotten: dict[str, list[int]] | None = None) -> None:
        """Keep `scopes`, and `forgotten` when given: written to a new file renamed over the old one, so a
        crash never leaves half a file; a write that fails changes nothing."""
        next_id = max(self._next_id, max((f["id"] + 1 for facts in scopes.values() for f in facts), default=1))
        forgotten = self._forgotten if forgotten is None else forgotten
        if self.path is None:
            self._scopes, self._next_id, self._forgotten = scopes, next_id, forgotten
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.path.parent, delete=False,
                                             prefix=self.path.name, suffix=".tmp") as file:
                temporary = file.name
                data = {"version": 1, "scopes": scopes, "next_id": next_id}
                if forgotten:  # a file whose scopes never forgot a fact stays as it was
                    data["forgotten"] = forgotten
                json.dump(data, file, ensure_ascii=False, indent=1)
            os.replace(temporary, self.path)
            self._next_id, self._forgotten = next_id, forgotten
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
    being forgotten, if this scope forgot them. While the memory changes only through calls in the messages,
    every request of a conversation gets the same list; once a compaction has replaced the start of a
    conversation, the list holds what was saved before it. A change made anywhere else, or by a call after the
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
            forgotten[result["forgot"]] = result["text"]
    facts = [fact for fact in memory.facts(scope) if fact["id"] not in saved]  # reads the file, and what it forgot
    ours = memory._forgotten.get(scope, ())  # ids are shared by the scopes, so another scope's forget never matches
    facts += [{"id": id, "text": text} for id, text in forgotten.items() if id not in saved and id in ours]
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


def _load(path: Path) -> tuple[dict[str, list[dict]], int, dict[str, list[int]]]:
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
        forgotten = data.get("forgotten", {})
        if not isinstance(forgotten, dict) or not all(
                isinstance(ids, list) and all(type(id) is int for id in ids) for ids in forgotten.values()):
            raise ValueError("forgotten must map each scope to a list of integer ids")
        return data["scopes"], next_id, forgotten
    except (OSError, ValueError) as error:
        raise ConfigError(f"cannot load memory {path}: {error}") from error


class _FlushReminder(Hook):
    """End the request that first reaches `at` of the window with FLUSH.

    A request is measured as compaction measures one: its estimate, corrected by the run's `context_ratio` and
    `context_offset`, plus the output cap it asks for. It reaches the mark first when the request before it, its
    messages without the last answer and what followed it, measured the same way, stayed under. A conversation only
    grows until a compaction shrinks it, so that happens once between compactions, in whichever run it falls, and
    nothing is kept between requests. The mark is soft: the request before is measured with the newest correction,
    so where the provider's reported tokens move the correction across the mark, the reminder is skipped or comes
    again. The notice a done check stores before an answer counts as sent with the request before, so the reminder
    is skipped when that notice is what crosses the mark. One addition that crosses both marks at once is compacted
    before any request carries it. The reminder is part of this request only and goes last, so the prefix a provider
    caches stays as it was. A window that is unknown, or a recovery request, which sends nothing, gets none. The
    model's answer to it takes a turn: a save on a run's last allowed turn ends the run with MaxTurnsExceeded.
    """

    def __init__(self, at: float):
        if not 0 < at < 1:
            raise ValueError("at must be a share of the context window, a number in (0, 1)")
        self.at = at

    def before_request(self, request: Request) -> Request:
        window = request.limits.window
        if request.recovery or not window:
            return request
        mark = self.at * window
        if _size(request, request.messages) < mark or _size(request, _before_latest(request.messages)) >= mark:
            return request
        return replace(request, messages=[*request.messages, {"role": "user", "content": FLUSH}])


def _size(request: Request, messages: list[dict]) -> int:
    """The request's size in tokens with these `messages`, as compaction measures it: the estimate, corrected, and
    the output cap the request asks for."""
    system = [{"role": "system", "content": request.system}] if request.system else []
    estimate = estimate_tokens([*system, *messages]) + estimate_tokens(request.tools.definitions())
    return round(estimate * request.run.context_ratio) + request.run.context_offset + output_tokens(request.params)


def _before_latest(messages: list[dict]) -> list[dict]:
    """The messages of the request before: without the last answer and the messages that followed it."""
    end = len(messages)
    while end and messages[end - 1].get("role") != "assistant":
        end -= 1
    return messages[:max(end - 1, 0)]
