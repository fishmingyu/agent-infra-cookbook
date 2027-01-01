"""Messages between agents, offline: one agent tells another what it found, and the other reads it in time, or not.

Two clerks total July's expenses, each an agent with a Session of its own. Receipt 42 is a hotel bill with a dinner on
it, so it is on both lists: the travel clerk's are 42, 41 and 43, the meals clerk's 51, 52, 53 and 42. Each clerk's
task names the other and its receipts. Three runs, in which only the message changes. Without one, both read receipt
42. Then the travel clerk messages the meals clerk what it says while that one's first read is under way: the message
waits in the mailbox until the meals clerk's next request, and receipt 42 is not read again. Last, the same message is
sent after both have read it: it still arrives, and the receipt was read twice. Scripted replies stand in for the two
models; the messages go through the real mailboxes. The clerks run in threads of their own, and `Order` takes their
steps in one written order, so the output is the same every time.
"""

from contextlib import contextmanager
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time

from agent import Agent, ScriptedClient, Tool
from agent.ext.agents.coordination import Board
from agent.ext.agents.subagents import Subagent
from agent.ext.agents.team import MESSAGE, Team
from agent.loop import Hook
from examples._offline import scripted_reply

# In euros. The same receipts as the swarm's travel and meals categories, in example 51.
RECEIPTS = {"41": {"train": 96.40}, "42": {"room": 389.00, "dinner": 44.00}, "43": {"flight": 412.80},
            "51": {"lunch": 38.50}, "52": {"dinner": 61.20}, "53": {"lunch": 27.90}}
TRAVEL, MEALS = ["42", "41", "43"], ["51", "52", "53", "42"]
FOUND = "Receipt 42 is a hotel bill: room 389.00, dinner 44.00."
RUNS = {
    "No message": ["meals asks for 51", "travel gets 42", "travel gets 41", "meals gets 51", "meals gets 42"],
    "A message in time": ["meals asks for 51", "travel gets 42", "travel tells meals", "travel gets 41",
                          "meals gets 51"],
    "The same message, too late": ["meals asks for 51", "meals gets 51", "travel gets 42", "meals gets 42",
                                   "travel tells meals", "travel gets 41", "meals has 42"],
}


class Order:
    """Two threads' steps, taken in the order written; a step that it does not name runs at once."""

    def __init__(self, steps: list[str]):
        self.steps, self.turn = list(steps), threading.Condition()

    @contextmanager
    def step(self, name: str):
        with self.turn:
            named = name in self.steps
            if named and not self.turn.wait_for(lambda: self.steps[0] == name, 30):
                raise RuntimeError(f"{name} never had its turn; next is {self.steps[0]}")
            yield
            if named:
                self.steps.pop(0)
                self.turn.notify_all()


class Sent(Hook):
    """Prints each message a clerk sends, as a step of its own: it waits for its turn before the tool sends it."""

    def __init__(self, name: str, order: Order):
        self.name, self.order = name, order

    def before_tool(self, name, arguments, request):
        if name == "send_message":
            with self.order.step(f"{self.name} tells {arguments['to']}"):
                print(f"  {self.name:6} send_message to {arguments['to']}: {arguments['text']}")


def reader(name: str, order: Order, reads: list[str]) -> Tool:
    def read_receipts(numbers: list[str]) -> dict:
        with order.step(f"{name} asks for {numbers[0]}"):
            pass
        found = {number: RECEIPTS[number] for number in numbers}
        with order.step(f"{name} gets {numbers[0]}"):
            reads.extend(numbers)
            print(f"  {name:6} read_receipts {', '.join(numbers)}: " + "; ".join(
                ", ".join(f"{item} {amount:.2f}" for item, amount in items.items()) for items in found.values()))
        with order.step(f"{name} has {numbers[0]}"):
            return found
    return Tool("read_receipts", "Read receipts by number: each one's items and amounts",
                {"type": "object", "properties": {"numbers": {"type": "array", "minItems": 1, "items": {
                    "type": "string", "enum": list(RECEIPTS)}}}, "required": ["numbers"],
                 "additionalProperties": False}, read_receipts)


def travel(tells: bool):
    """Reads 42, tells the meals clerk what it says if it `tells`, reads the other two and answers."""
    steps = [("read_receipts", {"numbers": TRAVEL[:1]}),
             *([("send_message", {"to": "meals", "text": FOUND})] if tells else []),
             ("read_receipts", {"numbers": TRAVEL[1:]})]

    def chat(messages, **options):
        done = sum(message["role"] == "tool" for message in messages)
        return scripted_reply(calls=[steps[done]]) if done < len(steps) else \
            scripted_reply("Travel: 3 receipts, 898.20 EUR.")
    return chat


def meals(messages, **options):
    """Reads 51, 52 and 53, then 42, unless a message already says what 42 holds; answers."""
    done = sum(message["role"] == "tool" for message in messages)
    told = any(message["role"] == "user" and message["content"].startswith(MESSAGE) for message in messages)
    if done == 2 or (done == 1 and told):
        return scripted_reply("Meals: 4 receipts, 171.60 EUR.")
    return scripted_reply(calls=[("read_receipts", {"numbers": MEALS[3:] if done else MEALS[:3]})])


def delivered(record: dict) -> None:
    print(f"  {record['to']:6} before its next request, from {record['from']}: {record['text']}")


def play(steps: list[str]) -> None:
    order, reads = Order(steps), []
    with TemporaryDirectory() as folder, Board(Path(folder) / "board.sqlite", Path(folder) / "drafts",
                                               ["lead", "travel", "meals"]) as board:
        clerks = [Subagent(name, f"Totals July's {name}", Agent(model="offline", client=ScriptedClient(chat),
                                                               tools=[reader(name, order, reads)],
                                                               hooks=[Sent(name, order)], compact_at=None))
                  for name, chat in (("travel", travel("travel tells meals" in steps)), ("meals", meals))]
        with Team(board, clerks, max_running=2, on_deliver=delivered) as team:
            team.add("travel", "travel", f"Total July's travel: receipts {', '.join(TRAVEL)}. "
                                         f"The clerk meals has {', '.join(MEALS)}.")
            team.add("meals", "meals", f"Total July's meals: receipts {', '.join(MEALS)}. "
                                       f"The clerk travel has {', '.join(TRAVEL)}.")
            while len(ended := board.mail(team.lead)) < 2:  # a clerk whose run ends mails its answer to the app
                time.sleep(0.01)
    answers = {report["name"]: report["answer"] for report in (json.loads(mail["text"]) for mail in ended)}
    for name in ("travel", "meals"):
        print(f"  {name:6} answers: {answers[name]}")
    print(f"  receipt 42 was read {'once' if reads.count('42') == 1 else 'twice'}")


def main() -> None:
    for number, (title, steps) in enumerate(RUNS.items(), 1):
        print(f"{number}. {title}")
        play(steps)


if __name__ == "__main__":
    main()
