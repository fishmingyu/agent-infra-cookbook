"""Subagents: child agents that run in background threads while the parent keeps working.

The parent model gets three tools. `spawn_agent` starts a child on a task and
returns its id at once; `wait_agent` waits for a child and returns its answer;
`cancel_agent` stops one. A child that finishes without being waited for is
reported to the parent before its next model request, as a notice. A child sees
only its task, keeps its history in an in-memory session of its own, so a long
task is compacted as a conversation would be, runs with the parent's run context
and without approval, so calls that need it are rejected, and cannot start
children of its own. See docs/phase5-subagents.md.
"""

import contextvars
from dataclasses import dataclass, field
import itertools
import json
import math
import threading
from typing import Callable

from agent.errors import APIError, AgentError, Cancelled
from agent.messages import notice, truncate_middle
from agent.context.session import JSONSession
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES, Tool, run_context

NOTIFICATION = "[Subagent finished] "  # starts each notification the parent receives
MAX_WAIT = 600  # seconds wait_agent may block
CLOSE_WAIT = 5  # seconds close() waits for each cancelled child
OWN_OPTIONS = ("session", "compact_after_run", "cancel", "approve")  # set for each child here


@dataclass(frozen=True)
class Subagent:
    """A child the parent may start: `description` tells the parent model when to use it."""

    name: str
    description: str
    agent: object  # an Agent, which must not have subagents of its own


@dataclass
class _Child:
    id: str
    name: str
    task: str
    cancel: threading.Event = field(default_factory=threading.Event)
    status: str = "running"  # then completed, failed or cancelled
    answer: str | None = None
    error: str | None = None
    turns: int = 0
    usage: list = field(default_factory=list)
    compactions: list = field(default_factory=list)  # usage of the child's own summary requests
    messages: list = field(default_factory=list)
    reported: bool = False
    thread: threading.Thread | None = None

    def report(self) -> dict:
        """What the parent model sees; a child asked to stop shows as cancelling until it does."""
        status = "cancelling" if self.status == "running" and self.cancel.is_set() else self.status
        shown = {"id": self.id, "agent": self.name, "status": status, "answer": self.answer,
                 "error": self.error}
        return {key: value for key, value in shown.items() if value is not None}

    def record(self) -> dict:
        """What the caller keeps: the report, the task, and the child's turns, usage, summary usage
        and messages, unabridged."""
        return {**self.report(), "task": self.task, "turns": self.turns, "usage": list(self.usage),
                "compactions": list(self.compactions), "messages": list(self.messages)}


class Subagents:
    """Starts, tracks and reports the children of one parent agent.

    Connect it to the parent at two points: its `tools()` join the parent's
    tools, and `finished` is the parent's `inbox`:

        Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)

    `params` go to every child's `run()`, such as a `client` or `temperature`; the
    session, cancel event, `max_turns` and approval are set here.
    `on_finish(record)` is called from the child's thread when it stops. One
    instance serves one parent agent: a report goes to whichever asks first.
    """

    def __init__(self, subagents: list[Subagent], *, max_running: int = 4, max_turns: int = 10,
                 on_finish: Callable[[dict], None] | None = None, **params):
        self._specs = {}
        for spec in subagents:
            if not spec.name or spec.name in self._specs:
                raise ValueError(f"subagent names must be distinct nonempty strings: {spec.name!r}")
            names = {tool.name for tool in getattr(spec.agent, "tools", ())}
            if "spawn_agent" in names:
                raise ValueError(f"subagent {spec.name} cannot have subagents of its own")
            self._specs[spec.name] = spec
        if not self._specs:
            raise ValueError("subagents needs at least one Subagent")
        for name, value in (("max_running", max_running), ("max_turns", max_turns)):
            if value < 1:
                raise ValueError(f"{name} must be a positive integer")
        if set(params) & set(OWN_OPTIONS):
            raise ValueError(f"Subagents sets {', '.join(sorted(set(params) & set(OWN_OPTIONS)))} for each child")
        self.max_running, self.max_turns, self.on_finish, self.params = max_running, max_turns, on_finish, params
        self._children: dict[str, _Child] = {}
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        self.delivered: list[dict] = []  # records of children reported to the parent, in order

    def tools(self) -> list[Tool]:
        """spawn_agent, wait_agent and cancel_agent, for the parent's registry."""
        listed = "; ".join(f"{spec.name}: {spec.description}" for spec in self._specs.values())
        spawn = Tool("spawn_agent", (
            f"Start a subagent on a task in the background and return its id at once. It sees only the task "
            f"you write, so include what it needs. Its answer arrives as a '{NOTIFICATION.strip()}' message, "
            f"or call wait_agent. At most {self.max_running} run at a time. A subagent cannot ask for "
            f"approval, so its calls that need it are rejected. Subagents: {listed}"),
            {"type": "object", "properties": {
                "agent": {"type": "string", "enum": list(self._specs)},
                "task": {"type": "string", "description": "The complete task for the subagent"},
            }, "required": ["agent", "task"], "additionalProperties": False}, self.spawn)
        wait = Tool("wait_agent", (
            f"Wait up to timeout seconds (default 60, at most {MAX_WAIT}) for a subagent; return its status "
            "and, once it has stopped, its answer or error."),
            {"type": "object", "properties": {"id": {"type": "string"}, "timeout": {"type": "number"}},
             "required": ["id"], "additionalProperties": False}, self.wait)
        cancel = Tool("cancel_agent", "Stop a running subagent; return its status.",
                      {"type": "object", "properties": {"id": {"type": "string"}},
                       "required": ["id"], "additionalProperties": False}, self.cancel)
        return [spawn, wait, cancel]

    def spawn(self, agent: str, task: str) -> dict:
        if agent not in self._specs:
            raise ValueError(f"unknown subagent: {agent}; choose one of {', '.join(self._specs)}")
        if not isinstance(task, str) or not task.strip():
            raise ValueError("task must be a nonempty string")
        with self._lock:
            running = sum(child.status == "running" for child in self._children.values())
            if running >= self.max_running:
                raise ValueError(f"{running} subagents are already running; wait for or cancel one first")
            child = _Child(f"agent-{next(self._ids)}", agent, task)
            self._children[child.id] = child
        # Threads do not inherit context variables, such as private_addresses_allowed(): pass a copy.
        child.thread = threading.Thread(target=contextvars.copy_context().run, args=(self._run, child),
                                        name=child.id, daemon=True)
        child.thread.start()
        return {"id": child.id, "status": "running"}

    def wait(self, id: str, timeout: float = 60) -> dict:
        if type(timeout) not in (int, float) or not math.isfinite(timeout) or not 0 <= timeout <= MAX_WAIT:
            raise ValueError(f"timeout must be a number of seconds in [0, {MAX_WAIT}]")
        child = self._child(id)
        child.thread.join(timeout)
        with self._lock:
            if child.status != "running":
                self._deliver(child)
            return child.report()

    def cancel(self, id: str) -> dict:
        child = self._child(id)
        child.cancel.set()
        child.thread.join(1)
        with self._lock:
            if child.status != "running":
                self._deliver(child)
            return child.report()

    def running(self) -> list[str]:
        """The ids of the children still running."""
        with self._lock:
            return [child.id for child in self._children.values() if child.status == "running"]

    def unreported(self) -> list[str]:
        """The ids of the children not yet reported to the parent, running or stopped."""
        with self._lock:
            return [child.id for child in self._children.values() if not child.reported]

    def cancel_all(self, wait: float | None = 1) -> list[str]:
        """Cancel every running child and wait up to `wait` seconds for each, or until it stops when
        None; return their ids.

        They are reported to the parent as usual, so it learns they were cancelled.
        """
        ids = self.running()
        for id in ids:
            self._children[id].cancel.set()
        for id in ids:
            self._children[id].thread.join(wait)
        return ids

    def finished(self) -> list[dict]:
        """Notification messages for children that stopped and were not reported yet; the loop's inbox."""
        with self._lock:
            ready = [child for child in self._children.values() if child.status != "running" and not child.reported]
            notices = [_notice(child) for child in ready]  # built before any child counts as reported
            for child in ready:
                self._deliver(child)
        return notices

    def close(self, wait: float | None = CLOSE_WAIT) -> list[dict]:
        """Cancel every running child, wait for each as `cancel_all()` does, and return the records of
        the children that stopped without being reported. A child still running is left unreported,
        so its record, usage included, can still be collected once it stops."""
        self.cancel_all(wait=wait)
        with self._lock:
            left = [child for child in self._children.values() if child.status != "running" and not child.reported]
            for child in left:
                self._deliver(child)
            return [child.record() for child in left]

    def _child(self, id: str) -> _Child:
        if id not in self._children:
            raise ValueError(f"unknown subagent id: {id}")
        return self._children[id]

    def _deliver(self, child: _Child) -> None:
        if not child.reported:
            child.reported = True
            self.delivered.append(child.record())

    def _run(self, child: _Child) -> None:
        agent = self._specs[child.name].agent
        status, answer, error, turns, ran = "failed", None, None, 0, None
        try:
            # The thread started with a copy of the spawning call's variables: run_context() is the parent's.
            options = {"context": run_context(), **self.params}
            ran = agent.run(child.task, session=JSONSession(), compact_after_run=False,
                            max_turns=self.max_turns, cancel=child.cancel, **options)
            status, answer, turns = "completed", ran.content, ran.turns
        except Cancelled as stopped:
            status, error, ran = "cancelled", str(stopped), stopped.run
        except (APIError, AgentError) as failure:
            error, ran = f"{type(failure).__name__}: {failure}", failure.run
        except Exception as failure:  # a bad configuration or a bug: report it rather than lose it
            error = f"{type(failure).__name__}: {failure}"
            ran = getattr(failure, "run", None)
        with self._lock:
            child.status, child.answer, child.error, child.turns = status, answer, error, turns
            if ran is not None:
                child.usage, child.compactions = list(ran.usage), list(ran.compactions)
                child.messages = list(ran.messages)
            record = child.record()
        if self.on_finish is not None:
            try:
                self.on_finish(record)
            except Exception:
                pass  # a display callback must not lose the child's result


def _notice(child: _Child) -> dict:
    """The parent's notification for a stopped child. It bypasses the tool registry, so its answer and
    error are bounded as a tool result would be, and lone surrogates, which no UTF-8 text can hold,
    are replaced; the record keeps the originals."""
    report = child.report()
    for key in ("answer", "error"):
        if report.get(key) is not None:
            report[key] = _fitted(_valid(report[key]))
    return notice(NOTIFICATION + json.dumps(report, ensure_ascii=False))


def _valid(text: str) -> str:
    """`text` with each lone surrogate replaced by U+FFFD; a surrogate pair becomes its character."""
    return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")


def _fitted(text: str, limit: int = DEFAULT_MAX_RESULT_BYTES) -> str:
    """`text` cut from its middle until it takes at most `limit` bytes once escaped in JSON."""
    budget, fitted = limit, text
    while len(json.dumps(fitted, ensure_ascii=False).encode()) > limit:
        budget = budget * limit // len(json.dumps(fitted, ensure_ascii=False).encode()) - 64
        fitted = truncate_middle(text, max(budget, 0))
    return fitted
