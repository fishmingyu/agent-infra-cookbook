"""A bounded, synchronous chat -> tools -> feedback loop."""

from copy import deepcopy
from dataclasses import dataclass, field
import json
from typing import Callable, Generator, Iterable, Iterator

from agent.client import DEFAULT_MAX_RETRIES, _check_retry_options, chat, chat_stream
from agent.errors import (APIError, APIStatusError, AgentError, Cancelled, ExtractionError, MaxTurnsExceeded,
                          context_limit_error, output_limit_error)
from agent.extract import check_tool_calls, extract_response
from agent.stream import StreamAccumulator, iter_sse_data
from agent.tools import ToolRegistry


@dataclass
class AgentResult:
    content: str
    messages: list[dict]
    turns: int
    usage: list[dict | None]
    model: str | None = None
    reasoning: str | None = None
    compacted: bool = False  # the session was compacted during or after this run
    compaction_usage: dict | None = None  # usage of the last summary request, if one was made
    compactions: list[dict | None] = field(default_factory=list)  # usage of every summary request, in order
    subagents: list[dict] = field(default_factory=list)  # records of subagents reported during this run


def check_run_options(max_turns: int = 10, approve=None, max_retries=DEFAULT_MAX_RETRIES, cancel=None,
                      **params) -> None:
    """Reject invalid loop options before any request or session write."""
    if isinstance(max_turns, bool) or not isinstance(max_turns, int) or max_turns < 1:
        raise ValueError("max_turns must be a positive integer")
    if approve is not None and not callable(approve):
        raise TypeError("approve must be a function or None")
    if cancel is not None and not callable(getattr(cancel, "is_set", None)):
        raise TypeError("cancel must be a threading.Event or None")
    _check_retry_options(max_retries)
    if "stream" in params:
        raise TypeError("do not pass stream=; use run_agent() or stream_agent()")
    choices = params.get("n", 1)
    if type(choices) is not int or choices != 1:
        raise ValueError("run_agent requires single-choice responses")


def run_agent(
    messages: list[dict],
    model: str,
    tools: ToolRegistry,
    *,
    max_turns: int = 10,
    chat_fn: Callable | None = None,
    on_messages: Callable[[list[dict]], None] | None = None,
    approve: Callable[[dict], bool] | None = None,
    prepare: Callable | None = None,
    cancel=None,
    inbox: Callable[[], list[dict]] | None = None,
    **params,
) -> AgentResult:
    """Run until a final answer, or raise on limits, API errors or bad protocol.

    Tool exceptions are fed back so the model can correct a call. The client
    retries a failed request; an APIError that still reaches the loop propagates,
    and the loop never runs tools again. APIError and AgentError carry completed
    history in `messages`, excluding the failed or unexecuted response, and in
    `usage` one entry per response received, including one that failed its checks.
    `max_turns` bounds model requests; no tools run after the final budgeted turn.
    Input messages are copied. `chat_fn` permits offline tests with scripted replies
    and must treat the supplied history as read-only.
    `on_messages` receives each completed batch as soon as it exists: an assistant
    message with all its tool results, or the final answer. Its exceptions propagate.
    A KeyboardInterrupt during tool calls first hands over the batch so far, with an
    `Interrupted` result for each call left; it carries `messages`, `usage` and
    that `interrupted_batch` too.
    `approve(call)` decides whether a tool marked `needs_approval` runs; see
    `ToolRegistry.execute()`.
    `prepare(history, usage, models)` is a generator called before every request:
    `models` names the model of each response so far. It may yield events and
    returns the messages to send, such as a compacted view of `history`. The run's
    own history, result and errors always keep every message.
    `cancel`, a threading.Event, stops the run from another thread: it is checked
    before each request and each tool call, and then raises Cancelled after storing
    the batch so far like an interrupt. A tool can poll `cancel_requested()`.
    `inbox()` is called before each request; the messages it returns, such as
    subagent notifications, join the history and go to `on_messages` as a batch.
    """
    check_run_options(max_turns, approve, cancel=cancel, **params)
    request = chat if chat_fn is None else chat_fn
    turns = _turns(messages, model, tools, max_turns, request, on_messages, params, stream=False,
                   approve=approve, prepare=prepare, cancel=cancel, inbox=inbox)
    while True:
        try:
            next(turns)  # the events matter only when streaming
        except StopIteration as done:
            return done.value


def stream_agent(
    messages: list[dict],
    model: str,
    tools: ToolRegistry,
    *,
    max_turns: int = 10,
    chat_fn: Callable | None = None,
    on_messages: Callable[[list[dict]], None] | None = None,
    approve: Callable[[dict], bool] | None = None,
    prepare: Callable | None = None,
    cancel=None,
    inbox: Callable[[], list[dict]] | None = None,
    **params,
) -> Iterator[dict]:
    """Run like `run_agent()`, streaming each response, and yield what happens as events.

        {"type": "reasoning" | "content" | "refusal", "text": ...}   pieces as they arrive
        {"type": "tool_call", "call": ...}       a complete call, before it runs
        {"type": "tool_result", "message": ...}  the tool message it produced
        {"type": "done", "result": AgentResult}  last

    Storage, limits and errors are those of `run_agent()`. Options are checked on
    this call; requests start when you iterate. `chat_fn` stands in for
    `chat_stream()` and returns SSE lines. Close the iterator if you stop early.
    All calls in a response are announced before any tools run. The whole batch
    is executed and handed to `on_messages` before any tool result is yielded.
    """
    check_run_options(max_turns, approve, cancel=cancel, **params)
    request = chat_stream if chat_fn is None else chat_fn
    return _with_done(_turns(messages, model, tools, max_turns, request, on_messages,
                             params, stream=True, approve=approve, prepare=prepare, cancel=cancel,
                             inbox=inbox))


def _with_done(turns: Generator[dict, None, AgentResult]) -> Iterator[dict]:
    result = yield from turns
    yield {"type": "done", "result": result}


def _turns(messages, model, tools, max_turns, request, on_messages, params, *, stream, approve, prepare,
           cancel=None, inbox=None):
    """The loop shared by both modes. Yields events and returns the AgentResult."""
    history = deepcopy(messages)
    usage: list[dict | None] = []
    models: list[str | None] = []  # the model of each response, which a router can vary
    definitions = tools.definitions()
    options = {**params, **({"tools": definitions} if definitions else {})}
    asking: list[dict] = []  # the call whose approval is being asked, so an interrupt there did not run it

    def ask(call: dict) -> bool:
        asking.append(call)
        answer = approve(call)
        asking.clear()
        return answer

    try:
        for turn in range(1, max_turns + 1):
            if cancel is not None and cancel.is_set():
                raise Cancelled("the run was cancelled before a model request")
            arrived = inbox() if inbox is not None else []
            if arrived:
                history.extend(arrived)
                if on_messages is not None:
                    on_messages(arrived)
            sent = history if prepare is None else (yield from prepare(history, usage, models))
            try:
                if stream:
                    result = yield from _streamed_response(request(messages=sent, model=model, **options))
                else:
                    result = extract_response(request(messages=sent, model=model, **options), include_message=True)
            except (APIError, KeyboardInterrupt) as error:
                partial = getattr(error, "partial", None)
                if isinstance(partial, dict) and partial.get("usage") is not None:
                    usage.append(partial["usage"])
                if isinstance(error, APIStatusError):
                    refused = context_limit_error(error) or output_limit_error(error)
                    if refused is not None:
                        raise refused from error
                raise
            usage.append(result["usage"])  # a response that fails the checks below was still billed
            models.append(result["model"])
            message = result["message"]
            if message.get("role") != "assistant":
                raise ExtractionError("expected an assistant message")
            answer, calls = result["content"], result["tool_calls"]
            finish = result["finish_reason"]
            if finish not in ("stop", "tool_calls"):
                raise AgentError(f"model did not finish normally: {finish}")
            if result["refusal"]:
                raise AgentError(f"model refused: {result['refusal']}")
            if calls and turn == max_turns:
                raise MaxTurnsExceeded(history, max_turns, pending_calls=calls)
            if not calls:
                if finish != "stop":
                    raise AgentError(f"model stopped without a final answer: {finish}")
                if not answer:
                    raise AgentError("model stopped without final answer text")
            for call in calls:
                yield {"type": "tool_call", "call": call}
            # No yield between executing tools and recording their complete batch.
            results = []
            try:
                for call in calls:
                    if cancel is not None and cancel.is_set():
                        raise Cancelled("the run was cancelled during a tool batch")
                    results.append(tools.execute(call, ask if approve is not None else None, cancel))
            except (KeyboardInterrupt, Cancelled) as error:
                # Record what ran, so a resumed request neither repeats nor forgets it.
                left = calls[len(results):]
                if isinstance(error, Cancelled):
                    unfinished = _unfinished(left, "Cancelled", CANCELLED, CANCELLED)
                else:
                    unfinished = _unfinished(left, "Interrupted", AT_APPROVAL if asking else INTERRUPTED, NOT_STARTED)
                batch = [message, *results, *unfinished]
                history.extend(batch)
                if on_messages is not None:
                    on_messages(batch)
                error.interrupted_batch = batch
                raise
            batch = [message, *results]
            history.extend(batch)
            if on_messages is not None:
                on_messages(batch)
            for tool_message in batch[1:]:
                yield {"type": "tool_result", "message": tool_message}
            if calls:
                continue
            return AgentResult(
                answer, history, turn, usage,
                model=result["model"], reasoning=result["reasoning"],
            )
    except (APIError, AgentError, KeyboardInterrupt) as error:
        error.messages = history
        error.usage = usage
        raise


INTERRUPTED = "the user interrupted the run on purpose while this call was running; it may have partially executed"
AT_APPROVAL = "the user interrupted the run on purpose at this call's approval prompt; it did not run"
NOT_STARTED = "the user interrupted the run on purpose before this call started; it did not run"


CANCELLED = "the run was cancelled before this call started; it did not run"  # checked between calls


def _unfinished(calls: list[dict], kind: str, first: str, rest: str) -> list[dict]:
    """Tool messages for the calls a stop left without a result: `first` for the one it caught."""
    return [{"role": "tool", "tool_call_id": call["id"], "content": json.dumps(
        {"error": {"type": kind, "message": first if index == 0 else rest}})}
        for index, call in enumerate(calls)]


def _streamed_response(lines: Iterable[str]) -> Generator[dict, None, dict]:
    """Yield the text pieces of one streamed response; return it shaped like `extract_response()`."""
    accumulator = StreamAccumulator()
    try:
        for chunk in iter_sse_data(lines):  # closes `lines` however it ends
            for kind, text in accumulator.feed(chunk).items():
                if text:
                    yield {"type": kind, "text": text}
        result = accumulator.result()
        check_tool_calls(result["tool_calls"])
        result["message"] = accumulator.message()
        return result
    except (APIError, KeyboardInterrupt) as error:
        if getattr(error, "partial", None) is None:
            error.partial = accumulator.result()
        raise
