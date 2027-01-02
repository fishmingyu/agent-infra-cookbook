"""Chat calls to an OpenRouter-style (OpenAI-compatible) API over raw HTTP.

`chat()` and `chat_stream()` send one request; `Client` holds their connection
settings for a run, and `ScriptedClient` answers the same calls offline. Both
are a `ModelClient`, the protocol the loop sends its requests through.

Only the standard library is used. The response body is returned as raw text;
pulling fields out of it is the job of `agent.model.extract`. Every failure while
talking to the API is raised as one of the errors in `agent.errors`; passing
`stream=` yourself is a programming mistake and raises TypeError.

Failed requests are retried with exponential backoff, as the OpenAI and
Anthropic SDKs do. Each retry is logged as a warning on the "agent" logger.
"""

from copy import copy
from dataclasses import dataclass, replace
from datetime import datetime, timezone
import email.utils
import json
import logging
import math
import os
from pathlib import Path
from random import random
import re
import time
import urllib.parse
import urllib.request
from typing import Callable, Iterable, Iterator, Protocol, TypeVar

from agent.errors import APIConnectionError, APIError, APIStatusError, ConfigError, ExtractionError
from agent.http import USER_AGENT, opener, translate_errors
from agent.model.attempts import (AttemptObserver, AttemptReceipt, StreamCapture, begin_attempt, observed_call,
                                  observed_lines, observed_stream, observer_series, record_error, record_response)
from agent.model.extract import check_error, parse

DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash"

DEFAULT_MAX_RETRIES = 2
INITIAL_RETRY_DELAY = 0.5        # seconds; doubled on every retry
MAX_RETRY_DELAY = 8.0
MAX_RETRY_AFTER = 120            # a longer Retry-After is ignored in favor of the backoff

log = logging.getLogger("agent")
_sleep = time.sleep  # replaced in tests
T = TypeVar("T")


def _api_key(api_key: str | None, *, required: bool = True) -> str:
    key = (api_key or os.environ.get("OPENROUTER_API_KEY") or "").strip()
    if not key and required:
        raise ConfigError(
            "OPENROUTER_API_KEY is not set. Put `OPENROUTER_API_KEY=sk-or-...` in .env "
            "at the repository root, or pass api_key= explicitly."
        )
    return key


def _decode(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise ExtractionError(f"response is not valid UTF-8: {e}") from None


_LINE_END = re.compile(rb"[\r\n]")


def _split_lines(chunks: Iterable[bytes]) -> Iterator[bytes]:
    r"""Split a byte stream into lines at \n, \r\n or a lone \r, as SSE allows.

    A line is yielded as soon as its line end arrives. A \r at the end of one
    chunk followed by \n at the start of the next is a single line end.
    Splitting bytes is safe for UTF-8: \r and \n never occur inside a character.
    """
    buffer = bytearray()
    skip_lf = False  # the previous line ended with \r, so a \n right after it belongs to it
    for chunk in chunks:
        start = 0
        for match in _LINE_END.finditer(chunk):
            end = match.start()
            if skip_lf and end == start and chunk[end] == ord("\n"):
                skip_lf = False
                start = end + 1
                continue
            buffer += chunk[start:end]
            yield bytes(buffer)
            buffer.clear()
            skip_lf = chunk[end] == ord("\r")
            start = end + 1
        if start < len(chunk):
            skip_lf = False
            buffer += chunk[start:]
    if buffer:
        yield bytes(buffer)


def _base_url(base_url: str | None) -> str:
    base = (base_url or os.environ.get("OPENROUTER_BASE_URL", DEFAULT_BASE_URL)).rstrip("/")
    if urllib.parse.urlsplit(base).scheme not in ("http", "https"):
        # urllib would also open file:, ftp: and data: URLs; an API lives only behind http(s).
        raise ConfigError(f"base URL must start with http:// or https://, got {base!r}")
    return base


def chat_body(messages: list[dict], model: str, stream: bool, params: dict) -> dict:
    """The final Chat Completions body, including streaming defaults, without connection settings."""
    if "stream" in params:
        raise TypeError("do not pass stream=; use chat() or chat_stream()")
    params = dict(params)
    if stream:
        options = params.pop('stream_options', {})
        if options is not None:
            params['stream_options'] = {'include_usage': True, **options}
    return {**params, "model": model, "messages": messages, "stream": stream}


def _build_request(messages, model, stream, base_url, api_key, params) -> urllib.request.Request:
    body = chat_body(messages, model, stream, params)
    base = _base_url(base_url)
    return urllib.request.Request(
        url=f"{base}/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {_api_key(api_key)}",
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
    )


def chat(
    messages: list[dict],
    model: str,
    *,
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float = 120,
    max_retries: int = DEFAULT_MAX_RETRIES,
    on_attempt: AttemptObserver | None = None,
    **params,
) -> str:
    """Send one chat request and return the raw response body.

    `timeout` (seconds) limits each wait on the network: connecting, and every
    single read. It is not a limit on the whole call; a server that keeps
    sending a little data in time can make a call last longer.

    Up to `max_retries` failed attempts are retried (connection failures, 408,
    409, 429 and 5xx); the error of the last attempt is raised.
    `on_attempt(body)` admits each actual dispatch and returns a receipt for its
    usage; an admission error prevents I/O. The observer never receives API keys.
    """
    _check_retry_options(max_retries)
    req = _build_request(messages, model, False, base_url, api_key, params)
    on_attempt = observer_series(on_attempt)
    status = None

    def dispatch() -> str:
        nonlocal status
        status = None
        with translate_errors(), opener.open(req, timeout=timeout) as resp:
            status = getattr(resp, 'status', None)
            return _decode(resp.read())

    body = json.loads(req.data) if on_attempt is not None else {}
    raw, receipt = _with_retries(dispatch, max_retries, on_attempt, body, status=lambda: status)
    record_response(receipt, raw, http_status=status)
    return raw


@dataclass(frozen=True)
class ModelLimits:
    """What an endpoint allows one model, in tokens; None where it is not known.

    `window` holds the input and the output together, `input` the input alone (some APIs only
    report that), and `output` the largest accepted `max_tokens`. A request fits when each known
    limit holds: input + output <= window, input <= input, requested output <= output.
    """
    window: int | None = None
    input: int | None = None
    output: int | None = None

    def over(self, other: "ModelLimits") -> "ModelLimits":
        """These limits, with each one still unknown taken from `other`."""
        return ModelLimits(*(mine if mine is not None else theirs
                             for mine, theirs in zip(self.fields(), other.fields())))

    def fields(self) -> tuple[int | None, int | None, int | None]:
        return self.window, self.input, self.output


# Where model lists report each limit, tried in order. OpenRouter lists one provider's limits under
# `top_provider` beside a model-wide `context_length`, which can be several times larger than what the
# providers that would serve a request accept; docs/reference/sessions.md has the measurements.
_LIMIT_KEYS = {
    "window": (("top_provider", "context_length"), ("context_length",), ("context_window",),
               ("max_context_length",), ("max_model_len",)),
    "input": (("max_input_tokens",), ("inputTokenLimit",)),
    "output": (("top_provider", "max_completion_tokens"), ("max_output_tokens",), ("max_completion_tokens",),
               ("outputTokenLimit",)),
}
_listed_limits: dict[tuple[str, str], dict[str, ModelLimits]] = {}  # base URL and key -> model id -> limits


def model_limits(model: str, *, base_url: str | None = None, api_key: str | None = None,
                 timeout: float = 30) -> ModelLimits:
    """The limits the API lists for `model`; each is None when not listed.

    Reads `GET /models` once per base URL and key and caches the answer for the rest of
    the process. An API without a usable model list is remembered too; a network failure
    is not, so a later call tries again. A key is sent when there is one, as some APIs
    refuse the list without it.
    """
    base, key = _base_url(base_url), _api_key(api_key, required=False)
    if (base, key) not in _listed_limits:
        authorization = {"Authorization": f"Bearer {key}"} if key else {}
        req = urllib.request.Request(f"{base}/models", headers={"User-Agent": USER_AGENT, **authorization})
        try:
            with translate_errors(), opener.open(req, timeout=timeout) as resp:
                data = parse(_decode(resp.read()))
        except (APIStatusError, ExtractionError):
            data = {}
        models = data.get("data") if isinstance(data.get("data"), list) else []
        _listed_limits[base, key] = {m["id"]: _listed(m) for m in models
                                     if isinstance(m, dict) and isinstance(m.get("id"), str)}
    return _listed_limits[base, key].get(model, ModelLimits())


def context_window(model: str, *, base_url: str | None = None, api_key: str | None = None,
                   timeout: float = 30) -> int | None:
    """The model's context window in tokens, or None when the API does not list it; see `model_limits`."""
    return model_limits(model, base_url=base_url, api_key=api_key, timeout=timeout).window


def _listed(entry: dict) -> ModelLimits:
    """One model list entry's limits: the first positive integer found under each field's keys."""
    def first(paths):
        for path in paths:
            value = entry
            for key in path:
                value = value.get(key) if isinstance(value, dict) else None
            if type(value) is int and value > 0:
                return value
        return None
    return ModelLimits(*(first(_LIMIT_KEYS[name]) for name in ("window", "input", "output")))


def client_limits(client: "ModelClient", model: str) -> ModelLimits:
    """What `client` reports for `model`: all three limits when it has `limits()`, else its window."""
    if hasattr(client, "limits"):
        return client.limits(model)
    return ModelLimits(window=client.context_window(model))


def known_limits(client: "ModelClient", model: str) -> ModelLimits:
    """`client_limits()`, or unknown limits when the client cannot read its model list: a run goes on without them."""
    try:
        return client_limits(client, model)
    except APIError:
        return ModelLimits()


def limit_overrides(limits: dict | None) -> dict[str, ModelLimits]:
    """Per-model limits as given to a client: a window in tokens, a `ModelLimits`, or {"context_window",
    "max_input", "max_output"} with any of those. Raises ValueError for anything else."""
    names = {"context_window": "window", "max_input": "input", "max_output": "output"}
    checked = {}
    for model, given in (limits or {}).items():
        if isinstance(given, ModelLimits):
            checked[model] = given
            continue
        given = {"context_window": given} if type(given) is int else given
        if not isinstance(model, str) or not isinstance(given, dict) or not given or set(given) - set(names):
            raise ValueError(f"limits for {model!r} must be a token count or a dict with {', '.join(names)}")
        for name, value in given.items():
            if type(value) is not int or value < 1:
                raise ValueError(f"{name} for {model!r} must be a positive integer")
        checked[model] = ModelLimits(**{names[name]: value for name, value in given.items()})
    return checked


DEFAULT_MODELS_PATH = Path(__file__).resolve().parents[2] / "config" / "models.json"


def read_limits(path: str | Path | None = None) -> dict[str, ModelLimits]:
    """The per-model limits in a JSON file, config/models.json by default, as `Client(limits=...)` takes them:
    {"version": 1, "models": {"<model id>": {"context_window": ..., "max_input": ..., "max_output": ...}}}.

    A missing default file means no overrides. Raises ConfigError for a file that cannot be read or does
    not have that shape.
    """
    if path is None and not DEFAULT_MODELS_PATH.exists():
        return {}
    path = Path(path) if path is not None else DEFAULT_MODELS_PATH
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("models"), dict):
            raise ValueError('expected {"version": 1, "models": {...}}')
        return limit_overrides(data["models"])
    except (OSError, UnicodeError, ValueError) as error:
        raise ConfigError(f"cannot load model limits {path}: {error}") from error


def chat_stream(
    messages: list[dict],
    model: str,
    *,
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float = 120,
    max_retries: int = DEFAULT_MAX_RETRIES,
    on_attempt: AttemptObserver | None = None,
    **params,
) -> Iterator[str]:
    """Send a streaming chat request and return an iterator over the raw SSE lines.

    Settings are checked right away, so a missing API key fails on this call.
    The request itself is sent when you start iterating.

    The iterator holds the HTTP connection until it is exhausted or closed. If
    you may stop early, close it yourself; `with contextlib.closing(...)` does so
    on every way out of the block.

    `timeout` works as in `chat()`: it bounds the wait for each line, not the
    whole stream, so a long answer that keeps arriving never times out. Retries
    work as in `chat()`, but only until the stream starts. By default the request
    asks for usage in the final chunk. `stream_options={"include_usage": False}`
    opts out; `stream_options=None` omits the option for endpoints that reject it.
    `on_attempt` runs when iteration starts and on every open retry. Its receipt
    observes cumulative usage and finishes on exhaustion, failure or close.
    """
    # Not a generator itself: a generator runs none of its body until the first
    # `next()`, which would delay errors from _build_request to the `for` loop.
    req = _build_request(messages, model, True, base_url, api_key, params)
    _check_retry_options(max_retries)
    return _stream_lines(req, timeout, max_retries, on_attempt)


def _stream_lines(
    req: urllib.request.Request, timeout: float, max_retries: int, on_attempt: AttemptObserver | None = None
) -> Iterator[str]:
    on_attempt = observer_series(on_attempt)
    body = json.loads(req.data) if on_attempt is not None else {}

    def dispatch():
        with translate_errors():
            return opener.open(req, timeout=timeout)

    # Only opening the stream is retried: once lines have been handed out, sending
    # the request again would repeat text the caller has already shown.
    response, receipt = _with_retries(dispatch, max_retries, on_attempt, body)
    capture = StreamCapture(receipt)
    yield from observed_lines(_response_lines(response, capture), receipt,
                              http_status=getattr(response, 'status', None), capture=capture)


def reject_stream_body(body: str, content_type: str) -> None:
    """Raise the provider error or ExtractionError for a complete body returned instead of SSE."""
    try:
        check_error(parse(body), body)
    except ExtractionError:
        pass
    raise ExtractionError(f"expected text/event-stream, got {content_type}: {body[:200]}")


def _response_lines(resp, capture=None) -> Iterator[str]:
    with translate_errors(), resp:
        content_type = resp.headers.get_content_type()
        if content_type != "text/event-stream":
            # Not a stream at all: most likely an error reported as plain JSON, or a proxy's HTML page.
            body = _decode(resp.read())
            if capture is not None:
                capture.body(body, content_type)
            reject_stream_body(body, content_type)
        # read1() returns whatever has arrived, so each line is handed on as soon as
        # its line end does, instead of waiting for a buffer to fill.
        for line in _split_lines(iter(lambda: resp.read1(65536), b"")):
            yield _decode(line)
        if resp.length:  # Content-Length promised more bytes than arrived
            raise APIConnectionError(f"connection closed with {resp.length} bytes of the body missing")


# ---- retries ----

def _check_retry_options(max_retries) -> None:
    if type(max_retries) is not int or max_retries < 0:
        raise ValueError("max_retries must be a nonnegative integer")


def _with_retries(dispatch: Callable[[], T], max_retries: int, observer: AttemptObserver | None,
                  body: dict, *, status=None) -> tuple[T, AttemptReceipt | None]:
    """Retry only transport failures; admission and observation errors propagate without another dispatch."""
    for retries in range(max_retries + 1):
        receipt = begin_attempt(observer, body)
        try:
            return dispatch(), receipt
        except BaseException as error:
            code = status() if status is not None else None
            if code is None and isinstance(error, APIStatusError):
                code = error.status
            record_error(receipt, error, http_status=code)
            if (not isinstance(error, (APIConnectionError, APIStatusError))
                    or retries == max_retries or not _should_retry(error)):
                raise
            delay = _backoff(error, retries)
            log.warning("%s; retrying in %.1fs (%d/%d)", error, delay, retries + 1, max_retries)
            _sleep(delay)


def _should_retry(error: APIConnectionError | APIStatusError) -> bool:
    if isinstance(error, APIConnectionError):
        return True
    should = error.headers.get("x-should-retry")  # the server's own verdict wins
    if should in ("true", "false"):
        return should == "true"
    return error.status in (408, 409, 429) or error.status >= 500


def _retry_after(error: APIConnectionError | APIStatusError) -> float | None:
    """Seconds from `retry-after-ms` or `retry-after` (a number or an HTTP date)."""
    headers = getattr(error, "headers", {})
    for name, scale in (("retry-after-ms", 0.001), ("retry-after", 1)):
        value = headers.get(name)
        if value is None:
            continue
        try:
            seconds = float(value) * scale
        except ValueError:
            try:
                when = email.utils.parsedate_to_datetime(value)
            except (TypeError, ValueError):
                continue
            seconds = (when - datetime.now(timezone.utc)).total_seconds()
        if math.isfinite(seconds) and seconds > 0:
            return seconds
    return None


def _backoff(error: APIConnectionError | APIStatusError, retries: int) -> float:
    after = _retry_after(error)
    if after is not None and after <= MAX_RETRY_AFTER:
        return after
    delay = min(INITIAL_RETRY_DELAY * 2 ** retries, MAX_RETRY_DELAY)
    return delay * (1 - 0.25 * random())  # jitter, so that many clients do not retry in step


class ModelClient(Protocol):
    """Where a run's requests go: raw Chat Completions text in, as `chat()` and `chat_stream()` return it.

    `Client` sends them over HTTP and `ScriptedClient` answers them offline; the
    loop, compaction and subagents work with either.
    """

    def chat(self, messages: list[dict], model: str, **params) -> str: ...

    def chat_stream(self, messages: list[dict], model: str, **params) -> Iterator[str]: ...

    def context_window(self, model: str) -> int | None: ...

    # Optional: `limits(model) -> ModelLimits`, all three limits; a client without it is asked context_window().


@dataclass(frozen=True)
class ModelOrigin:
    """Runtime-owned request identity: the actual Session, purpose and a snapshot read at dispatch.

    Summary snapshots are frozen before entering a worker. An optional audit callback records control
    metadata on the actual Run. This descriptor never joins the provider request body.
    An optional control callback supplies the foreground runtime's pre-dispatch checkpoint.
    """

    owner: object
    purpose: str
    snapshot: Callable[[], object]
    audit: Callable[[dict], None] | None = None
    control: Callable[[], dict] | None = None


def origin_client(client: ModelClient, owner, purpose: str, snapshot: Callable, audit=None,
                  control=None) -> ModelClient:
    """Bind an optional host client extension to a runtime origin; ordinary clients pass through unchanged."""
    bind = getattr(client, 'with_origin', None)
    return bind(ModelOrigin(owner, purpose, snapshot, audit, control)) if bind is not None else client


class Client:
    """Connection settings for an OpenAI-compatible API, and the requests sent with them.

    Unset `base_url` and `api_key` are read from the environment when a request
    is sent. A run, its compaction and its subagents all request through a client,
    so their own options are only about the run and the request body.
    `on_attempt` can bind them to a shared allowance; it observes every physical
    attempt and keeps summary accounting independent of runtime collection.
    `limits` maps model ids to what this endpoint allows them, overriding the model
    list field by field: a window in tokens, or a dict with any of "context_window",
    "max_input" and "max_output".
    """

    def __init__(self, base_url: str | None = None, api_key: str | None = None, *, timeout: float = 120,
                 max_retries: int = DEFAULT_MAX_RETRIES, on_attempt: AttemptObserver | None = None,
                 limits: dict | None = None):
        _check_retry_options(max_retries)
        self.base_url, self.api_key, self.timeout, self.max_retries = base_url, api_key, timeout, max_retries
        self.on_attempt = on_attempt
        self.overrides = limit_overrides(limits)

    def with_observer(self, bind: Callable[[AttemptObserver | None], AttemptObserver]):
        """Return an independent client whose observer wraps the current one, preserving transport policy."""
        client = copy(self)
        client.on_attempt = bind(self.on_attempt)
        return client

    def chat(self, messages: list[dict], model: str, **params) -> str:
        return chat(messages=messages, model=model, base_url=self.base_url, api_key=self.api_key,
                    timeout=self.timeout, max_retries=self.max_retries, on_attempt=self.on_attempt, **params)

    def chat_stream(self, messages: list[dict], model: str, **params) -> Iterator[str]:
        return chat_stream(messages=messages, model=model, base_url=self.base_url, api_key=self.api_key,
                           timeout=self.timeout, max_retries=self.max_retries, on_attempt=self.on_attempt, **params)

    def limits(self, model: str) -> ModelLimits:
        """The overrides for `model`, with what they leave unknown read from the model list. The list is
        not read when the overrides give the window and the output limit; when it cannot be read, the
        overrides alone are returned, and with none an APIError is raised. The window is `context_window`'s."""
        return replace(self._limits(model), window=self.context_window(model))

    def _limits(self, model: str) -> ModelLimits:
        given = self.overrides.get(model, ModelLimits())
        if given.window is not None and given.output is not None:
            return given
        try:
            return given.over(model_limits(model, base_url=self.base_url, api_key=self.api_key,
                                           timeout=min(self.timeout, 30)))
        except APIError:
            if given == ModelLimits():
                raise
            return given

    def context_window(self, model: str) -> int | None:
        return self._limits(model).window


class ScriptedClient:
    """A client answered by functions instead of the network, for offline runs and tests.

    `respond(messages=..., model=..., **params)` returns what the API would send: a
    JSON body for `chat()`, and SSE lines for `chat_stream()` unless `stream`
    answers those. `windows` maps model ids to the context windows to report, or
    is a function of the model id; `limits` gives all three limits as `Client` takes them.
    `on_attempt` observes each scripted dispatch with the same receipt protocol
    as Client, including lazy stream admission and incomplete usage on close.
    """

    def __init__(self, respond: Callable, *, stream: Callable | None = None,
                 windows: dict[str, int] | Callable[[str], int | None] | None = None,
                 on_attempt: AttemptObserver | None = None, limits: dict | None = None):
        self._chat, self._stream = respond, stream if stream is not None else respond
        self._windows = windows if callable(windows) else dict(windows or {}).get
        self.on_attempt = on_attempt
        self.overrides = limit_overrides(limits)

    def with_observer(self, bind: Callable[[AttemptObserver | None], AttemptObserver]):
        """Return an independent scripted client; retain callbacks, windows and the existing observer policy."""
        client = copy(self)
        client.on_attempt = bind(self.on_attempt)
        return client

    def chat(self, messages: list[dict], model: str, **params) -> str:
        body = chat_body(messages, model, False, params)
        return observed_call(
            lambda: self._chat(messages=messages, model=model, **params), body, observer_series(self.on_attempt)
        )

    def chat_stream(self, messages: list[dict], model: str, **params) -> Iterator[str]:
        if self.on_attempt is None:
            return self._stream(messages=messages, model=model, **params)
        body = chat_body(messages, model, True, params)
        return observed_stream(lambda: self._stream(messages=messages, model=model, **params), body, self.on_attempt)

    def limits(self, model: str) -> ModelLimits:
        return replace(self.overrides.get(model, ModelLimits()), window=self.context_window(model))

    def context_window(self, model: str) -> int | None:
        given = self.overrides.get(model, ModelLimits()).window
        return given if given is not None else self._windows(model)
