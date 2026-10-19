"""Explicit function schemas and a registry that executes model tool calls.

Schemas are sent to the model unchanged. This small registry checks JSON
object arguments; Python checks call signatures. It does not validate full JSON Schema.
Tool functions should validate their own values and return JSON-serializable data.
A result longer than its byte limit keeps its beginning and end, with the middle
replaced by a marker, before it reaches the conversation.
"""

import contextvars
import importlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Iterator

from agent.errors import ConfigError

DEFAULT_TOOLS_PATH = Path(__file__).resolve().parent.parent / "config" / "tools.json"
# Above the limits the built-in tools apply themselves (get_text 64 KB, run_command
# 2 x 16 KB), so this only bounds tools without a limit of their own.
DEFAULT_MAX_RESULT_BYTES = 100_000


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


class ToolRegistry:
    def __init__(self, tools: Iterable[Tool] = (), *, max_result_bytes: int | None = DEFAULT_MAX_RESULT_BYTES):
        """`max_result_bytes` bounds each tool message's content (None: no limit);
        a tool's own `max_result_bytes` replaces it for that tool."""
        if max_result_bytes is not None and (type(max_result_bytes) is not int or max_result_bytes < 1):
            raise ValueError("max_result_bytes must be a positive integer or None")
        self.max_result_bytes = max_result_bytes
        self._tools: dict[str, Tool] = {}
        for tool in tools:
            if tool.name in self._tools:
                raise ValueError(f"duplicate tool name: {tool.name}")
            self._tools[tool.name] = tool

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

    def __iter__(self) -> Iterator[Tool]:
        return iter(self._tools.values())

    def execute(self, call: dict, approve: Callable[[dict], bool] | None = None, cancel=None) -> dict:
        """Return a tool message; execution errors become feedback to the model.

        The caller validates call IDs and structure before executing any tools.
        Multiple calls are executed sequentially, in the order the model sent them.
        A tool that needs approval runs only when `approve(call)` returns True;
        otherwise, and without `approve`, the model is told the call was rejected.
        Exceptions from `approve`, such as KeyboardInterrupt at a prompt, propagate.
        While the tool runs, `cancel_requested()` reports whether `cancel` is set.
        """
        try:
            name = call["function"]["name"]
            if name not in self._tools:
                raise ValueError(f"unknown tool: {name}")
            arguments = json.loads(call["function"]["arguments"], parse_constant=_invalid_constant)
            if not isinstance(arguments, dict):
                raise ValueError("tool arguments must be a JSON object")
            tool = self._tools[name]
        except Exception as error:  # the name and arguments come from the model: bound them too
            return _message(call, _bounded(_failure(error), self.max_result_bytes))
        if tool._requires_approval(arguments) and (approve is None or approve(call) is not True):
            reason = NO_APPROVER if approve is None else "rejected by user"
            return _message(call, json.dumps({"error": {"type": "Rejected", "message": reason}}))
        token = _cancel.set(cancel)
        try:
            result = tool.function(**arguments)
            content = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, allow_nan=False)
        except Exception as error:
            content = _failure(error)
        finally:
            _cancel.reset(token)
        limit = tool.max_result_bytes if tool.max_result_bytes is not None else self.max_result_bytes
        return _message(call, _bounded(content, limit))


NO_APPROVER = "this call needs approval, and no one can approve calls in this run"
_cancel: contextvars.ContextVar = contextvars.ContextVar("cancel", default=None)


def cancel_requested() -> bool:
    """Whether the run executing the current tool was cancelled; a long tool can poll this and stop."""
    cancel = _cancel.get()
    return cancel is not None and cancel.is_set()


def _bounded(content: str, limit: int | None) -> str:
    try:
        if limit is None:
            content.encode("utf-8")
            return content
        return truncate_middle(content, limit)
    except UnicodeEncodeError as error:
        content = _failure(error)
        return content if limit is None else truncate_middle(content, limit)


def truncate_middle(text: str, max_bytes: int) -> str:
    """Keep the first and last `max_bytes` // 2 bytes of UTF-8 `text`, marking what was cut.

    The marker is outside the limit. A character cut in two at either edge is dropped.
    """
    data = text.encode("utf-8")
    if len(data) <= max_bytes:
        return text
    half = max_bytes // 2
    head, tail = data[:half], data[len(data) - (max_bytes - half):]
    omitted = len(data) - len(head) - len(tail)
    return (head.decode("utf-8", errors="ignore") + f"\n[... {omitted} bytes omitted ...]\n"
            + tail.decode("utf-8", errors="ignore"))


def _failure(error: Exception) -> str:
    return json.dumps({"error": {"type": type(error).__name__, "message": str(error)}}, ensure_ascii=False)


def _message(call: dict, content: str) -> dict:
    return {"role": "tool", "tool_call_id": call["id"], "content": content}
