"""Lesson 08 · compaction-summary: you write split_point, transcript, plan_compaction, marker_from_summary
and compaction_marker: which older part is summarized, and the marker that replaces it in the view.

Budgets and shortening are provided in compaction_base.py; the view is lesson 07's view.py.
"""

from typing import Callable

from agent.model.extract import content_text, extract_response
from agent.messages import is_request
from agent.context.compaction_base import (BYTES_PER_TOKEN, CompactionPlan, MIN_KEPT_TOKENS, SUMMARY_MAX_TOKENS,
                                           SUMMARY_PROMPT, budgets, clip_text, estimate_tokens, json_size,
                                           shortened_parts, summary_max_tokens, summary_output_limit)
from agent.context.view import marker_view, model_view


def split_point(view: list[dict], synthetic: int = 0, window: int | None = None, *, answered: bool | None = None) -> int:
    """Index where the kept part of `view` starts; 0 means there is nothing worth summarizing.

    `synthetic` leading messages came from an earlier marker. The kept part is the
    latest whole turns that fit the keep budget, so it starts at a user message.
    When no whole turn fits, an answered conversation is summarized entirely; an
    unfinished one is cut inside its current turn at the earliest assistant message
    whose remainder fits, or at its last batch, so a tool call stays with its results.
    answered may preserve the canonical history's state when a synthetic summary hides its last answer.
    Branch-summary context does not turn an answered request into unfinished work.
    """
    keep_tokens, _ = budgets(window)
    if len(view) <= synthetic:
        return 0
    tail = [0] * (len(view) + 1)
    for index in range(len(view) - 1, -1, -1):
        tail[index] = tail[index + 1] + estimate_tokens([view[index]])
    users = [i for i in range(synthetic, len(view)) if is_request(view[i])]
    fitting = [i for i in users if tail[i] <= keep_tokens]
    if answered is None:
        last = next((item for item in reversed(view) if item['role'] != 'branch_summary'), None)
        answered = last is not None and last['role'] == 'assistant' and not last.get('tool_calls')
    if fitting:
        split = fitting[0]
    elif answered:
        split = len(view)
    else:
        turn_start = users[-1] if users else synthetic - 1
        cuts = [i for i in range(max(turn_start + 1, synthetic), len(view)) if view[i]["role"] == "assistant"]
        fitting_cuts = [i for i in cuts if tail[i] <= keep_tokens]
        split = fitting_cuts[0] if fitting_cuts else cuts[-1] if cuts else turn_start
    return split if split > synthetic else 0


def transcript(messages: list[dict]) -> str:
    """Render messages as plain text for the summarizing request.

    Plain text sidesteps provider rules about tool calls (some require the tool
    definitions to be present whenever a request contains them).
    Tool results and call arguments keep their first and last TRANSCRIPT_TOOL_CHARS / 2
    characters: they are usually the largest part, and the summary needs their gist.
    """
    lines = []
    for message in messages:
        role = message["role"]
        text = content_text(message.get("content"))
        if text:
            lines.append(f"[{role}] {clip_text(text) if role == 'tool' else text}")
        for call in message.get("tool_calls") or []:
            function = call["function"]
            lines.append(f"[assistant called {function['name']}] {clip_text(function['arguments'])}")
    return "\n\n".join(lines)


def plan_compaction(items: list[dict], window: int | None = None, *,
                    max_tokens: int | None = None, reserve_tokens: int = 0,
                    ratio: float = 1.0) -> CompactionPlan | None:
    """Plan a summary of the older part of `items`; None when there is nothing to summarize or no room.

    When the window is known and the summary request would not leave room for the
    summary, long messages are cut in the middle to one shared limit; if that would
    leave too little of each, the oldest are left out first. With nothing left to
    summarize there is no plan. An earlier summary and a repeated request stay.
    Stored history is never changed.
    The summary must also leave room for the kept view and `reserve_tokens`
    (the system prompt, tool definitions and the next request's output cap).
    Whether these fit the window is judged with estimates scaled by `ratio`, the
    caller's reported tokens per estimated token; the keep budgets stay in estimates.
    """
    view, synthetic = marker_view(items, window)
    last = next((item for item in reversed(items) if item['role'] not in ('compaction', 'branch_summary')), None)
    answered = last is not None and last['role'] == 'assistant' and not last.get('tool_calls')
    split = split_point(view, synthetic, window, answered=answered)
    if split == 0:
        return None
    room = SUMMARY_MAX_TOKENS
    if window:
        marker = {"role": "compaction", "summary": "", "keep": len(view) - split}
        room = window - reserve_tokens - round(estimate_tokens(model_view([*items, marker], window)) * ratio)
        if room <= 0 or (max_tokens is not None and max_tokens > room):
            return None
    first, rest = view[:min(synthetic, split)], view[min(synthetic, split):split]
    head = transcript(first)
    parts = [transcript([message]) for message in rest]
    # JSON string sizes add, including escaped quotes and newlines, so each part is sized once.
    # floors[i]: what parts[i:] need at least, each whole or cut to MIN_KEPT_TOKENS.
    lengths = [json_size(part) - 2 for part in parts]
    floors = [0] * (len(parts) + 1)
    for index in range(len(parts) - 1, -1, -1):
        floors[index] = floors[index + 1] + min(lengths[index], MIN_KEPT_TOKENS * BYTES_PER_TOKEN)
    prompt = [{"role": "system", "content": SUMMARY_PROMPT}, {"role": "user", "content": ""}]
    fixed = sum(json_size(message) for message in prompt)
    head_size = json_size(head) - 2 if head else 0

    def fits(tokens: int) -> tuple[bool, int | None]:
        """Whether a request of `tokens` leaves room for the summary, and the cap to ask for."""
        if max_tokens is not None:  # the caller's cap must fit as it is
            return not window or tokens + max_tokens <= window, None
        cap = summary_max_tokens(window, tokens)
        cap = min(cap, room) if cap is not None else None
        return cap is not None and (not window or cap >= min(SUMMARY_MAX_TOKENS, window // 4, room)), cap

    sizes = [size for size in (head_size, *lengths) if size]
    size = fixed + sum(sizes) + 4 * max(0, len(sizes) - 1)
    enough, cap = fits(round(-(-size // BYTES_PER_TOKEN) * ratio))
    if enough:
        prompt[1]["content"] = "\n\n".join(part for part in [head, *parts] if part)
        return CompactionPlan(view, split, prompt, cap, 0)
    if not window:
        return None
    limit = window - max_tokens if max_tokens is not None else window - min(SUMMARY_MAX_TOKENS, window // 4, room)
    for omitted in range(len(rest)):
        note = f"[... {omitted} earlier messages left out so that this request fits ...]" if omitted else ""
        room_for_parts = (int(limit / ratio) * BYTES_PER_TOKEN - fixed - head_size - json_size(note)
                          - 4 * (len(parts) - omitted + 2))
        if floors[omitted] > room_for_parts:  # one would be cut under MIN_KEPT_TOKENS: leave out another
            continue
        shortened = shortened_parts(parts[omitted:], room_for_parts, lengths[omitted:])
        if shortened is None:
            continue
        prompt[1]["content"] = "\n\n".join(part for part in [head, note, *shortened] if part)
        size = sum(json_size(message) for message in prompt) + 4  # the list around them, which a cut has no slack for
        enough, cap = fits(round(-(-size // BYTES_PER_TOKEN) * ratio))
        if enough:
            return CompactionPlan(view, split, prompt, cap, omitted)
    return None


def marker_from_summary(items: list[dict], plan: CompactionPlan, raw: str,
                        window: int | None = None) -> tuple[dict | None, dict | None]:
    """The marker for a summary response, or None, and the response's usage.

    Reject unfinished, empty or refused summaries, and summaries that do not shrink the view.
    A refusal written only as ordinary text cannot be told apart from a summary.
    """
    result = extract_response(raw)
    if result["finish_reason"] != "stop" or result["refusal"]:
        return None, result["usage"]
    summary = (result["content"] or "").strip()
    if not summary:
        return None, result["usage"]
    marker = {"role": "compaction", "summary": summary, "keep": len(plan.view) - plan.split}
    if estimate_tokens(model_view([*items, marker], window)) >= estimate_tokens(plan.view):
        return None, result["usage"]
    return marker, result["usage"]


def compaction_marker(items: list[dict], model: str, request: Callable, *, window: int | None = None,
                      plan: CompactionPlan | None = None, **params) -> tuple[dict | None, dict | None]:
    """Summarize the older part of `items`. Returns the marker to store and the summary request's usage.

    The marker is None when there is nothing to summarize, no room for a summary
    request, or compacting would not shrink the view; the usage is None when no
    summary was requested. Without an explicit output limit, the summary's length
    is capped by `summary_max_tokens`.
    """
    if plan is None:
        plan = plan_compaction(items, window, max_tokens=summary_output_limit(params))
    if plan is None:
        return None, None
    if plan.max_tokens is not None:
        params = {**params, "max_tokens": plan.max_tokens}
    raw = request(messages=plan.prompt, model=model, **params)
    return marker_from_summary(items, plan, raw, window)
