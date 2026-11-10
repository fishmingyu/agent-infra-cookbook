"""Provided.

Observe individual model dispatches without importing runtime or budget policy.

The callback admits an attempt before I/O and returns a receipt. A receipt gets
one final observation: complete usage, or incomplete/unknown usage when a stream
is closed, a connection fails or the provider omits it. Counts remain untrusted
provider data; the receipt decides how to validate and account for them.
"""

from copy import deepcopy
from dataclasses import dataclass
import json
from typing import Callable, Iterable, Iterator, Protocol

from agent.errors import APIStatusError


class AttemptReceipt(Protocol):
    """Record one terminal observation; incomplete usage is only a lower bound.

    Receipts may additionally implement outcome(kind, error_type=..., http_status=..., error_status=...) for transport
    completion separately from accounting. Opt-in receipts may implement
    response(raw, error_status=None, complete=True, content_type=None)
    and line(raw) to retain model output before accounting, parsing or delivery. Existing receipts receive
    no response content; none receive credentials through this seam.
    A response outcome means transport completion, not successful model-output or application validation.
    """

    def record(self, usage: object, *, complete: bool = True) -> None:
        ...

    def observe(self, usage: object) -> None:
        ...

    def finish(self, *, complete: bool = True) -> None:
        ...


AttemptObserver = Callable[[dict], AttemptReceipt]


def observer_series(observer: AttemptObserver | None) -> AttemptObserver | None:
    """Bind an optional observer series to one logical client call, keeping retries in that series."""
    bind = getattr(observer, 'new_series', None)
    return bind() if bind is not None else observer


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


def report_outcome(receipt, kind: str, error: BaseException | None = None, *, http_status=None) -> None:
    """Notify an optional transport observer after accounting; existing accounting-only receipts still work."""
    callback = getattr(receipt, 'outcome', None)
    if callback is not None:
        callback(kind, error_type=type(error).__name__ if error is not None else None,
                 http_status=http_status, error_status=error.status if isinstance(error, APIStatusError) else None)


def _settle_observation(receipt, account, kind, error=None, *, http_status=None, prior_failure=None):
    first = prior_failure
    for callback in (account, lambda: report_outcome(receipt, kind, error, http_status=http_status)):
        try:
            callback()
        except BaseException as failure:
            if first is None:
                first = failure
    if first is not None:
        raise first


def record_response(receipt: AttemptReceipt | None, raw: str, *, http_status=None) -> None:
    """Offer both accounting and known response completion, preserving the first callback failure."""
    if receipt is not None:
        _settle_observation(
            receipt,
            lambda: _capture_and_record(receipt, raw, lambda: receipt.record(response_usage(raw))),
            'response',
            http_status=http_status,
        )


def _capture_and_record(receipt, raw, account, *, error_status=None, complete=True, content_type=None):
    first = None
    capture = getattr(receipt, 'response', None)
    for callback in (
        lambda: capture(raw, error_status=error_status, complete=complete, content_type=content_type)
        if capture is not None
        else None,
        account,
    ):
        try:
            callback()
        except BaseException as error:
            if first is None:
                first = error
    if first is not None:
        raise first


def record_stream_body(receipt: AttemptReceipt | None, raw: str, content_type: str) -> None:
    """Capture a complete non-SSE stream response before parsing; retain its usage as a lower bound."""
    if receipt is not None:
        _capture_and_record(receipt, raw, lambda: receipt.observe(response_usage(raw)), content_type=content_type)


@dataclass
class StreamCapture:
    """Track capture callbacks inside a stream source, preserving their first failure during later cleanup."""

    receipt: AttemptReceipt | None
    failure: BaseException | None = None

    def body(self, raw: str, content_type: str) -> None:
        try:
            record_stream_body(self.receipt, raw, content_type)
        except BaseException as error:
            if self.failure is None:
                self.failure = error
            raise


def record_error(receipt: AttemptReceipt | None, error: BaseException, *, http_status=None) -> None:
    """Record a failed dispatch; only a complete HTTP error body can report final usage."""
    if receipt is None:
        return
    partial = getattr(error, 'partial', None)
    if partial is not None:
        usage, complete = partial.get('usage'), False
    else:
        usage = response_usage(error.body) if isinstance(error, APIStatusError) else None
        complete = usage is not None
    account = (
        lambda: _capture_and_record(
            receipt,
            error.body,
            lambda: receipt.record(usage, complete=complete),
            error_status=error.status,
            complete=partial is None,
        )
        if isinstance(error, APIStatusError)
        else receipt.record(usage, complete=complete)
    )
    _settle_observation(receipt, account, 'error', error, http_status=http_status)


def observed_call(dispatch: Callable[[], str], body: dict, observer: AttemptObserver | None, *, status=None,
                  on_response: Callable[[str], None] | None = None) -> str:
    """Admit, dispatch, optionally capture the complete body, then record accounting/transport evidence.

    Capture and observation are both attempted, preserving the first callback failure. A failed capture is
    not a transport error or permission to retry a paid request. Existing callers omit on_response.
    """
    receipt = begin_attempt(observer, body)
    try:
        raw = dispatch()
    except BaseException as error:
        code = status() if status is not None else None
        if code is None and status is not None and isinstance(error, APIStatusError):
            code = error.status
        record_error(receipt, error, http_status=code)
        raise
    first = None
    for callback in (lambda: on_response(raw) if on_response is not None else None,
                     lambda: record_response(receipt, raw, http_status=status() if status is not None else None)):
        try:
            callback()
        except BaseException as error:
            if first is None:
                first = error
    if first is not None:
        raise first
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


def observed_lines(lines: Iterable[str], receipt: AttemptReceipt | None, *, http_status=None,
                   capture: StreamCapture | None = None) -> Iterator[str]:
    """Forward a stream and record usage once on exhaustion, failure or close; always close its iterator."""
    if receipt is None:
        yield from lines
        return
    usage = UsageObserver(receipt)
    failure = None
    observer_failure = None

    def observe(callback, *args):
        nonlocal observer_failure
        try:
            callback(*args)
        except BaseException as error:
            if observer_failure is None:
                observer_failure = error
            raise

    try:
        for line in lines:
            line_capture = getattr(receipt, 'line', None)
            first = None
            for callback in (line_capture, usage.feed):
                if callback is not None:
                    try:
                        observe(callback, line)
                    except BaseException as error:
                        if first is None:
                            first = error
            if first is not None:
                raise first
            yield line
        observe(usage.feed, "")  # SSE permits a final event without a trailing blank line
    except BaseException as error:
        failure = error
        partial = getattr(error, 'partial', None)
        if partial and partial.get('usage') is not None:
            observe(receipt.observe, partial['usage'])
        raise
    finally:
        prior_failure = observer_failure or (capture.failure if capture is not None else None)
        try:
            close = getattr(lines, "close", None)
            if close is not None:
                close()
        except BaseException as error:
            failure = error
            raise
        finally:
            if isinstance(failure, GeneratorExit) and usage.complete and not usage.invalid:
                failure = None
            complete = usage.complete and not usage.invalid
            _settle_observation(
                receipt,
                lambda: receipt.finish(complete=complete),
                'error' if failure is not None else ('stream_complete' if complete else 'stream_incomplete'),
                failure,
                http_status=http_status,
                prior_failure=prior_failure or observer_failure,
            )


def observed_stream(dispatch: Callable[[], Iterable[str]], body: dict,
                    observer: AttemptObserver) -> Iterator[str]:
    """Start a scripted attempt when iteration starts and retain the same streaming lifetime as HTTP."""
    receipt = begin_attempt(observer_series(observer), body)
    try:
        lines = dispatch()
    except BaseException as error:
        record_error(receipt, error)
        raise
    yield from observed_lines(lines, receipt)
