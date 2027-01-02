"""Propose a better system prompt from failed trials, and keep it only when a fixed evaluation says so.

See docs/phase23-prompts-and-skills.md for the loop, the gate and the lineage.
"""

from dataclasses import asdict, dataclass, field, replace
import json
from pathlib import Path
from typing import Sequence

from agent.ext.evaluation.evals import EvalReport, EvalTask, run_eval
from agent.runtime import Agent

REFLECT = """You improve the system prompt of an agent from the tasks it failed.
You are given its current system prompt, each failed task with its conversation and the checks it failed, and
prompts that were tried before and not kept. Reply with the complete new system prompt and nothing else."""


@dataclass(frozen=True)
class Candidate:
    """One system prompt the loop scored: its id, the candidate it was rewritten from, and how it did.

    `search` and `held_out` are the mean pass@1 over each split's tasks, None when no trial could be scored;
    `scores` holds each task's pass@1 by split. `accepted` says whether it became the current prompt, and
    `reason` why or why not."""

    id: int
    parent: int | None
    prompt: str
    search: float | None
    held_out: float | None
    accepted: bool
    reason: str
    scores: dict = field(default_factory=dict)


def read_lineage(path: str | Path) -> list[Candidate]:
    """Every candidate a lineage file holds, in the order they were written; a missing file holds none."""
    path = Path(path)
    if not path.exists():
        return []
    lines = path.read_text(encoding="utf-8").split("\n")  # not splitlines(), which also splits at U+2028 in a prompt
    return [Candidate(**json.loads(line)) for line in lines if line.strip()]


def optimize(agent: Agent, search: Sequence[EvalTask], held_out: Sequence[EvalTask], *, lineage: str | Path,
             rounds: int = 3, trials: int = 1, fixture=None, client=None, prepare=None, observe=None,
             grade=None, instructions: str = REFLECT) -> Candidate:
    """Rewrite the agent's system prompt from its failed search trials, and return the best candidate kept.

    Each round sends one request through `client` (the agent's by default) with the current prompt, the search
    trials it failed and the proposals not kept before, and scores the reply's prompt on both splits with
    run_eval; a task without a score, every trial an error, runs once more. A candidate is kept only if every task has
    a score, with it and with the current prompt, its search pass rate rises and its held-out pass rate does not
    fall; the reflection never sees a held-out task, and a task in both splits raises ValueError. Every candidate,
    kept or not, is appended to `lineage` as one JSON line before the next round starts; ids continue after the
    highest in the file. The loop stops after `rounds` proposals, or once the current prompt fails no search task.
    `fixture`, `prepare`, `observe` and `grade` go to run_eval; with a fixture the trials measure the harness, not a
    model. `instructions` is the system prompt of the request that writes a rewrite, which proposer.py improves in
    turn. The agent's own prompt is put back before this returns."""
    if type(rounds) is not int or rounds < 1:
        raise ValueError("rounds must be a positive integer")
    search, held_out = list(search), list(held_out)
    if not search:
        raise ValueError("the search split needs at least one task")
    shared = {task.id for task in search} & {task.id for task in held_out}
    if shared:  # the reflection would read a held-out task's checks
        raise ValueError(f"tasks in both splits: {', '.join(sorted(shared))}")
    options = {"trials": trials, "fixture": fixture, "prepare": prepare, "observe": observe, "grade": grade}
    with open(lineage, "a", encoding="utf-8"):  # a bad path fails before any request is made
        start = max((candidate.id for candidate in read_lineage(lineage)), default=-1) + 1
    original = agent.system_prompt
    try:
        def score(prompt):
            agent.system_prompt = prompt
            found = _evaluate(agent, search, options)
            kept = _evaluate(agent, held_out, options) if held_out else None
            return found, kept

        found, kept = score(original)
        current = replace(_candidate(start, None, original, found, kept), accepted=True, reason="the starting prompt")
        _append(lineage, current)
        failures, tried = _failures(found, search), []
        for number in range(start + 1, start + rounds + 1):
            if not failures:
                break
            proposal = _propose(agent, client, instructions, current.prompt, failures, tried)
            if proposal and proposal != current.prompt and proposal not in tried:
                found, kept = score(proposal)
                candidate = _candidate(number, current.id, proposal, found, kept)
                accepted, reason = _gate(candidate, current, bool(held_out))
                candidate = replace(candidate, accepted=accepted, reason=reason)
            else:  # nothing new to score
                accepted = False
                candidate = Candidate(number, current.id, proposal, None, None, False, "no new prompt was proposed")
            _append(lineage, candidate)
            if accepted:
                current, failures = candidate, _failures(found, search)
            else:
                tried.append(proposal)
        return current
    finally:
        agent.system_prompt = original


def rose(rate: float | None, before: float | None) -> bool:
    """Whether a pass rate went up. One that could not be scored never did, and equal counts can differ by a bit."""
    return None not in (rate, before) and rate > before + 1e-9


def _gate(candidate: Candidate, current: Candidate, checked: bool) -> tuple[bool, str]:
    """Keep a candidate only if every task has a score, with it and with the current prompt, the search split rose
    and the held-out split did not fall."""
    if unscored := _unscored(current):
        return False, f"the current prompt has no score for: {', '.join(unscored)}"
    if unscored := _unscored(candidate):
        return False, f"not every task could be scored: {', '.join(unscored)}"
    search = f"search {_rate(current.search)} → {_rate(candidate.search)}"
    if not rose(candidate.search, current.search):
        return False, f"{search} did not rise"
    if not checked:
        return True, f"{search} rose; no held-out split"
    held_out = f"held-out {_rate(current.held_out)} → {_rate(candidate.held_out)}"
    if rose(current.held_out, candidate.held_out):
        return False, f"{search} rose; {held_out} fell"
    return True, f"{search} rose; {held_out} did not fall"


def _unscored(candidate: Candidate) -> list[str]:
    """The tasks without a score, every trial of each an error. A split's mean leaves them out, so it cannot be compared
    with a mean over every task."""
    return [task for split in candidate.scores.values() for task, rate in split.items() if rate is None]


def _evaluate(agent: Agent, tasks: list[EvalTask], options: dict) -> EvalReport:
    """run_eval, and a second run of each task it left without a score: no candidate is kept while one is missing."""
    report = run_eval(agent, tasks, **options)
    report.tasks = [summary if summary.scored else run_eval(agent, [task], **options).tasks[0]
                    for task, summary in zip(tasks, report.tasks)]
    return report


def _candidate(number, parent, prompt, found: EvalReport, kept: EvalReport | None) -> Candidate:
    """A candidate scored on both splits, not yet kept or rejected."""
    scores = {"search": {task.task: task.pass_at(1) for task in found.tasks},
              "held_out": {task.task: task.pass_at(1) for task in kept.tasks} if kept else {}}
    return Candidate(number, parent, prompt, found.pass_at(1), kept.pass_at(1) if kept else None, False, "", scores)


def _failures(report: EvalReport, tasks: list[EvalTask]) -> list[dict]:
    """What the reflection reads of each search trial that did not pass: the task and its checks, the run and
    what failed. An unscored error is left out: it says nothing about the prompt."""
    checks = {task.id: [f"{check['type']} {check['value']!r}" for check in task.expect] for task in tasks}
    return [{"task": summary.task, "checks": checks[summary.task], "outcome": trial.outcome, "answer": trial.answer,
             "failed_checks": trial.failed_checks, "error": trial.error,
             "messages": [message for message in trial.messages if message["role"] != "system"]}
            for summary in report.tasks for trial in summary.trials if trial.outcome in ("failed", "budget_exceeded")]


def _propose(agent: Agent, client, instructions: str, prompt: str, failures: list[dict], tried: list[str]) -> str:
    """One reflection request; the reply's text is the proposed prompt, stripped."""
    request = json.dumps({"system_prompt": prompt, "failed": failures, "not_kept": tried}, ensure_ascii=False,
                         indent=1)
    reflector = Agent(model=agent.model, client=client if client is not None else agent.client,
                      system_prompt=instructions, compact_at=None)
    return (reflector.run(request, max_turns=1).content or "").strip()


def _append(path: str | Path, candidate: Candidate) -> None:
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(asdict(candidate), ensure_ascii=False) + "\n")


def _rate(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f}"
