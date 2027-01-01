"""Improve the proposer: the instructions that rewrite an agent's prompt are rewritten in turn, by the one kept last.

optimize() changes an agent's prompt, and the instructions its rewrites are written from stay as they are. Here those
instructions are what changes, and the proposer that was kept writes the next one: that is what makes the loop
recursive. A proposer is worth the agent it makes, so each one starts from the same agent, with the same number of
rounds to use. See docs/phase29-recursive-improvement.md.
"""

from dataclasses import dataclass, field
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Sequence

from agent.errors import APIError, AgentError
from agent.ext.evaluation.evals import EvalTask, run_eval
from agent.ext.improve.optimize import REFLECT, Candidate, optimize, read_lineage, rose
from agent.runtime import Agent

REWRITE = ("These are your own instructions, the rewrites you wrote from them with what became of each, and the new "
           "instructions you wrote before that were not kept. Reply with the complete new instructions and nothing "
           "else.")


@dataclass(frozen=True)
class Proposer:
    """Instructions for rewriting an agent's prompt: their id, the proposer that wrote them, and what they made.

    `prompt` is the agent's prompt it left, empty when it was not tried. `exam` is that prompt's pass rate over the
    exam tasks, None when one of them could not be scored. `rewrites` are the candidates it wrote on the way.
    `accepted` says whether it writes the next proposer, and `reason` why or why not."""

    id: int
    parent: int | None
    instructions: str
    accepted: bool
    reason: str
    prompt: str = ""
    exam: float | None = None
    rewrites: list[Candidate] = field(default_factory=list)


def improve_proposer(agent: Agent, search: Sequence[EvalTask], held_out: Sequence[EvalTask], exam: Sequence[EvalTask],
                     *, instructions: str = REFLECT, generations: int = 2, rounds: int = 2, trials: int = 1,
                     fixture=None, client=None, prepare=None, observe=None, grade=None) -> list[Proposer]:
    """Every proposer tried, the first and then one for each generation; the last accepted one is the best.

    Each proposer rewrites the agent's prompt in optimize(), from the same start, over the same `search` and
    `held_out` tasks and with the same `rounds` to use. The prompt it leaves is scored on the `exam` tasks, which no
    proposer reads; an empty exam, or a task whose id is also in a split, raises ValueError. The proposer kept last
    writes the next one, which is kept only if every exam task can be scored and its agent passes more of them. A later
    one whose requests fail is refused, and those before it stay. The first has none before it: a request of its own
    that fails raises its error, and an exam task that could not be scored raises AgentError. The exam chooses between
    proposers, so report a final score on tasks that chose nothing. `client` answers the proposers' requests (the
    agent's by default) and never a trial; `trials`, `fixture`, `prepare`, `observe` and `grade` go to run_eval, and an
    agent whose tools keep state needs `prepare` to start every proposer alike. The agent's own prompt is put back
    before this returns."""
    if type(generations) is not int or generations < 1:
        raise ValueError("generations must be a positive integer")
    search, held_out, exam = list(search), list(held_out), list(exam)
    if not exam:
        raise ValueError("the exam needs at least one task")
    shared = {task.id for task in exam} & {task.id for task in (*search, *held_out)}
    if shared:  # a proposer would be scored on tasks its rewrites were chosen by
        raise ValueError(f"tasks in the exam and in a split: {', '.join(sorted(shared))}")
    client, original = client if client is not None else agent.client, agent.system_prompt
    options = {"trials": trials, "fixture": fixture, "prepare": prepare, "observe": observe, "grade": grade}

    def work(text: str) -> tuple[str, float | None, list[Candidate]]:
        """The prompt these instructions make of the agent's, its exam score, and the rewrites on the way."""
        with TemporaryDirectory() as folder:
            lineage = Path(folder) / "lineage.jsonl"
            best = optimize(agent, search, held_out, lineage=lineage, rounds=rounds, client=client,
                            instructions=text, **options)
            rewrites = read_lineage(lineage)[1:]
        agent.system_prompt = best.prompt
        try:
            report = run_eval(agent, exam, **options)
        finally:
            agent.system_prompt = original
        scored = all(task.pass_at(1) is not None for task in report.tasks)  # a lost task would drop out of the mean
        return best.prompt, report.pass_at(1) if scored else None, rewrites

    kept = Proposer(0, None, instructions, True, "the starting instructions", *work(instructions))
    if kept.exam is None:  # no later proposer could be kept over it, so each would be written and run for nothing
        raise AgentError("the first proposer's exam could not be scored: an API error ended every trial of a task")
    proposers = [kept]
    for number in range(1, generations + 1):
        refused = [p.instructions for p in proposers if p.parent == kept.id and not p.accepted and p.instructions]
        text = ""
        try:
            text = _rewrite(agent.model, client, kept, refused)  # the proposer that was kept writes the next one
            if text and text not in [proposer.instructions.strip() for proposer in proposers]:
                prompt, score, rewrites = work(text)
                better = rose(score, kept.exam)
                reason = f"exam {_rate(kept.exam)} → {_rate(score)} {'rose' if better else 'did not rise'}"
                new = Proposer(number, kept.id, text, better, reason, prompt, score, rewrites)
            else:  # nothing new to try
                new = Proposer(number, kept.id, text, False, "no new instructions were written")
        except (APIError, AgentError) as error:  # a failed request ends this proposer, not the ones before it
            new = Proposer(number, kept.id, text, False, f"{type(error).__name__}: {error}")
        proposers.append(new)
        kept = new if new.accepted else kept
    return proposers


def _rewrite(model: str, client, proposer: Proposer, refused: list[str]) -> str:
    """One request under the proposer's own instructions; the reply's text is the next proposer's, stripped."""
    record = [{"prompt": made.prompt, "kept": made.accepted, "reason": made.reason} for made in proposer.rewrites]
    request = json.dumps({"request": REWRITE, "instructions": proposer.instructions, "rewrites": record,
                          "not_kept": refused}, ensure_ascii=False, indent=1)
    writer = Agent(model=model, client=client, system_prompt=proposer.instructions, compact_at=None)
    return (writer.run(request, max_turns=1).content or "").strip()


def _rate(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f}"
