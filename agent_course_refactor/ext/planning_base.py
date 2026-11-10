"""Provided: the parts of planning.py that lesson 15 · planning does not write.

Explicit dependency plans with independent verification and bounded local revision.

The application supplies steps, tools, verification and any inner-call policy. A step becomes eligible only
when all dependencies are verified. A tool error or a verifier exception never releases successors. Revisions
invalidate the selected step and every descendant; they do not undo external effects. Use read-only or
idempotent tools when re-execution is possible. State is process-local and belongs to one plan owner.
"""

from copy import deepcopy
from dataclasses import dataclass, replace
from typing import Callable, Iterable

from agent.tools.tool import Tool
from agent.tools.registry import ToolRegistry


@dataclass(frozen=True)
class Step:
    """One plan step: a call of `tool` with `arguments`, eligible once every step in `needs` is verified."""

    id: str
    tool: str
    arguments: dict
    needs: tuple[str, ...] = ()


class PlanBase:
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

    def tools(self) -> list[Tool]:
        """plan_status, run_step and revise_step, for the model to drive this plan."""
        return [Tool('plan_status', 'Inspect dependency eligibility and verification results.',
                     {'type': 'object', 'properties': {}}, self.snapshot),
                Tool('run_step', 'Execute an eligible step; a verifier must accept its result before successors run.',
                     {'type': 'object', 'properties': {'id': {'type': 'string'}}, 'required': ['id']}, self.execute),
                Tool('revise_step', 'Revise arguments and invalidate this step and its dependent descendants.',
                     {'type': 'object', 'properties': {'id': {'type': 'string'}, 'arguments': {'type': 'object'}},
                      'required': ['id', 'arguments']}, self.revise)]
