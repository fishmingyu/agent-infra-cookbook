"""Lesson 05 · stream: you write StreamAccumulator.feed and streamed().

feed() joins one chunk's pieces into the response so far; streamed() hands each new piece to the caller as it
arrives, and checks the response only once it is complete. The SSE format and the rest of the accumulator are
provided in stream_base.py.
"""

from typing import Generator, Iterable

from agent.errors import APIError, ExtractionError
from agent.model.extract import (as_object, check_tool_calls, content_text, first_choice, parse, raise_error,
                                 reasoning_text, refusal_text)
from agent.model.stream_base import StreamAccumulatorBase, iter_sse_data


class StreamAccumulator(StreamAccumulatorBase):
    """Feed chunks in; get the new pieces out and the full result at the end."""

    def feed(self, chunk: str) -> dict:
        """Absorb one chunk. Returns new reasoning, content and refusal pieces,
        each a string or None."""
        # TODO · Lesson 05 stream: write StreamAccumulator.feed
        raise NotImplementedError('Lesson 05 stream: StreamAccumulator.feed not written yet')


def streamed(lines: Iterable[str]) -> Generator[dict, None, "Response"]:
    # TODO · Lesson 05 stream: write streamed
    raise NotImplementedError('Lesson 05 stream: streamed not written yet')
