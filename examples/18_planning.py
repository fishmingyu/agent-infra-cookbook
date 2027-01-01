"""Phase 10, offline: a stale source keeps the comparison blocked until it is refreshed and verified.

The plan reads expense sources A and B for July to September, then compares their totals. Its verifier accepts a
read only when the export runs through September 30, and a comparison only when the totals agree. A's first export
stops on August 31, so its step fails, and the model's attempt at the comparison is refused. B's read passes.
Revising A resets A and the comparison, and B's verified read stands. The refreshed export passes, and the
comparison runs on two verified reads. Scripted replies stand in for the model; the reads, the checks and the
refusal go through the real plan.
"""
import json
from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.planning import Plan, Step
from examples._offline import sequence_chat

QUARTER_END = "2026-09-30"
# What each export holds: the last day it covers and its total. A's first export was taken before September closed.
EXPORTS = {("A", False): ("2026-08-31", 12100), ("A", True): ("2026-09-30", 18240), ("B", False): ("2026-09-30", 18240)}


def fetch(source: str, refresh: bool = False) -> dict:
    through, total = EXPORTS[(source, refresh)]
    return {"source": source, "through": through, "total": total}


def compare(ids: list) -> dict:
    totals = [json.loads(plan.states[id]["result"]["content"])["total"] for id in ids]
    return {"totals": totals, "agree": len(set(totals)) == 1}


def is_fresh(step: Step, message: dict) -> bool:
    """A read must cover the quarter to its last day; a comparison must find the totals equal."""
    result = json.loads(message["content"])
    return result["agree"] if step.tool == "compare" else result["through"] == QUARTER_END


tools = [Tool("fetch", "Read one source's expense export", {
             "type": "object", "properties": {"source": {"type": "string"}, "refresh": {"type": "boolean"}}}, fetch),
         Tool("compare", "Compare the totals of verified reads", {
             "type": "object", "properties": {"ids": {"type": "array", "items": {"type": "string"}}}}, compare)]
plan = Plan([Step("a", "fetch", {"source": "A"}), Step("b", "fetch", {"source": "B"}),
             Step("compare", "compare", {"ids": ["a", "b"]}, ("a", "b"))], tools, verify=is_fresh)
script = sequence_chat([[("run_step", {"id": "a"})], [("run_step", {"id": "b"})], [("run_step", {"id": "compare"})],
                        [("revise_step", {"id": "a", "arguments": {"source": "A", "refresh": True}})],
                        [("run_step", {"id": "a"})], [("run_step", {"id": "compare"})],
                        "A and B agree: July to September spend was $18,240."])
result = Agent(model="offline", tools=plan.tools(), client=ScriptedClient(script), compact_at=None).run(
    "Compare July to September spend in sources A and B.")
results = {m["tool_call_id"]: json.loads(m["content"]) for m in result.messages if m["role"] == "tool"}
for call in (call for m in result.messages for call in m.get("tool_calls") or ()):
    name, arguments, got = call["function"]["name"], json.loads(call["function"]["arguments"]), results[call["id"]]
    if "error" in got:
        shown = f"refused: {got['error']['message']}"
    elif name == "revise_step":
        shown = f"invalidated {', '.join(got['invalidated'])}"
    else:
        found = json.loads(got["result"]["content"])
        shown = got["status"] + (f", through {found['through']}, total {found['total']:,}" if "through" in found
                                 else f", totals {' and '.join(f'{t:,}' for t in found['totals'])}")
    print(f"{name} {arguments['id']}: {shown}")
print("verification history:", ", ".join(f"{row['id']} {row['status']}" for row in plan.history))
print("revisions:", plan.revisions)
print("answer:", result.content)
