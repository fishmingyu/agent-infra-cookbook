"""Recursive self-improvement, offline: the proposer rewrites its own instructions, and the one kept writes the next.

The proposer is the model request that rewrites an agent's prompt in example 60. Its instructions are what changes
here. A person wrote proposer 0, proposer 0 writes proposer 1, and the proposer kept last writes the one after. Each
starts from the same agent, with the same tasks and two rounds, and its score is how many exam tasks its agent passes,
tasks that no proposer reads. Proposer 1 is told never to write an answer into the prompt, and its agent passes 3 of 3
where proposer 0's passed 2. Proposer 2 is told to keep the prompt to one rule; its agent passes 2 again, so it is
refused. A scripted model plays every part: this shows the loop and its test, and cannot show that a model improves
this way.
"""

from pathlib import Path

from agent import Agent, ScriptedClient
from agent.ext.evaluation.evals import load_tasks
from agent.ext.improve.proposer import improve_proposer
from examples._offline import product_rules_fixture, proposer_chat

EVALS = Path(__file__).resolve().parent.parent / "evals"
START = "Use the arithmetic tools. Return only the final integer."


def main() -> None:
    search, held_out, exam = (load_tasks(EVALS / f"products-{split}.json") for split in ("search", "held-out", "exam"))
    agent = Agent.from_files(model="offline", system_prompt=START, compact_at=None)
    proposers = improve_proposer(agent, search, held_out, exam, generations=2, rounds=2,
                                 fixture=product_rules_fixture, client=ScriptedClient(proposer_chat))
    for proposer in proposers:
        if proposer.parent is None:
            print(f"proposer {proposer.id}, written by a person")
        else:
            added = proposer.instructions.removeprefix(proposers[proposer.parent].instructions).strip()
            print(f"proposer {proposer.id}, written by proposer {proposer.parent}, adds: {added}")
        for number, rewrite in enumerate(proposer.rewrites, 1):
            rules = " ".join(rewrite.prompt.removeprefix(START).split("\n")).strip()
            print(f"  rewrite {number} {'kept' if rewrite.accepted else 'refused'}: {rules}")
        if proposer.exam is not None:
            print(f"  its agent passes {round(proposer.exam * len(exam))} of {len(exam)} exam tasks")
        if proposer.parent is not None:
            print(f"  so proposer {proposer.id} is {'kept' if proposer.accepted else 'refused'}: {proposer.reason}")
    best = [proposer for proposer in proposers if proposer.accepted][-1]
    print(f"best: proposer {best.id}")


if __name__ == "__main__":
    main()
