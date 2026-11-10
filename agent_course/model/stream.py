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
        each a string or None."""
        # TODO · Lesson 05 stream: write StreamAccumulator.feed
        raise NotImplementedError('Lesson 05 stream: StreamAccumulator.feed not written yet')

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
        return message

    def result(self) -> dict:
        """Same shape as `extract_response` gives for a non-streaming call."""
        return {
            "model": self.model,
            "reasoning": "".join(self._reasoning) or None,
            "content": "".join(self._text) or None,
            "refusal": "".join(self._refusal) or None,
            "tool_calls": [self._tool_calls[i] for i in sorted(self._tool_calls)],
            "finish_reason": self.finish_reason,
            "usage": self.usage,
        }
