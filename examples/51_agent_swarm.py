"""Phase 19, offline: one task over six expense categories, as six calls and then as one swarm, three clerks at a time.

First a spawn for each category, as spawn_agent makes it: three clerks may run at once, so the last three are
refused. Then the parent calls run_swarm once: a clerk per July expense category reads that category's receipts
and totals them. Three clerks run at once, so the other three wait for a slot. The hardware receipts are
unreadable scans: that clerk reads them again and runs out of turns, which fails it. Its row says so, and the
other five rows still hold their totals. Scripted replies stand in for the models. The script holds each clerk
until its line is next in ORDER, so the output is the same on every run; it is an order the swarm allows, since
a clerk starts only once a slot is free.
"""

import json
import re
import threading

from agent import Agent, ScriptedClient, Tool
from agent.ext.agents.subagents import Subagent, Subagents
from agent.ext.agents.swarm import Swarm

CATEGORIES = ["travel", "meals", "software", "hardware", "training", "office"]
RECEIPTS = {"travel": [41280, 38900, 9640], "meals": [3850, 6120, 2790, 4400], "software": [4900, 12900],
            "training": [30000, 15000], "office": [2375, 1840, 6130]}  # in cents; hardware has only bad scans
TASK = "Total the July {item} receipts: read them with read_receipts, then answer with their count and sum."
# Meals finishes before travel, which started first, and office before training.
ORDER = ["start travel", "start meals", "start software", "finish meals", "start hardware", "finish travel",
         "start training", "finish hardware", "start office", "finish software", "finish office",
         "finish training"]


class Script:
    """Holds each clerk's thread until its line is the next in ORDER."""

    def __init__(self):
        self.next, self.turn = 0, threading.Condition()

    def wait(self, line: str) -> None:
        with self.turn:
            if not self.turn.wait_for(lambda: self.next < len(ORDER) and ORDER[self.next] == line, timeout=10):
                raise RuntimeError(f"{line!r} was never next")

    def say(self, line: str, text: str) -> None:
        with self.turn:
            assert ORDER[self.next] == line
            print(text)
            self.next += 1
            self.turn.notify_all()


script = Script()


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"{name}-{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"model": "offline", "choices": [{"message": message,
                       "finish_reason": "tool_calls" if calls else "stop"}]})


def euros(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d} EUR"


def read_receipts(category: str) -> dict:
    if category not in RECEIPTS:
        raise ValueError(f"receipts/july/{category}.pdf: the scans are unreadable")
    return {"category": category, "cents": RECEIPTS[category]}


def clerk(messages, **options):
    """A clerk's model: read the receipts, then answer with their total; after an error, read them again."""
    category = next(message["content"] for message in messages if message["role"] == "user").split()[3]
    results = [json.loads(message["content"]) for message in messages if message["role"] == "tool"]
    if not results:
        script.wait(f"start {category}")
        script.say(f"start {category}", f"{category}: started")
        return reply(calls=[("read_receipts", {"category": category})])
    script.wait(f"finish {category}")  # its last reply: the clerk stops once this is sent
    if "error" in results[-1]:
        return reply(calls=[("read_receipts", {"category": category})])  # on its last turn, so it fails
    return reply(f"{len(results[-1]['cents'])} receipts, {euros(sum(results[-1]['cents']))}")


def on_finish(record: dict) -> None:
    category = record["task"].split()[3]
    script.say(f"finish {category}", f"{category}: {record['status']}")


def parent(messages, **options):
    """The parent's model: start the swarm, then add up the rows that hold a total."""
    if messages[-1]["role"] != "tool":
        return reply(calls=[("run_swarm", {"agent": "clerk", "task": TASK, "items": CATEGORIES})])
    table = messages[-1]["content"]
    totals = [int(found.replace(".", "")) for found in re.findall(r"^\[\d+\] \w+: \d+ receipts, ([\d.]+) EUR$",
                                                                    table, re.MULTILINE)]
    failed = re.findall(r"^\[\d+\] (\w+): error:", table, re.MULTILINE)
    return reply(f"{len(totals)} categories total {euros(sum(totals))}; the {', '.join(failed)} clerk failed.")


# Without the swarm: a spawn for each category. These clerks hold their slots until all six have been asked for.
asked = threading.Event()
held = Agent(model="offline", client=ScriptedClient(lambda messages, **options: asked.wait(10) and reply("done")),
             compact_at=None)
alone = Subagents([Subagent("clerk", "totals one category of expense receipts", held)], max_running=3)
print("a spawn_agent call for each category:")
for name in CATEGORIES:
    try:
        print(f"  {name}: {alone.spawn('clerk', TASK.replace('{item}', name))['status']}")
    except ValueError as error:
        print(f"  {name}: refused: {error}")
asked.set()
alone.close()

# With it: one call.
print("one run_swarm call:")
receipts = Tool("read_receipts", "Read one category's July receipts; amounts are in cents.",
                {"type": "object", "properties": {"category": {"type": "string"}}, "required": ["category"]},
                read_receipts)
clerk_agent = Agent(model="offline", client=ScriptedClient(clerk), tools=[receipts], compact_at=None,
                    system_prompt="You total one category of expense receipts.")
subagents = Subagents([Subagent("clerk", "totals one category of expense receipts", clerk_agent)],
                      max_running=3, max_turns=2, on_finish=on_finish)
swarm = Swarm(subagents)
agent = Agent(model="offline", client=ScriptedClient(parent), tools=swarm.tools(), inbox=subagents.finished,
              compact_at=None)
request = "Total our July expenses by category."
print(f"you: {request}")
try:
    result = agent.run(request)
finally:
    subagents.close()
print("table:")
print(next(message["content"] for message in result.messages if message["role"] == "tool"))
print(f"answer: {result.content}")
print(f"notices after the table: {sum(message['role'] == 'notice' for message in result.messages)}")
clerks = sum(len(record["usage"]) for record in subagents.delivered)
print(f"model requests: parent {len(result.usage)}, clerks {clerks}, at most {subagents.max_running} at a time")
