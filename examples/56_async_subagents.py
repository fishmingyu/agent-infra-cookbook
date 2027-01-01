"""Phase 5, offline: the parent answers you while two children read, and sends one of them a correction.

You ask the July report assistant for the travel and meals totals. It starts a reader for each and answers at once,
without waiting. The meals reader finishes while the assistant is idle, so its report joins the assistant's next
request, after your next message. That message corrects the hotel invoice: the assistant lists its children and
sends the correction to the travel reader, which is still reading. The correction joins the travel reader's next
request, after its tool call has returned, and its total uses it. Your last question gets both totals. Scripted
replies stand in for the three models; the children run in their own threads, and the example releases each read
in turn, so the output is the same on every run.
"""

import json
import threading

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.agents.subagents import NOTIFICATION, Subagent, Subagents

RECEIPTS = {"travel": [("room", 409.00), ("train", 96.40), ("flight", 412.80)],
            "meals": [("team lunch", 38.50), ("client dinner", 61.20), ("lunch", 27.90), ("hotel dinner", 44.00)]}
CORRECTION = "The hotel corrected its invoice: the room is 389.00 EUR; use that."
PROMPTS = ["Total the July travel and meals receipts.", "The hotel corrected its invoice: the room is 389.00 EUR.",
           "What is the July total?"]


def reply(content=None, calls=()) -> str:
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"{name}-{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"model": "offline", "choices": [{"message": message,
                       "finish_reason": "tool_calls" if calls else "stop"}]})


def reader(messages, **kwargs):
    """A reader: read its category's receipts, then total them, with a correction the parent sent meanwhile."""
    category = "travel" if "travel" in messages[1]["content"] else "meals"
    results = [message for message in messages if message["role"] == "tool"]
    if not results:
        return reply(calls=[("read_receipts", {"category": category})])
    amounts = {row["item"]: row["amount"] for row in json.loads(results[-1]["content"])}
    corrected = any(message["role"] == "user" and message["content"] == CORRECTION for message in messages[2:])
    if corrected:
        amounts["room"] = 389.00
    note = ", with the corrected invoice" if corrected else ""
    return reply(f"{category.capitalize()}: {sum(amounts.values()):.2f} EUR in {len(amounts)} receipts{note}.")


def assistant(messages, **kwargs):
    """The report assistant. It never calls wait_agent."""
    asked = next(m["content"] for m in reversed(messages) if m["role"] == "user"
                 and not m["content"].startswith(NOTIFICATION))
    called = messages[-1]["role"] == "tool"
    if asked == PROMPTS[0]:
        return reply("Two readers are on travel and meals. I will add them up when they report.") if called else \
            reply(calls=[("spawn_agent", {"agent": "reader", "task": f"Total the July {category} receipts."})
                         for category in RECEIPTS])
    if asked == PROMPTS[1]:
        return reply("Meals come to 171.60 EUR. I passed the corrected invoice to the travel reader.") if called else \
            reply(calls=[("list_agents", {}), ("send_agent", {"id": "agent-1", "message": CORRECTION})])
    return reply("The July total is 1,069.80 EUR: travel 898.20 EUR and meals 171.60 EUR.")


def show(result) -> None:
    """What a run added after your message: reports that arrived, the calls the assistant made, and its answer."""
    results = {m["tool_call_id"]: json.loads(m["content"]) for m in result.messages if m["role"] == "tool"}
    start = max(index for index, m in enumerate(result.messages) if m["role"] == "user")
    for message in result.messages[start + 1:]:
        if message["role"] == "notice":
            report = json.loads(message["content"][len(NOTIFICATION):])
            print(f"  report before the request: {report['id']} {report['status']}: {report['answer']}")
        for call in message.get("tool_calls") or ():
            name, arguments = call["function"]["name"], json.loads(call["function"]["arguments"])
            got = results[call["id"]]
            if name == "list_agents":
                shown = ", ".join(f"{child['id']} {child['status']}" for child in got)
            else:
                shown = f"{got['id']} {got['status']}" + (f", {got['queued']} queued" if "queued" in got else "")
            said = arguments.get("task") or arguments.get("message")
            print(f"  {name}({said!r}) -> {shown}" if said else f"  {name}() -> {shown}")
        if message["role"] == "assistant" and not message.get("tool_calls"):
            print("assistant:", message["content"])


def main():
    gates = {category: threading.Event() for category in RECEIPTS}  # each read waits until the example releases it
    finished = {"agent-1": threading.Event(), "agent-2": threading.Event()}

    def read_receipts(category: str) -> list[dict]:
        gates[category].wait(10)
        return [{"item": item, "amount": amount} for item, amount in RECEIPTS[category]]

    def on_finish(record: dict) -> None:
        print(f"  ({record['id']} {record['status']}: {record['answer']})")  # from the child's thread
        finished[record["id"]].set()

    read = Tool("read_receipts", "Read one category's July receipts", {
        "type": "object", "properties": {"category": {"type": "string"}}, "required": ["category"]}, read_receipts)
    readers = Agent(model="offline", client=ScriptedClient(reader), compact_at=None, tools=[read],
                    system_prompt="Total the receipts of the category you are given.")
    subagents = Subagents([Subagent("reader", "reads and totals one category of receipts", readers)],
                          on_finish=on_finish)
    agent = Agent(model="offline", client=ScriptedClient(assistant), tools=subagents.tools(),
                  inbox=subagents.finished, compact_at=None)
    session = JSONSession()
    try:
        print("you:", PROMPTS[0])
        show(agent.run(PROMPTS[0], session=session))
        print("  (the assistant is idle; " + ", ".join(f"{c['id']} {c['status']}" for c in subagents.statuses()) + ")")
        gates["meals"].set()  # the meals reader finishes while no run is going on
        finished["agent-2"].wait(10)
        print("you:", PROMPTS[1])
        show(agent.run(PROMPTS[1], session=session))
        gates["travel"].set()  # the travel read returns; the correction joins the reader's next request
        finished["agent-1"].wait(10)
        print("you:", PROMPTS[2])
        show(agent.run(PROMPTS[2], session=session))
    finally:
        subagents.close()
    travel = next(record for record in subagents.delivered if record["id"] == "agent-1")
    print("travel reader's history:", ", ".join(m["role"] for m in travel["messages"]))
    history = session.get_items()
    waits = sum(call["function"]["name"] == "wait_agent" for m in history for call in m.get("tool_calls") or ())
    print(f"assistant requests: {sum(m['role'] == 'assistant' for m in history)}, wait_agent calls: {waits}")


if __name__ == "__main__":
    main()
