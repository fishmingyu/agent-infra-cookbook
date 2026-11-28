"""Phase 22, offline: an always-on report assistant woken by a schedule tick, a finished child and a new receipt.

No one types. The July report assistant runs under AlwaysOn with an hourly schedule. The 09:00 tick wakes it: it
starts a reader on the overnight receipts and sleeps again. At 09:20 the reader finishes, which wakes the assistant
with the reader's report, and it files the receipts. While it files them, at 09:30, a receipt arrives through a
webhook: that event waits for the next turn, which starts as soon as this one ends. The 10:00 tick finds nothing
new. Each turn is printed with what woke it. Scripted replies stand in for the models, and a clock the example moves
stands in for the hours, so the run takes a fraction of a second and prints the same lines every time.
"""

import json
import threading

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.long_running.always_on import AlwaysOn
from agent.ext.agents.subagents import NOTIFICATION, Subagent, Subagents

TASK = "Keep the July expense report up to date: file every new receipt under its category."
OVERNIGHT = [("Hotel Lumen", "travel", 412.00), ("Taxi Rapide", "travel", 23.00), ("Bistro Lyon", "meals", 38.50)]
WEBHOOK = ("Rail Nord", "travel", 86.50)


class Clock:
    """The hours of the example, moved by hand: a real host keeps the default, time.monotonic."""

    def __init__(self, hours: float):
        self.now = hours * 3600

    def __call__(self) -> float:
        return self.now

    def at(self, hours: float) -> None:
        self.now = hours * 3600


def hhmm(seconds: float) -> str:
    return f"{int(seconds // 3600):02d}:{int(seconds % 3600 // 60):02d}"


def reply(content=None, calls=()) -> str:
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"{name}-{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"model": "offline", "choices": [{"message": message,
                       "finish_reason": "tool_calls" if calls else "stop"}]})


def main():
    clock = Clock(8)
    report: list[tuple[str, str, float]] = []
    release, finished = threading.Event(), threading.Event()
    runner = None

    def read_inbox() -> list[dict]:
        release.wait(10)  # the reader takes until 09:20
        return [{"vendor": vendor, "category": category, "amount": amount} for vendor, category, amount in OVERNIGHT]

    def file_receipt(vendor: str, category: str, amount: float) -> str:
        report.append((vendor, category, amount))
        if vendor == OVERNIGHT[0][0]:  # a receipt comes in while the assistant files the first one
            clock.at(9 + 30 / 60)
            runner.put("receipts", "Receipt from {}: {} {:.2f} EUR.".format(*WEBHOOK))
            print(f"  {hhmm(clock())} a receipt arrives by webhook; it waits for the next turn")
        return f"filed {vendor} under {category}"

    def reader(messages, **kwargs):
        if messages[-1]["role"] != "tool":
            return reply(calls=[("read_inbox", {})])
        rows = json.loads(messages[-1]["content"])
        return reply(json.dumps(rows))

    def assistant(messages, **kwargs):
        """Reads the newest wake or report and files what it brings."""
        news = [m["content"] for m in messages if m["role"] == "user"][-1]
        if messages[-1]["role"] == "tool":
            if messages[-1]["content"].startswith('{"id": "agent-1"'):
                return reply("A reader is on the overnight receipts.")
            filed = len(messages) - 1 - max(i for i, m in enumerate(messages) if m["role"] != "tool")
            return reply(f"Filed {filed} receipt{'s' if filed > 1 else ''}.")
        if news.startswith(NOTIFICATION):
            rows = json.loads(json.loads(news[len(NOTIFICATION):])["answer"])
            return reply(calls=[("file_receipt", row) for row in rows])
        if "Receipt from" in news:
            vendor, category, amount = WEBHOOK
            return reply(calls=[("file_receipt", {"vendor": vendor, "category": category, "amount": amount})])
        if len([m for m in messages if m["role"] == "assistant"]) == 0:
            task = "Read the receipts that came in overnight."
            return reply(calls=[("spawn_agent", {"agent": "reader", "task": task})])
        return reply("Nothing new since the last check.")

    readers = Agent(model="offline", client=ScriptedClient(reader), compact_at=None,
                    tools=[Tool("read_inbox", "Read the receipts in the mailbox", {}, read_inbox)])
    subagents = Subagents([Subagent("reader", "reads the receipts that came in", readers)])
    filing = Tool("file_receipt", "File a receipt in the July report", {"type": "object", "properties": {
        "vendor": {"type": "string"}, "category": {"type": "string"}, "amount": {"type": "number"}},
        "required": ["vendor", "category", "amount"]}, file_receipt)
    agent = Agent(model="offline", client=ScriptedClient(assistant), tools=[filing, *subagents.tools()],
                  inbox=subagents.finished, compact_at=None)

    def on_run(record: dict) -> None:
        woke = ", ".join(event["source"] for event in record["woke"])
        print(f"  turn {record['run']}, woken by {woke}: {record['answer']}")

    runner = AlwaysOn(agent, JSONSession(), TASK, every=3600, clock=clock, on_run=on_run)
    # The finished child's report reaches the agent through its inbox, so the event carries no text.
    subagents.on_finish = lambda record: (runner.put("child"), finished.set())
    try:
        print(f"{hhmm(clock())} asleep; the first tick is at 09:00")
        clock.at(9)
        print(f"{hhmm(clock())} the tick is due")
        runner.step()
        print(f"  {runner.status}; the reader is {subagents.statuses()[0]['status']}")
        clock.at(9 + 20 / 60)
        print(f"{hhmm(clock())} the reader finishes")
        release.set()  # on_finish puts an event on the runner, which wait() hears
        finished.wait(10)
        runner.wait(10)  # a host's own loop sleeps here; serve() is this loop on a thread of its own
        runner.step()
        runner.step()  # the receipt that arrived during the last turn
        print(f"  {runner.status}; events waiting: {len(runner.pending())}")
        clock.at(10)
        print(f"{hhmm(clock())} the tick is due")
        runner.step()
        runner.stop()
    finally:
        subagents.close()
    totals = {}
    for _, category, amount in report:
        totals[category] = totals.get(category, 0) + amount
    print("July report:", ", ".join(f"{category} {total:.2f} EUR" for category, total in totals.items()),
          f"({len(report)} receipts)")
    wakes = [item["wake"] for item in runner.session.get_items() if "wake" in item]
    print("wakes stored in the session:", ", ".join(f"{wake['source']} at {hhmm(wake['at'])}" for wake in wakes))


if __name__ == "__main__":
    main()
