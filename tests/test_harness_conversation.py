"""One conversation passed between harnesses: the record, a cursor for each harness, and what a prompt carries."""

import json
import os
import threading
import time

import pytest

from agent.ext.orchestration.conversation import Conversation, Exchange
from agent.ext.orchestration.harness import Scripted, Worker

pytestmark = pytest.mark.skipif(os.name != "posix", reason="needs process groups")

STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text):
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def answers(*texts):
    """A script whose turns answer with `texts` in order, the last for every turn after."""
    return [[STARTED, says(text), COMPLETED] for text in texts]


class Pair:
    """Two scripted harnesses, `claude` and `codex`, each with sessions and a log of its own, in one conversation."""

    def __init__(self, tmp_path, claude, codex, **options):
        self.tmp_path, self.options = tmp_path, options
        for name, turns in (("claude", claude), ("codex", codex)):
            (tmp_path / f"{name}.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
        self.talk = self.again()

    def again(self, **logs):
        """The conversation made anew on the same file; `logs` names another log for a harness."""
        workers = {name: Worker(Scripted(self.tmp_path / f"{name}.json", self.tmp_path / name), self.tmp_path,
                                self.tmp_path / logs.get(name, f"{name}.jsonl")) for name in ("claude", "codex")}
        return Conversation(self.tmp_path / "conversation.jsonl", workers, **self.options)

    def launches(self, name):
        """What each turn of the harness was started with: the prompt and the session resumed."""
        lines = (self.tmp_path / f"{name}.jsonl").read_text(encoding="utf-8").splitlines()
        return [(record["prompt"], record["resume"]) for record in map(json.loads, lines)
                if record["record"] == "launch"]


def test_the_harness_that_ran_the_turn_before_gets_the_question_alone(tmp_path):
    pair = Pair(tmp_path, answers("It is in travel.py.", "360."), answers("-"))
    first = pair.talk.send("claude", "Where is the travel total?")
    second = pair.talk.send("claude", "What does it return for July?")

    assert first == Exchange(1, "claude", "Where is the travel total?", "It is in travel.py.", "completed",
                             session="session-1")
    assert second == Exchange(2, "claude", "What does it return for July?", "360.", "completed", session="session-1")
    assert pair.launches("claude") == [("Where is the travel total?", None),
                                       ("What does it return for July?", "session-1")]
    assert pair.talk.cursor("claude") == 2 and pair.talk.cursor("codex") == 0
    assert pair.talk.turns() == [first, second]


def test_a_harness_with_no_session_gets_the_turns_so_far_and_one_that_is_behind_the_turns_it_missed(tmp_path):
    pair = Pair(tmp_path, answers("It is in travel.py.", "360.", "Done."), answers("It skips no row."))
    pair.talk.send("claude", "Where is the travel total?")
    pair.talk.send("claude", "What does it return for July?")
    third = pair.talk.send("codex", "Is 360 right?")
    fourth = pair.talk.send("claude", "Say so in the report.")

    assert (third.carried, third.cut, fourth.carried, fourth.cut) == ((1, 2), 0, (3,), 0)
    assert pair.launches("codex") == [(
        "Turns of this conversation that you have not seen:\n\n"
        "Turn 1, asked of claude: Where is the travel total?\nTurn 1, claude answered: It is in travel.py.\n\n"
        "Turn 2, asked of claude: What does it return for July?\nTurn 2, claude answered: 360.\n\n"
        "Your turn: Is 360 right?", None)]
    assert pair.launches("claude")[2] == (
        "Turns of this conversation that you have not seen:\n\n"
        "Turn 3, asked of codex: Is 360 right?\nTurn 3, codex answered: It skips no row.\n\n"
        "Your turn: Say so in the report.", "session-1")
    assert (pair.talk.cursor("claude"), pair.talk.cursor("codex")) == (4, 3)


def test_what_is_carried_is_cut_to_the_limit_oldest_first_and_the_prompt_says_how_many(tmp_path):
    pair = Pair(tmp_path, answers("one " * 20, "two", "three"), answers("-"), limit=150)
    for question in ("first?", "second?", "third?"):
        pair.talk.send("claude", question)
    prompt, carried, cut = pair.talk.prompt("codex", "And you?")

    assert (carried, cut) == ((2, 3), 1)
    assert prompt.startswith("Turns of this conversation that you have not seen (1 earlier left out):\n\nTurn 2,")
    assert pair.talk.send("codex", "And you?") == Exchange(4, "codex", "And you?", "-", "completed", (2, 3), 1,
                                                           "session-1")


def test_a_turn_longer_than_the_limit_is_left_out_and_counted(tmp_path):
    pair = Pair(tmp_path, answers("long " * 40), answers("-"), limit=100)
    pair.talk.send("claude", "first?")

    assert pair.talk.prompt("codex", "And you?") == (
        "Turns of this conversation that you have not seen (1 earlier left out):\n\nYour turn: And you?", (), 1)


def test_a_turn_that_did_not_complete_is_recorded_moves_no_cursor_and_is_carried_to_no_one(tmp_path):
    pair = Pair(tmp_path, answers("It is in travel.py."), [[STARTED, {"exit": 3}], *answers("Yes.")])
    pair.talk.send("claude", "Where is the travel total?")
    failed = pair.talk.send("codex", "Is it right?")
    retried = pair.talk.send("codex", "Is it right?")

    assert (failed.number, failed.status, failed.answer, failed.carried) == (2, "exited", None, (1,))
    assert pair.talk.cursor("claude") == 1
    assert retried.carried == (1,)  # sent again: nothing says the session took it in
    assert pair.talk.prompt("claude", "Go on.")[1] == (3,)


def test_a_conversation_made_again_goes_on_from_its_file_and_skips_a_line_that_was_cut(tmp_path):
    pair = Pair(tmp_path, answers("one", "three"), answers("two"))
    pair.talk.send("claude", "first?")
    pair.talk.send("codex", "second?")
    with open(tmp_path / "conversation.jsonl", "a", encoding="utf-8") as file:
        file.write(json.dumps({"harness": "claude", "question": "typed wrong", "answer": 5, "status": "completed",
                               "carried": [], "cut": 0, "session": "session-1"}) + "\n")
        file.write('{"harness": "claude", "question": "cut')

    talk = pair.again()
    third = talk.send("claude", "third?")

    assert (third.number, third.carried, third.answer) == (3, (2,), "three")
    assert [turn.number for turn in talk.turns()] == [1, 2, 3]
    assert pair.launches("claude")[1][1] == "session-1"


def test_a_worker_that_holds_no_session_is_sent_everything_whatever_the_record_says(tmp_path):
    pair = Pair(tmp_path, answers("one", "again"), answers("two"))
    pair.talk.send("claude", "first?")
    pair.talk.send("codex", "second?")

    talk = pair.again(claude="claude-new.jsonl")  # its log is gone, and its session with it

    assert talk.cursor("claude") == 0
    assert talk.send("claude", "third?").carried == (1, 2)


def test_a_harness_that_reports_no_session_has_seen_nothing_and_is_sent_its_own_turns_again(tmp_path):
    pair = Pair(tmp_path, [[says("one"), COMPLETED], [says("two"), COMPLETED]], answers("unused"))
    first = pair.talk.send("claude", "first?")

    assert (first.status, first.session) == ("completed", None)
    assert pair.talk.cursor("claude") == 0  # no session holds the turn, though the record's entry has none either
    assert pair.talk.send("claude", "second?").carried == (1,)


def test_a_new_session_that_completed_no_turn_has_seen_nothing_whatever_the_harness_ran_before(tmp_path):
    pair = Pair(tmp_path, answers("one"), answers("two"))
    pair.talk.send("claude", "first?")
    pair.talk.send("codex", "second?")
    # The first turn of the next session Claude Code starts reports its id, and then its process exits.
    script = {"turns": [[STARTED, {"exit": 3}], *answers("three")]}
    (tmp_path / "claude.json").write_text(json.dumps(script), encoding="utf-8")
    failed = pair.talk.send("claude", "third?", fresh=True)

    assert (failed.status, failed.session, failed.carried) == ("exited", "session-2", (1, 2))
    assert pair.talk.cursor("claude") == 0  # the session its worker holds now has completed no turn
    again = pair.talk.send("claude", "third?")
    assert (again.status, again.carried, again.session) == ("completed", (1, 2), "session-2")
    assert pair.talk.cursor("claude") == 4


def test_a_turn_that_completed_with_no_message_is_carried_with_an_empty_answer(tmp_path):
    pair = Pair(tmp_path, [[STARTED, COMPLETED]], answers("-"))
    assert pair.talk.send("claude", "first?").answer is None

    assert pair.talk.prompt("codex", "And you?")[0] == (
        "Turns of this conversation that you have not seen:\n\n"
        "Turn 1, asked of claude: first?\nTurn 1, claude answered: \n\nYour turn: And you?")


def test_fresh_starts_a_new_session_and_carries_the_conversation_as_for_a_new_harness(tmp_path):
    pair = Pair(tmp_path, answers("one", "two"), answers("-"))
    pair.talk.send("claude", "first?")
    second = pair.talk.send("claude", "second?", fresh=True)

    assert second.carried == (1,)
    assert [resumed for _, resumed in pair.launches("claude")] == [None, None]
    assert pair.talk.send("claude", "third?").carried == ()  # and the new session is the one resumed
    assert pair.launches("claude")[2] == ("third?", "session-2")


def test_a_record_that_cannot_be_written_is_known_before_a_turn_is_spent(tmp_path):
    pair = Pair(tmp_path, answers("one"), answers("two"))
    pair.talk.file = tmp_path / "missing" / "conversation.jsonl"

    with pytest.raises(OSError):
        pair.talk.send("claude", "first?")
    assert not (tmp_path / "claude.jsonl").exists()  # its worker was sent nothing


def test_one_turn_runs_at_a_time_and_a_name_needs_a_worker(tmp_path):
    pair = Pair(tmp_path, [[STARTED, {"until": "go"}, says("one"), COMPLETED]], answers("-"))
    first = threading.Thread(target=pair.talk.send, args=("claude", "first?"))
    first.start()
    try:
        deadline = time.monotonic() + 10
        while not (tmp_path / "claude.jsonl").exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        with pytest.raises(ValueError, match="already running"):
            pair.talk.send("codex", "second?")
    finally:
        (tmp_path / "claude").mkdir(exist_ok=True)
        (tmp_path / "claude" / "go").touch()
        first.join()
    with pytest.raises(KeyError):
        pair.talk.send("cursor", "third?")
    assert [turn.answer for turn in pair.talk.turns()] == ["one"]
