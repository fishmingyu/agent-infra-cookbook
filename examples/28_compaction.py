"""Phase 4, offline: keep working while a summary reuses a frozen request prefix.

Events make the overlap reproducible. These authored responses demonstrate the
runtime contract; they do not measure a provider's cache hits or latency.
"""

import threading

from agent import Agent, JSONSession, ScriptedClient
from examples._offline import compaction_chat

started, release, requests = threading.Event(), threading.Event(), []
client = ScriptedClient(compaction_chat(started, release, requests))
runtime = Agent(model="offline", client=client, context_window=1000, compact_at=0.5,
                compact_while_running=True, summarize_with_prefix=True)
session = JSONSession()
try:
    first = runtime.run("first " * 100, session=session)
    if not started.wait(5):
        raise RuntimeError("offline summary did not start")
    second = runtime.run("second question", session=session)
    print("second answer while summary pending:", second.content)
finally:
    release.set()
print("stored while idle:", runtime.apply_pending_compaction(session, wait=True))
prefix = next(request for request in requests if "max_tokens" in request)
print("summary kept first request prefix:", prefix["messages"][:1] == requests[0]["messages"])
marker = next(item for item in session.get_items() if item["role"] == "compaction")
print("later messages kept whole:", marker["added"])
print("cache hits: not measured; idle application does not report summary usage on a run.")
