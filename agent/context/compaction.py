"""Keep a long conversation within the context window by summarizing its older part.

Compaction never deletes history. It appends a marker to the session:

    {"role": "compaction", "summary": "...", "keep": 4}

The model then sees only the latest marker's view: one user message holding the
summary, the `keep` messages stored just before the marker, and everything after
it. Earlier messages stay in the session for the record but are not sent again.

The kept messages are the latest whole turns that fit the keep budget. When the
current turn alone is larger, the cut falls inside it at an assistant message:
the view then repeats that turn's request after the summary, so the model still
sees what it is working on, followed by the turn's latest batches.

A summary made in the background is stored after the messages that arrived while
it was made. Its marker keeps them too and counts them as `added`: they are sent
whole, like messages after the marker, and only the rest of the kept part is
fitted to the budget.

A summary is requested in one of two forms. The transcript form sends the older
part as plain text under its own system prompt. The prefix form sends the last
request as it went out, the messages added since, and the instruction last, so a
provider that caches prompt prefixes reads most of it from its cache.
"""

from dataclasses import dataclass
import json
from typing import Callable

from agent.model.extract import content_text, extract_response
from agent.messages import is_request, model_messages, truncate_middle

SUMMARY_PROMPT = """You are compacting a conversation so that it can continue within a limited context window.
Write a handoff summary for the assistant that will continue it. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Be concise and structured. Write only the summary."""

PREFIX_INSTRUCTION = """Stop working on the task for this one reply: do not call tools, and do not answer \
the latest request. The conversation above is about to be shortened. {kept}
Write a handoff summary of what comes before them, for yourself to continue from. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Be concise and structured. Write only the summary."""

SUMMARY_PREFIX = ("The earlier part of this conversation was summarized to save space. "
                  "The messages after the summary can include the current request "
                  "and its latest steps. Build on the work already done and avoid repeating it.")

BYTES_PER_TOKEN = 3  # approximate UTF-8 bytes per token
KEEP_TOKENS = 20_000
KEEP_SHARE = 0.25
REQUEST_TOKENS = 20_000
REQUEST_SHARE = 0.15
TRANSCRIPT_TOOL_CHARS = 2000
SUMMARY_MAX_TOKENS = 8192


def estimate_tokens(messages: list[dict]) -> int:
    """Estimate tokens from the UTF-8 size of the messages' JSON."""
    size = sum(_json_size(message) for message in messages)
    return -(-size // BYTES_PER_TOKEN)


def _json_size(value) -> int:
    return len(json.dumps(value, ensure_ascii=False).encode("utf-8", errors="backslashreplace"))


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
    elif kept and not any(is_request(item) for item in kept[1:]) and estimate_tokens(kept) > keep_tokens:
        kept = [_shortened(kept[0], request_tokens), *kept[1:]]  # a single kept turn over the budget
    return [*head, *kept, *added, *items[last + 1:]], len(head)


def _shortened(message: dict, tokens: int) -> dict:
    """`message` with text content beyond `tokens` cut from its middle."""
    content = message.get("content")
    if not isinstance(content, str) or len(content.encode("utf-8")) <= tokens * BYTES_PER_TOKEN:
        return message
    return {**message, "content": truncate_middle(content, tokens * BYTES_PER_TOKEN)}


def _fitted(messages: list[dict], tokens: int) -> list[dict]:
    """Shorten tool results toward the token budget without separating calls from results."""
    if estimate_tokens(messages) <= tokens:
        return messages
    results = {id(message) for message in messages
               if message["role"] == "tool" and isinstance(message.get("content"), str)}
    if not results:
        return messages
    # Everything but the results' text, including their own fields and room for the omission marker.
    fixed = sum(_json_size({**message, "content": ""} if id(message) in results else message)
                for message in messages)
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
            lines.append(f"[{role}] {_clip(text) if role == 'tool' else text}")
        for call in message.get("tool_calls") or []:
            function = call["function"]
            lines.append(f"[assistant called {function['name']}] {_clip(function['arguments'])}")
    return "\n\n".join(lines)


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


def plan_compaction(items: list[dict], window: int | None = None, *,
                    max_tokens: int | None = None, reserve_tokens: int = 0,
                    ratio: float = 1.0) -> CompactionPlan | None:
    """Plan a summary of the older part of `items`; None when there is nothing to summarize or no room.

    When the window is known and the summary request would not leave room for the
    summary, the oldest summarized messages are left out of the request. An earlier
    summary and a repeated request stay. Stored history is never changed.
    The summary must also leave room for the kept view and `reserve_tokens`
    (the system prompt, tool definitions and the next request's output cap).
    Whether these fit the window is judged with estimates scaled by `ratio`, the
    caller's reported tokens per estimated token; the keep budgets stay in estimates.
    """
    view, synthetic = _view(items, window)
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
    # JSON string sizes add, including escaped quotes and newlines. Size each
    # fragment once, then drop prefixes without rendering every suffix again.
    suffix = [0] * (len(parts) + 1)
    for index in range(len(parts) - 1, -1, -1):
        size = _json_size(parts[index]) - 2 if parts[index] else 0
        suffix[index] = size + suffix[index + 1] + (4 if size and suffix[index + 1] else 0)
    prompt = [{"role": "system", "content": SUMMARY_PROMPT}, {"role": "user", "content": ""}]
    fixed = sum(_json_size(message) for message in prompt)
    head_size = _json_size(head) - 2 if head else 0
    for omitted in range(len(rest) + 1):
        note = f"[... {omitted} earlier messages left out so that this request fits ...]" if omitted else ""
        sizes = [size for size in (head_size, _json_size(note) - 2, suffix[omitted]) if size]
        size = fixed + sum(sizes) + 4 * max(0, len(sizes) - 1)
        tokens = round(-(-size // BYTES_PER_TOKEN) * ratio)
        if max_tokens is not None:  # the caller's cap must fit as it is
            fits = not window or tokens + max_tokens <= window
            cap = None
        else:
            cap = summary_max_tokens(window, tokens)
            cap = min(cap, room) if cap is not None else None
            fits = cap is not None and (not window or cap >= min(SUMMARY_MAX_TOKENS, window // 4, room))
        if fits:
            prompt[1]["content"] = "\n\n".join(part for part in [head, note, *parts[omitted:]] if part)
            return CompactionPlan(view, split, prompt, cap, omitted)
        if not window:
            break
    return None


def prefix_summary_request(sent: list[dict], added: list[dict], kept: int) -> list[dict]:
    """The messages of a summary request in the prefix form: `sent`, the messages of the last request as it
    went out, then the `added` messages since and the instruction. `kept` messages of the view stay after
    the summary, so the instruction asks for what comes before them."""
    keeping = (f"Its last {kept} messages will stay as they are, after your summary." if kept
               else "All of it will be replaced by your summary.")
    return [*sent, *added, {"role": "user", "content": PREFIX_INSTRUCTION.format(kept=keeping)}]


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
