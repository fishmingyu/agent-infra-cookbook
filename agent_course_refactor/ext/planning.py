"""Lesson 15 · planning: you write Plan.execute and revise: a step runs only after its verified prerequisites, and a
revision invalidates
only the steps that depend on it.

The rest is provided in planning_base.py.
"""

from copy import deepcopy
from dataclasses import replace
import json

from agent.errors import Cancelled
from agent.loop.base import run_guard
from agent.tools.tool import cancel_requested, run_cancel, run_context
from agent.ext.planning_base import PlanBase


class Plan(PlanBase):
    """A fixed DAG whose arguments can be revised, with verification separate from the model's declaration."""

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
