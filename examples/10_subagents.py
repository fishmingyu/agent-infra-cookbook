"""Phase 5, offline: start two subagents in the background, wait for one and hear from the other.

Scripted replies stand in for the models. The parent starts two word counters at
once and waits for the first; the second stops earlier, so its result arrives as
a notice before the parent's next request.
"""

from agent import Agent, ScriptedClient
from agent.ext.subagents import Subagent, Subagents
from examples._common import print_agent_result
from examples._offline import subagent_chats

parent_chat, child_chat, offline_hook = subagent_chats()


def on_finish(record: dict) -> None:
    print(f"({record['id']} {record['status']}: {record['answer']})")  # from the child's thread
    offline_hook(record)


counter = Agent(model="offline", client=ScriptedClient(child_chat), compact_at=None,
                system_prompt="Count the words of the text you are given.")
subagents = Subagents([Subagent("counter", "counts the words of one text", counter)], on_finish=on_finish)
# The parent gets the subagent tools, and hears from finished children through its inbox.
agent = Agent(model="offline", client=ScriptedClient(parent_chat), tools=subagents.tools(),
              inbox=subagents.finished, compact_at=None)
try:
    result = agent.run("How many words do texts A and B have together?")
finally:
    subagents.close()
for message in result.messages:
    if message["role"] == "notice":
        print("notice:", message["content"])
for record in subagents.delivered:
    print(f"{record['id']}: {record['task']!r} -> {record['answer']!r}, {len(record['usage'])} request(s)")
print_agent_result(result, subagents.delivered)
