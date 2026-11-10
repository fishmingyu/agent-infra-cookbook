"""Provided: everything a ToolRegistry does around running a call. Lesson 03 writes ToolRegistry.run_call."""

import importlib
import json
from copy import copy
from pathlib import Path
from typing import Callable, Iterable, Iterator

from agent.errors import ConfigError
from agent.tools.tool import (DEFAULT_MAX_RESULT_BYTES, DEFAULT_TOOLS_PATH, Tool, ToolExecution, notify_observer,
                              observe_execution, recorder, reported_execution)


class ToolRegistryBase:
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

    def only(self, names: Iterable[str]) -> "ToolRegistry":
        """A registry of the named tools, with the same result limit; an unknown name raises ValueError."""
        names = list(names)
        unknown = [name for name in names if name not in self._tools]
        if unknown:  # a misspelt name would quietly offer one tool fewer
            raise ValueError(f"unknown tools: {', '.join(unknown)}")
        from agent.tools.restricted import RestrictedRegistry  # lesson 06; it subclasses ToolRegistry
        return RestrictedRegistry(self, names)

    def with_tools(self, tools: Iterable[Tool]) -> "ToolRegistry":
        """An independent tool map with additional registrations and the same executor and result limit.

        Duplicate names raise ValueError. The registry is shallow-copied so subclass execution policy and
        its host-owned state remain in force for old and new tools. Subclasses with special copy semantics
        may override this method. This never widens the registry used by another request.
        """
        additions = list(tools)
        merged = dict(self._tools)
        for tool in additions:
            if tool.name in merged:
                raise ValueError(f'duplicate tool name: {tool.name}')
            merged[tool.name] = tool
        result = copy(self)
        result._tools = merged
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
        execution = self.run_call(call, approve, cancel, check, context)
        (observe or notify_observer)(execution)
        return execution.message

    def perform(self, call: dict, approve=None, cancel=None, *, check=None, context=None) -> ToolExecution:
        """Execute like `execute()`, a subclass's override included, and return the `ToolExecution`.

        Use it where the message text is not enough: a bounded result can hide whether the call failed. A
        normal return value, even an object named error, is not a failure. When an overriding `execute()`
        reports no execution for the call, `failed` is None: treat it as unknown, never as success.
        """
        if type(self).execute is ToolRegistryBase.execute:
            return self.run_call(call, approve, cancel, check, context)
        seen = []
        with observe_execution(recorder(seen)):
            message = self.execute(call, approve, cancel, check=check, context=context)
        return reported_execution(seen, call, message)
