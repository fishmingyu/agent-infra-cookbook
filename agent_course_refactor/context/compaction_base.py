"""Provided: budgets, sizes and the shortening of messages that compaction relies on.

Lesson 07 · compaction writes view.py (what the model sees); lesson 08 · compaction-summary writes
compaction.py (how a summary is made).

Keep a long conversation within the context window by summarizing its older part.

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

from dataclasses import dataclass, replace
import json

from agent.messages import truncate_middle


SUMMARY_PROMPT = """You are compacting a conversation so that it can continue within a limited context window.
Write a handoff summary for the assistant that will continue it. Include:
- the user's goals, requests and stated preferences or constraints
- decisions made and results obtained so far, including important tool results
- facts, data and references needed to continue
- what remains to be done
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


BYTES_PER_TOKEN = 3  # approximate UTF-8 bytes per token
KEEP_TOKENS = 20_000
KEEP_SHARE = 0.25
REQUEST_TOKENS = 20_000
REQUEST_SHARE = 0.15
TRANSCRIPT_TOOL_CHARS = 2000
SUMMARY_MAX_TOKENS = 8192
MIN_KEPT_TOKENS = 256  # shortened below this, a message says too little to keep in a summary request
CUT_MARKER_BYTES = 64  # room for the marker truncate_middle adds


def estimate_tokens(messages: list[dict]) -> int:
    """Estimate tokens from the UTF-8 size of the messages' JSON."""
    size = sum(json_size(message) for message in messages)
    return -(-size // BYTES_PER_TOKEN)


def json_size(value) -> int:
    return len(json.dumps(value, ensure_ascii=False).encode("utf-8", errors="backslashreplace"))


def budgets(window: int | None) -> tuple[int, int]:
    """Token budgets for the kept messages and for a repeated request, given the window if known."""
    if not window:
        return KEEP_TOKENS, REQUEST_TOKENS
    return (max(1, min(KEEP_TOKENS, int(window * KEEP_SHARE))),
            max(1, min(REQUEST_TOKENS, int(window * REQUEST_SHARE))))


def shorten_message(message: dict, tokens: int) -> dict:
    """`message` with text content beyond `tokens` cut from its middle."""
    content = message.get("content")
    if not isinstance(content, str) or len(content.encode("utf-8")) <= tokens * BYTES_PER_TOKEN:
        return message
    return {**message, "content": truncate_middle(content, tokens * BYTES_PER_TOKEN)}


def fit_messages(messages: list[dict], tokens: int) -> list[dict]:
    """Shorten tool results toward the token budget without separating calls from results."""
    if estimate_tokens(messages) <= tokens:
        return messages
    results = {id(message) for message in messages
               if message["role"] == "tool" and isinstance(message.get("content"), str)}
    if not results:
        return messages
    # Everything but the results' text, including their own fields and room for the omission marker.
    fixed = sum(json_size({**message, "content": ""} if id(message) in results else message)
                for message in messages)
    each = max(256, (tokens * BYTES_PER_TOKEN - fixed) // len(results) - 48)
    return [{**message, "content": truncate_middle(message["content"], each)} if id(message) in results
            else message for message in messages]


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


def clip_text(text: str) -> str:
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
    """`parts` within `budget` bytes of JSON, cut in the middle under one limit; None if that would leave
    a part under MIN_KEPT_TOKENS, too little to say anything. That happens exactly when the parts, each
    whole or cut to MIN_KEPT_TOKENS, exceed `budget`. `sizes` are the parts' JSON sizes, when known."""
    sizes = [json_size(part) - 2 for part in parts] if sizes is None else sizes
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
        shortened.append(truncate_middle(data.decode("utf-8"), max(1, (keep - CUT_MARKER_BYTES) * len(data) // size)))
    return shortened


def prefix_summary_request(messages: list[dict]) -> list[dict]:
    """The messages of a summary request in the prefix form: what the summary replaces, as it went out in the
    last request and was stored since, then the instruction."""
    return [*messages, {"role": "user", "content": PREFIX_INSTRUCTION}]
