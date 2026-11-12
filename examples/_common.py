"""Printing helpers shared by the examples."""

import json
import sys

# Dim the thinking so it stands apart from the answer; skip colour when output goes to a file or pipe.
DIM, RESET = ("\033[2m", "\033[0m") if sys.stdout.isatty() else ("", "")


def print_summary(r: dict) -> None:
    """The fields worth looking at after a call, with token usage boiled down."""
    usage = r["usage"] or {}
    reasoning_tokens = (usage.get("completion_tokens_details") or {}).get("reasoning_tokens")
    tokens = f"{usage.get('prompt_tokens', '?')} in, {usage.get('completion_tokens', '?')} out"
    if reasoning_tokens:
        tokens += f" ({reasoning_tokens} reasoning)"
    cost = usage.get("cost")

    print("model:         ", r["model"])
    print("finish_reason: ", r["finish_reason"])
    print("tokens:        ", tokens)
    print("cost:          ", "?" if cost is None else f"${cost:.7f}")


def print_agent_result(result, subagents: list[dict] = ()) -> None:
    """Show feedback messages, then summarize usage across the whole task and the `subagents` it reported."""
    print("---- conversation ----")
    for message in result.messages:
        if message["role"] in ("assistant", "tool"):
            print(json.dumps(message, ensure_ascii=False))
    print("---- final answer ----")
    if result.reasoning:
        print("reasoning:     ", DIM + result.reasoning + RESET)
    print("content:       ", result.content)
    print("model turns:   ", result.turns)
    # Model turns, every summary request, then the requests of the subagents reported during the run.
    children = [usage for child in subagents for usage in
                (*child["usage"], *child.get("compaction_usage", child.get("compactions", [])))]
    requests = [*result.usage, *result.compaction_usage, *children]
    totals = {}
    for field in ("prompt_tokens", "completion_tokens", "cost"):
        values = [(usage or {}).get(field) for usage in requests]
        if values and all(type(value) in (int, float) for value in values):
            totals[field] = sum(values)
    reasoning = [((usage or {}).get("completion_tokens_details") or {}).get("reasoning_tokens")
                 for usage in requests]
    if reasoning and all(type(value) in (int, float) for value in reasoning):
        totals["completion_tokens_details"] = {"reasoning_tokens": sum(reasoning)}
    print("---- task summary ----")
    print_summary({"model": result.model, "finish_reason": "stop", "usage": totals})
