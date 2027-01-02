"""Swarm: one task template and a list of items start one subagent per item, a few at a time.

The parent model gets one tool, `run_swarm(agent, task, items)`. Each item takes the place of `{item}` in
`task`, and the task that makes starts a child through the parent's `Subagents`, whose `max_running` bounds
these children and the parent's own together; the other items wait, in order, for a slot. The call blocks
until every child has stopped or `timeout` passes, then returns one table: a row per item, in item order,
with the child's answer or its error. A failed child is one row, not a failed call. The swarm collects each
child with `wait()`, so no notice reports it again. See docs/phase19-agent-swarm.md.
"""

import math
import time

from agent.ext.agents.subagents import MAX_WAIT, POLL, Subagents
from agent.messages import truncate_middle
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES, Tool, cancel_requested

PLACEHOLDER = "{item}"  # where each item goes in the task
MAX_ITEM = 200  # characters in one item
MAX_ITEMS = 100  # the largest max_items: each row then keeps its number and item within its share of the table
RESULT_BYTES = DEFAULT_MAX_RESULT_BYTES  # bytes of UTF-8 the whole table takes at most
MARKER = 64  # bytes of a row's share kept for truncate_middle's "[... N bytes omitted ...]"
STOPPED = ("completed", "failed", "cancelled")


class Swarm:
    """Runs one task over a list of items, one child per item, through the children of a parent's `Subagents`.

    Connect its tool to the parent beside, or instead of, the subagent tools; the inbox stays the same:

        Agent(tools=[*tools, *swarm.tools()], inbox=subagents.finished)

    `max_items`, at most MAX_ITEMS, bounds the items of one call, and `timeout` how many seconds one call
    waits for its children. Children cannot start children: a subagent whose agent has `run_swarm` is
    refused here, as `Subagents` refuses one with `spawn_agent`. Approval of the children's calls is asked
    in the parent's thread while the swarm waits, as `wait_agent` asks it.
    """

    def __init__(self, subagents: Subagents, *, max_items: int = 24, timeout: float = MAX_WAIT):
        for spec in subagents.specs():
            if "run_swarm" in {tool.name for tool in getattr(spec.agent, "tools", ())}:
                raise ValueError(f"subagent {spec.name} cannot start swarms of its own")
        if not 1 <= max_items <= MAX_ITEMS:
            raise ValueError(f"max_items must be an integer in [1, {MAX_ITEMS}]")
        if not (math.isfinite(timeout) and timeout > 0):
            raise ValueError("timeout must be a positive, finite number of seconds")
        self.subagents, self.max_items, self.timeout = subagents, max_items, timeout

    def tools(self) -> list[Tool]:
        """run_swarm, for the parent's registry."""
        specs = self.subagents.specs()
        listed = "; ".join(f"{spec.name}: {spec.description}" for spec in specs)
        return [Tool("run_swarm", (
            f"Run one subagent per item, all on the same task, and wait for them all, up to {self.timeout:g} "
            f"seconds. Write {PLACEHOLDER} in the task where the item goes; each subagent sees only its own "
            f"task. At most {self.subagents.max_running} subagents run at a time, counting any you started, so "
            f"the other items wait for a slot. Returns one row per item, in item order: '[i] item: answer', or "
            f"'[i] item: error: ...' for a subagent that failed or was stopped; the others still finish. "
            f"'(check: ...)' before an answer says that the application's check did not pass it. "
            + ("A call of a subagent that needs approval waits until the user answers, which they can while the "
               "swarm runs. " if self.subagents.approve is not None else
               "A subagent cannot ask for approval, so its calls that need it are rejected. ")
            + f"Subagents: {listed}"),
            {"type": "object", "properties": {
                "agent": {"type": "string", "enum": [spec.name for spec in specs]},
                "task": {"type": "string", "description": f"The complete task for each subagent, with "
                                                          f"{PLACEHOLDER} exactly once"},
                "items": {"type": "array", "items": {"type": "string", "minLength": 1, "maxLength": MAX_ITEM},
                          "minItems": 1, "maxItems": self.max_items, "uniqueItems": True},
            }, "required": ["agent", "task", "items"], "additionalProperties": False}, self.run)]

    def run(self, agent: str, task: str, items: list) -> str:
        """Start a child of `agent` for each of `items`, on `task` with the item in place of `{item}`, and
        return the table of their answers.

        The arguments come from the model and are checked here: a ValueError, which the model reads, starts
        no child. The call returns once every child has stopped, `timeout` seconds have passed, or the
        parent's run has been cancelled. When it stops early it cancels the children still running, waiting
        up to a second for each as `cancel()` does, and starts none of the items still waiting. Each row is
        `[i] item: answer`, or `[i] item: error: ...` with the child's error, `timed out` or `cancelled`; a
        child that completed or failed while it was being cancelled keeps its result. An answer that the child's
        done check did not pass starts with `(check: unverified)` or `(check: could_not_run)`. Each row is cut from its
        middle to an equal share of RESULT_BYTES. A child is reported here, so `finished()` does not report
        it again; one still running a second after its cancel is reported later by a notice, as any child is.
        Ctrl+C, or an exception from `approve`, asks the children still running to stop and propagates; no
        child is reported here then, so `finished()` brings each one's answer to the parent as a notice.
        """
        self._check(agent, task, items)
        results: list[str | None] = [None] * len(items)
        waiting, started = list(range(len(items))), {}  # items not started yet; item index -> its child's id
        deadline, stop = time.monotonic() + self.timeout, None
        try:
            while True:
                self.subagents.ask_pending()  # the children's questions are asked from this thread
                if not waiting and not set(self.subagents.running()) & set(started.values()):
                    break
                stop = "cancelled" if cancel_requested() else "timed out" if time.monotonic() >= deadline else None
                if stop is not None:
                    break
                while waiting and len(self.subagents.running()) < self.subagents.max_running:
                    index = waiting.pop(0)
                    started[index] = self.subagents.spawn(agent, task.replace(PLACEHOLDER, items[index]))["id"]
                time.sleep(POLL)
        except BaseException:
            for id in started.values():  # reported later by finished(), so no answer is lost
                self.subagents.stop(id)
            raise
        # Only now is each child reported, once, in its row: a stopped one as it ended, a running one cancelled.
        for index, id in started.items():
            report = (self.subagents.cancel(id) if id in self.subagents.running()
                      else self.subagents.wait(id, timeout=0))
            results[index] = _result(report, stop or "cancelled")
        share = RESULT_BYTES // len(items) - 1  # one row's bytes; the rest are the newlines between rows
        return "\n".join(_row(number, item, result if result is not None else f"error: {stop}", share)
                         for number, (item, result) in enumerate(zip(items, results), 1))

    def _check(self, agent, task, items) -> None:
        """Refuse arguments the model can correct, before any child starts."""
        names = [spec.name for spec in self.subagents.specs()]
        if agent not in names:
            raise ValueError(f"unknown subagent: {agent}; choose one of {', '.join(names)}")
        if not isinstance(task, str) or task.count(PLACEHOLDER) != 1:
            found = task.count(PLACEHOLDER) if isinstance(task, str) else 0
            raise ValueError(f"task must be a string with {PLACEHOLDER} exactly once, where each item goes; "
                             f"it has {found}")
        if not isinstance(items, list) or not 1 <= len(items) <= self.max_items:
            raise ValueError(f"items must be a list of 1 to {self.max_items} strings")
        for number, item in enumerate(items, 1):
            if not isinstance(item, str) or not item.strip() or len(item) > MAX_ITEM:
                raise ValueError(f"item {number} must be a nonempty string of at most {MAX_ITEM} characters")
        repeated = [item for number, item in enumerate(items) if item in items[:number]]
        if repeated:
            raise ValueError(f"items must be distinct; {repeated[0]!r} appears more than once")


def _result(report: dict, stopped: str) -> str:
    """What a row says of a child's report: its answer, after what its done check ruled unless that was a pass, its
    error, or `stopped` when it did not finish."""
    if report["status"] == "completed":
        answer, check = report.get("answer") or "", report.get("check", "verified")
        return answer if check == "verified" else f"(check: {check}) {answer}"
    if report["status"] == "failed":
        return f"error: {report['error']}"
    return f"error: {stopped}"


def _row(number: int, item: str, result: str, share: int) -> str:
    """`[number] item: result` in at most `share` bytes of UTF-8, with `result` cut from its middle to fit.

    Lone surrogates, which no UTF-8 text can hold, are replaced with U+FFFD; the child's record keeps them.
    """
    head, result = _valid(f"[{number}] {item}: "), _valid(result)
    room = share - len(head.encode())
    if len(result.encode()) > room:
        result = truncate_middle(result, max(room - MARKER, 0))
    return head + result


def _valid(text: str) -> str:
    """`text` with each lone surrogate replaced by U+FFFD; a surrogate pair becomes its character."""
    return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
