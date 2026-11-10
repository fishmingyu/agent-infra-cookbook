"""Bounded Python-subset orchestration of registered tools; no eval, exec, imports or object attributes.

The interpreter supports named variables, JSON values, subscripts, numeric arithmetic, comparisons, if,
for over bounded lists, and direct registered tool calls. Set result to the final JSON value. Intermediate
values remain in the interpreter; only the final value and call count reach the model. Every inner call passes
the program's own `check`, then the before_tool hooks of the run that called run_program (see run_guard); a
tool that needs approval is refused unless the program has an `approve`. Calls get the run's context and
cancellation. A result cut to its limit stops the program instead of being used as complete. This is an
expression interpreter, not an operating-system sandbox or general Python execution environment.
"""

import ast
import json
import math
import operator
from typing import Iterable

from agent.errors import Cancelled
from agent.loop import run_guard
from agent.tools.registry import Tool, ToolRegistry, cancel_requested, run_cancel, run_context

MAX_ITEMS = 1000
MAX_DATA = 1_000_000  # bytes of JSON in one value
MAX_CREATED = 8_000_000  # bytes that inner results and concatenation bring into one program, kept or not
MAX_NUMBER = 2 ** 53  # the integers JSON readers keep exact; larger ones would grow by repeated products


class ProgramTools:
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

    def run(self, code: str) -> dict:
        """Check the whole program, then run it; returns {result, calls}. Unsupported syntax, a failed or
        truncated inner call, or an exhausted budget raises ValueError: the model sees the error, and effects of
        calls already made stay."""
        if not isinstance(code, str) or len(code) > 16000:
            raise ValueError('program must be text of at most 16000 characters')
        tree = ast.parse(code, mode='exec')
        state = _Interpreter(self)
        allowed = {ast.Module, ast.Assign, ast.Name, ast.Load, ast.Store, ast.Constant, ast.List, ast.Dict,
            ast.Subscript, ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Mod, ast.UnaryOp, ast.USub,
            ast.UAdd, ast.Not, ast.Compare, ast.Eq, ast.NotEq, ast.Lt, ast.Gt, ast.LtE, ast.GtE,
            ast.If, ast.For, ast.Expr, ast.Call, ast.keyword}
        function_names = {id(n.func) for n in ast.walk(tree) if isinstance(n, ast.Call)}
        for node in ast.walk(tree):
            if type(node) not in allowed:
                raise ValueError(f'unsupported syntax: {type(node).__name__}')
            if isinstance(node, ast.Call):
                if (not isinstance(node.func, ast.Name) or node.func.id not in self.names | {'len', 'sum', 'range'}
                        or any(k.arg is None for k in node.keywords)
                        or len({k.arg for k in node.keywords}) != len(node.keywords)):
                    raise ValueError('unsupported program call')
                if node.func.id in self.names and node.args:
                    raise ValueError('registered tools use keyword arguments')
                if node.func.id in {'len', 'sum', 'range'} and (len(node.args) != 1 or node.keywords):
                    raise ValueError('helper needs one positional argument')
            if isinstance(node, ast.Assign) and (len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name)):
                raise ValueError('assignment needs one named target')
            if isinstance(node, ast.For) and (not isinstance(node.target, ast.Name) or node.orelse):
                raise ValueError('unsupported for shape')
            if isinstance(node, ast.Compare) and (len(node.ops) != 1 or len(node.comparators) != 1):
                raise ValueError('comparisons need two operands')
            if isinstance(node, ast.Dict) and any(not isinstance(k, ast.Constant) or not isinstance(k.value, str)
                                                  for k in node.keys):
                raise ValueError('dictionary keys must be string literals')
            if isinstance(node, ast.Expr) and not isinstance(node.value, ast.Call):
                raise ValueError('only calls can be used as expression statements')
            if isinstance(node, ast.Name) and id(node) not in function_names:
                state.name(node.id)
            if isinstance(node, ast.Constant):
                state.value(node.value)
        state.block(tree.body)
        if 'result' not in state.values:
            raise ValueError('program must assign result')
        return {'result': state.values['result'], 'calls': state.calls}

    def tools(self) -> list[Tool]:
        """The run_program tool, naming the tools a program can call."""
        listed = ', '.join(sorted(self.names))
        return [Tool('run_program', f'Run bounded Python-subset code using tools: {listed}. Assign result. '
            'No imports, attributes, functions, while, or arbitrary Python. Inner calls pass the same tool guards, '
            'and one that needs approval is refused unless the program can ask for it.',
            {'type': 'object', 'properties': {'code': {'type': 'string'}}, 'required': ['code']}, self.run)]


class _Interpreter:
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

    def block(self, statements):
        for statement in statements:
            self.tick()
            if (isinstance(statement, ast.Assign) and len(statement.targets) == 1
                    and isinstance(statement.targets[0], ast.Name)):
                self.values[self.name(statement.targets[0].id)] = self.expr(statement.value)
            elif isinstance(statement, ast.If):
                self.block(statement.body if self.expr(statement.test) else statement.orelse)
            elif isinstance(statement, ast.For) and isinstance(statement.target, ast.Name) and not statement.orelse:
                values = self.expr(statement.iter)
                if not isinstance(values, list) or len(values) > MAX_ITEMS:
                    raise ValueError('for needs a bounded list')
                for item in values:
                    self.tick()
                    self.values[self.name(statement.target.id)] = item
                    self.block(statement.body)
            elif isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call):
                self.expr(statement.value)
            else:
                raise ValueError(f'unsupported statement: {type(statement).__name__}')

    def expr(self, node):
        self.tick()
        if isinstance(node, ast.Constant) and type(node.value) in (str, int, float, bool, type(None)):
            result = node.value
        elif isinstance(node, ast.Name):
            return self.values[self.name(node.id)]  # checked when it was stored
        elif isinstance(node, ast.List):
            result = [self.expr(item) for item in node.elts]
        elif isinstance(node, ast.Dict) and all(isinstance(k, ast.Constant) and isinstance(k.value, str)
                                                for k in node.keys):
            result = {k.value: self.expr(v) for k, v in zip(node.keys, node.values)}
        elif isinstance(node, ast.Subscript):
            container, key = self.expr(node.value), self.expr(node.slice)
            if isinstance(container, dict) and isinstance(key, str):
                return container[key]  # part of a checked value
            elif isinstance(container, (str, list)) and type(key) is int:
                return container[key]
            else:
                raise ValueError('subscript needs a JSON container and matching key')
        elif isinstance(node, ast.BinOp):
            left, right = self.expr(node.left), self.expr(node.right)
            if type(left) in (int, float) and type(right) in (int, float):
                operations = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
                              ast.Div: operator.truediv, ast.Mod: operator.mod}
                if type(node.op) not in operations:
                    raise ValueError('unsupported numeric operation')
                result = operations[type(node.op)](left, right)
            elif isinstance(node.op, ast.Add) and type(left) is type(right) and isinstance(left, (str, list)):
                if len(left) + len(right) > MAX_DATA:
                    raise ValueError('concatenation exceeds data budget')
                self.create(len(left) + len(right))
                result = left + right
            else:
                raise ValueError('unsupported arithmetic operands')
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd, ast.Not)):
            value = self.expr(node.operand)
            result = not value if isinstance(node.op, ast.Not) else -value if isinstance(node.op, ast.USub) else +value
        elif isinstance(node, ast.Compare) and len(node.ops) == 1:
            operations = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt, ast.Gt: operator.gt,
                          ast.LtE: operator.le, ast.GtE: operator.ge}
            if type(node.ops[0]) not in operations:
                raise ValueError('unsupported comparison')
            result = operations[type(node.ops[0])](self.expr(node.left), self.expr(node.comparators[0]))
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            name = node.func.id
            if any(k.arg is None for k in node.keywords):
                raise ValueError('expanded arguments are not supported')
            args = [self.expr(a) for a in node.args]
            kwargs = {k.arg: self.expr(k.value) for k in node.keywords}
            if name in {'len', 'sum', 'range'}:
                if kwargs or len(args) != 1:
                    raise ValueError('helper needs one positional argument')
                value = args[0]
                if name == 'range':
                    if type(value) is not int or not 0 <= value <= MAX_ITEMS:
                        raise ValueError('range exceeds item budget')
                    result = list(range(value))
                elif name == 'len' and isinstance(value, (list, dict, str)):
                    result = len(value)
                elif name == 'sum' and isinstance(value, list) and all(type(v) in (int, float) for v in value):
                    result = sum(value)
                else:
                    raise ValueError('invalid helper input')
            elif name in self.host.names and not args:
                self.calls += 1
                if self.calls > self.host.max_calls:
                    raise ValueError('program tool-call budget exhausted')
                execution = self.host.registry.perform({'id': f'program-{self.calls}', 'function': {
                    'name': name, 'arguments': json.dumps(kwargs, allow_nan=False)}},
                    self.host.approve, run_cancel(), check=run_guard(self.host.check), context=run_context())
                if execution.failed is not False:
                    raise ValueError(f'inner tool {name} failed: {execution.message["content"]}')
                if execution.truncated:
                    raise ValueError(f'inner tool {name} returned more than its result limit')
                content = execution.message['content']
                self.create(len(content))
                if execution.text:
                    result = content
                else:
                    try:
                        result = json.loads(content)
                    except ValueError as error:
                        raise ValueError('structured inner result was truncated or invalid') from error
            else:
                raise ValueError('only registered tools and bounded helpers can be called')
        else:
            raise ValueError(f'unsupported expression: {type(node).__name__}')
        return self.value(result)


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
