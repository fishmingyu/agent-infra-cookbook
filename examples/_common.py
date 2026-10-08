"""Printing helpers shared by the examples."""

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
