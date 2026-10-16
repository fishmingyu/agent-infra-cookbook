"""Keep a long conversation within the context window by summarizing its older part.

Compaction never deletes history. It appends a marker to the session:

    {"role": "compaction", "summary": "...", "keep": 4}

The model then sees only the latest marker's view: one user message holding the
summary, the `keep` messages stored just before the marker, and everything after
it. Earlier messages stay in the session for the record but are not sent again.
"""

import json
from typing import Callable

from agent.extract import content_text, extract_response

SUMMARY_PROMPT = """You are compacting a conversation so that it can continue within a limited context window.
Write a handoff summary for the assistant that will continue it. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Be concise and structured. Write only the summary."""

SUMMARY_PREFIX = ("The earlier part of this conversation was summarized to save space. "
                  "Use the summary to continue; the messages after it follow the summary in full.")

KEEP_FRACTION = 0.3  # share of the conversation, by size, kept verbatim after the summary
TRANSCRIPT_TOOL_CHARS = 2000  # of each tool result and call's arguments in the summary request, as in Pi
SUMMARY_MAX_TOKENS = 8192  # cap on the summary's length, also at most a tenth of the window


def model_view(items: list[dict]) -> list[dict]:
    """The messages a model should see for stored `items`: everything, or the latest compaction's view."""
    last = max((i for i, item in enumerate(items) if item["role"] == "compaction"), default=None)
    if last is None:
        return items
    marker = items[last]
    before = [item for item in items[:last] if item["role"] != "compaction"]
    kept = before[len(before) - marker["keep"]:]
    summary = {"role": "user", "content": f"{SUMMARY_PREFIX}\n\n{marker['summary']}"}
    return [summary, *kept, *items[last + 1:]]


def split_point(view: list[dict]) -> int:
    """Index where the kept part of `view` starts; 0 means there is nothing worth summarizing.

    Only a user message can start the kept part, so a tool call is never separated
    from its results. The kept part is the latest KEEP_FRACTION of the conversation,
    measured in characters. If no user message falls inside it, everything is
    summarized when the conversation ends with an answer; otherwise the current,
    unfinished turn is kept so that it can still be resumed.
    """
    if not view:
        return 0
    sizes = [_size([message]) for message in view]
    target = sum(sizes) * (1 - KEEP_FRACTION)
    seen, last_user = 0, 0
    for index, message in enumerate(view):
        if index > 0 and message["role"] == "user":
            if seen >= target:
                return index
            last_user = index
        seen += sizes[index]
    answered = view[-1]["role"] == "assistant" and not view[-1].get("tool_calls")
    return len(view) if answered else last_user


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


def summary_max_tokens(window: int | None) -> int:
    """The output cap for a summary request: SUMMARY_MAX_TOKENS, and at most a tenth of the window."""
    return SUMMARY_MAX_TOKENS if not window else max(1, min(SUMMARY_MAX_TOKENS, window // 10))


def _clip(text: str) -> str:
    if len(text) <= TRANSCRIPT_TOOL_CHARS:
        return text
    half = TRANSCRIPT_TOOL_CHARS // 2
    return f"{text[:half]}\n[... {len(text) - 2 * half} characters omitted ...]\n{text[-half:]}"


def summarize(messages: list[dict], model: str, request: Callable, **params) -> tuple[str, dict | None]:
    """Ask the model for a handoff summary of `messages`. Returns the summary and the request's usage.

    The summary is "" when the model did not finish one: a summary cut off at the
    output limit, or a refusal, would silently replace what it was meant to keep.
    A refusal written only as ordinary text cannot be told apart from a summary.
    """
    raw = request(messages=[{"role": "system", "content": SUMMARY_PROMPT},
                            {"role": "user", "content": transcript(messages)}],
                  model=model, **params)
    result = extract_response(raw)
    if result["finish_reason"] != "stop" or result["refusal"]:
        return "", result["usage"]
    return (result["content"] or "").strip(), result["usage"]


def compaction_marker(items: list[dict], model: str, request: Callable, **params) -> tuple[dict | None, dict | None]:
    """Summarize the older part of `items`. Returns the marker to store and the summary request's usage.

    The marker is None when there is nothing to summarize or compacting would not
    shrink the view; the usage is None when no summary was requested.
    """
    view = model_view(items)
    split = split_point(view)
    if split == 0:
        return None, None
    summary, usage = summarize(view[:split], model, request, **params)
    if not summary:
        return None, usage
    marker = {"role": "compaction", "summary": summary, "keep": len(view) - split}
    if _size(model_view([*items, marker])) >= _size(view):
        return None, usage  # a summary longer than what it replaces does not help
    return marker, usage


def _size(messages: list[dict]) -> int:
    return sum(len(json.dumps(message, ensure_ascii=False)) for message in messages)
