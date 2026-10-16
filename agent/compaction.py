"""Keep a long conversation within the context window by summarizing its older part.

Compaction never deletes history. It appends a marker to the session:

    {"role": "compaction", "summary": "...", "keep": 4}

The model then sees only the latest marker's view: one user message holding the
summary, the `keep` messages stored just before the marker, and everything after
it. Earlier messages stay in the session for the record but are not sent again.

The kept messages are the latest whole turns that fit KEEP_TOKENS. When the
current turn alone is larger, the cut falls inside it at an assistant message:
the view then repeats that turn's request after the summary, so the model still
sees what it is working on, followed by the turn's latest batches.
"""

import json
from typing import Callable

from agent.extract import content_text, extract_response
from agent.tools import truncate_middle

SUMMARY_PROMPT = """You are compacting a conversation so that it can continue within a limited context window.
Write a handoff summary for the assistant that will continue it. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
Be concise and structured. Write only the summary."""

SUMMARY_PREFIX = ("The earlier part of this conversation was summarized to save space. "
                  "The messages after the summary follow in full; they can include the current request "
                  "and its latest steps. Build on the work already done and avoid repeating it.")

BYTES_PER_TOKEN = 3  # an overestimate: measured English, Chinese and code all used at least 3 bytes per token
KEEP_TOKENS = 20_000  # kept verbatim after the summary, as in Pi and Codex ...
KEEP_SHARE = 0.25  # ... and at most this share of the window
REQUEST_TOKENS = 20_000  # the current request, when a turn is cut, keeps its head and tail halves ...
REQUEST_SHARE = 0.15  # ... and at most this share of the window
TRANSCRIPT_TOOL_CHARS = 2000  # of each tool result and call's arguments in the summary request, as in Pi
SUMMARY_MAX_TOKENS = 8192  # cap on the summary's length, also at most a tenth of the window


def estimate_tokens(messages: list[dict]) -> int:
    """A deliberately high token count for `messages`: their JSON bytes / BYTES_PER_TOKEN."""
    size = sum(len(json.dumps(message, ensure_ascii=False).encode("utf-8")) for message in messages)
    return -(-size // BYTES_PER_TOKEN)


def budgets(window: int | None) -> tuple[int, int]:
    """Token budgets for the kept messages and for a repeated request, given the window if known."""
    if not window:
        return KEEP_TOKENS, REQUEST_TOKENS
    return (max(1, min(KEEP_TOKENS, int(window * KEEP_SHARE))),
            max(1, min(REQUEST_TOKENS, int(window * REQUEST_SHARE))))


def model_view(items: list[dict], window: int | None = None) -> list[dict]:
    """The messages a model should see for stored `items`: everything, or the latest compaction's view."""
    return _view(items, window)[0]


def _view(items: list[dict], window: int | None) -> tuple[list[dict], int]:
    """The view, and how many of its leading messages were built from the marker rather than stored."""
    last = max((i for i, item in enumerate(items) if item["role"] == "compaction"), default=None)
    if last is None:
        return items, 0
    keep_tokens, request_tokens = budgets(window)
    marker = items[last]
    before = [item for item in items[:last] if item["role"] != "compaction"]
    start = len(before) - marker["keep"]
    kept = before[start:]
    head = [{"role": "user", "content": f"{SUMMARY_PREFIX}\n\n{marker['summary']}"}]
    if kept and kept[0]["role"] != "user":  # the cut fell inside a turn: repeat its request
        request = next(item for item in reversed(before[:start]) if item["role"] == "user")
        head.append(_shortened(request, request_tokens))
        kept = _fitted(kept, keep_tokens)
    elif kept and all(item["role"] != "user" for item in kept[1:]):  # a single kept turn
        kept = [_shortened(kept[0], request_tokens), *kept[1:]]
    return [*head, *kept, *items[last + 1:]], len(head)


def _shortened(message: dict, tokens: int) -> dict:
    """`message` with text content beyond `tokens` cut from its middle."""
    content = message.get("content")
    if not isinstance(content, str) or len(content.encode("utf-8")) <= tokens * BYTES_PER_TOKEN:
        return message
    return {**message, "content": truncate_middle(content, tokens * BYTES_PER_TOKEN)}


def _fitted(messages: list[dict], tokens: int) -> list[dict]:
    """`messages`, with tool results cut from the middle until they fit `tokens` if they do not."""
    if estimate_tokens(messages) <= tokens:
        return messages
    results = {id(message) for message in messages
               if message["role"] == "tool" and isinstance(message.get("content"), str)}
    if not results:
        return messages
    # Everything but the results' text, including their own fields and room for the omission marker.
    fixed = sum(len(json.dumps({**message, "content": ""} if id(message) in results else message,
                               ensure_ascii=False).encode("utf-8")) for message in messages)
    each = max(256, (tokens * BYTES_PER_TOKEN - fixed) // len(results) - 48)
    return [{**message, "content": truncate_middle(message["content"], each)} if id(message) in results
            else message for message in messages]


def split_point(view: list[dict], synthetic: int = 0, window: int | None = None) -> int:
    """Index where the kept part of `view` starts; 0 means there is nothing worth summarizing.

    `synthetic` leading messages came from an earlier marker. The kept part is the
    latest whole turns that fit the keep budget, so it starts at a user message.
    When no whole turn fits, an answered conversation is summarized entirely; an
    unfinished one is cut inside its current turn at the earliest assistant message
    whose remainder fits, or at its last batch, so a tool call stays with its results.
    """
    keep_tokens, _ = budgets(window)
    if len(view) <= synthetic:
        return 0
    tail = [0] * (len(view) + 1)
    for index in range(len(view) - 1, -1, -1):
        tail[index] = tail[index + 1] + estimate_tokens([view[index]])
    users = [i for i in range(synthetic, len(view)) if view[i]["role"] == "user"]
    fitting = [i for i in users if tail[i] <= keep_tokens]
    answered = view[-1]["role"] == "assistant" and not view[-1].get("tool_calls")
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


def compaction_marker(items: list[dict], model: str, request: Callable, *, window: int | None = None,
                      **params) -> tuple[dict | None, dict | None]:
    """Summarize the older part of `items`. Returns the marker to store and the summary request's usage.

    The marker is None when there is nothing to summarize or compacting would not
    shrink the view; the usage is None when no summary was requested.
    """
    view, synthetic = _view(items, window)
    split = split_point(view, synthetic, window)
    if split == 0:
        return None, None
    summary, usage = summarize(view[:split], model, request, **params)
    if not summary:
        return None, usage
    marker = {"role": "compaction", "summary": summary, "keep": len(view) - split}
    if estimate_tokens(model_view([*items, marker], window)) >= estimate_tokens(view):
        return None, usage  # a summary longer than what it replaces does not help
    return marker, usage
