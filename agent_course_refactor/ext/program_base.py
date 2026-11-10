"""Provided: the parts of program.py that lesson 16 · program does not write.

Bounded Python-subset orchestration of registered tools; no eval, exec, imports or object attributes.

The interpreter supports named variables, JSON values, subscripts, numeric arithmetic, comparisons, if,
for over bounded lists, and direct registered tool calls. Set result to the final JSON value. Intermediate
values remain in the interpreter; only the final value and call count reach the model. Every inner call passes
the program's own `check`, then the before_tool hooks of the run that called run_program (see run_guard); a
tool that needs approval is refused unless the program has an `approve`. Calls get the run's context and
cancellation. A result cut to its limit stops the program instead of being used as complete. This is an
expression interpreter, not an operating-system sandbox or general Python execution environment.
"""

import json
import math
from typing import Iterable

from agent.errors import Cancelled
from agent.tools.tool import Tool, cancel_requested
from agent.tools.registry import ToolRegistry


MAX_ITEMS = 1000
MAX_DATA = 1_000_000  # bytes of JSON in one value
MAX_CREATED = 8_000_000  # bytes that inner results and concatenation bring into one program, kept or not
MAX_NUMBER = 2 ** 53  # the integers JSON readers keep exact; larger ones would grow by repeated products


class ProgramToolsBase:
    """The run_program tool, which runs a small program over the given tools inside one model turn.

    `tools` (Tool objects, or a registry whose execute() override is kept) are callable by name with keyword
    arguments. `approve` and `check` apply to their calls, with the run's guards; `max_steps` and `max_calls`
    bound the program. Names must be public identifiers other than len, sum and range.
    """

    def __init__(self, tools: Iterable[Tool], *, approve=None, check=None, max_steps: int = 2000, max_calls: int = 50):
        self.registry = tools.only(t.name for t in tools) if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
        self.names = {t.name for t in self.registry}
        if any(not name.isidentifier() or name.startswith('_') or name in {'len', 'sum', 'range'}
               for name in self.names):
            raise ValueError('program tool names must be public Python identifiers distinct from len, sum and range')
        if min(max_steps, max_calls) < 1:
            raise ValueError('program budgets must be positive')
        self.approve, self.check, self.max_steps, self.max_calls = approve, check, max_steps, max_calls

    def tools(self) -> list[Tool]:
        """The run_program tool, naming the tools a program can call."""
        listed = ', '.join(sorted(self.names))
        return [Tool('run_program', f'Run bounded Python-subset code using tools: {listed}. Assign result. '
            'No imports, attributes, functions, while, or arbitrary Python. Inner calls pass the same tool guards, '
            'and one that needs approval is refused unless the program can ask for it.',
            {'type': 'object', 'properties': {'code': {'type': 'string'}}, 'required': ['code']}, self.run)]


class InterpreterBase:
    def __init__(self, host):
        self.host, self.values, self.steps, self.calls, self.created = host, {}, 0, 0, 0

    def create(self, size):
        self.created += size
        if self.created > MAX_CREATED:
            raise ValueError('program data budget exhausted')

    def tick(self):
        self.steps += 1
        if self.steps > self.host.max_steps:
            raise ValueError('program instruction budget exhausted')
        if cancel_requested():
            raise Cancelled('program cancelled')

    def value(self, value):
        if type(value) is float and not math.isfinite(value):
            raise ValueError('non-finite program value')
        if type(value) in (int, float) and abs(value) > MAX_NUMBER:
            raise ValueError('numeric program value too large')
        if _size(value) > MAX_DATA:
            raise ValueError('program value too large')
        return value

    def name(self, name):
        if name.startswith('_') or name in self.host.names | {'len', 'sum', 'range'}:
            raise ValueError('reserved program variable')
        return name




def _size(value) -> int:
    """Bytes of `value` as JSON, counted only until they pass MAX_DATA, so a large value costs little to refuse."""
    total, stack = 0, [value]
    while stack and total <= MAX_DATA:
        item = stack.pop()
        if isinstance(item, list):
            total += 2 + len(item)
            stack.extend(item)
        elif isinstance(item, dict):
            total += 2 + 2 * len(item)
            stack.extend(item)  # the keys
            stack.extend(item.values())
        else:
            total += len(json.dumps(item, allow_nan=False).encode('utf-8'))
    return total
