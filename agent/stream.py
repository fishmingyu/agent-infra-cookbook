"""Streaming: read Server-Sent Events and assemble the pieces.

An SSE stream is plain text split into events by blank lines:

    : OPENROUTER PROCESSING          <- comment, ignore
    data: {"choices":[{"delta":{"content":"Hel"}}]}

    data: {"choices":[{"delta":{"content":"lo"}}]}

    data: [DONE]

Each `data:` payload is one chunk carrying a small piece of the answer; we
join the pieces back together. Reasoning models first stream their thinking
(`delta.reasoning`, with empty `content`), then the answer itself.
"""

from itertools import chain
from typing import Iterable, Iterator

from agent.errors import APIConnectionError
from agent.extract import as_object, content_text, first_choice, parse, raise_error, reasoning_text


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
        self._text: list[str] = []
        self.model: str | None = None
        self.finish_reason: str | None = None
        self.usage: dict | None = None

    def feed(self, chunk: str) -> dict:
        """Absorb one chunk. Returns what is new in it: {"reasoning": ..., "content": ...},
        each a string or None."""
        data = parse(chunk)
        if error := data.get("error"):
            raise_error(error, chunk, partial=self.result())  # what was streamed before the error
        self.usage = data.get("usage") or self.usage
        self.model = data.get("model") or self.model

        new = {"reasoning": None, "content": None}
        choice = first_choice(data)
        if choice is None:
            return new
        self.finish_reason = choice.get("finish_reason") or self.finish_reason

        delta = as_object(choice.get("delta"), "delta")
        if reasoning := reasoning_text(delta):
            self._reasoning.append(reasoning)
            new["reasoning"] = reasoning
        if text := content_text(delta.get("content")):
            self._text.append(text)
            new["content"] = text
        if error := choice.get("error"):
            raise_error(error, chunk, partial=self.result())
        return new

    def result(self) -> dict:
        """Same shape as `extract_response` gives for a non-streaming call."""
        return {
            "model": self.model,
            "reasoning": "".join(self._reasoning) or None,
            "content": "".join(self._text) or None,
            "finish_reason": self.finish_reason,
            "usage": self.usage,
        }
