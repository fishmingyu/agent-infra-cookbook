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
from agent.extract import as_object, check_error, content_text, first_choice, parse, reasoning_text


def iter_sse_data(lines: Iterable[str]) -> Iterator[str]:
    """Yield the data payload of each SSE event, stopping at `[DONE]`.

    A chat stream always ends with `data: [DONE]`. If the lines run out before
    it, the connection was cut and the answer is incomplete, so we raise.
    """
    data: list[str] = []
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
        check_error(data, chunk)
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
