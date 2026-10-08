"""Printing helpers shared by the examples."""


def print_summary(r: dict) -> None:
    """The fields worth looking at after a call, with token usage boiled down."""
    usage = r["usage"] or {}
    tokens = f"{usage.get('prompt_tokens', '?')} in, {usage.get('completion_tokens', '?')} out"
    cost = usage.get("cost")

    print("finish_reason: ", r["finish_reason"])
    print("tokens:        ", tokens)
    print("cost:          ", "?" if cost is None else f"${cost:.7f}")
