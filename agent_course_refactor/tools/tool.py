"""Provided: a Tool, how a call went, and what a running tool can ask about its run. Lesson 03 writes registry.py.

Explicit function schemas and a registry that executes model tool calls.

Schemas are sent to the model unchanged. This small registry checks JSON
object arguments; Python checks call signatures. It does not validate full JSON Schema.
Tool functions should validate their own values and return JSON-serializable data.
A result longer than its byte limit keeps its beginning and end, with the middle
replaced by a marker, before it reaches the conversation.
"""

import contextvars
from contextlib import contextmanager
import json
import threading
from copy import deepcopy
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Callable

from agent.messages import truncate_middle

DEFAULT_TOOLS_PATH = Path(__file__).resolve().parents[2] / "config" / "tools.json"
# Above the limits the built-in tools apply themselves (get_text 64 KB, run_command
# 2 x 16 KB), so this only bounds tools without a limit of their own.
DEFAULT_MAX_RESULT_BYTES = 100_000


@dataclass(frozen=True)
class ToolExecution:
    """A tool message and how the call went, which the message text alone may not show once it is bounded."""

    message: dict
    failed: bool | None  # refused, rejected, unknown, malformed or raising; None when a custom registry hid it
    text: bool = False  # the handler returned text, rather than a JSON value
    truncated: bool = False  # the content was cut to the result limit
    ran: bool | None = None  # the handler was called; False when the registry answered for it, as in a refusal


def invalid_constant(value: str):
    raise ValueError(f"tool arguments contain a non-JSON number: {value}")


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    parameters: dict
    function: Callable
    needs_approval: bool | Callable[[dict], bool] = False  # a function decides per call, from its arguments
    max_result_bytes: int | None = None  # None uses the registry's limit

    def __post_init__(self):
        if not isinstance(self.name, str) or not self.name.strip():
            raise ValueError("tool name must be a nonempty string")
        if not isinstance(self.description, str) or not isinstance(self.parameters, dict):
            raise ValueError(f"tool {self.name} needs a description and parameter schema")
        if not callable(self.function):
            raise ValueError(f"tool {self.name} handler is not callable")
        if not isinstance(self.needs_approval, bool) and not callable(self.needs_approval):
            raise ValueError(f"tool {self.name} needs_approval must be a bool or a function")
        if self.max_result_bytes is not None and (type(self.max_result_bytes) is not int
                                                  or self.max_result_bytes < 1):
            raise ValueError(f"tool {self.name} max_result_bytes must be a positive integer or None")

    def requires_approval(self, arguments: dict) -> bool:
        """Whether this call must be approved; a check that fails asks, to be safe."""
        if isinstance(self.needs_approval, bool):
            return self.needs_approval
        try:
            return bool(self.needs_approval(arguments))
        except Exception:
            return True

    def definition(self) -> dict:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


def recorder(seen: list[ToolExecution]) -> Callable[[ToolExecution], None]:
    """Keep each execution as reported: a custom executor may change the message it got before returning it."""
    return lambda execution: seen.append(replace(execution, message=deepcopy(execution.message)))


def reported_execution(seen: list[ToolExecution], call: dict, message: dict) -> ToolExecution:
    """This call's execution among those reported while it ran: the last with its message, as nested ones end first."""
    return next((execution for execution in reversed(seen) if execution.message == message
                 and execution.message.get("tool_call_id") == call.get("id")), ToolExecution(message, None))


NO_APPROVER = "this call needs approval, and no one can approve calls in this run"
_cancel: contextvars.ContextVar = contextvars.ContextVar("cancel", default=None)
_context: contextvars.ContextVar = contextvars.ContextVar("context", default=None)
_observer: contextvars.ContextVar = contextvars.ContextVar("tool_observer", default=None)


@contextmanager
def observe_execution(callback):
    """Pass `callback` each `ToolExecution` that `execute()` finishes in this thread, nested ones included."""
    token = _observer.set((threading.get_ident(), callback))
    try:
        yield
    finally:
        _observer.reset(token)


def notify_observer(execution):
    observer = _observer.get()
    if observer is not None and observer[0] == threading.get_ident():
        observer[1](execution)


@contextmanager
def cancellation(cancel):
    """Bind `cancel_requested()` to one run's event for hooks and other synchronous work; restore it on exit."""
    token = _cancel.set(cancel)
    try:
        yield
    finally:
        _cancel.reset(token)


def cancel_requested() -> bool:
    """Whether the current run was cancelled; a tool or hook can poll this and stop."""
    cancel = _cancel.get()
    return cancel is not None and cancel.is_set()


def run_context():
    """The `context` of the run executing the current tool, such as the user it acts for; None outside one."""
    return _context.get()


def run_cancel():
    """The current cancellation check or None; nested executors pass it to their own registry calls."""
    return _cancel.get()


def bounded(content: str, limit: int | None) -> str:
    try:
        if limit is None:
            content.encode("utf-8")
            return content
        return truncate_middle(content, limit)
    except UnicodeEncodeError as error:
        content = failure(error)
        return content if limit is None else truncate_middle(content, limit)


def failure(error: Exception) -> str:
    return json.dumps({"error": {"type": type(error).__name__, "message": str(error)}}, ensure_ascii=False)


def tool_message(call: dict, content: str) -> dict:
    return {"role": "tool", "tool_call_id": call["id"], "content": content}


@contextmanager
def tool_context(cancel, context):
    """While a tool runs: what cancel_requested(), run_cancel() and run_context() return in this thread."""
    tokens = _cancel.set(cancel), _context.set(context)
    try:
        yield
    finally:
        _cancel.reset(tokens[0])
        _context.reset(tokens[1])
