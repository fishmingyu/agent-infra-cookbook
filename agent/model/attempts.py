"""Observe individual model dispatches without importing runtime or budget policy.

The callback admits an attempt before I/O and returns a receipt. A receipt gets
one final observation: complete usage, or incomplete/unknown usage when a stream
is closed, a connection fails or the provider omits it. Counts remain untrusted
provider data; the receipt decides how to validate and account for them.
"""

from copy import deepcopy
import json
from typing import Callable, Iterable, Iterator, Protocol

from agent.errors import APIStatusError


class AttemptReceipt(Protocol):
    """Record one terminal observation; incomplete usage is only a lower bound."""

    def record(self, usage: object, *, complete: bool = True) -> None: ...

    def observe(self, usage: object) -> None: ...

    def finish(self, *, complete: bool = True) -> None: ...


AttemptObserver = Callable[[dict], AttemptReceipt]


def _metadata(raw: str) -> dict:
    def unique(pairs):
        values = {}
        for key, value in pairs:
            if key in values:
                raise ValueError('ambiguous usage metadata')
            values[key] = value
        return values
    data = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(data, dict):
        raise ValueError('usage metadata needs an object')
    return data


def response_usage(raw: str) -> object:
    """Top-level usage from a complete response, or None when the body cannot be read."""
    try:
        data = _metadata(raw)
    except (ValueError, RecursionError):
        return None
    return data.get("usage")


def begin_attempt(observer: AttemptObserver | None, body: dict) -> AttemptReceipt | None:
    """Admit a frozen copy of the outgoing body; an exception prevents dispatch."""
    return observer(deepcopy(body)) if observer is not None else None


def record_error(receipt: AttemptReceipt | None, error: BaseException) -> None:
    """Record a failed dispatch; only a complete HTTP error body can report final usage."""
    if receipt is None:
        return
    partial = getattr(error, 'partial', None)
    if partial is not None:
        receipt.record(partial.get('usage'), complete=False)
        return
    usage = response_usage(error.body) if isinstance(error, APIStatusError) else None
    complete = usage is not None
    if usage is None:
        usage, complete = (partial or {}).get("usage"), False
    receipt.record(usage, complete=complete)


def observed_call(dispatch: Callable[[], str], body: dict, observer: AttemptObserver | None) -> str:
    """Admit, dispatch and record one complete-body request, preserving its raw response."""
    receipt = begin_attempt(observer, body)
    try:
        raw = dispatch()
    except BaseException as error:
        record_error(receipt, error)
        raise
    if receipt is not None:
        receipt.record(response_usage(raw))
    return raw


class UsageObserver:
    """Read usage-only SSE metadata while leaving raw lines and response validation to the caller."""

    def __init__(self, receipt: AttemptReceipt):
        self.receipt = receipt
        self.complete = False
        self.invalid = False
        self.data: list[str] = []

    def feed(self, line: str) -> None:
        if self.complete:
            return
        if line == "":
            payload, self.data = "\n".join(self.data), []
            if payload == "[DONE]":
                self.complete = True
            elif payload:
                try:
                    data = _metadata(payload)
                except (ValueError, RecursionError):
                    self.invalid = True
                    self.receipt.observe(None)
                    return
                if data.get("usage") is not None:
                    self.receipt.observe(data['usage'])
                elif isinstance(data.get("x_groq"), dict) and data["x_groq"].get("usage") is not None:
                    self.receipt.observe(data['x_groq']['usage'])
        elif line.startswith("data:"):
            value = line[5:]
            self.data.append(value[1:] if value.startswith(" ") else value)


def observed_lines(lines: Iterable[str], receipt: AttemptReceipt | None) -> Iterator[str]:
    """Forward a stream and record usage once on exhaustion, failure or close; always close its iterator."""
    if receipt is None:
        yield from lines
        return
    usage = UsageObserver(receipt)
    try:
        for line in lines:
            usage.feed(line)
            yield line
        usage.feed("")  # SSE permits a final event without a trailing blank line
    except BaseException as error:
        partial = getattr(error, 'partial', None)
        if partial and partial.get('usage') is not None:
            receipt.observe(partial['usage'])
        raise
    finally:
        try:
            close = getattr(lines, "close", None)
            if close is not None:
                close()
        finally:
            receipt.finish(complete=usage.complete and not usage.invalid)


def observed_stream(dispatch: Callable[[], Iterable[str]], body: dict,
                    observer: AttemptObserver) -> Iterator[str]:
    """Start a scripted attempt when iteration starts and retain the same streaming lifetime as HTTP."""
    receipt = begin_attempt(observer, body)
    try:
        lines = dispatch()
    except BaseException as error:
        record_error(receipt, error)
        raise
    yield from observed_lines(lines, receipt)
