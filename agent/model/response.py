"""One model response: send a request through a client and read what comes back.

The loop asks for a `Response` and does not care how it arrived: as one JSON body,
or as an SSE stream whose text is yielded while it arrives, from a `Client` over
HTTP or a `ScriptedClient` offline; both are a `ModelClient`.
"""

from dataclasses import dataclass
import re
from typing import Generator, Iterable

from agent.errors import AgentError, APIError, APIStatusError, ContextLimitExceeded
from agent.model.client import ModelClient
from agent.model.extract import check_tool_calls, extract_response
from agent.model.stream import StreamAccumulator, iter_sse_data


@dataclass
class Response:
    """An assistant response: the whole message, kept for replay, and the fields the loop reads."""

    message: dict
    content: str | None
    reasoning: str | None
    refusal: str | None
    tool_calls: list[dict]
    finish_reason: str | None
    usage: dict | None
    model: str | None


def respond(client: ModelClient, messages: list[dict], model: str, *, stream: bool,
            **params) -> Generator[dict, None, Response]:
    """Request one response; when streaming, yield its text pieces as `{"type", "text"}` events.

    An API refusal of a request that does not fit the context window, or of an
    output over its limit, is raised as the AgentError it means. Other failures
    keep the fields recovered before them, such as usage, in `partial`.
    """
    try:
        if stream:
            return (yield from _streamed(client.chat_stream(messages=messages, model=model, **params)))
        return Response(**extract_response(client.chat(messages=messages, model=model, **params),
                                           include_message=True))
    except APIStatusError as error:
        refused = context_limit_error(error) or output_limit_error(error)
        if refused is not None:
            raise refused from error
        raise


def _streamed(lines: Iterable[str]) -> Generator[dict, None, Response]:
    accumulator = StreamAccumulator()
    try:
        for chunk in iter_sse_data(lines):  # closes `lines` however it ends
            for kind, text in accumulator.feed(chunk).items():
                if text:
                    yield {"type": kind, "text": text}
        result = accumulator.result()
        check_tool_calls(result["tool_calls"])
        return Response(**result, message=accumulator.message())
    except (APIError, KeyboardInterrupt) as error:
        if getattr(error, "partial", None) is None:
            error.partial = accumulator.result()
        raise


# How providers word a context overflow, as Pi and LangChain match them; see docs/reference/agent-loop.md.
_OVERFLOW = re.compile(r"maximum context length is \d+ tokens|context[_ ]length[_ ]exceeded"
                       r"|exceeds the context window|prompt (?:is )?too long"
                       r"|output tokens and your prompt contains \d+ input tokens"
                       r"|should not exceed max_num_tokens \(\d+\)", re.IGNORECASE)
_NOT_OVERFLOW = re.compile(r"rate limit|too many requests", re.IGNORECASE)
# Where those wordings state the window and the size of the request; some state only one of them.
_WINDOW = re.compile(r"maximum context length is (\d+) tokens|\d+ tokens > (\d+) maximum"
                     r"|should not exceed max_num_tokens \((\d+)\)", re.IGNORECASE)
_REQUESTED = re.compile(r"maximum context length is \d+ tokens\W+however,? [a-z ]*?(\d+) (?:input )?tokens"
                        r"|(\d+) tokens > \d+ maximum"
                        r"|requested (\d+) output tokens and your prompt contains (\d+) input tokens", re.IGNORECASE)


def context_limit_error(error: APIStatusError) -> ContextLimitExceeded | None:
    """A ContextLimitExceeded for an API error that reports context overflow, else None. An error inside
    a response body without a code has status 0 and counts as one too, by its message: that body can hold
    what was generated before the failure, and a streamed one never does."""
    text = error.message if error.status == 0 else f"{error.message}\n{error.body}"
    if error.status not in (0, 400, 413) or not _OVERFLOW.search(text) or _NOT_OVERFLOW.search(text):
        return None
    window, requested = _stated(_WINDOW, text), _stated(_REQUESTED, text)
    detail = (f" (about {requested} tokens for a window of {window})" if requested and window
              else f" ({requested} tokens requested)" if requested
              else f" (a window of {window})" if window else "")
    return ContextLimitExceeded(f"the request does not fit the model's context window{detail}: {error.message}",
                                requested=requested, window=window)


def _stated(pattern: re.Pattern, text: str) -> int | None:
    """The tokens `pattern` finds in `text`, added up where a wording gives input and output apart; None without any."""
    found = pattern.search(text)
    return sum(int(count) for count in found.groups() if count) if found else None


# A refusal of a response that would pass max_tokens or the model's output limit, sent as HTTP 400.
_OUTPUT_LIMIT = re.compile(r"max_tokens or model output limit was reached", re.IGNORECASE)


def output_limit_error(error: APIStatusError) -> AgentError | None:
    """An AgentError for an API error that reports the output limit, as finish_reason "length" would."""
    if error.status != 400 or not _OUTPUT_LIMIT.search(f"{error.message}\n{error.body}"):
        return None
    return AgentError(f"model did not finish normally: length (refused with HTTP 400: {error.message})")
