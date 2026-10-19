"""Run versioned tasks against an agent and report outcomes, pass rates and usage.

See docs/phase5-evaluation.md for task files, scoring rules and examples.
"""

from contextlib import nullcontext
from dataclasses import asdict, dataclass, field
import json
import math
from pathlib import Path
import re
import time
from typing import Callable, Iterable

from agent.errors import APIError, AgentError, MaxTurnsExceeded
from agent.session import JSONSession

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


def run_trial(agent, task: EvalTask, trial: int, chat_fn: Callable | None = None) -> Trial:
    """Run one fresh attempt at a task and classify its outcome.

    Each trial has its own empty session and compacts before requests, but not
    after the final answer: no later run will use that session. Subagents still
    running when the trial ends are cancelled, and the trial waits until they stop,
    so none runs into the next trial and every child's usage counts.
    """
    params = {"max_turns": task.max_turns, **({"chat_fn": chat_fn} if chat_fn is not None else {})}
    record = Trial(task.id, task.version, trial, "error")
    start = time.monotonic()
    try:
        try:
            result = agent.run(task.prompt, session=JSONSession(), compact_after_run=False, **params)
        except MaxTurnsExceeded as error:
            record.outcome, record.error, record.turns = "budget_exceeded", str(error), task.max_turns
            record.pending_calls = list(error.pending_calls)
            _keep_usage(record, error)
        except (APIError, AgentError) as error:
            record.outcome = "failed" if isinstance(error, AgentError) else "error"
            record.error = f"{type(error).__name__}: {error}"
            _keep_usage(record, error)
        else:
            record.answer, record.turns, record.usage = result.content, result.turns, list(result.usage)
            record.compactions, record.messages = list(result.compactions), list(result.messages)
            record.subagents = list(result.subagents)
            record.failed_checks = check_answer(result.content, task.expect)
            record.outcome = "failed" if record.failed_checks else "passed"
    finally:
        if getattr(agent, "subagents", None) is not None:
            record.subagents.extend(agent.subagents.close(wait=None))  # until every child has stopped
    record.seconds = time.monotonic() - start
    return record


def _keep_usage(record: Trial, error: APIError | AgentError) -> None:
    record.usage, record.messages = list(error.usage or []), list(error.messages or [])
    record.compactions, record.subagents = list(error.compactions or []), list(error.subagents or [])


def run_eval(agent, tasks: Iterable[EvalTask], *, trials: int = 1,
             fixture: Callable[[EvalTask, int], Callable] | None = None,
             record: str | Path | None = None) -> EvalReport:
    """Run every task `trials` times and summarize the outcomes.

    `fixture(task, trial)` returns a scripted `chat_fn` for one trial; without it
    the agent's model answers. `record` appends one JSON line per finished trial,
    so an interrupted run keeps the trials it completed.
    """
    if type(trials) is not int or trials < 1:
        raise ValueError("trials must be a positive integer")
    if fixture is not None and not callable(fixture):
        raise TypeError("fixture must be callable or None")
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
                chat_fn = fixture(task, number) if fixture is not None else None
                if fixture is not None and not callable(chat_fn):
                    raise TypeError("fixture must return a callable chat_fn")
                trial = run_trial(agent, task, number, chat_fn)
                summary.trials.append(trial)
                if file is not None:
                    file.write((_record_line({"source": source, **asdict(trial)}) + "\n").encode("utf-8"))
                    file.flush()
            summaries.append(summary)
    return EvalReport(source, trials, summaries)


def _record_line(data: dict) -> str:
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
            + f"  prompt tokens {number(totals['prompt_tokens'])}  "
            f"completion tokens {number(totals['completion_tokens'])}  cost {number(totals['cost'], '${:.6f}')}",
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
