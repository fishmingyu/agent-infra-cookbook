"""Orchestration, offline: one conversation that moves from one harness to another and back.

Kim talks to the orchestrator, an agent with one tool, `send_worker`, over two harnesses. It sends her
first four questions about the travel total to Claude Code, which answers them in one session of its own. Then she
wants a second opinion from Codex. The agent writes the question out and sends it to Codex, which has no session
and has seen nothing: its prompt carries the turns so far, cut to a limit, and then the question. The sixth question
goes back to Claude Code. Its session is resumed, so the prompt carries the one turn it missed and the question.
The code behind the tool keeps each question and answer in a file of its own and, for each harness, the last
turn that harness has seen. A scripted model stands in for the agent's model, and two scripted harnesses for
Claude Code and the Codex CLI, each printing that harness's events.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient
from agent.ext.orchestration.conversation import Conversation
from agent.ext.orchestration.harness import ClaudeCode, Scripted, Worker
from agent.ext.orchestration.orchestrator import Orchestrator
from agent.loop import Hook
from examples._offline import sequence_chat

LIMIT = 400  # characters of earlier turns a prompt may carry
SYSTEM = "Send Kim's questions to claude, and to another worker when she names it. Tell her what the worker answered."
SECOND = "Get a second opinion on that total from Codex."  # what Kim says fifth; the agent writes the question out
# The worker the scripted model chooses for each thing Kim says, and the question it sends.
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


class Trace(Hook):
    """Prints each question the agent sends: the harness it chose, that harness's session and what the prompt
    carried."""

    def __init__(self, talk: Conversation, workers: dict):
        self.talk, self.workers = talk, workers

    def before_tool(self, name, arguments, request):
        to, question = arguments["worker"], arguments["prompt"]
        self.had = self.workers[to].session_id
        self.prompt = self.talk.prompt(to, question)[0]
        self.cold = self.talk.prompt(to, question, fresh=True)[0]  # what a harness with no session would be sent

    def after_tool(self, call, message, request):
        turn = self.talk.turns()[-1]
        name = turn.harness
        session = f"resumes {self.had}" if self.had else f"starts {self.workers[name].session_id}"
        carries = "the question alone"
        if turn.carried:
            left = [number for number in range(1, turn.number) if number not in turn.carried]
            carries = f"{listed(turn.carried)}" + (f", not {listed(left)}" if turn.cut else "") + (
                ", then the question")
        print(f"turn {turn.number}, {name} {session}: the prompt is {carries}, {len(self.prompt)} characters")
        return message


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

        orchestrator = Orchestrator(talk=talk)  # given a conversation and no repository, it offers one tool
        answers = {name: iter(given) for name, given in ANSWERS.items()}
        replies = [step for name, question in ASKED
                   for step in ([("send_worker", {"worker": name, "prompt": question})], next(answers[name]))]
        trace = Trace(talk, workers)
        lead = Agent(model="offline", client=ScriptedClient(sequence_chat(replies)), tools=orchestrator.tools(),
                     hooks=[trace], system_prompt=SYSTEM, compact_at=None)
        session = JSONSession()  # the agent's own: it holds what Kim said and what the agent answered

        for name, question in ASKED:
            said = SECOND if name == "codex" else question
            print("Kim:", said)
            answer = lead.run(said, session=session).content
            print("the agent:", answer)
        prompt, cold = trace.prompt, trace.cold

        print("the last turn each has seen:", ", ".join(f"{name} {talk.cursor(name)}" for name in workers))
        print("the prompt of turn 6:")
        for line in prompt.splitlines():
            if line:
                print(" ", line)
        print(f"with no session to resume, turn 6 would be {len(cold)} characters")


if __name__ == "__main__":
    main()
