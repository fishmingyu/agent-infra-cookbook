"""The agent loop: request a response, run its tool calls, feed the results back, repeat.

`run_agent()` runs to the end and `stream_agent()` yields what happens as events.
Both drive one `Loop`, so equivalent responses leave equivalent history.
"""

from copy import deepcopy
from dataclasses import dataclass, field
import json
from typing import Callable, Generator, Iterator

from agent.errors import APIError, AgentError, Cancelled, ExtractionError, MaxTurnsExceeded
from agent.messages import model_messages
from agent.model.client import Client, ModelClient
from agent.model.response import Response, respond
from agent.tools.registry import ToolRegistry


@dataclass
class Run:
    """What one run has done. It is the result when the run finishes, and `error.run` when it stops early."""

    messages: list[dict]  # the input, then each completed batch
    usage: list[dict | None] = field(default_factory=list)  # one entry per response received, even a rejected one
    models: list[str | None] = field(default_factory=list)  # the model that answered each one, which a router varies
    content: str | None = None  # the final answer
    reasoning: str | None = None

    @property
    def turns(self) -> int:
        return len(self.models)

    @property
    def model(self) -> str | None:
        return self.models[-1] if self.models else None


class Loop:
    """The settings of a run: model, tools, budget, and the hooks a runtime plugs in.

    `max_turns` bounds model requests; no tools run after the last one. `approve(call)`
    decides whether a tool marked `needs_approval` runs. `cancel`, a threading.Event,
    stops the run from another thread: it is checked before each request and each
    tool call. The hooks:

        inbox()          entries that arrived from outside the conversation, such as
                         subagent notices; they join the history before each request
        prepare(run)     a generator called before each request: it may yield events
                         and returns the messages to send, such as a compacted view
        on_messages(b)   each completed batch, as soon as it exists; its errors propagate

    Requests go through `client`: by default a `Client` that reads the environment,
    or a `ScriptedClient` for offline runs. `params` join the request body, such
    as `temperature` or `max_tokens`.
    """

    def __init__(self, model: str, tools: ToolRegistry, *, stream: bool, client: ModelClient | None = None,
                 max_turns: int = 10,
                 approve: Callable[[dict], bool] | None = None, cancel=None, prepare: Callable | None = None,
                 inbox: Callable[[], list[dict]] | None = None,
                 on_messages: Callable[[list[dict]], None] | None = None, **params):
        if max_turns < 1:
            raise ValueError("max_turns must be a positive integer")  # no request would be made, nor an answer
        if params.get("n", 1) != 1:
            raise ValueError("the loop reads one choice per response; n must be 1")
        self.model, self.tools, self.stream = model, tools, stream
        self.client = client if client is not None else Client()
        self.max_turns, self.approve, self.cancel = max_turns, approve, cancel
        self.prepare, self.inbox, self.on_messages = prepare, inbox, on_messages
        definitions = tools.definitions()
        self.params = {**params, **({"tools": definitions} if definitions else {})}
        self._asking = False  # an interrupt at an approval prompt means that call did not run

    def run(self, run: Run) -> Generator[dict, None, Run]:
        """Yield the run's events and return it finished; an error that stops it carries it as `run`."""
        try:
            for turn in range(1, self.max_turns + 1):
                self._stop_if_cancelled("before a model request")
                if self.inbox is not None:
                    self._commit(run, self.inbox())
                sent = model_messages(run.messages) if self.prepare is None else (yield from self.prepare(run))
                response = yield from self._respond(run, sent)
                calls = response.tool_calls
                if not calls:
                    self._commit(run, [response.message])
                    run.content, run.reasoning = response.content, response.reasoning
                    return run
                if turn == self.max_turns:
                    raise MaxTurnsExceeded(self.max_turns, pending_calls=calls)
                for call in calls:
                    yield {"type": "tool_call", "call": call}
                batch = self._execute(run, response.message, calls)  # no yield until it is recorded
                for message in batch[1:]:
                    yield {"type": "tool_result", "message": message}
        except (APIError, AgentError, KeyboardInterrupt) as error:
            error.run = run
            raise

    def _respond(self, run: Run, sent: list[dict]) -> Generator[dict, None, Response]:
        """Request one response, record its usage and model, and reject one the loop cannot use."""
        try:
            response = yield from respond(self.client, sent, self.model, stream=self.stream, **self.params)
        except (APIError, KeyboardInterrupt) as error:
            partial = getattr(error, "partial", None)
            if partial and partial.get("usage") is not None:
                run.usage.append(partial["usage"])
            raise
        run.usage.append(response.usage)  # billed even when the checks below reject it
        run.models.append(response.model)
        _check_response(response)
        return response

    def _execute(self, run: Run, message: dict, calls: list[dict]) -> list[dict]:
        """Run the calls in order and record their batch, also when a stop cuts it short."""
        results = []
        try:
            for call in calls:
                self._stop_if_cancelled("during a tool batch")
                results.append(self.tools.execute(call, self._ask if self.approve is not None else None, self.cancel))
        except (KeyboardInterrupt, Cancelled) as error:
            # Record what ran, so a resumed request neither repeats nor forgets it.
            self._commit(run, [message, *results, *_unfinished(calls[len(results):], error, self._asking)])
            raise
        batch = [message, *results]
        self._commit(run, batch)
        return batch

    def _ask(self, call: dict) -> bool:
        self._asking = True
        answer = self.approve(call)
        self._asking = False
        return answer

    def _commit(self, run: Run, batch: list[dict]) -> None:
        if batch:
            run.messages.extend(batch)
            if self.on_messages is not None:
                self.on_messages(batch)

    def _stop_if_cancelled(self, when: str) -> None:
        if self.cancel is not None and self.cancel.is_set():
            raise Cancelled(f"the run was cancelled {when}")


def run_agent(messages: list[dict], model: str, tools: ToolRegistry, **options) -> Run:
    """Run until a final answer, or raise on limits, API errors or bad protocol.

    Tool exceptions are fed back so the model can correct a call. The client
    retries a failed request; an APIError that still reaches the loop stops it.
    Input messages are copied. See `Loop` for the options and hooks, and
    docs/reference/agent-loop.md for what an error's `run` holds.
    """
    loop = Loop(model, tools, stream=False, **options)
    return finish(loop.run(Run(deepcopy(messages))))


def stream_agent(messages: list[dict], model: str, tools: ToolRegistry, **options) -> Iterator[dict]:
    """Run like `run_agent()`, streaming each response, and yield what happens as events.

        {"type": "reasoning" | "content" | "refusal", "text": ...}   pieces as they arrive
        {"type": "tool_call", "call": ...}       a complete call, before it runs
        {"type": "tool_result", "message": ...}  the tool message it produced
        {"type": "done", "result": Run}          last

    Options are checked on this call; requests start when you iterate. Close
    the iterator if you stop early. All calls in a response are announced before
    any tool runs, and the whole batch is recorded before any result is yielded.
    """
    loop = Loop(model, tools, stream=True, **options)
    return with_done(loop.run(Run(deepcopy(messages))))


def finish(events: Generator):
    """Drive a run's events to the end, discarding them, and return the run."""
    while True:
        try:
            next(events)
        except StopIteration as done:
            return done.value


def with_done(events: Generator) -> Iterator[dict]:
    run = yield from events
    yield {"type": "done", "result": run}


def _check_response(response: Response) -> None:
    """Stop rules: a usable response finishes normally, refuses nothing, and calls tools or answers."""
    if response.message.get("role") != "assistant":
        raise ExtractionError("expected an assistant message")
    if response.finish_reason not in ("stop", "tool_calls"):
        raise AgentError(f"model did not finish normally: {response.finish_reason}")
    if response.refusal:
        raise AgentError(f"model refused: {response.refusal}")
    if not response.tool_calls:
        if response.finish_reason != "stop":
            raise AgentError(f"model stopped without a final answer: {response.finish_reason}")
        if not response.content:
            raise AgentError("model stopped without final answer text")


INTERRUPTED = "the user interrupted the run on purpose while this call was running; it may have partially executed"
AT_APPROVAL = "the user interrupted the run on purpose at this call's approval prompt; it did not run"
NOT_STARTED = "the user interrupted the run on purpose before this call started; it did not run"
CANCELLED = "the run was cancelled before this call started; it did not run"  # checked between calls


def _unfinished(calls: list[dict], stop: BaseException, at_approval: bool) -> list[dict]:
    """Tool messages for the calls a stop left without a result; the first is the one it caught."""
    if isinstance(stop, Cancelled):
        kind, first, rest = "Cancelled", CANCELLED, CANCELLED
    else:
        kind, first, rest = "Interrupted", AT_APPROVAL if at_approval else INTERRUPTED, NOT_STARTED
    return [{"role": "tool", "tool_call_id": call["id"], "content": json.dumps(
        {"error": {"type": kind, "message": first if index == 0 else rest}})}
        for index, call in enumerate(calls)]

