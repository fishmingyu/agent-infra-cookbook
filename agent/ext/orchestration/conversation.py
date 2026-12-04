"""One conversation passed between harnesses: each is sent only the turns it has not seen.

A harness keeps its own session, and only that harness can resume it (harness.py). A conversation that moves from
one harness to another therefore has two kinds of record. Each harness's session holds what that harness did: its
tool calls, the files it read, its own turns. The orchestrator's record, a `Conversation`, holds each turn's
question and answer, whichever harness ran it.

For each harness the conversation knows a cursor: the last turn that harness ran to completion in the session its
worker holds, and so the last that session has seen. `send(name, question)` builds the prompt from it:

- The harness ran the turn before: the question alone, since its session holds the rest.
- The harness has no session: the turns so far, then the question.
- The harness's session is behind: the turns after its cursor, then the question.

The turns carried are cut to `limit` characters, the oldest first, and the prompt says how many were left out.
Only questions and answers are carried: what the other harness looked at on its way to an answer stays in that
harness's session. See docs/phase27-orchestration.md.
"""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import threading
from typing import Callable

from agent.ext.orchestration.harness import Event, Worker

CARRIED = "Turns of this conversation that you have not seen{cut}:"
CUT = " ({count} earlier left out)"
TURN = "Turn {number}, asked of {harness}: {question}\nTurn {number}, {harness} answered: {answer}"
NOW = "Your turn: {question}"


@dataclass(frozen=True)
class Exchange:
    """One turn of the conversation: the question, the harness that was asked, and how its turn ended.

    `status` is the turn's, as `drive()` gives it, and `answer` is set only when it is `completed`. `carried` holds
    the numbers of the earlier turns the prompt brought along, and `cut` counts the ones left out for the limit.
    `session` is the id of the harness's session the turn ran in, when the harness reported one.
    """

    number: int
    harness: str
    question: str
    answer: str | None
    status: str
    carried: tuple[int, ...] = ()
    cut: int = 0
    session: str | None = None


class Conversation:
    """The orchestrator's record of one conversation, and the workers it can be continued with.

        talk = Conversation("state/conversation.jsonl", {"claude": claude, "codex": codex})
        talk.send("claude", "Add the travel total to report.py")
        talk.send("codex", "Is that total right?")       # a new session: the first turn, then the question
        talk.send("claude", "Apply what Codex found")     # its session resumed: Codex's turn, then the question

    `workers` maps a name to the Worker of that harness, each on a log of its own. `file` is appended to after
    every turn; a Conversation made again on the same file goes on from it. One turn runs at a time.
    """

    def __init__(self, file, workers: dict[str, Worker], *, limit: int = 4000):
        self.file, self.workers, self.limit = Path(file), workers, limit
        self._taken = threading.Lock()

    def turns(self) -> list[Exchange]:
        """Every turn the file holds, in order. A line that is no turn is skipped, since a crash can cut one."""
        try:
            lines = self.file.read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return []
        turns = []
        for line in lines:
            try:
                entry = json.loads(line)
                turn = Exchange(len(turns) + 1, entry["harness"], entry["question"], entry["answer"],
                                entry["status"], tuple(entry["carried"]), entry["cut"], entry["session"])
            except (ValueError, KeyError, TypeError):
                continue
            texts = (turn.harness, turn.question, turn.status)
            if (all(isinstance(text, str) for text in texts)
                    and all(isinstance(text, (str, type(None))) for text in (turn.answer, turn.session))
                    and all(type(number) is int for number in (*turn.carried, turn.cut))):
                turns.append(turn)
        return turns

    def cursor(self, name: str) -> int:
        """The number of the last turn the session of the harness `name` has seen: the last it ran to completion.
        It is 0 when its worker holds no session, or one that completed no turn of this conversation."""
        held = self.workers[name].session_id
        if held is None:
            return 0
        return max((turn.number for turn in self.turns()
                    if turn.harness == name and turn.status == "completed" and turn.session == held), default=0)

    def prompt(self, name: str, question: str, *, fresh: bool = False) -> tuple[str, tuple[int, ...], int]:
        """What the harness `name` is sent for `question`: the prompt, the turns it carries, and how many are cut.

        The turns after the harness's cursor that completed are carried, or all of them with `fresh`, which is
        for a harness that starts a new session. From the newest back, whole turns are kept while they fit in
        `limit` characters. With nothing to carry the prompt is the question itself.
        """
        seen = 0 if fresh else self.cursor(name)
        missed = [turn for turn in self.turns() if turn.number > seen and turn.status == "completed"]
        kept, size = [], 0
        for turn in reversed(missed):
            text = TURN.format(number=turn.number, harness=turn.harness, question=turn.question,
                               answer=turn.answer or "")  # a turn can complete without a message
            if size + len(text) > self.limit:
                break
            kept.insert(0, (turn.number, text))
            size += len(text)
        cut = len(missed) - len(kept)
        if not missed:
            return question, (), 0
        head = CARRIED.format(cut=CUT.format(count=cut) if cut else "")
        parts = [head, *(text for _, text in kept), NOW.format(question=question)]
        return "\n\n".join(parts), tuple(number for number, _ in kept), cut

    def send(self, name: str, question: str, *, fresh: bool = False,
             on_event: Callable[[Event], None] | None = None) -> Exchange:
        """Ask the harness `name` the next question of the conversation and return the turn, which is recorded.

        Its worker resumes its session, or starts one, with the prompt `prompt()` builds. `fresh=True` starts a
        new session for a harness that no longer holds its old one, and carries the conversation as for a harness
        with none. A turn that does not complete is recorded with its status and no answer; it moves no cursor
        and is carried to no harness.

        Raises KeyError for a name with no worker, ValueError while another turn of this conversation runs,
        OSError when the file cannot be written, before the worker is sent anything, and what the worker's
        `send()` raises, such as ValueError for a log with a turn that never ended. A turn
        stopped by Ctrl+C, or one whose `on_event` raised, is in its worker's log and not in the conversation: no
        other harness is sent it.
        """
        worker = self.workers[name]
        if not self._taken.acquire(blocking=False):
            raise ValueError("a turn of this conversation is already running")
        try:
            prompt, carried, cut = self.prompt(name, question, fresh=fresh)
            open(self.file, "a", encoding="utf-8").close()  # a record that cannot be kept costs no turn
            ended = worker.send(prompt, on_event=on_event, fresh=fresh)
            turn = Exchange(len(self.turns()) + 1, name, question, ended.answer, ended.status, carried, cut,
                            ended.session_id)
            with open(self.file, "a+", encoding="utf-8") as file:
                file.seek(0)
                text = file.read()
                start = "\n" if text and not text.endswith("\n") else ""  # never onto a line a crash cut
                file.write(start + json.dumps({"harness": name, "question": question, "answer": turn.answer,
                                               "status": turn.status, "carried": carried, "cut": cut,
                                               "session": turn.session}) + "\n")
                file.flush()
                os.fsync(file.fileno())
            return turn
        finally:
            self._taken.release()
