"""Improve a system prompt, offline: keep a change only if the agent passes more tasks and no fewer held-out ones.

The agent answers arithmetic tasks. A proposer, a model request of its own, reads the practice tasks the agent failed,
which the code calls the search split, and writes the next prompt, a candidate. It never reads the two held-out tasks.
A scripted model plays both: it follows a line only when the system prompt holds it, and it proposes two lines. "Use the
multiply tool for products." is kept. "If asked for a product, answer 45." passes every practice task, fails a held-out
one and is refused. Every candidate is a line of the lineage, the loop's log. The loop returns the best candidate kept
and puts the agent's own prompt back; the example then sets the returned one and asks the agent for a product that is no
practice task. With `--no-held-out` the memorized answer is kept, so every practice task passes and that product comes
out as 45. The run checks the loop and its rules, not a model.
"""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient
from agent.ext.evaluation.evals import load_tasks
from agent.ext.improve.optimize import optimize, read_lineage
from examples._offline import product_rules_fixture, prompt_proposer_chat

EVALS = Path(__file__).resolve().parent.parent / "evals"
START = "Use the arithmetic tools. Return only the final integer."
PRODUCT = "(1 + 2) * (3 + 4)"  # no practice task asks for it


def rate(value):
    return "-" if value is None else f"{value:.2f}"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--lineage", type=Path, help="keep the lineage in this JSONL file (default: a temporary one)")
    parser.add_argument("--no-held-out", action="store_true", help="let the practice tasks decide alone")
    args = parser.parse_args(argv)
    search = load_tasks(EVALS / "products-search.json")
    held_out = [] if args.no_held_out else load_tasks(EVALS / "products-held-out.json")
    agent = Agent.from_files(model="offline", system_prompt=START, compact_at=None)
    with TemporaryDirectory() as folder:
        lineage = args.lineage or Path(folder) / "lineage.jsonl"
        best = optimize(agent, search, held_out, lineage=lineage, rounds=2, fixture=product_rules_fixture,
                        client=ScriptedClient(prompt_proposer_chat))
        candidates = read_lineage(lineage)
    print("search:  ", ", ".join(task.id for task in search))
    print("held-out:", ", ".join(task.id for task in held_out) or "none")
    by_id = {candidate.id: candidate for candidate in candidates}
    for candidate in candidates:
        parent = by_id[candidate.parent].prompt if candidate.parent is not None else ""
        change = candidate.prompt.removeprefix(parent).strip()
        print(f"candidate {candidate.id}: {change}")
        for split in ("search", "held_out"):
            passed = [task for task, value in candidate.scores[split].items() if value == 1]
            if candidate.scores[split]:
                print(f"  {split.replace('_', '-'):9} {rate(getattr(candidate, split))}  passed: "
                      f"{', '.join(passed) or 'none'}")
        print(f"  {'kept' if candidate.accepted else 'refused'}: {candidate.reason}")
    print(f"lineage: {len(candidates)} lines, {sum(c.accepted for c in candidates)} kept")
    agent.system_prompt = best.prompt  # optimize put the agent's own prompt back; using the best is the caller's choice
    print(f"prompt now: candidate {best.id}")
    for line in agent.system_prompt.splitlines():
        print(f"  {line}")
    answer = agent.run(f"Compute {PRODUCT}. Return only the final integer.",
                       client=ScriptedClient(product_rules_fixture(None, None))).content
    print(f"asked for {PRODUCT}, which is 21, it answers {answer}")


if __name__ == "__main__":
    main()
