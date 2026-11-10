"""Provided: the parts of evals.py that lesson 26 · eval does not write: tasks, trials, reports and the pass@k and
pass^k estimates.

Run versioned tasks against an agent and report outcomes, pass rates and usage.

See docs/phase5-evaluation.md for task files, scoring rules and examples.
"""

from dataclasses import dataclass, field
import json
import math
from pathlib import Path
import re
from typing import Iterable

from agent.errors import APIError, AgentError


CHECKS = ("equals", "contains", "regex")
OUTCOMES = ("passed", "failed", "budget_exceeded", "error")


@dataclass(frozen=True)
class EvalTask:
    id: str
    version: int | str
    prompt: str
    expect: tuple[dict, ...]
    max_turns: int = 10

    def __post_init__(self):
        if not isinstance(self.id, str) or not self.id:
            raise ValueError("task id must be a nonempty string")
        if isinstance(self.version, bool) or not isinstance(self.version, (int, str)) or self.version == "":
            raise ValueError(f"task {self.id}: version must be an integer or a nonempty string")
        if not isinstance(self.prompt, str) or not self.prompt:
            raise ValueError(f"task {self.id}: prompt must be a nonempty string")
        if type(self.max_turns) is not int or self.max_turns < 1:
            raise ValueError(f"task {self.id}: max_turns must be a positive integer")
        if not isinstance(self.expect, (list, tuple)) or not self.expect:
            raise ValueError(f"task {self.id}: expect must be a nonempty sequence of checks")
        for check in self.expect:
            if not isinstance(check, dict) or check.get("type") not in CHECKS:
                raise ValueError(f"task {self.id}: each check needs a type among {', '.join(CHECKS)}")
            if not isinstance(check.get("value"), str) or not check["value"]:
                raise ValueError(f"task {self.id}: check value must be a nonempty string")
            if set(check) - {"type", "value", "ignore_case"}:
                raise ValueError(f"task {self.id}: unknown check fields: "
                                 f"{', '.join(sorted(set(check) - {'type', 'value', 'ignore_case'}))}")
            if not isinstance(check.get("ignore_case", False), bool):
                raise ValueError(f"task {self.id}: ignore_case must be true or false")
            if check["type"] == "regex":
                try:
                    re.compile(check["value"])
                except re.error as error:
                    raise ValueError(f"task {self.id}: invalid regex: {error}") from None
        object.__setattr__(self, "expect", tuple(dict(check) for check in self.expect))


@dataclass
class Trial:
    task: str
    version: int | str
    trial: int
    outcome: str
    answer: str | None = None
    failed_checks: list[str] = field(default_factory=list)
    error: str | None = None
    turns: int | None = None
    usage: list[dict | None] = field(default_factory=list)
    compactions: list[dict | None] = field(default_factory=list)  # usage of each summary request
    subagents: list[dict] = field(default_factory=list)  # records of the subagents the trial started
    seconds: float = 0.0
    messages: list[dict] = field(default_factory=list)  # the run's full conversation
    audit: list[dict] = field(default_factory=list)  # run-local execution and request metadata
    environment: object = None  # JSON snapshot supplied by the application after execution/cleanup
    pending_calls: list[dict] = field(default_factory=list)  # calls left unexecuted by the budget


@dataclass
class TaskSummary:
    task: str
    version: int | str
    max_turns: int
    trials: list[Trial]

    def count(self, outcome: str) -> int:
        return sum(trial.outcome == outcome for trial in self.trials)

    @property
    def scored(self) -> int:
        """Trials that count toward pass rates: all but errors."""
        return len(self.trials) - self.count("error")

    def pass_at(self, k: int) -> float | None:
        return pass_at_k(self.scored, self.count("passed"), k)

    def pass_hat(self, k: int) -> float | None:
        return pass_hat_k(self.scored, self.count("passed"), k)


@dataclass
class EvalReport:
    source: str
    trials: int
    tasks: list[TaskSummary]

    def pass_at(self, k: int) -> float | None:
        return _mean(task.pass_at(k) for task in self.tasks)

    def pass_hat(self, k: int) -> float | None:
        return _mean(task.pass_hat(k) for task in self.tasks)


def load_tasks(path: str | Path) -> list[EvalTask]:
    """Read and validate a task file; invalid content raises ValueError."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("tasks"), list) or not data["tasks"]:
        raise ValueError("a task file needs a nonempty `tasks` list")
    if set(data) != {"tasks"}:
        raise ValueError(f"unknown task file fields: {', '.join(sorted(set(data) - {'tasks'}))}")
    tasks, seen = [], set()
    for spec in data["tasks"]:
        task = _task(spec)
        if task.id in seen:
            raise ValueError(f"duplicate task id: {task.id}")
        seen.add(task.id)
        tasks.append(task)
    return tasks


def keep_usage(record: Trial, error: APIError | AgentError) -> None:
    if error.run is not None:
        run = error.run
        record.usage, record.messages = list(run.usage), list(run.messages)
        record.audit = list(run.audit)
        record.compactions = list(run.compactions)


def record_line(data: dict) -> str:
    """One JSON line; text UTF-8 cannot hold, such as a lone surrogate, is escaped as \\uXXXX instead."""
    line = json.dumps(data, ensure_ascii=False, allow_nan=False)
    try:
        line.encode("utf-8")
    except UnicodeEncodeError:
        line = json.dumps(data, allow_nan=False)
    return line


def pass_at_k(n: int, c: int, k: int) -> float | None:
    """Chance that at least one of k trials passes, estimated from c passes in n (Chen et al. 2021)."""
    if n < k:
        return None
    return 1.0 if n - c < k else 1 - math.comb(n - c, k) / math.comb(n, k)


def pass_hat_k(n: int, c: int, k: int) -> float | None:
    """Chance that all of k trials pass, estimated from c passes in n (τ-bench's pass^k)."""
    return None if n < k else math.comb(c, k) / math.comb(n, k)


def usage_totals(trials: Iterable[Trial]) -> dict:
    """Model and summary requests received, subagents started, and token and cost totals over
    the requests of the agents and their subagents.

    A total is None if any request omits it.
    """
    trials = list(trials)
    children = [child for trial in trials for child in trial.subagents]
    entries = [entry for trial in trials for entry in (*trial.usage, *trial.compactions)]
    entries += [entry for child in children for entry in (*child["usage"], *child["compactions"])]
    totals: dict = {"requests": sum(len(trial.usage) for trial in trials),
                    "summaries": sum(len(trial.compactions) for trial in trials),
                    "subagents": len(children)}
    for name in ("prompt_tokens", "completion_tokens", "cost"):
        values = [(entry or {}).get(name) for entry in entries]
        totals[name] = sum(values) if all(type(value) in (int, float) for value in values) else None
    cached = [((entry or {}).get("prompt_tokens_details") or {}).get("cached_tokens") for entry in entries]
    totals["cached_tokens"] = sum(cached) if cached and all(type(value) is int for value in cached) else None
    return totals


def format_report(report: EvalReport) -> str:
    """A plain-text report: one block per task, then the mean pass rates over tasks."""
    n = report.trials
    rates = [("pass@1", "pass_at", 1)]
    if n > 1:  # pass^1 equals pass@1
        rates += [(f"pass@{n}", "pass_at", n), (f"pass^{n}", "pass_hat", n)]

    def rate(value):
        return "-" if value is None else f"{value:.2f}"

    def number(value, fmt="{}"):
        return "?" if value is None else fmt.format(value)

    def task_rates(task):
        return "  ".join(f"{label} {rate(getattr(task, name)(k))}" for label, name, k in rates)

    def mean_rates():
        # A task with fewer than k scored trials has no estimate; say how many tasks a mean covers.
        shown = []
        for label, name, k in rates:
            defined = sum(getattr(task, name)(k) is not None for task in report.tasks)
            value = rate(getattr(report, name)(k))
            shown.append(f"{label} {value}" if defined == len(report.tasks)
                         else f"{label} {value} ({defined} of {len(report.tasks)} tasks)")
        return "  ".join(shown)

    lines = [f"source: {report.source}", f"trials per task: {n}", ""]
    for task in report.tasks:
        totals = usage_totals(task.trials)
        lines += [
            f"{task.task} v{task.version}  max_turns {task.max_turns}",
            "  " + "  ".join(f"{outcome} {task.count(outcome)}" for outcome in OUTCOMES),
            f"  {task_rates(task)}",
            f"  requests {totals['requests']}"
            + (f"  summaries {totals['summaries']}" if totals["summaries"] else "")
            + (f"  subagents {totals['subagents']}" if totals["subagents"] else "")
            + f"  prompt tokens {number(totals['prompt_tokens'])}"
            + (f" (cached {totals['cached_tokens']})" if totals["cached_tokens"] else "")
            + f"  completion tokens {number(totals['completion_tokens'])}  cost {number(totals['cost'], '${:.6f}')}",
        ]
        for trial in task.trials:
            if trial.outcome != "passed":
                detail = ", ".join(trial.failed_checks) or trial.error
                lines.append(f"  trial {trial.trial}: {trial.outcome}: {detail}")
    lines += ["", f"mean over tasks: {mean_rates()}"]
    return "\n".join(lines)


def _task(spec) -> EvalTask:
    if not isinstance(spec, dict):
        raise ValueError("each task must be an object")
    unknown = set(spec) - {"id", "version", "prompt", "max_turns", "expect"}
    if unknown:
        raise ValueError(f"task {spec.get('id')}: unknown fields: {', '.join(sorted(unknown))}")
    return EvalTask(spec.get("id"), spec.get("version"), spec.get("prompt"), spec.get("expect"),
                    spec.get("max_turns", 10))


def _mean(values: Iterable[float | None]) -> float | None:
    defined = [value for value in values if value is not None]
    return sum(defined) / len(defined) if defined else None
