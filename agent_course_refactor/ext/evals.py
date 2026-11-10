"""Lesson 26 · eval: you write check_answer, run_trial and run_eval: one task, repeated trials, and an outcome for
each
one, kept apart from errors that never reached the model.

The rest is provided in evals_base.py.
"""

from contextlib import nullcontext
from dataclasses import asdict
import json
from pathlib import Path
import re
import time
from typing import Callable, Iterable

from agent.model.client import ScriptedClient
from agent.errors import APIError, AgentError, MaxTurnsExceeded, TokenBudgetExceeded
from agent.session.json_session import JSONSession
from agent.ext.evals_base import EvalReport, EvalTask, TaskSummary, Trial, keep_usage, record_line


def check_answer(answer: str, expect: Iterable[dict]) -> list[str]:
    """Return a description of every check the answer fails; empty means it passes."""
    failed = []
    for check in expect:
        flags = re.IGNORECASE if check.get("ignore_case") else 0
        value = check["value"]
        if check["type"] == "regex":
            ok = re.search(value, answer, flags) is not None
        else:
            text, wanted = (answer.casefold(), value.casefold()) if flags else (answer, value)
            ok = text == wanted if check["type"] == "equals" else wanted in text
        if not ok:
            failed.append(f"{check['type']} {value!r}")
    return failed


def run_trial(agent, task: EvalTask, trial: int, client=None, subagents=None, *, observe=None, grade=None) -> Trial:
    """Run one fresh attempt at a task and classify its outcome.

    Each trial has its own empty session and compacts before requests, but not
    after the final answer: no later run will use that session. With the agent's
    `subagents`, those still running when the trial ends are cancelled, and the
    trial waits until they stop, so none runs into the next trial and every
    child's usage counts. A token budget's stop counts as `budget_exceeded`, like
    the turn budget's. observe() snapshots JSON environment state after cleanup;
    grade(record) returns additional failed-check descriptions from the trace and
    environment. A grader that raises turns a pass into an error, never a pass;
    another outcome stays, and the grader's error is added to the run's. Grading
    time is excluded from seconds, which measures agent execution and cleanup.
    """
    params = {"max_turns": task.max_turns, **({"client": client} if client is not None else {})}
    record = Trial(task.id, task.version, trial, "error")
    start = time.monotonic()
    reported = len(subagents.delivered) if subagents is not None else 0
    try:
        try:
            result = agent.run(task.prompt, session=JSONSession(), compact_after_run=False, **params)
        except MaxTurnsExceeded as error:
            record.outcome, record.error, record.turns = "budget_exceeded", str(error), task.max_turns
            record.pending_calls = list(error.pending_calls)
            keep_usage(record, error)
        except TokenBudgetExceeded as error:
            record.outcome, record.error = "budget_exceeded", str(error)
            keep_usage(record, error)
        except (APIError, AgentError) as error:
            record.outcome = "failed" if isinstance(error, AgentError) else "error"
            record.error = f"{type(error).__name__}: {error}"
            keep_usage(record, error)
        else:
            record.answer, record.turns, record.usage = result.content, result.turns, list(result.usage)
            record.compactions, record.messages = list(result.compactions), list(result.messages)
            record.audit = list(result.audit)
            record.failed_checks = check_answer(result.content, task.expect)
            record.outcome = "failed" if record.failed_checks else "passed"
    finally:
        if subagents is not None:
            subagents.close(wait=None)  # until every child has stopped
            record.subagents = subagents.delivered[reported:]
    record.seconds = time.monotonic() - start
    try:
        if observe is not None:
            record.environment = json.loads(json.dumps(observe(), allow_nan=False))
        if grade is not None:
            record.failed_checks.extend(grade(record))
            if record.failed_checks and record.outcome == "passed":
                record.outcome = "failed"
    except Exception as error:  # the outcome is unknown only if the run had passed
        if record.outcome == "passed":
            record.outcome = "error"
        failure = f"outcome grading failed: {type(error).__name__}: {error}"
        record.error = f"{record.error}; {failure}" if record.error else failure
    return record


def run_eval(agent, tasks: Iterable[EvalTask], *, trials: int = 1,
             fixture: Callable[[EvalTask, int], Callable] | None = None,
             record: str | Path | None = None, subagents=None, prepare=None, observe=None, grade=None) -> EvalReport:
    """Run every task `trials` times and summarize the outcomes.

    `fixture(task, trial)` returns the scripted replies for one trial, a function
    a `ScriptedClient` calls; without it
    the agent's model answers. `record` appends one JSON line per finished trial,
    so an interrupted run keeps the trials it completed. `subagents` are the
    agent's, if it has any, whose children each trial cleans up and counts.
    prepare(task, trial) resets application state before execution. observe/grade
    extend run_trial with real environment and trajectory checks; fixture trials
    still measure the harness, not live model quality.
    """
    if type(trials) is not int or trials < 1:
        raise ValueError("trials must be a positive integer")
    source = f"fixture {getattr(fixture, '__name__', 'fixture')}" if fixture is not None else f"model {agent.model}"
    summaries = []
    # Open the record first, so a bad path fails before any request is made.
    with open(record, "a+b") if record is not None else nullcontext() as file:
        if file is not None and file.seek(0, 2):
            file.seek(-1, 2)
            if file.read(1) != b"\n":
                file.write(b"\n")
        for task in tasks:
            summary = TaskSummary(task.id, task.version, task.max_turns, [])
            for number in range(1, trials + 1):
                if prepare is not None:
                    prepare(task, number)
                client = ScriptedClient(fixture(task, number)) if fixture is not None else None
                trial = run_trial(agent, task, number, client, subagents, observe=observe, grade=grade)
                summary.trials.append(trial)
                if file is not None:
                    file.write((record_line({"source": source, **asdict(trial)}) + "\n").encode("utf-8"))
                    file.flush()
            summaries.append(summary)
    return EvalReport(source, trials, summaries)
