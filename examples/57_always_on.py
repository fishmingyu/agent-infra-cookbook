"""Phase 22, offline: an always-on report assistant that a clock and a webhook start, with nobody typing.

Three receipts came in overnight and lie in a folder. The July report assistant runs under AlwaysOn with an hourly
schedule. The 09:00 tick starts run 1: the assistant reads the folder and files the three. At 09:20, while it files
them, a fourth receipt arrives through a webhook. Runs go one at a time, so that event waits, and it starts run 2 as
soon as run 1 ends. The 10:00 tick starts run 3: the folder holds the same three receipts, and the session says that
they are filed. Each run is printed with what woke it. Scripted replies stand in for the model, and a clock the
example moves stands in for the hours, so the run takes a fraction of a second and prints the same lines every time.
"""

import json
import re

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.long_running.always_on import AlwaysOn

TASK = "Keep the July expense report up to date: file every new receipt under its category."
OVERNIGHT = ["Hotel Lumen: travel 412.00 EUR", "Taxi Rapide: travel 23.00 EUR", "Bistro Lyon: meals 38.50 EUR"]
WEBHOOK = "Rail Nord: travel 86.50 EUR"
RECEIPT = re.compile(r"(\w+ \w+): (\w+) ([\d.]+) EUR")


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


def assistant(messages, **kwargs):
    """Files each receipt that the newest message names, unless an earlier result says it is filed."""
    newest = messages[-1]["content"]
    filed = [m["content"] for m in messages if m["role"] == "tool" and m["content"].startswith("filed ")]
    if newest in filed:
        batch = len(messages) - 1 - max(i for i, m in enumerate(messages) if m["role"] != "tool")
        return reply(f"Filed {batch} receipt{'s' if batch > 1 else ''}.")
    if "scheduled check" in newest:  # a tick says only that it is time, so look in the folder
        return reply(calls=[("read_folder", {})])
    new = [{"vendor": vendor, "category": category, "amount": float(amount)}
           for vendor, category, amount in RECEIPT.findall(newest) if f"filed {vendor} under {category}" not in filed]
    return reply(calls=[("file_receipt", receipt) for receipt in new]) if new else reply(
        "Nothing new since the last check.")


def main():
    clock = Clock(8)
    report: list[tuple[str, float]] = []

    def read_folder() -> str:
        return "\n".join(OVERNIGHT)

    def file_receipt(vendor: str, category: str, amount: float) -> str:
        report.append((category, amount))
        if len(report) == 1:  # a webhook's handler calls put() from the web server's thread; here, during run 1
            clock.at(9 + 20 / 60)
            runner.put("webhook", f"Receipt from {WEBHOOK}.")
            print(f"  {hhmm(clock())} a webhook brings a fourth receipt; it waits for the next run")
        return f"filed {vendor} under {category}"

    folder = Tool("read_folder", "Read the receipts in the folder", {}, read_folder)
    filing = Tool("file_receipt", "File a receipt in the July report", {"type": "object", "properties": {
        "vendor": {"type": "string"}, "category": {"type": "string"}, "amount": {"type": "number"}},
        "required": ["vendor", "category", "amount"]}, file_receipt)
    agent = Agent(model="offline", client=ScriptedClient(assistant), tools=[folder, filing], compact_at=None)

    def on_run(record: dict) -> None:
        woke = ", ".join(event["source"] for event in record["woke"])
        print(f"  run {record['run']}, woken by {woke}: {record['answer']}")

    runner = AlwaysOn(agent, JSONSession(), TASK, every=3600, clock=clock, on_run=on_run)
    print(f"{hhmm(clock())} receipts in the folder: {len(OVERNIGHT)}, filed: {len(report)}; the first tick is at 09:00")
    for hour in (9, 10):
        clock.at(hour)
        print(f"{hhmm(clock())} the tick is due")
        while runner.wait(0):  # serve() is this loop on a thread of its own, sleeping until a run is due
            runner.step()
    runner.stop()
    totals = {}
    for category, amount in report:
        totals[category] = totals.get(category, 0) + amount
    print("July report:", ", ".join(f"{category} {total:.2f} EUR" for category, total in totals.items()),
          f"({len(report)} receipts)")
    wakes = [item["wake"] for item in runner.session.get_items() if "wake" in item]
    print("wakes stored in the session:", ", ".join(f"{wake['source']} at {hhmm(wake['at'])}" for wake in wakes))


if __name__ == "__main__":
    main()
