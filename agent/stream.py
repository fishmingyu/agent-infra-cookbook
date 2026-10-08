"""Streaming: read Server-Sent Events and assemble the pieces.

An SSE stream is plain text split into events by blank lines:

    : OPENROUTER PROCESSING          <- comment, ignore
    data: {"choices":[{"delta":{"content":"Hel"}}]}

    data: {"choices":[{"delta":{"content":"lo"}}]}

    data: [DONE]

Each `data:` payload is one chunk carrying a small piece of the answer; we
join the pieces back together.
"""

from itertools import chain
from typing import Iterable, Iterator

from agent.errors import APIConnectionError
from agent.extract import as_object, check_error, content_text, first_choice, parse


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
    """Feed chunks in; get text deltas out and the full result at the end."""

    def __init__(self):
        self._text: list[str] = []
        self.finish_reason: str | None = None
        self.usage: dict | None = None

    def feed(self, chunk: str) -> str | None:
        """Absorb one chunk. Returns the new text in it, if any."""
        data = parse(chunk)
        check_error(data, chunk)
        self.usage = data.get("usage") or self.usage

        choice = first_choice(data)
        if choice is None:
            return None
        self.finish_reason = choice.get("finish_reason") or self.finish_reason

        text = content_text(as_object(choice.get("delta"), "delta").get("content"))
        if text:
            self._text.append(text)
            return text
        return None

    def result(self) -> dict:
        """Same shape as `extract_response` gives for a non-streaming call."""
        return {
            "content": "".join(self._text) or None,
            "finish_reason": self.finish_reason,
            "usage": self.usage,
        }
