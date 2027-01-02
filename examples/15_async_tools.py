"""Phase 7, offline: Ada wants July's total, which takes three slow reads. One after another they take all three times
added up, 60 seconds. As background tools they run together: each call returns a task id at once, each result joins
the first request after its read is done, and the answer comes after 30 seconds, as long as the longest read.

Scripted replies stand in for the model. A clock the example moves stands in for the seconds, so the run takes a
fraction of a second and prints the same lines every time; it counts the reads, and no time for a model request.
"""

import json

from agent import Agent, ScriptedClient, Tool
from agent.ext.scale.async_tools import NOTIFICATION, AsyncTools
from examples._offline import MovedClock, july_chat

ASK = "Total July: bank export, cash receipts, card statement."
# Each read: its source, the seconds it takes, and what it returns.
READS = {
    "read_bank": ("the bank export", 30, "310 EUR by bank"),
    "read_cash": ("the cash receipts", 20, "60 EUR in cash"),
    "read_card": ("the card statement", 10, "215 EUR by card"),
}
clock = MovedClock()


def slow_read(name):
    source, seconds, found = READS[name]

    def read():
        clock.sleep(seconds)
        return found

    return Tool(name, f"Read what July cost from {source}", {}, read)


def ask(tools, inbox=None, at_once=3):
    """Ada's request, from second 0: the run, and the second each of its model requests went out."""
    clock.now, sent, reply = 0, [], july_chat(clock, at_once)

    def model(messages, **options):
        sent.append(clock.now)
        return reply(messages, **options)

    agent = Agent(model="offline", client=ScriptedClient(model), tools=tools, inbox=inbox, compact_at=None)
    return agent.run(ASK), sent


reads = [slow_read(name) for name in READS]
runs = {"one call per request": ask(reads, at_once=1), "all in one batch": ask(reads)}
with AsyncTools(reads) as background:
    runs["in the background"] = ask(background.tools(), inbox=background.finished)

print("reads:", ", ".join(f"{name} {seconds} s" for name, (_, seconds, _) in READS.items()))
for way, (run, sent) in runs.items():
    print(f"{way}: {sent[-1]} s, {run.turns} model requests")

# The background run, request by request: the second it went out, what joined it, and the model's reply.
run, sent = runs["in the background"]
number, ids, done = 0, 0, []
for message in run.messages:
    if message["role"] == "tool":
        ids += "id" in json.loads(message["content"])
    elif message["role"] == "notice":
        done.append(json.loads(message["content"].removeprefix(NOTIFICATION))["tool"])
    elif message["role"] == "assistant":
        joined = f" with {ids} task ids" if ids else f" with the result of {', '.join(done)}" if done else ""
        calls = ", ".join(call["function"]["name"] for call in message.get("tool_calls") or [])
        reply = [f"says \"{message['content']}\""] * bool(message["content"]) + [f"calls {calls}"] * bool(calls)
        print(f"  {sent[number]:>2} s  request {number + 1}{joined}: {' and '.join(reply)}")
        number, ids, done = number + 1, 0, []
