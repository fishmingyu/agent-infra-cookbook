"""Streaming: read Server-Sent Events and assemble the pieces.

An SSE stream is plain text split into events by blank lines:

    : OPENROUTER PROCESSING          <- comment, ignore
    data: {"choices":[{"delta":{"content":"Hel"}}]}

    data: {"choices":[{"delta":{"content":"lo"}}]}

    data: [DONE]

Chunks may carry answer text, reasoning, refusals or tool calls. The accumulator
joins their fields into one response.
"""

from itertools import chain
from typing import Iterable, Iterator

from agent.errors import APIConnectionError, ExtractionError
from agent.messages import whole_characters
from agent.model.extract import as_object, content_text, first_choice, parse, raise_error, reasoning_text, refusal_text


def iter_sse_data(lines: Iterable[str]) -> Iterator[str]:
    """Yield the data payload of each SSE event, stopping at `[DONE]`.

    A chat stream always ends with `data: [DONE]`. If the lines run out before
    it, the connection was cut and the answer is incomplete, so we raise.

    When this generator finishes (`[DONE]`, an error) or is closed, it closes
    `lines` too, releasing the HTTP connection behind `chat_stream()`. Breaking
    out of a loop does not close a generator that is still referenced, so close
    the stream yourself if you may stop early: see `chat_stream()`.
    """
    data: list[str] = []
    try:
        for line in chain(lines, [""]):  # the extra blank line ends a last event that lacks one
            if line == "":
                if data:
                    payload = "\n".join(data)
                    data = []
                    if payload == "[DONE]":
                        return
                    yield payload
            elif line.startswith(":"):
                continue
            elif line.startswith("data:"):
                value = line[5:]
                data.append(value[1:] if value.startswith(" ") else value)
            # other fields (event:, id:, retry:) are not used by chat completions
        raise APIConnectionError("stream ended before [DONE]; the response is incomplete")
    finally:
        close = getattr(lines, "close", None)
        if close is not None:
            close()


class StreamAccumulator:
    """Feed chunks in; get the new pieces out and the full result at the end."""

    def __init__(self):
        self._reasoning: list[str] = []
        self._reasoning_fields: dict[str, list[str]] = {}
        self._text: list[str] = []
        self._refusal: list[str] = []
        self._tool_calls: dict[int, dict] = {}
        self._reasoning_details: list[dict] = []
        self.model: str | None = None
        self.finish_reason: str | None = None
        self.usage: dict | None = None

    def feed(self, chunk: str) -> dict:
        """Absorb one chunk. Returns new reasoning, content and refusal pieces,
        each a string or None. Half an emoji waits for the piece with its other half."""
        data = parse(chunk)
        self.usage = data.get("usage") or (data.get("x_groq") or {}).get("usage") or self.usage
        if error := data.get("error"):
            raise_error(error, chunk, partial=self.result())  # what was streamed before the error
        self.model = data.get("model") or self.model

        new = {"reasoning": None, "content": None, "refusal": None}
        choice = first_choice(data)
        if choice is None:
            return new
        self.finish_reason = choice.get("finish_reason") or self.finish_reason

        delta = as_object(choice.get("delta"), "delta")
        fragments = delta.get("tool_calls")
        if fragments is not None and not isinstance(fragments, list):
            raise ExtractionError("tool_calls must be a list")
        for fragment in fragments or []:
            fragment = as_object(fragment, "tool call fragment")
            index = fragment.get("index")
            if type(index) is not int or index < 0:
                raise ExtractionError("tool call index must be a nonnegative integer")
            function = as_object(fragment.get("function"), "tool call function")
            for key in ("name", "arguments"):
                if function.get(key) is not None and not isinstance(function[key], str):
                    raise ExtractionError(f"tool call {key} must be a string")
            if fragment.get("id") is not None and not isinstance(fragment["id"], str):
                raise ExtractionError("tool call id must be a string")
            if fragment.get("type") not in (None, "function"):
                raise ExtractionError("expected a function tool call")
            call = self._tool_calls.setdefault(index, {
                "id": "", "type": "function", "function": {"name": "", "arguments": ""},
            })
            if fragment.get("id"):
                call["id"] += fragment["id"]
            for key in ("name", "arguments"):
                call["function"][key] += function.get(key) or ""
        details = delta.get("reasoning_details")
        detail_text = []
        for detail in details if isinstance(details, list) else []:
            if not isinstance(detail, dict):
                continue
            detail_text.append(self._append_reasoning_detail(detail))
        for key in ("reasoning", "reasoning_content"):
            if isinstance(delta.get(key), str):
                self._reasoning_fields.setdefault(key, []).append(delta[key])
        if reasoning := reasoning_text(delta) or "".join(detail_text):
            new["reasoning"] = _add(self._reasoning, reasoning)
        if text := content_text(delta.get("content")):
            new["content"] = _add(self._text, text)
        if refusal := refusal_text(delta):
            new["refusal"] = _add(self._refusal, refusal)
        if error := choice.get("error"):
            raise_error(error, chunk, partial=self.result())
        return new

    def _append_reasoning_detail(self, detail: dict) -> str:
        """Join text/summary pieces, preserve opaque blocks, and return the visible piece."""
        field = {"reasoning.text": "text", "reasoning.summary": "summary"}.get(detail.get("type"))
        last = self._reasoning_details[-1] if self._reasoning_details else None
        same_block = last is not None and last.get("type") == detail.get("type") and all(
            last.get(key) is None or detail.get(key) is None or last[key] == detail[key]
            for key in ("id", "index")
        )
        if field and same_block:
            last[field] = (last.get(field) or "") + (detail.get(field) or "")
            last.update({key: value for key, value in detail.items() if key != field and value is not None})
        else:
            self._reasoning_details.append(dict(detail))
        piece = detail.get(field) if field else None
        return piece if isinstance(piece, str) else ""

    def message(self) -> dict:
        """The assistant message as a non-streaming response would have carried it.

        `reasoning_details` is kept because some models need it sent back with
        their tool calls to continue their reasoning.
        """
        result = self.result()
        message = {"role": "assistant", "content": result["content"]}
        if result["tool_calls"]:
            message["tool_calls"] = result["tool_calls"]
        message.update({key: "".join(parts) for key, parts in self._reasoning_fields.items()})
        if result["refusal"]:
            message["refusal"] = result["refusal"]
        if self._reasoning_details:
            message["reasoning_details"] = self._reasoning_details
        return whole_characters(message)

    def result(self) -> dict:
        """Same shape as `extract_response` gives for a non-streaming call."""
        return whole_characters({
            "model": self.model,
            "reasoning": "".join(self._reasoning) or None,
            "content": "".join(self._text) or None,
            "refusal": "".join(self._refusal) or None,
            "tool_calls": [self._tool_calls[i] for i in sorted(self._tool_calls)],
            "finish_reason": self.finish_reason,
            "usage": self.usage,
        })


def _add(pieces: list[str], piece: str) -> str | None:
    """Add `piece` to the pieces of a text and return what can be shown now, whole characters only."""
    new = pieces[-1][-1] + piece if pieces and _first_half(pieces[-1][-1]) else piece
    pieces.append(piece)
    return whole_characters(new[:-1] if _first_half(new[-1]) else new) or None


def _first_half(character: str) -> bool:
    """Whether `character` is the first of the two halves JSON can write an emoji as."""
    return "\ud800" <= character <= "\udbff"
