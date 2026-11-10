"""Lesson 04 · loop: you write Loop.run, execute_batch and commit: ask the model, run the tools it asks for, record
each whole batch, and ask again, until it answers.

Everything else Loop needs comes from LoopBase in base.py: build_request, call_model, finish_answer, run_tools,
call_tool, commit_interrupted, stop_if_cancelled, recover and collect_inputs.
"""

from typing import Generator

from agent.errors import Cancelled, MaxTurnsExceeded
from agent.loop.base import LoopBase, Request, Run
from agent.tools.tool import cancellation


class Loop(LoopBase):
    def run(self, run: Run) -> Generator[dict, None, Run]:
        """Yield the run's events and return it finished; an error that stops it carries it as `run`."""
        # TODO · Lesson 04 loop: write Loop.run
        raise NotImplementedError('Lesson 04 loop: Loop.run not written yet')

    def execute_batch(self, run: Run, message: dict, calls: list[dict], request: Request) -> list[dict]:
        """Run the calls in order and record their batch, also when a stop cuts it short."""
        # TODO · Lesson 04 loop: write Loop.execute_batch
        raise NotImplementedError('Lesson 04 loop: Loop.execute_batch not written yet')

    def commit(self, run: Run, batch: list[dict]) -> None:
        """Add a batch to the run and store it. If storing fails, `error.run` still holds the tools that ran,
        unless a checkpoint journals them: then the run gets only what was stored, and recovery publishes it."""
        # TODO · Lesson 04 loop: write Loop.commit
        raise NotImplementedError('Lesson 04 loop: Loop.commit not written yet')
