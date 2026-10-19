"""Phase 5, offline: start two subagents in the background, wait for one and hear from the other.

Scripted replies stand in for the models. The parent starts two word counters at
once and waits for the first; the second stops earlier, so its result arrives as
a notification before the parent's next request.
"""

import json

from agent import Agent
from agent.subagents import NOTIFICATION, Subagent, Subagents
from examples._common import print_agent_result
from examples._offline import subagent_chats

parent_chat, child_chat, offline_hook = subagent_chats()


def on_finish(record: dict) -> None:
    print(f"({record['id']} {record['status']}: {record['answer']})")  # from the child's thread
    offline_hook(record)


counter = Agent(model="offline", system_prompt="Count the words of the text you are given.", compact_at=None)
subagents = Subagents([Subagent("counter", "counts the words of one text", counter)],
                      chat_fn=child_chat, on_finish=on_finish)
agent = Agent(model="offline", subagents=subagents, compact_at=None)
try:
    result = agent.run("How many words do texts A and B have together?", chat_fn=parent_chat)
finally:
    subagents.close()
for message in result.messages:
    if message["role"] == "user" and message["content"].startswith(NOTIFICATION):
        print("notification:", message["content"])
for record in result.subagents:
    print(f"{record['id']}: {record['task']!r} -> {record['answer']!r}, {len(record['usage'])} request(s)")
print_agent_result(result)
