"""Explicit dependency plans with independent verification and bounded local revision.

The application supplies steps, tools, verification and any inner-call policy. A step becomes eligible only
when all dependencies are verified. A tool error or a verifier exception never releases successors. Revisions
invalidate the selected step and every descendant; they do not undo external effects. Use read-only or
idempotent tools when re-execution is possible. State is process-local and belongs to one plan owner.
"""

from copy import deepcopy
from dataclasses import dataclass, replace
import json
from typing import Callable, Iterable

from agent.errors import Cancelled
from agent.loop import run_guard
from agent.tools.registry import Tool, ToolRegistry, cancel_requested, run_cancel, run_context


@dataclass(frozen=True)
class Step:
    """One plan step: a call of `tool` with `arguments`, eligible once every step in `needs` is verified."""

    id: str
    tool: str
    arguments: dict
    needs: tuple[str, ...] = ()


class Plan:
    """A fixed DAG whose arguments can be revised, with verification separate from the model's declaration.

    verify(step, tool_message) must return exactly True. Its exceptions, and a result cut to its limit, fail the
    step closed. A step's call passes `check`, then the before_tool hooks of the run executing the plan's tool
    (see run_guard); one that needs approval is refused without `approve`. Never share mutable plan state
    between unrelated runs or users. snapshot() returns independent records.
    """

    def __init__(self, steps: Iterable[Step], tools: Iterable[Tool], *, verify: Callable[[Step, dict], bool],
                 max_revisions: int = 3, approve=None, check=None):
        steps = list(steps)
        if not steps or max_revisions < 0:
            raise ValueError("a plan needs steps and a nonnegative revision budget")
        self.steps = {s.id: replace(s, arguments=deepcopy(s.arguments), needs=tuple(s.needs)) for s in steps}
        if len(self.steps) != len(steps) or any(not s.id for s in steps):
            raise ValueError("step ids must be distinct and nonempty")
        self.registry = tools.only(t.name for t in tools) if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
        names = {t.name for t in self.registry}
        for step in self.steps.values():
            if step.tool not in names or any(n not in self.steps for n in step.needs):
                raise ValueError(f"unknown tool or dependency in step {step.id}")
        visited, active = set(), set()
        def visit(id):
            if id in active:
                raise ValueError("plan dependencies contain a cycle")
            if id not in visited:
                active.add(id)
                for dependency in self.steps[id].needs:
                    visit(dependency)
                active.remove(id)
                visited.add(id)
        for id in self.steps:
            visit(id)
        self.verify, self.approve, self.check = verify, approve, check
        self.max_revisions, self.revisions = max_revisions, 0
        self.states = {id: {"status": "pending", "result": None} for id in self.steps}
        self.history: list[dict] = []

    def snapshot(self) -> dict:
        """{revisions, steps}: each step's id, tool, needs, status (pending, running, verified or failed), last
        result and whether it is eligible to run now; a copy, so changing it changes nothing."""
        return deepcopy({"revisions": self.revisions, "steps": [{"id": id, "tool": step.tool,
            "needs": list(step.needs), **self.states[id],
            "eligible": self.states[id]['status'] == 'pending'
                and all(self.states[n]['status'] == 'verified' for n in step.needs)}
            for id, step in self.steps.items()]})

    def execute(self, id: str) -> dict:
        """Run an eligible step once and verify it; returns its {status, result}. A verified step returns its
        result again without running. A failed step, unverified dependencies or an unknown id raise ValueError."""
        if id not in self.steps:
            raise ValueError("unknown step")
        step, state = self.steps[id], self.states[id]
        if state['status'] == 'verified':
            return deepcopy(state)
        if state['status'] != 'pending':
            raise ValueError("revise a failed step before another attempt")
        if any(self.states[n]['status'] != 'verified' for n in step.needs):
            raise ValueError("dependencies are not verified")
        if cancel_requested():
            raise Cancelled("cancelled before plan execution")
        call = {"id": f"{id}-revision-{self.revisions}", "function": {
            "name": step.tool, "arguments": json.dumps(step.arguments, allow_nan=False)}}
        self.states[id] = {"status": "running", "result": None}
        try:
            execution = self.registry.perform(call, approve=self.approve, check=run_guard(self.check),
                                              cancel=run_cancel(), context=run_context())
        except BaseException:
            self.states[id] = {"status": "failed", "result": None}
            raise
        message, verified = execution.message, False
        try:
            usable = execution.failed is False and not execution.truncated
            verified = usable and self.verify(step, deepcopy(message)) is True
        except Exception:
            pass
        finally:  # an interrupted verifier fails the step too, as its effect may have happened
            self.states[id] = {"status": "verified" if verified else "failed", "result": message}
            self.history.append({"id": id, "revision": self.revisions, **deepcopy(self.states[id])})
        return deepcopy(self.states[id])

    def revise(self, id: str, arguments: dict) -> dict:
        """Replace a step's arguments and reset it and every step depending on it to pending; returns
        {invalidated, revisions}. Effects already made stay. Past `max_revisions`, raises ValueError."""
        if id not in self.steps or not isinstance(arguments, dict):
            raise ValueError("revision needs a known step and object arguments")
        arguments = json.loads(json.dumps(arguments, allow_nan=False))
        if self.revisions >= self.max_revisions:
            raise ValueError("plan revision budget exhausted")
        invalidated = {id}
        while True:
            more = {s.id for s in self.steps.values() if set(s.needs) & invalidated}
            if more <= invalidated:
                break
            invalidated |= more
        self.steps[id] = replace(self.steps[id], arguments=arguments)
        self.revisions += 1
        for name in invalidated:
            self.states[name] = {"status": "pending", "result": None}
        return {"invalidated": sorted(invalidated), "revisions": self.revisions}

    def tools(self) -> list[Tool]:
        """plan_status, run_step and revise_step, for the model to drive this plan."""
        return [Tool('plan_status', 'Inspect dependency eligibility and verification results.',
                     {'type': 'object', 'properties': {}}, self.snapshot),
                Tool('run_step', 'Execute an eligible step; a verifier must accept its result before successors run.',
                     {'type': 'object', 'properties': {'id': {'type': 'string'}}, 'required': ['id']}, self.execute),
                Tool('revise_step', 'Revise arguments and invalidate this step and its dependent descendants.',
                     {'type': 'object', 'properties': {'id': {'type': 'string'}, 'arguments': {'type': 'object'}},
                      'required': ['id', 'arguments']}, self.revise)]
