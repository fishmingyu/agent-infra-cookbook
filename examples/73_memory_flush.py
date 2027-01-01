"""Phase 6, offline: save a fact before compaction replaces the turns that hold it.

Memory holds the fact examples/14_memory.py saved. Early in a longer conversation the user says the July receipts
are in euros, then sends the export in parts, so the conversation grows. The flush reminder ends the first request
that reaches 60% of the window with a reminder, and the model saves the fact. A later request would pass 80%, so
older turns become a summary first; the summary leaves out the currency, but the saved fact is listed from then on,
and in the next conversation. Scripted replies stand in for the model and the summary.
"""

import json

from agent import Agent, Hook, JSONSession, ScriptedClient
from agent.context.compaction import SUMMARY_PROMPT
from agent.ext.memory.memory import FLUSH, HEADING, Memory
from agent.messages import estimate_tokens

WINDOW = 2_000
FACT = "The July receipts are in euros."
SUMMARY = "The user is checking the July export in parts."
PARTS = [f"July export, part {part}: " + "; ".join(f"line {line}, taxi, 18.40" for line in range(1, 31))
         for part in range(1, 6)]
listed = []  # the facts last printed: a request prints its list only when it changes


class ShowSize(Hook):
    """Print how much of the window each request takes, before the reminder is added."""

    def before_request(self, request):
        size = estimate_tokens(request.chat_messages()) + estimate_tokens(request.tools.definitions())
        print(f"  request: {size:,} of {request.limits.window:,} tokens ({size / request.limits.window:.0%})")
        return request


def model(messages, **params):
    if messages[0] == {"role": "system", "content": SUMMARY_PROMPT}:
        print("  compaction: older turns become a summary")
        message = {"role": "assistant", "content": SUMMARY}
    else:
        facts = messages[1]["content"].removeprefix(HEADING).strip().splitlines()
        if messages[1]["content"].startswith(HEADING) and facts != listed:
            listed[:] = facts
            print("  listed:", " · ".join(facts))
        last = messages[-1]
        if last == {"role": "user", "content": FLUSH}:
            print("  reminder: older turns will soon be replaced by a summary")
            message = {"role": "assistant", "content": None, "tool_calls": [{"id": "save", "type": "function",
                       "function": {"name": "remember", "arguments": json.dumps({"text": FACT})}}]}
        elif last["role"] == "tool":
            print(f"  saved: {json.loads(last['content'])['text']!r}")
            message = {"role": "assistant", "content": "Saved. Part checked."}
        elif last["content"].startswith("July export"):
            message = {"role": "assistant", "content": "Part checked."}
        elif last["content"].endswith("?"):
            message = {"role": "assistant", "content": "I will add it up in euros."}
        else:
            message = {"role": "assistant", "content": "Noted."}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def agent(memory: Memory) -> Agent:
    return Agent(model="offline", client=ScriptedClient(model), tools=memory.tools(),
                 hooks=[memory.hook(), ShowSize(), memory.flush_reminder(0.6)],
                 system_prompt="You are a helpful assistant.", context_window=WINDOW, compact_at=0.8)


memory, session = Memory(), JSONSession()
memory.remember("The user prefers answers in one sentence.")  # as examples/14_memory.py's first conversation left it
for prompt in ["The July receipts are all in euros.", *PARTS]:
    print("you:", prompt.split(":")[0] + ", 30 lines" if prompt in PARTS else prompt)
    print("  answer:", agent(memory).run(prompt, session=session).content)
print("stored:", ", ".join(item["role"] for item in session.get_items()))
print("next conversation")
listed.clear()
print("you: What is the July total?")
print("  answer:", agent(memory).run("What is the July total?", session=JSONSession()).content)
