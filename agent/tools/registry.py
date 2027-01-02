"""Explicit function schemas and a registry that executes model tool calls.

Schemas are sent to the model unchanged. This small registry checks JSON
object arguments; Python checks call signatures. It does not validate full JSON Schema.
Tool functions should validate their own values and return JSON-serializable data.
A result longer than its byte limit keeps its beginning and end, with the middle
replaced by a marker, before it reaches the conversation.
"""

import contextvars
from contextlib import contextmanager
from collections.abc import Mapping
import importlib
import json
import threading
from copy import copy, deepcopy
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Callable, Iterable, Iterator

from agent.errors import ConfigError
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


def _invalid_constant(value: str):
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

    def _requires_approval(self, arguments: dict) -> bool:
        """Whether this call must be approved; a check that fails asks, to be safe."""
        if isinstance(self.needs_approval, bool):
            return self.needs_approval
        try:
            return bool(self.needs_approval(arguments))
        except (Exception, SystemExit):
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


class ToolRegistry:
    def __init__(self, tools: Iterable[Tool] = (), *, max_result_bytes: int | None = DEFAULT_MAX_RESULT_BYTES):
        """`max_result_bytes` bounds each tool message's content (None: no limit);
        a tool's own `max_result_bytes` replaces it for that tool."""
        if max_result_bytes is not None and (type(max_result_bytes) is not int or max_result_bytes < 1):
            raise ValueError("max_result_bytes must be a positive integer or None")
        self.max_result_bytes = max_result_bytes
        self._tools = _by_name(tools)

    @classmethod
    def from_file(cls, path: str | Path = DEFAULT_TOOLS_PATH):
        """Load schemas and module:function handlers without an agent loop."""
        try:
            specs = json.loads(Path(path).read_text(encoding="utf-8-sig"))
            if not isinstance(specs, list):
                raise ValueError("tool registrations must be a list")
            tools = []
            for spec in specs:
                if not isinstance(spec, dict):
                    raise ValueError("each tool registration must be an object")
                handler = spec.get("handler")
                if not isinstance(handler, str) or handler.count(":") != 1:
                    raise ValueError("handler must be module:function")
                module, name = handler.split(":")
                function = getattr(importlib.import_module(module), name)
                needs_approval = spec.get("needs_approval", False)
                if not isinstance(needs_approval, bool):
                    raise ValueError("needs_approval must be true or false")
                tools.append(Tool(spec.get("name"), spec.get("description"), spec.get("parameters"), function,
                                  needs_approval, spec.get("max_result_bytes")))
            return cls(tools)
        except (OSError, ValueError, TypeError, ImportError, AttributeError, RecursionError) as error:
            raise ConfigError(f"cannot load tools {path}: {error}") from error

    def definitions(self) -> list[dict]:
        return [tool.definition() for tool in self._tools.values()]

    def resolve(self, call: dict) -> dict:
        """The call this registry runs for `call`, with the same id: the call itself here. A registry through which
        the model reaches one tool by calling another, as tool search's call_tool, returns the call to that tool;
        the loop then checks, approves, runs and records that call. Never raises: a call it cannot resolve is
        returned as it is."""
        return call

    def kept(self) -> frozenset:
        """Names this registry keeps however a policy narrows it: entry points such as tool search's find_tools
        and call_tool, which grant nothing themselves. Policy applies to the tools their calls reach. None here."""
        return frozenset()

    def __iter__(self) -> Iterator[Tool]:
        return iter(self._tools.values())

    def only(self, names: Iterable[str]) -> "ToolRegistry":
        """A registry of the named tools, with the same result limit; an unknown name raises ValueError."""
        names = list(names)
        unknown = [name for name in names if name not in self._tools]
        if unknown:  # a misspelt name would quietly offer one tool fewer
            raise ValueError(f"unknown tools: {', '.join(unknown)}")
        return _RestrictedRegistry(self, names)

    def with_tools(self, tools: Iterable[Tool]) -> "ToolRegistry":
        """This registry with additional registrations; see `holding()` for what stays the same.

        This never widens the registry used by another request.
        """
        return self.holding([*self, *tools])

    def holding(self, tools: Iterable[Tool]) -> "ToolRegistry":
        """An independent tool map of `tools` alone, with the same executor and result limit.

        Duplicate names raise ValueError. The registry is shallow-copied so subclass execution policy and
        its host-owned state remain in force for every tool. Subclasses with special copy semantics
        may override this method.
        """
        result = copy(self)
        result._tools = _by_name(tools)
        return result

    def execute(self, call: dict, approve: Callable[[dict], bool] | None = None, cancel=None, *,
                check: Callable[[str, dict], str | None] | None = None, context=None,
                observe: Callable[[ToolExecution], None] | None = None) -> dict:
        """Return a tool message; execution errors become feedback to the model.

        The caller validates call IDs and structure before executing any tools.
        Multiple calls are executed sequentially, in the order the model sent them.
        `check(name, arguments)` sees each call that names a known tool with object
        arguments; a reason it returns refuses the call before approval. A tool that
        needs approval runs only when `approve(call)` returns True; otherwise, and
        without `approve`, the model is told the call was rejected, with the reason
        when `approve` returns one as a string. Exceptions from
        `check` and `approve`, such as KeyboardInterrupt at a prompt, propagate.
        While the tool runs, `cancel_requested()` reports whether `cancel` is set,
        and `run_context()` returns `context`. `observe(execution)` receives this
        call's `ToolExecution`, and only this call's.
        """
        execution = self._run(call, approve, cancel, check, context)
        (observe or _observe)(execution)
        return execution.message

    def perform(self, call: dict, approve=None, cancel=None, *, check=None, context=None) -> ToolExecution:
        """Execute like `execute()`, a subclass's override included, and return the `ToolExecution`.

        Use it where the message text is not enough: a bounded result can hide whether the call failed. A
        normal return value, even an object named error, is not a failure. When an overriding `execute()`
        reports no execution for the call, `failed` is None: treat it as unknown, never as success.
        """
        context = context.value if isinstance(context, ToolRequestContext) else context
        if type(self).execute is ToolRegistry.execute:
            return self._run(call, approve, cancel, check, context)
        seen = []
        with observe_execution(_record(seen)):
            message = self.execute(call, approve, cancel, check=check, context=context)
        return _reported(seen, call, message)

    def _run(self, call, approve, cancel, check, context) -> ToolExecution:
        try:
            name = call["function"]["name"]
            if name not in self._tools:
                raise ValueError(f"unknown tool: {name}")
            arguments = json.loads(call["function"]["arguments"], parse_constant=_invalid_constant)
            if not isinstance(arguments, dict):
                raise ValueError("tool arguments must be a JSON object")
            tool = self._tools[name]
        except Exception as error:  # the name and arguments come from the model: bound them too
            return ToolExecution(_message(call, _bounded(_failure(error), self.max_result_bytes)), True, ran=False)
        refusal = check(name, arguments) if check is not None else None
        if refusal is not None:
            return ToolExecution(_message(call, _bounded(json.dumps({"error": {"type": "Refused", "message": refusal}},
                                                      ensure_ascii=False), self.max_result_bytes)), True, ran=False)
        if tool._requires_approval(arguments):
            answer = approve(call) if approve is not None else NO_APPROVER
            if answer is not True:
                reason = answer if isinstance(answer, str) and answer else "rejected by user"
                return ToolExecution(_message(call, json.dumps({"error": {"type": "Rejected", "message": reason}})),
                                     True, ran=False)
        context = context.value if isinstance(context, ToolRequestContext) else context
        tokens = _cancel.set(cancel), _context.set(context)
        failed, text = False, False
        try:
            result = tool.function(**arguments)
            result = result.value if isinstance(result, ToolRequestContext) else result
            text = isinstance(result, str)
            content = (result if text else
                       json.dumps(result, ensure_ascii=False, allow_nan=False, default=_context_value))
            content.encode("utf-8")
        except (Exception, SystemExit) as error:  # a command that exits, as argparse does, must not end the run
            failed, text = True, False
            content = _failure(error)
        finally:
            _cancel.reset(tokens[0])
            _context.reset(tokens[1])
        limit = tool.max_result_bytes if tool.max_result_bytes is not None else self.max_result_bytes
        bounded = _bounded(content, limit)
        return ToolExecution(_message(call, bounded), failed, text, truncated=bounded != content, ran=True)


class _RestrictedRegistry(ToolRegistry):
    """The named tools of a source registry, executed through the source, so its `execute()` override still holds."""

    def __init__(self, source, names):
        available = {tool.name: tool for tool in source}
        super().__init__([available[name] for name in names], max_result_bytes=source.max_result_bytes)
        self._source = source

    def with_tools(self, tools):
        additions = list(tools)
        return self._source.with_tools(additions).only([*self._tools, *(tool.name for tool in additions)])

    def holding(self, tools):
        return self._source.holding(tools)

    def resolve(self, call):
        return self._source.resolve(call)

    def kept(self):
        return self._source.kept() & self._tools.keys()

    def execute(self, call, approve=None, cancel=None, *, check=None, context=None, observe=None):
        try:
            offered = call["function"]["name"] in self._tools
        except (KeyError, TypeError):
            offered = False
        if not offered:  # answered here: the source may have the tool, but this view does not offer it
            return super().execute(call, approve, cancel, check=check, context=context, observe=observe)
        if observe is None:
            return self._source.execute(call, approve, cancel, check=check, context=context)
        seen = []  # the handler's own nested executions report here too; pass on only this call's
        with observe_execution(_record(seen)):
            message = self._source.execute(call, approve, cancel, check=check, context=context)
        observe(_reported(seen, call, message))
        return message


def _by_name(tools: Iterable[Tool]) -> dict[str, Tool]:
    named = {}
    for tool in tools:
        if tool.name in named:
            raise ValueError(f"duplicate tool name: {tool.name}")
        named[tool.name] = tool
    return named


def _record(seen: list[ToolExecution]) -> Callable[[ToolExecution], None]:
    """Keep each execution as reported: a custom executor may change the message it got before returning it."""
    return lambda execution: seen.append(replace(execution, message=deepcopy(execution.message)))


def _reported(seen: list[ToolExecution], call: dict, message: dict) -> ToolExecution:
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


def _observe(execution):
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


def _bounded(content: str, limit: int | None) -> str:
    try:
        if limit is None:
            content.encode("utf-8")
            return content
        return truncate_middle(content, limit)
    except UnicodeEncodeError as error:
        content = _failure(error)
        return content if limit is None else truncate_middle(content, limit)


def _failure(error: Exception) -> str:
    return json.dumps({"error": {"type": type(error).__name__, "message": str(error)}}, ensure_ascii=False)


def _message(call: dict, content: str) -> dict:
    return {"role": "tool", "tool_call_id": call["id"], "content": content}


class ToolRequestContext(Mapping):
    """The caller context plus an extension-owned state request; only an owned tool receives this proxy."""

    def __init__(self, value, request):
        self.value, self.request = value, request

    def __getitem__(self, key): return self.value[key]
    def __iter__(self): return iter(self.value or {})
    def __len__(self): return len(self.value or {})
    def __getattr__(self, name): return getattr(self.value, name)


@contextmanager
def extension_context(request):
    """Give one owned handler a request callback; nested registry executions reset ownership."""
    value = _context.get()
    token = _context.set(ToolRequestContext(value, request))
    try:
        yield
    finally:
        _context.reset(token)


def _context_value(value):
    if isinstance(value, ToolRequestContext):
        return value.value
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")
