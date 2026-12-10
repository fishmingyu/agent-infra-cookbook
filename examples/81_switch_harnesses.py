"""Orchestration, offline: one conversation that moves from one harness to another and back.

Kim asks four questions about the travel total, and Claude Code answers them in one session of its own. For a
second opinion she puts the fifth question to Codex, which has no session and has seen nothing: its prompt carries
the turns so far, cut to a limit, and then the question. The sixth question goes back to Claude Code. Its session
is resumed, so the prompt carries the one turn it missed and the question. The orchestrator is this program: it
keeps each question and answer in a file of its own and, for each harness, the last turn that harness has seen.
Two scripted harnesses stand in for Claude Code and the Codex CLI, each printing that harness's events.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent.ext.orchestration.conversation import Conversation
from agent.ext.orchestration.harness import ClaudeCode, Scripted, Worker

LIMIT = 400  # characters of earlier turns a prompt may carry
ASKED = [
    ("claude", "Where does the travel total come from?"),
    ("claude", "What is it for July?"),
    ("claude", "Print it with two decimals in export.py."),
    ("claude", "Does check.py still pass?"),
    ("codex", "Is 360 the right travel total for July?"),
    ("claude", "Note in report.py that the total was checked twice."),
]
ANSWERS = {
    "claude": ["travel_total() in travel.py adds up the travel rows of ROWS.",
               "360: the train to the fair, 420, less the refund of 60.",
               "export.py prints 360.00 now.",
               "Yes, check.py passes.",
               "report.py says so now, and names both checks."],
    "codex": ["Yes. Both travel rows are counted, and the refund counts as -60."],
}


def claude_turn(answer: str) -> list[dict]:
    """A turn in the events Claude Code prints."""
    return [{"type": "system", "subtype": "init", "session_id": "$session"},
            {"type": "assistant", "message": {"content": [{"type": "text", "text": answer}]}},
            {"type": "result", "subtype": "success", "is_error": False, "result": answer}]


def codex_turn(answer: str) -> list[dict]:
    """A turn in the events the Codex CLI prints."""
    return [{"type": "thread.started", "thread_id": "$session"},
            {"type": "item.completed", "item": {"type": "agent_message", "text": answer}},
            {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}]


def listed(numbers) -> str:
    return ("turns " if len(numbers) > 1 else "turn ") + ", ".join(map(str, numbers))


def main():
    with TemporaryDirectory() as directory:
        directory = Path(directory).resolve()
        turns = {"claude": list(map(claude_turn, ANSWERS["claude"])), "codex": list(map(codex_turn, ANSWERS["codex"]))}
        for name, played in turns.items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": played}), encoding="utf-8")
        sessions = directory / "sessions"
        workers = {
            "claude": Worker(Scripted(directory / "claude.script.json", sessions, like=ClaudeCode()), directory,
                             directory / "claude.jsonl"),
            "codex": Worker(Scripted(directory / "codex.script.json", sessions), directory, directory / "codex.jsonl"),
        }
        talk = Conversation(directory / "conversation.jsonl", workers, limit=LIMIT)

        for name, question in ASKED:
            had = workers[name].session_id
            prompt = talk.prompt(name, question)[0]
            cold = talk.prompt(name, question, fresh=True)[0]  # what a harness with no session would be sent
            turn = talk.send(name, question)
            session = f"resumes {had}" if had else f"starts {workers[name].session_id}"
            carries = "the question alone"
            if turn.carried:
                left = [number for number in range(1, turn.number) if number not in turn.carried]
                carries = f"{listed(turn.carried)}" + (f", not {listed(left)}" if turn.cut else "") + (
                    ", then the question")
            print(f"turn {turn.number}, {name} {session}: the prompt is {carries}, {len(prompt)} characters")

        print("the last turn each has seen:", ", ".join(f"{name} {talk.cursor(name)}" for name in workers))
        print("the prompt of turn 6:")
        for line in prompt.splitlines():
            if line:
                print(" ", line)
        print(f"with no session to resume, turn 6 would be {len(cold)} characters")


if __name__ == "__main__":
    main()
