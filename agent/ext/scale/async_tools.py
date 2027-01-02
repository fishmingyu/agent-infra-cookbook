"""Turn-boundary asynchronous tools: return task receipts now, deliver completions through the inbox.

One pool belongs to one parent agent. Original tool names, arguments, guards and approval policies remain on
the parent's registry; only an approved handler invocation starts a background task. The immediate tool result
is a task receipt, not its eventual output. Completions become notices before a later request, never a second
tool-role result for an already answered call.
The model can use wait_tasks to await readiness. Running inference is not interrupted.

Tasks and their bounded results live in this process, not in a session. Cancellation is cooperative, and closing
the pool requests cancellation without claiming that an uncooperative handler stopped or its effects rolled back.
"""

import contextvars
from dataclasses import dataclass, field, replace
from functools import partial
import itertools
import json
import math
import threading
import time
import uuid
from typing import Callable, Iterable

from agent.errors import Cancelled
from agent.messages import notice, truncate_middle
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES, Tool, ToolRegistry, cancel_requested, run_context

NOTIFICATION = "[Task finished] "
MAX_WAIT = 600
CLOSE_WAIT = 5
POLL = 0.05


@dataclass
class _Task:
    id: str
    tool: str
    arguments: str
    cancel: threading.Event = field(default_factory=threading.Event)
    status: str = "running"
    content: str | None = None
    error: str | None = None
    interrupted: bool = False
    cancel_check: Callable[[], bool] | None = None
    cancellation_at_finish: bool = False
    thread: threading.Thread | None = None

    def report(self) -> dict:
        record = {"id": self.id, "tool": self.tool, "status": self.status}
        if (self.cancel.is_set() or self.cancellation_at_finish
                or (self.status == "running" and self.cancel_check is not None and self.cancel_check())):
            record["cancel_requested"] = True
        if self.content is not None:
            record["content"] = self.content
        if self.error is not None:
            record["error"] = self.error
        return record


class _Cancellation:
    def __init__(self, local: threading.Event, parent: contextvars.Context):
        self.local, self.parent = local, parent

    def is_set(self) -> bool:
        return self.local.is_set() or self.parent.copy().run(cancel_requested)


class AsyncTools:
    """Wrap tool handlers in bounded background execution, with first-completion delivery.

    Pass tools() to Agent and finished as its inbox. A wrapped tool keeps its original name, schema and approval
    predicate, but returns {id, tool, status} immediately. It executes with the submitting run's context and a
    cancellation check combining that run's event with the task's own event. Guards and approval occur in the
    parent's thread before dispatch; handlers must still enforce their own world-facing policies.
    Inherited request hooks cannot run in a worker. Nested programs/plans with those guards refuse calls;
    start a child run with its own hooks and record when background orchestration is needed.

    wait() waits for and consumes unreported completions in Python. The model's wait_tasks only waits for readiness;
    reports remain queued for finished() so an aggregate tool-result limit cannot truncate and lose them.
    finished() polls without waiting. These Python consumers report each completion once, in completion order.
    records retains every task's latest state; delivered retains reports already consumed.
    Tool errors are completed results with error content, matching ToolRegistry. An unhandled BaseException is
    reported as failed. A handler that returns after cancellation remains completed, with cancel_requested=True.

    after_tool hooks see the receipt, not the later completion. filter_result(name, content) can redact
    completion text before it is retained or delivered; its failure yields a failed task without raw output.

    The caller owns shutdown and dependency tracking. A final model answer does not implicitly wait for tasks.
    Use a context manager or close(). Only receipts and delivered completions survive in a parent's session;
    pending tasks cannot be recovered after process exit. Do not share one pool across independent parent agents.
    """

    def __init__(self, tools: Iterable[Tool], *, max_running: int = 4,
                 max_result_bytes: int | None = DEFAULT_MAX_RESULT_BYTES,
                 filter_result: Callable[[str, str], str] | None = None):
        if max_running < 1:
            raise ValueError("max_running must be positive")
        specs = list(tools)
        names = [tool.name for tool in specs]
        if len(names) != len(set(names)) or {"wait_tasks", "cancel_task"} & set(names):
            raise ValueError("background tool names must be unique and not wait_tasks or cancel_task")
        ToolRegistry(specs, max_result_bytes=max_result_bytes)
        self.max_running = max_running
        self.max_result_bytes = max_result_bytes
        self.filter_result = filter_result
        self._specs = specs
        self._tasks: dict[str, _Task] = {}
        self._ready: list[str] = []
        self._ids = itertools.count(1)
        self._namespace = uuid.uuid4().hex[:12]
        self._changed = threading.Condition()
        self._closed = False
        self.delivered: list[dict] = []

    def tools(self) -> list[Tool]:
        """Return wrapped original tools plus wait_tasks and cancel_task; approval is checked before dispatch."""
        wrapped = [Tool(tool.name, tool.description + (
            " Runs in the background. Returns a task id, not the final result. Do not use an unfinished result. "
            "Completions arrive as runtime notices. wait_tasks waits for any completion, not all; reports stay queued."
        ), tool.parameters, partial(self._start, tool), tool.needs_approval) for tool in self._specs]
        return [*wrapped,
                Tool("wait_tasks", "Wait for any completion, not the whole batch. Return readiness counts; "
                     "full reports arrive as runtime notices before the next request.",
                     {"type": "object", "properties": {"timeout": {"type": "number", "minimum": 0,
                       "maximum": MAX_WAIT}}, "additionalProperties": False}, self._wait_tool),
                Tool("cancel_task", "Request cooperative cancellation of a background task; effects may already exist.",
                     {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"],
                      "additionalProperties": False}, self.cancel)]

    def _start(self, tool: Tool, /, **arguments) -> dict:  # after "/", an argument may be named tool as well
        if cancel_requested():
            raise Cancelled("cancelled before background dispatch")
        parent = contextvars.copy_context()
        context = run_context()
        encoded = json.dumps(arguments, ensure_ascii=False, allow_nan=False)
        with self._changed:
            if self._closed:
                raise RuntimeError("background tool pool is closed")
            if sum(task.status == "running" for task in self._tasks.values()) >= self.max_running:
                raise RuntimeError("background task limit reached; wait for a completion first")
            task = _Task(f"task-{self._namespace}-{next(self._ids)}", tool.name, encoded)
            cancel = _Cancellation(task.cancel, parent.copy())
            task.cancel_check = cancel.is_set
            self._tasks[task.id] = task
            task.thread = threading.Thread(target=self._execute, args=(task, tool, parent, context, cancel),
                                           daemon=True)
            try:
                task.thread.start()
            except BaseException:
                del self._tasks[task.id]
                raise
            return {"id": task.id, "tool": task.tool, "status": "running"}

    def _filter(self, tool: Tool, value: str, *, bounded: bool) -> tuple[str | None, str | None]:
        if self.filter_result is not None:
            try:
                value = self.filter_result(tool.name, value)
                value.encode("utf-8")
            except BaseException as error:
                return None, f"completion filter failed: {type(error).__name__}"
        limit = tool.max_result_bytes if tool.max_result_bytes is not None else self.max_result_bytes
        if limit is not None and (not bounded or self.filter_result is not None):
            value = truncate_middle(value, limit)
        return value, None

    def _execute(self, task: _Task, tool: Tool, parent: contextvars.Context, context, cancel: _Cancellation) -> None:

        def invoke(**arguments):
            if cancel.is_set():
                task.interrupted = True
                raise Cancelled("cancelled before background execution")
            try:
                return tool.function(**arguments)
            except Cancelled:
                task.interrupted = True
                raise

        status, content, failure = "failed", None, None
        try:
            if cancel.is_set():
                status = "cancelled"
            else:
                approved = replace(tool, function=invoke, needs_approval=False)
                registry = ToolRegistry([approved], max_result_bytes=self.max_result_bytes)
                call = {"id": task.id, "function": {"name": task.tool, "arguments": task.arguments}}
                message = parent.run(registry.execute, call, cancel=cancel, context=context)
                content, failure = self._filter(tool, message["content"], bounded=True)
                if failure is not None:
                    return
                status = "cancelled" if task.interrupted else "completed"
        except BaseException as error:
            try:
                failure = f"{type(error).__name__}: {error}"
            except BaseException:
                failure = type(error).__name__
            failure = failure.encode("utf-8", errors="replace").decode("utf-8")
            filtered, filter_error = self._filter(tool, failure, bounded=False)
            failure = filter_error if filter_error is not None else filtered
        finally:
            with self._changed:
                task.cancellation_at_finish = cancel.is_set()
                task.cancel_check = None
                task.status, task.content, task.error = status, content, failure
                self._ready.append(task.id)
                self._changed.notify_all()

    def _take(self) -> list[dict]:
        reports = [self._tasks[id].report() for id in self._ready]
        self._ready.clear()
        self.delivered.extend(dict(report) for report in reports)
        return reports

    def finished(self) -> list[dict]:
        """Drain unreported completions as notice entries; Agent calls this before a model request."""
        with self._changed:
            return [notice(NOTIFICATION + json.dumps(report, ensure_ascii=False)) for report in self._take()]

    def _await(self, timeout: float) -> None:
        if not math.isfinite(timeout) or not 0 <= timeout <= MAX_WAIT:
            raise ValueError(f"timeout must be finite and between 0 and {MAX_WAIT}")
        deadline = time.monotonic() + timeout
        while True:
            if cancel_requested():
                raise Cancelled("cancelled while waiting for background tasks")
            if (self._ready or not any(t.status == "running" for t in self._tasks.values())
                    or time.monotonic() >= deadline):
                return
            self._changed.wait(min(POLL, max(0, deadline - time.monotonic())))

    def _wait_tool(self, timeout: float = 30) -> dict:
        with self._changed:
            self._await(timeout)
            return {"ready": len(self._ready), "pending": sum(t.status == "running" for t in self._tasks.values()),
                    "delivery": "completion notices before the next request"}

    def wait(self, timeout: float = 30) -> dict:
        """Wait for any unreported completion; consume and return completed reports with pending ids in Python.

        Raise ValueError for an unbounded or negative wait, or Cancelled if the submitting run is cancelled.
        A timeout returns an empty completed list. Reports consumed here are not delivered again by the inbox.
        The model's wait_tasks instead returns readiness counts, leaving full reports queued for inbox delivery.
        """
        with self._changed:
            self._await(timeout)
            pending = [task.id for task in self._tasks.values() if task.status == "running"]
            return {"completed": self._take(), "pending": pending}

    def cancel(self, id: str) -> dict:
        """Request cancellation; return the latest task state, or raise ValueError for an unknown id."""
        with self._changed:
            if id not in self._tasks:
                raise ValueError(f"unknown task: {id}")
            task = self._tasks[id]
            if task.status == "running":
                task.cancel.set()
            self._changed.notify_all()
            return task.report()

    @property
    def records(self) -> list[dict]:
        """Return task snapshots in submission order, including results not yet delivered to the parent."""
        with self._changed:
            return [task.report() for task in self._tasks.values()]

    def close(self) -> None:
        """Reject new tasks, request cancellation, and join workers for at most CLOSE_WAIT seconds in total."""
        with self._changed:
            self._closed = True
            tasks = list(self._tasks.values())
            for task in tasks:
                if task.status == "running":
                    task.cancel.set()
            self._changed.notify_all()
        deadline = time.monotonic() + CLOSE_WAIT
        for task in tasks:
            if task.thread is not threading.current_thread():
                task.thread.join(max(0, deadline - time.monotonic()))

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
