"""Lesson 07 · compaction: you write model_view and marker_view: the model sees the latest summary marker,
the messages it keeps, and everything after it. The history itself never shrinks.
"""

from agent.messages import is_request, model_messages
from agent.context.compaction_base import SUMMARY_PREFIX, budgets, estimate_tokens, fit_messages, shorten_message


def model_view(items: list[dict], window: int | None = None) -> list[dict]:
    """The messages a model should see for stored `items`: everything, or the latest compaction's view."""
    return model_messages(marker_view(items, window)[0])


def marker_view(items: list[dict], window: int | None) -> tuple[list[dict], int]:
    """The view, and how many of its leading messages were built from the marker rather than stored."""
    last = max((i for i, item in enumerate(items) if item["role"] == "compaction"), default=None)
    if last is None:
        return items, 0
    keep_tokens, request_tokens = budgets(window)
    marker = items[last]
    before = [item for item in items[:last] if item["role"] != "compaction"]
    start, end = len(before) - marker["keep"], len(before) - marker.get("added", 0)
    kept, added = before[start:end], before[end:]
    head = [{"role": "user", "content": f"{SUMMARY_PREFIX}\n\n{marker['summary']}"}]
    if kept and not is_request(kept[0]):  # the cut fell inside a turn: repeat its request
        request = next((item for item in reversed(before[:start]) if is_request(item)), None)
        if request is not None:  # stored sessions always have one; see session._validate_marker
            head.append(shorten_message(request, request_tokens))
        kept = fit_messages(kept, keep_tokens)
    elif kept and not any(is_request(item) for item in kept[1:]) and estimate_tokens(kept) > keep_tokens:
        kept = [shorten_message(kept[0], request_tokens), *kept[1:]]  # a single kept turn over the budget
    return [*head, *kept, *added, *items[last + 1:]], len(head)
