"""Phase 11, offline: answer a question from a handbook by searching it.

The handbook is split at blank lines into passages, and each passage is saved in
a `Knowledge` store under the file and the lines it came from. The model gets one
tool, `search_knowledge`, and answers from the passages it returns, naming their
source. The request carries the two best passages, not the handbook. Scripted
replies stand in for the model.
"""

import json

from agent import Agent, ScriptedClient
from agent.ext.memory.retrieval import Knowledge

HANDBOOK = """# Leave

Full-time staff get 20 days of paid leave a year.
Unused days carry over for three months.

Part-time staff get paid leave in proportion to their hours.

# Expenses

Receipts are due within 30 days of the purchase.
Travel over 500 dollars needs approval before booking.

# Remote work

Staff may work remotely two days a week.
Core hours are 10:00 to 15:00 in the office time zone."""


def passages(text: str):
    """Each paragraph of `text` with the lines it spans; headings are left out."""
    start = 1
    for part in text.split("\n\n"):
        lines = part.count("\n") + 1
        if not part.startswith("#"):
            yield (f"{start}-{start + lines - 1}" if lines > 1 else str(start)), part
        start += lines + 1


def model(messages, tools=(), **params):
    last = messages[-1]
    print(f"  request: {len(messages)} messages, tools {[tool['function']['name'] for tool in tools]}")
    if last["role"] == "tool":  # the passages are back: answer from the best one and name it
        best = json.loads(last["content"])[0]
        message = {"role": "assistant", "content": f"{best['text'].splitlines()[0]} ({best['key']})"}
    else:
        arguments = {"query": last["content"], "limit": 2}
        message = {"role": "assistant", "content": None, "tool_calls": [{"id": "search", "type": "function",
                   "function": {"name": "search_knowledge", "arguments": json.dumps(arguments)}}]}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


with Knowledge(":memory:") as documents:
    for lines, text in passages(HANDBOOK):
        documents.put(f"handbook.md:{lines}", text, "handbook.md")
    print(f"handbook: {len(list(passages(HANDBOOK)))} passages saved")
    search = [tool for tool in documents.tools() if tool.name == "search_knowledge"]  # reading only
    agent = Agent(model="offline", client=ScriptedClient(model), tools=search,
                  system_prompt="Answer from the handbook and name the passage.", compact_at=None)
    question = "How many days of paid leave do staff get?"
    print(f"you: {question}")
    result = agent.run(question)
    for hit in json.loads(next(m["content"] for m in result.messages if m["role"] == "tool")):
        print(f"  found: {hit['key']} · score {hit['score']:.2f} · {hit['text'].splitlines()[0]}")
    print("  answer:", result.content)
