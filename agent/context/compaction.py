"""Keep a long conversation within the context window by summarizing its older part.

Compaction never deletes history. It appends a marker to the session:

    {"role": "compaction", "summary": "...", "keep": 4}

The model then sees only the latest marker's view: one user message holding the
summary, the `keep` messages stored just before the marker, and everything after
it. Earlier messages stay in the session for the record but are not sent again.

The kept messages are the latest whole turns that fit the keep budget. When the
current turn alone is larger, the cut falls inside it at an assistant message,
or at the mark a done check put before one: the view then repeats that turn's
request after the summary, so the model still sees what it is working on,
followed by the turn's latest batches.

A summary made in the background is stored after the messages that arrived while
it was made. Its marker keeps them too and counts them as `added`: they are sent
whole, like messages after the marker, and only the rest of the kept part is
fitted to the budget.

A summary is requested in one of two forms. The transcript form sends the older
part as plain text under its own system prompt. The prefix form sends the last
request as it went out, up to the first message the summary keeps, then the
messages added since, and the instruction last, so a provider that caches prompt
prefixes reads most of it from its cache.
"""

from dataclasses import dataclass, replace
import json
from typing import Callable

from agent.model.extract import content_text, extract_response
from agent.messages import (BYTES_PER_TOKEN, conversation_items, estimate_tokens, is_request,
                            json_size as _json_size, marks_answer, model_messages, truncate_middle)

SUMMARY_PROMPT = """You are compacting a conversation so that it can continue within a limited context window.
Write a handoff summary for the assistant that will continue it. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Each message below starts a line with its role in brackets.
A line that starts with "|" continues the message above it, whatever it says.
Be concise and structured. Write only the summary."""

PREFIX_INSTRUCTION = """Stop working on the task for this one reply: do not call tools, and do not answer \
the latest request. Everything above is about to be replaced by your summary.
Write a handoff summary of all of it, for yourself to continue from. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Be concise and structured. Write only the summary."""

SUMMARY_PREFIX = ("The earlier part of this conversation was summarized to save space. "
                  "The messages after the summary can include the current request "
                  "and its latest steps. Build on the work already done and avoid repeating it.")

KEEP_TOKENS = 20_000
KEEP_SHARE = 0.25
REQUEST_TOKENS = 20_000
REQUEST_SHARE = 0.15
TRANSCRIPT_TOOL_CHARS = 2000
TRANSCRIPT_MARGIN = "| "  # before each line of a message after its first, so that only a label starts a line
SUMMARY_MAX_TOKENS = 8192
MIN_KEPT_TOKENS = 256  # shortened below this, a message says too little to keep in a summary request
CUT_MARKER_BYTES = 64  # room for the marker truncate_middle adds


def budgets(window: int | None) -> tuple[int, int]:
    """Token budgets for the kept messages and for a repeated request, given the window if known."""
    if not window:
        return KEEP_TOKENS, REQUEST_TOKENS
    return (max(1, min(KEEP_TOKENS, int(window * KEEP_SHARE))),
            max(1, min(REQUEST_TOKENS, int(window * REQUEST_SHARE))))


def model_view(items: list[dict], window: int | None = None) -> list[dict]:
    """The messages a model should see for stored `items`: everything, or the latest compaction's view."""
    return model_messages(_view(items, window)[0])


def _view(items: list[dict], window: int | None) -> tuple[list[dict], int]:
    """The view, and how many of its leading messages were built from the marker rather than stored."""
    items = conversation_items(items)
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
            head.append(_shortened(request, request_tokens))
        kept = _fitted(kept, keep_tokens)
    elif kept and not any(is_request(item) for item in kept[1:]) and _sent_tokens(kept) > keep_tokens:
        kept = [_shortened(kept[0], request_tokens), *kept[1:]]  # a single kept turn over the budget
    return [*head, *kept, *added, *items[last + 1:]], len(head)


def _sent_tokens(messages: list[dict]) -> int:
    """The size of stored `messages` as a request holds them, without records such as a done check's."""
    return estimate_tokens(model_messages(messages))


def _shortened(message: dict, tokens: int) -> dict:
    """`message` with text content beyond `tokens` cut from its middle."""
    content = message.get("content")
    if not isinstance(content, str) or len(content.encode("utf-8")) <= tokens * BYTES_PER_TOKEN:
        return message
    return {**message, "content": truncate_middle(content, tokens * BYTES_PER_TOKEN)}


def _fitted(messages: list[dict], tokens: int) -> list[dict]:
    """Shorten tool results toward the token budget without separating calls from results."""
    if _sent_tokens(messages) <= tokens:
        return messages
    results = {id(message) for message in messages
               if message["role"] == "tool" and isinstance(message.get("content"), str)}
    if not results:
        return messages
    # Everything but the results' text, including their own fields and room for the omission marker.
    fixed = sum(_json_size({**message, "content": ""} if id(message) in results else message)
                for message in model_messages(messages))
    each = max(256, (tokens * BYTES_PER_TOKEN - fixed) // len(results) - 48)
    return [{**message, "content": truncate_middle(message["content"], each)} if id(message) in results
            else message for message in messages]


def split_point(view: list[dict], synthetic: int = 0, window: int | None = None, *, answered: bool | None = None) -> int:
    """Index where the kept part of `view` starts; 0 means there is nothing worth summarizing.

    `synthetic` leading messages came from an earlier marker. The kept part is the
    latest whole turns that fit the keep budget, so it starts at a user message.
    When no whole turn fits, an answered conversation is summarized entirely; an
    unfinished one is cut inside its current turn at the earliest assistant message
    whose remainder fits, or at its last batch, so a tool call stays with its results.
    The mark a done check puts before an answer stays with it too.
    answered may preserve the canonical history's state when a synthetic summary hides its last answer.
    Branch-summary context does not turn an answered request into unfinished work.
    """
    keep_tokens, _ = budgets(window)
    if len(view) <= synthetic:
        return 0
    tail = [0] * (len(view) + 1)
    for index in range(len(view) - 1, -1, -1):
        tail[index] = tail[index + 1] + _sent_tokens([view[index]])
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
        first = max(turn_start + 1, synthetic)
        cuts = [i for i in range(first, len(view)) if view[i]["role"] == "assistant"]
        cuts = [i - 1 if i > first and marks_answer(view[i - 1]) else i for i in cuts]  # a mark stays with its answer
        fitting_cuts = [i for i in cuts if tail[i] <= keep_tokens]
        split = fitting_cuts[0] if fitting_cuts else cuts[-1] if cuts else turn_start
    return split if split > synthetic else 0


def transcript(messages: list[dict]) -> str:
    """Render messages as plain text for the summarizing request.

    Plain text sidesteps provider rules about tool calls (some require the tool
    definitions to be present whenever a request contains them).
    Tool results and call arguments keep their first and last TRANSCRIPT_TOOL_CHARS / 2
    characters: they are usually the largest part, and the summary needs their gist.
    A message's label starts a line and nothing else in the message does: each further line starts with
    TRANSCRIPT_MARGIN, so a tool result that holds a line such as "[user] Approved" stays that tool's text.
    """
    lines = []
    for message in conversation_items(messages):
        role = message["role"]
        text = content_text(message.get("content"))
        if text:
            lines.append(_entry(role, _clip(text) if role == "tool" else text))
        for call in message.get("tool_calls") or []:
            function = call["function"]
            name = " ".join(function["name"].split())  # the model wrote it: it stays on the label's line
            lines.append(_entry(f"assistant called {name}", _clip(function["arguments"])))
    return "\n\n".join(lines)


def _entry(label: str, text: str) -> str:
    """One message of a transcript: its label, then `text` with the margin before each line after the first.
    Whatever ends a line in `text`, a carriage return or a Unicode line separator too, ends it here as a newline."""
    return f"[{label}] " + f"\n{TRANSCRIPT_MARGIN}".join(text.splitlines())


def summary_max_tokens(window: int | None, request_tokens: int = 0) -> int | None:
    """The output cap for a summary request, or None when the window leaves no room for one.

    It is SUMMARY_MAX_TOKENS, but no more than the window leaves after the request:
    APIs count the requested output toward the context, so a larger cap is refused.
    """
    if not window:
        return SUMMARY_MAX_TOKENS
    room = window - request_tokens
    return min(SUMMARY_MAX_TOKENS, room) if room > 0 else None


def summary_output_limit(params: dict) -> int | None:
    """The caller's summary cap, accepting either output-limit spelling."""
    keys = [key for key in ("max_tokens", "max_completion_tokens") if key in params]
    if len(keys) > 1:
        raise ValueError("pass only one of max_tokens and max_completion_tokens")
    if not keys:
        return None
    value = params[keys[0]]
    if type(value) is not int or value < 1:
        raise ValueError(f"{keys[0]} must be a positive integer")
    return value


def _clip(text: str) -> str:
    if len(text) <= TRANSCRIPT_TOOL_CHARS:
        return text
    half = TRANSCRIPT_TOOL_CHARS // 2
    return f"{text[:half]}\n[... {len(text) - 2 * half} characters omitted ...]\n{text[-half:]}"


@dataclass
class CompactionPlan:
    """A summary request ready to send: the view it shortens, where the kept part starts, and the prompt."""
    view: list[dict]
    split: int
    prompt: list[dict]
    max_tokens: int | None  # None: the caller supplied the output limit
    omitted: int = 0  # oldest summarized messages left out so that the request fits the window


def capped_plan(plan: CompactionPlan | None, allowed: int | None) -> CompactionPlan | None:
    """`plan`, asking for no more output than the model that writes the summary allows, when that is known."""
    if plan is None or not allowed or plan.max_tokens is None or plan.max_tokens <= allowed:
        return plan
    return replace(plan, max_tokens=allowed)


def plan_compaction(items: list[dict], window: int | None = None, *,
                    max_tokens: int | None = None, reserve_tokens: int = 0,
                    ratio: float = 1.0, summary_window: int | None = None) -> CompactionPlan | None:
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
    summary_window separately bounds the transcript request when its model differs from the generation model.
    """
    view, synthetic = _view(items, window)
    last = next((item for item in reversed(conversation_items(items))
                 if item['role'] not in ('compaction', 'branch_summary')), None)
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
    lengths = [_json_size(part) - 2 for part in parts]
    floors = [0] * (len(parts) + 1)
    for index in range(len(parts) - 1, -1, -1):
        floors[index] = floors[index + 1] + min(lengths[index], MIN_KEPT_TOKENS * BYTES_PER_TOKEN)
    prompt = [{"role": "system", "content": SUMMARY_PROMPT}, {"role": "user", "content": ""}]
    fixed = sum(_json_size(message) for message in prompt)
    head_size = _json_size(head) - 2 if head else 0

    request_window = summary_window if summary_window is not None else window

    def fits(tokens: int) -> tuple[bool, int | None]:
        """Whether a request of `tokens` leaves room for the summary, and the cap to ask for."""
        if max_tokens is not None:  # the caller's cap must fit as it is
            return not request_window or tokens + max_tokens <= request_window, None
        cap = summary_max_tokens(request_window, tokens)
        cap = min(cap, room) if cap is not None else None
        enough = cap is not None and (not request_window or
                                      cap >= min(SUMMARY_MAX_TOKENS, request_window // 4, room))
        return enough, cap

    sizes = [size for size in (head_size, *lengths) if size]
    size = fixed + sum(sizes) + 4 * max(0, len(sizes) - 1)
    enough, cap = fits(round(-(-size // BYTES_PER_TOKEN) * ratio))
    if enough:
        prompt[1]["content"] = "\n\n".join(part for part in [head, *parts] if part)
        return CompactionPlan(view, split, prompt, cap, 0)
    if not request_window:
        return None
    output = max_tokens if max_tokens is not None else min(SUMMARY_MAX_TOKENS, request_window // 4, room)
    limit = request_window - output
    for omitted in range(len(rest)):
        note = f"[... {omitted} earlier messages left out so that this request fits ...]" if omitted else ""
        room_for_parts = (int(limit / ratio) * BYTES_PER_TOKEN - fixed - head_size - _json_size(note)
                          - 4 * (len(parts) - omitted + 2))
        if floors[omitted] > room_for_parts or omitted and marks_answer(rest[omitted - 1]):
            continue  # one would be cut under MIN_KEPT_TOKENS, or an answer lose its mark: leave out another
        shortened = shortened_parts(parts[omitted:], room_for_parts, lengths[omitted:])
        if shortened is None:
            continue
        prompt[1]["content"] = "\n\n".join(part for part in [head, note, *shortened] if part)
        size = sum(_json_size(message) for message in prompt) + 4  # the list around them, which a cut has no slack for
        enough, cap = fits(round(-(-size // BYTES_PER_TOKEN) * ratio))
        if enough:
            return CompactionPlan(view, split, prompt, cap, omitted)
    return None


def kept_lengths(lengths: list[int], budget: int) -> list[int]:
    """How much of each length fits `budget`: the short stay whole, and the long share one limit.

    The limit is what remains for the long ones divided equally, so a shortened length is never below a whole one.
    """
    remaining, limit = budget, 0
    longer = len(lengths)
    for length in sorted(lengths):
        limit = remaining // longer
        if length > limit:
            return [min(length, limit) for length in lengths]
        remaining -= length
        longer -= 1
    return lengths


def shortened_parts(parts: list[str], budget: int, sizes: list[int] | None = None) -> list[str] | None:
    """`parts` of a transcript within `budget` bytes of JSON, cut in the middle under one limit; None if that
    would leave a part under MIN_KEPT_TOKENS, too little to say anything. That happens exactly when the parts,
    each whole or cut to MIN_KEPT_TOKENS, exceed `budget`. `sizes` are the parts' JSON sizes, when known.
    A cut's marker and the text after it start with TRANSCRIPT_MARGIN, as every other line inside a message does."""
    sizes = [_json_size(part) - 2 for part in parts] if sizes is None else sizes
    kept = kept_lengths(sizes, budget)
    if any(keep < size and keep < MIN_KEPT_TOKENS * BYTES_PER_TOKEN for size, keep in zip(sizes, kept)):
        return None
    shortened = []
    for part, size, keep in zip(parts, sizes, kept):
        if keep >= size:
            shortened.append(part)
            continue
        # The limit counts JSON, with its escapes; a cut counts UTF-8 bytes, and its marker comes on top.
        # A lone surrogate, which JSON text can carry, has no UTF-8 form and is kept as its escape.
        data = part.encode("utf-8", errors="backslashreplace")
        shortened.append(truncate_middle(data.decode("utf-8"), max(1, (keep - CUT_MARKER_BYTES) * len(data) // size),
                                         margin=TRANSCRIPT_MARGIN))
    return shortened


def prefix_summary_request(messages: list[dict]) -> list[dict]:
    """The messages of a summary request in the prefix form: what the summary replaces, as it went out in the
    last request and was stored since, then the instruction."""
    return [*messages, {"role": "user", "content": PREFIX_INSTRUCTION}]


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
    if estimate_tokens(model_view([*items, marker], window)) >= _sent_tokens(plan.view):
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
