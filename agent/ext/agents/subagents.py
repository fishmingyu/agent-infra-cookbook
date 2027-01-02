"""Subagents: child agents that run in background threads while the parent keeps working.

The parent model gets six tools. `spawn_agent` starts a child on a task and
returns its id at once; `wait_agent` waits for a child and returns its answer;
`check_agent` returns a child's status now, without waiting; `send_agent` gives a
running child a message, which joins its history before its next model request;
`list_agents` lists every child with its status; `cancel_agent` stops one. A
child that finishes without being waited for is reported to the parent before its
next model request, as a notice, and `on_finish` tells code outside the loop, such
as an always-on runner, that it stopped. A child sees only its task and the
messages sent to it, keeps its history in an in-memory session of its own, so a
long task is compacted as a conversation would be, runs with the parent's run
context, and cannot start children of its own. A call of a child that needs
approval waits for the parent's thread to ask `approve`, while the parent waits for
a child or before its next request; without `approve` it is rejected. See
docs/phase5-subagents.md.
"""

import contextvars
from dataclasses import dataclass, field
import itertools
import json
import math
import threading
import time
from typing import Callable
import uuid

from agent.errors import APIError, AgentError, Cancelled
from agent.messages import notice, truncate_middle, whole_characters
from agent.context.session import JSONSession
from agent.model.extract import content_text
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES, Tool, cancel_requested, run_context

NOTIFICATION = "[Subagent finished] "  # starts each notification the parent receives
MAX_WAIT = 600  # seconds wait_agent may block
TASK_SHOWN = 120  # characters of a child's task that list_agents shows
CLOSE_WAIT = 5  # seconds close() waits for each cancelled child
APPROVAL_WAIT = 300  # seconds a child's question waits to be asked before its call counts as rejected
POLL = 0.05  # seconds between checks while a child waits for an answer, or the parent for a child
OWN_OPTIONS = ("session", "compact_after_run", "cancel", "inputs")  # set for each child here; approve is its own option


@dataclass(frozen=True)
class Subagent:
    """A child the parent may start: `description` tells the parent model when to use it."""

    name: str
    description: str
    agent: object  # an Agent, which must not have subagents of its own


@dataclass
class _Question:
    """A child's call waiting for the parent's thread to ask about it."""

    child: str
    call: dict
    answered: threading.Event = field(default_factory=threading.Event)
    answer: bool | str = False


@dataclass
class _Child:
    id: str
    name: str
    task: str
    cancel: threading.Event = field(default_factory=threading.Event)
    status: str = "running"  # then completed, failed or cancelled
    answer: str | None = None
    check: str | None = None  # what a done check ruled on its last answer
    error: str | None = None
    turns: int = 0
    usage: list = field(default_factory=list)
    compaction_usage: list = field(default_factory=list)  # usage of the child's own summary requests
    messages: list = field(default_factory=list)
    reported: bool = False
    thread: threading.Thread | None = None
    asking: int = 0  # calls of this child waiting for the parent's thread to ask about them
    queued: list = field(default_factory=list)  # messages sent with send_agent, not yet in its history
    sent: int = 0  # messages that joined its history
    open: bool = True  # it takes messages; closed once its run has answered and is ending
    unread: list = field(default_factory=list)  # messages its run ended without reading
    taken: list = field(default_factory=list)  # (request id, text) of each message handed to its loop

    def shown(self) -> str:
        """Its status as the parent sees it: a running child asked to stop is cancelling, and one with a
        call waiting for approval is waiting."""
        if self.status != "running":
            return self.status
        return "cancelling" if self.cancel.is_set() else "waiting" if self.asking else "running"

    def report(self) -> dict:
        """What the parent model sees: the status, the answer or error, what a done check ruled on it, and
        any message it never read."""
        shown = {"id": self.id, "agent": self.name, "status": self.shown(), "answer": self.answer,
                 "check": self.check, "error": self.error, "unread": self.unread or None}
        return {key: value for key, value in shown.items() if value is not None}

    def record(self) -> dict:
        """What the caller keeps: the report, the task, and the child's turns, usage, summary usage
        and messages, unabridged, including the run's progress when it failed or was cancelled."""
        return {**self.report(), "task": self.task, "turns": self.turns, "usage": list(self.usage),
                "compaction_usage": list(self.compaction_usage), "messages": list(self.messages)}


class Subagents:
    """Starts, tracks and reports the children of one parent agent.

    Connect it to the parent at two points: its `tools()` join the parent's
    tools, and `finished` is the parent's `inbox`:

        Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)

    `params` go to every child's `run()`, such as a `client` or `temperature`; the
    session, cancel event, `max_turns`, approval and the messages sent to it are set here.
    `on_finish(record)` is called from the child's thread when it stops: that is how code outside
    the loop, such as an always-on runner, learns that an idle parent has news. One instance
    serves one parent agent: a report goes to whichever asks first.
    """

    def __init__(self, subagents: list[Subagent], *, max_running: int = 4, max_turns: int = 10,
                 on_finish: Callable[[dict], None] | None = None,
                 approve: Callable[[str, dict], bool | str] | None = None,
                 on_ask: Callable[[str, dict], None] | None = None, **params):
        """`approve(id, call)` decides a child's call that needs approval, in the thread that calls `wait()`,
        `finished()` or `ask_pending()`: only True approves, and a string is the reason the child's model gets.
        `on_ask(id, call)`, from the child's thread, says one is waiting. `on_finish(record)`, also from the
        child's thread, says a child stopped. `params` join every child's run, such as `client` or `context`."""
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
        self.approve, self.on_ask = approve, on_ask
        self._questions: list[_Question] = []  # in the order the children asked
        self._children: dict[str, _Child] = {}
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        self._journal = uuid.uuid4().hex  # names the messages sent to these children, as an input's identity needs
        self.delivered: list[dict] = []  # records of children reported to the parent, in order

    def tools(self) -> list[Tool]:
        """spawn_agent, wait_agent, check_agent, send_agent, list_agents and cancel_agent, for the parent's registry."""
        listed = "; ".join(f"{spec.name}: {spec.description}" for spec in self._specs.values())
        spawn = Tool("spawn_agent", (
            f"Start a subagent on a task in the background and return its id at once. It sees only the task "
            f"you write, so include what it needs. You may go on working or answer the user meanwhile: its answer "
            f"arrives as a '{NOTIFICATION.strip()}' message before your next request, or call wait_agent. "
            f"At most {self.max_running} run at a time. "
            + ("A call of a subagent that needs approval waits until the user answers, which they can while you "
               "wait for it. " if self.approve is not None else
               "A subagent cannot ask for approval, so its calls that need it are rejected. ")
            + f"Subagents: {listed}"),
            {"type": "object", "properties": {
                "agent": {"type": "string", "enum": list(self._specs)},
                "task": {"type": "string", "description": "The complete task for the subagent"},
            }, "required": ["agent", "task"], "additionalProperties": False}, self.spawn)
        wait = Tool("wait_agent", (
            f"Wait up to timeout seconds (default 60, at most {MAX_WAIT}) for a subagent; return its status "
            "and, once it has stopped, its answer or error."),
            {"type": "object", "properties": {"id": {"type": "string"}, "timeout": {"type": "number"}},
             "required": ["id"], "additionalProperties": False}, self.wait)
        check = Tool("check_agent", (
            "Return a subagent's status now, without waiting: running, waiting (a call of it waits for approval), "
            "cancelling, completed, failed or cancelled, with its answer or error once it has stopped."),
            {"type": "object", "properties": {"id": {"type": "string"}},
             "required": ["id"], "additionalProperties": False}, self.check)
        send = Tool("send_agent", (
            "Send a running subagent a message, such as a correction or something to add. It joins the subagent's "
            "conversation before its next model request; a tool call in progress finishes first."),
            {"type": "object", "properties": {"id": {"type": "string"}, "message": {"type": "string"}},
             "required": ["id", "message"], "additionalProperties": False}, self.send)
        listing = Tool("list_agents", "List every subagent you started, with its id, kind, status and task.",
                       {"type": "object", "properties": {}, "additionalProperties": False}, self.statuses)
        cancel = Tool("cancel_agent", "Stop a running subagent; return its status.",
                      {"type": "object", "properties": {"id": {"type": "string"}},
                       "required": ["id"], "additionalProperties": False}, self.cancel)
        return [spawn, wait, check, send, listing, cancel]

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
        """The child's report, once it has stopped, `timeout` seconds have passed or the parent's run is cancelled."""
        if type(timeout) not in (int, float) or not math.isfinite(timeout) or not 0 <= timeout <= MAX_WAIT:
            raise ValueError(f"timeout must be a number of seconds in [0, {MAX_WAIT}]")
        child = self._child(id)
        deadline = time.monotonic() + timeout
        while not cancel_requested():  # answering the children's questions, which only this thread may ask
            self.ask_pending()
            remaining = deadline - time.monotonic()
            if not child.thread.is_alive() or remaining <= 0:
                break
            child.thread.join(min(POLL, remaining))
        with self._lock:
            if child.status != "running":
                self._deliver(child)
            return child.report()

    def check(self, id: str) -> dict:
        """The child's report now, without waiting or asking anyone; a stopped child counts as reported."""
        child = self._child(id)
        with self._lock:
            if child.status != "running":
                self._deliver(child)
            return child.report()

    def send(self, id: str, message: str) -> dict:
        """Queue `message` for a running child: it joins the child's history before its next model request.

        A child that has stopped, has answered and is ending, or was asked to stop takes no message: that
        raises ValueError, which the model reads. A message its run ends without reading, as when it reaches
        `max_turns` or fails first, is in its report as `unread`.
        """
        if not isinstance(message, str) or not message.strip():
            raise ValueError("message must be a nonempty string")
        child = self._child(id)
        with self._lock:
            if not child.open or child.cancel.is_set():
                raise ValueError(f"{id} is {child.shown()} and takes no more messages; "
                                 "start a new subagent with the whole task")
            child.queued.append(message)
            return {"id": child.id, "status": child.shown(), "queued": len(child.queued)}

    def statuses(self) -> list[dict]:
        """Every child the parent started, in order: its id, kind, status and the start of its task."""
        with self._lock:
            return [{"id": child.id, "agent": child.name, "status": child.shown(),
                     "task": child.task if len(child.task) <= TASK_SHOWN else child.task[:TASK_SHOWN] + "..."}
                    for child in self._children.values()]

    def cancel(self, id: str) -> dict:
        child = self._child(id)
        child.cancel.set()
        child.thread.join(1)
        with self._lock:
            if child.status != "running":
                self._deliver(child)
            return child.report()

    def stop(self, id: str) -> None:
        """Ask a child to stop, without waiting for it or reporting it: `finished()` reports it as usual."""
        self._child(id).cancel.set()

    def running(self) -> list[str]:
        """The ids of the children still running."""
        with self._lock:
            return [child.id for child in self._children.values() if child.status == "running"]

    def unreported(self) -> list[str]:
        """The ids of the children not yet reported to the parent, running or stopped."""
        with self._lock:
            return [child.id for child in self._children.values() if not child.reported]

    def specs(self) -> list[Subagent]:
        """The subagents the parent may start, in the order they were given."""
        return list(self._specs.values())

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

    def ask_pending(self) -> int:
        """Ask `approve` about each call the children wait on, in the order they asked; return how many.

        Call it from the thread that may ask the person, as `wait()` and `finished()` do. An exception
        from `approve`, such as Ctrl+C at a prompt, rejects that call and propagates.
        """
        asked = 0
        while True:
            with self._lock:
                if not self._questions:
                    return asked
                question = self._questions.pop(0)
            try:
                question.answer = self.approve(question.child, question.call)
            finally:
                question.answered.set()
            asked += 1

    def finished(self) -> list[dict]:
        """Notification messages for children that stopped and were not reported yet; the loop's inbox.

        It asks about the children's waiting calls first, since it runs in the parent's thread.
        """
        if self.approve is not None:
            self.ask_pending()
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
        status, answer, error, ran = "failed", None, None, None
        try:
            # The thread started with a copy of the spawning call's variables: run_context() is the parent's.
            options = {"context": run_context(), **self.params}
            ran = agent.run(child.task, session=JSONSession(), compact_after_run=False, max_turns=self.max_turns,
                            cancel=child.cancel, approve=self._asker(child) if self.approve else None,
                            inputs=self._inputs(child), **options)
            status, answer = "completed", ran.content
        except Cancelled as stopped:
            status, error, ran = "cancelled", str(stopped), stopped.run
            last = ran.messages[-1] if ran is not None and ran.messages else None
            if last is not None and last["role"] == "assistant" and not last.get("tool_calls"):
                # The loop stops before it looks for a message sent to the child, after the answer is stored:
                # an answer the last request brought still counts.
                status, answer, error = "completed", content_text(last["content"]), None
        except (APIError, AgentError) as failure:
            error, ran = f"{type(failure).__name__}: {failure}", failure.run
        except BaseException as failure:  # a bad configuration, a bug, even an exit: report it, or no one hears
            error = f"{type(failure).__name__}: {failure}"
            ran = getattr(failure, "run", None)
        with self._lock:
            child.status, child.answer, child.error = status, answer, error
            # A message the loop took but did not store, as when a cancel lands between the two, was not read.
            stored = {item.get("request_id") for item in (ran.messages if ran is not None else [])
                      if item.get("role") == "input"}
            lost = [text for request_id, text in child.taken if request_id not in stored]
            child.open, child.unread, child.queued = False, lost + child.queued, []
            if ran is not None:
                child.turns, child.check = ran.turns, ran.check and ran.check["status"]
                child.usage, child.compaction_usage = list(ran.usage), list(ran.compaction_usage)
                child.messages = list(ran.messages)
            record = child.record()
        if self.on_finish is not None:
            try:
                self.on_finish(record)
            except Exception:
                pass  # a display callback must not lose the child's result


    def _inputs(self, child: _Child) -> Callable[[str], list[dict]]:
        """The child's `inputs`: before a request, or once it has answered, the oldest message sent to it, as a
        steering input; the loop takes at most one at each. Answered with none waiting, its run ends: it takes no
        more."""
        def inputs(phase: str) -> list[dict]:
            with self._lock:
                if not child.queued:
                    if phase == "idle":
                        child.open = False
                    return []
                text = child.queued.pop(0)
                child.sent += 1
                number = child.sent
                child.taken.append((f"{child.id}-message-{number}", text))
            return [{"role": "input", "content": text, "mode": "steering", "journal_id": self._journal,
                     "input_id": number, "request_id": f"{child.id}-message-{number}"}]
        return inputs

    def _asker(self, child: _Child) -> Callable[[dict], bool | str]:
        """The child's `approve`: queue the call for the parent's thread and wait for its answer; meanwhile
        the child shows as waiting.

        A question no one has begun to ask within APPROVAL_WAIT is withdrawn and the call rejected;
        once it is being asked, the child waits for the person. Either way, cancelling the child stops it.
        """
        def ask(call: dict) -> bool | str:
            question = _Question(child.id, call)
            with self._lock:
                self._questions.append(question)
                child.asking += 1
            try:
                return answer(question)
            finally:
                with self._lock:
                    child.asking -= 1

        def answer(question: _Question) -> bool | str:
            call = question.call
            if self.on_ask is not None:
                try:
                    self.on_ask(child.id, call)
                except Exception:
                    pass  # a display callback must not lose the question
            deadline = time.monotonic() + APPROVAL_WAIT
            while not question.answered.wait(POLL):
                cancelled = child.cancel.is_set()
                if cancelled or time.monotonic() >= deadline:
                    with self._lock:
                        queued = question in self._questions
                        if queued:  # not being asked yet: withdraw it
                            self._questions.remove(question)
                    if cancelled:  # an answer the person still gives is ignored
                        raise Cancelled(f"{child.id} was cancelled while it waited for approval")
                    if queued:
                        return f"no one answered within {APPROVAL_WAIT} s, so it did not run"
            if child.cancel.is_set():
                raise Cancelled(f"{child.id} was cancelled while it waited for approval")
            return question.answer
        return ask


def _notice(child: _Child) -> dict:
    """The parent's notification for a stopped child. It bypasses the tool registry, so its answer, its
    error and each message it did not read are bounded as a tool result would be, and lone surrogates, which
    no UTF-8 text can hold, are replaced; the record keeps the originals."""
    report = child.report()
    for key in ("answer", "error"):
        if report.get(key) is not None:
            report[key] = _fitted(whole_characters(report[key]))
    if report.get("unread"):
        report["unread"] = [_fitted(whole_characters(text)) for text in report["unread"]]
    return notice(NOTIFICATION + json.dumps(report, ensure_ascii=False))


def _fitted(text: str, limit: int = DEFAULT_MAX_RESULT_BYTES) -> str:
    """`text` cut from its middle until it takes at most `limit` bytes once escaped in JSON."""
    budget, fitted = limit, text
    while len(json.dumps(fitted, ensure_ascii=False).encode()) > limit:
        budget = budget * limit // len(json.dumps(fitted, ensure_ascii=False).encode()) - 64
        fitted = truncate_middle(text, max(budget, 0))
    return fitted
