"""Offline: stream a run's events and count the entries its session stores after each, then compact it: the
session keeps all 7 and adds the summary, 8 in all, and the model's view is one message, the summary.
"""

import json
from contextlib import closing

from agent import Agent, JSONSession, ScriptedClient
from agent.context.compaction import model_view
from examples._offline import arithmetic_stream


def main():
    # A small window, so this short conversation is larger than the kept budget (a quarter of it).
    agent = Agent.from_files(compact_at=None, context_window=800)
    session = JSONSession()
    events = agent.run_stream(
        "Compute (2 + 3) + (4 + 5).", session=session, client=ScriptedClient(arithmetic_stream()),
    )
    with closing(events):
        for event in events:
            print(f"{event['type']}: stored={len(session.get_items())}")
            if event["type"] == "done":
                result = event["result"]
    print(f"answer: {result.content}")

    # A scripted summary keeps this example offline and uses the actual answer.
    def summarize(**kwargs):
        return json.dumps({"choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": f"Arithmetic completed: {result.content}"},
            "finish_reason": "stop",
        }]})

    print(f"compacted: {agent.compact(session, client=ScriptedClient(summarize))}")
    print(f"stored entries after compaction: {len(session.get_items())}")
    print(f"model context messages after compaction: {len(model_view(session.get_items()))}")


if __name__ == "__main__":
    main()
