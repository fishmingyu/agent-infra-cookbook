"""Phase 5, offline: two subagents read one license each; the parent waits for one and hears from the other.

You ask the parent to compare the licenses of httpx and requests. It starts a reader for each in one batch and
waits for the requests reader. The httpx reader stops first, while nothing waits for it, so its answer reaches the
parent as a notice before the parent's next request. Each read stays in its reader's own Session: the parent's
history holds the two answers and none of the license text. Last, with max_running=1, a second reader is refused
while the first runs. Scripted replies stand in for the models; the example releases each read in turn, so the
output is the same on every run.
"""

import json
import threading

from agent import Agent, ScriptedClient, Tool
from agent.ext.agents.subagents import NOTIFICATION, Subagent, Subagents

# The opening of each project's license file.
LICENSES = {
    "httpx": "Copyright © 2019, Encode OSS Ltd. All rights reserved. Redistribution and use in source and binary "
             "forms, with or without modification, are permitted provided that the following conditions are met: ...",
    "requests": "Apache License, Version 2.0, January 2004. TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND "
                "DISTRIBUTION ...",
}
TASKS = [f"Read the {package} license and return its name." for package in LICENSES]


def reply(content=None, calls=()) -> str:
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"{name}-{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"model": "offline", "choices": [{"message": message,
                       "finish_reason": "tool_calls" if calls else "stop"}]})


def reader(messages, **kwargs):
    """A reader: read its package's license, then name it."""
    package = next(name for name in LICENSES if name in messages[1]["content"])
    results = [message for message in messages if message["role"] == "tool"]
    if not results:
        return reply(calls=[("read_license", {"package": package})])
    name = "Apache-2.0" if "Apache License, Version 2.0" in results[-1]["content"] else "BSD-3-Clause"
    return reply(f"{package}: {name}")


def main():
    gates = {package: threading.Event() for package in LICENSES}  # each read waits until the example releases it

    def read_license(package: str) -> str:
        gates[package].wait(10)
        return LICENSES[package]

    def on_finish(record: dict) -> None:
        print(f"  ({record['id']} {record['status']}: {record['answer']})")  # from the child's thread
        gates["requests"].set()  # the httpx reader has stopped: let the requests read return

    def parent(messages, **kwargs):
        """The parent: start both readers, wait for the requests reader, then compare the two answers it holds."""
        called = [call["function"]["name"] for m in messages for call in m.get("tool_calls") or ()]
        if "spawn_agent" not in called:
            return reply(calls=[("spawn_agent", {"agent": "reader", "task": task}) for task in TASKS])
        if "wait_agent" not in called:
            gates["httpx"].set()  # the httpx read returns while the parent waits for the other
            return reply(calls=[("wait_agent", {"id": "agent-2", "timeout": 10})])
        reports = [json.loads(m["content"]) for m in messages if m["role"] == "tool"]
        reports += [json.loads(m["content"].removeprefix(NOTIFICATION)) for m in messages
                    if m["role"] == "user" and m["content"].startswith(NOTIFICATION)]
        return reply(". ".join(sorted(report["answer"] for report in reports if "answer" in report)) + ".")

    read = Tool("read_license", "Read a Python package's license file", {
        "type": "object", "properties": {"package": {"type": "string"}}, "required": ["package"]}, read_license)
    readers = Agent(model="offline", client=ScriptedClient(reader), compact_at=None, tools=[read],
                    system_prompt="Read the license you are asked about and name it.")
    kinds = [Subagent("reader", "reads one package's license and names it", readers)]
    subagents = Subagents(kinds, max_running=2, on_finish=on_finish)
    agent = Agent(model="offline", client=ScriptedClient(parent), tools=subagents.tools(),
                  inbox=subagents.finished, compact_at=None)
    print("you: Compare the licenses of httpx and requests.")
    try:
        result = agent.run("Compare the licenses of httpx and requests.")
    finally:
        subagents.close()
    for message in result.messages:
        for call in message.get("tool_calls") or ():
            print(f"  {call['function']['name']}({call['function']['arguments']})")
        if message["role"] == "notice":
            print("  notice before the next request:", message["content"])
    print("assistant:", result.content)
    for record in sorted(subagents.delivered, key=lambda record: record["id"]):
        roles = ", ".join(m["role"] for m in record["messages"])
        print(f"{record['id']}: {record['task']!r} -> {record['answer']!r}; its history: {roles}")
    print("parent's history:", ", ".join(m["role"] for m in result.messages))
    print("license text in the parent's history:",
          any(text[:40] in (m.get("content") or "") for text in LICENSES.values() for m in result.messages))

    # One reader at a time: a second spawn is refused, as a tool error the model would read, while the first runs.
    gates["httpx"].clear()
    one = Subagents(kinds, max_running=1)
    try:
        print("with max_running=1:", one.spawn("reader", TASKS[0]))
        try:
            one.spawn("reader", TASKS[1])
        except ValueError as error:
            print("  the second spawn is refused:", error)
        gates["httpx"].set()
        print("  once agent-1 stops:", one.wait("agent-1", timeout=10)["answer"])
    finally:
        one.close()


if __name__ == "__main__":
    main()
