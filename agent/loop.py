"""The agent loop: request a response, run its tool calls, feed the results back, repeat.

`run_agent()` runs to the end and `stream_agent()` yields what happens as events.
Both drive one `Loop`, so equivalent responses leave equivalent history. A `Hook`
changes what one request sends, or which tool calls run, without changing history.
"""

import contextvars
from copy import deepcopy
from dataclasses import dataclass, field, replace
import json
import threading
from typing import Callable, Generator, Iterable, Iterator, Protocol, runtime_checkable

from agent.errors import APIError, AgentError, Cancelled, ContextLimitExceeded, ExtractionError, MaxTurnsExceeded
from agent.messages import model_messages, notice
from agent.model.client import Client, ModelClient, ModelLimits, client_limits
from agent.model.output import check_schema, parse_output, response_format
from agent.model.response import Response, respond
from agent.tools.registry import ToolRegistry, cancellation


@dataclass
class Run:
    """What one run has done. It is the result when the run finishes, and `error.run` when it stops early."""

    messages: list[dict]  # the input, then each completed batch
    usage: list[dict | None] = field(default_factory=list)  # one entry per response received, even a rejected one
    models: list[str | None] = field(default_factory=list)  # the model that answered each one, which a router varies
    content: str | None = None  # the final answer
    reasoning: str | None = None
    output: object = None  # the final answer decoded, when the run has an output schema
    context_ratio: float = 1.0  # a session run's size of a request: its estimate times this, plus the offset
    context_offset: int = 0
    audit: list[dict] = field(default_factory=list)  # execution metadata and extension observations, not model context

    @property
    def turns(self) -> int:
        return len(self.models)

    @property
    def model(self) -> str | None:
        return self.models[-1] if self.models else None


@dataclass
class Request:
    """One model request as hooks see it. A change lasts for this request only; the history stays as it was."""

    system: str  # the system prompt; empty sends none
    messages: list[dict]  # what the model will see of the conversation, as chat messages
    tools: ToolRegistry  # the tools offered; a call to any other is answered as an unknown tool
    model: str
    params: dict  # join the request body, such as temperature or response_format
    run: Run  # what the run has done so far
    context: object = None  # what the caller passed as the run's `context`
    system_message: dict | None = field(default=None, repr=False)  # the system message as given, sent unless changed
    recovery: bool = False  # prepared only to finish a recorded tool batch: no model request is sent
    limits: Callable[[str], ModelLimits] | None = field(default=None, repr=False)  # what a model allows; see Loop

    def chat_messages(self) -> list[dict]:
        if self.system_message is not None and self.system_message["content"] == self.system:
            return [self.system_message, *self.messages]  # as the caller wrote it, with any other fields
        return [{"role": "system", "content": self.system}, *self.messages] if self.system else list(self.messages)


class Hook:
    """Change what a run sends and runs, but not what it records. Override the methods you need.

        before_request(request)               the request to send: another system prompt, extra
                                              messages, fewer tools, another model or more params
        before_tool(name, arguments, request) None to go on, or the reason to refuse the call;
                                              it sees the calls that would run, before approval
        after_tool(call, message, request)    the tool message to record, such as one with secrets masked

    `request` is the request whose response made the call. Hooks run in order, each
    on what the one before returned. Build new lists and dicts instead of changing
    those you are given, which may be the run's history. `arguments` are the model's,
    decoded but not checked against the schema. A tool hook that raises refuses the
    call, or replaces its result with the error, so the batch is still recorded; an
    exception from `before_request` stops the run before that request. Durable
    recovery also prepares current dispatch policy through before_request before
    executing a recorded batch; that request has `recovery` set and is never sent.
    """

    def before_request(self, request: Request) -> Request:
        return request

    def before_tool(self, name: str, arguments: dict, request: Request) -> str | None:
        return None

    def after_tool(self, call: dict, message: dict, request: Request) -> dict:
        return message


@runtime_checkable
class ToolCheckpoint(Protocol):
    """Journal a validated tool batch separately from complete conversation history.

    begin() stores the assistant and offered definitions before call announcements.
    claim() returns an already recorded result, or durably marks an attempt before
    returning None. record() stores the filtered result before the next call, and
    saved() reads it without claiming an attempt, as settling a cancellation does.
    pending() returns an unfinished {message, tools} batch after a restart.
    The on_messages callback must atomically publish the complete batch and retire
    its pending checkpoint. Streamed text remains speculative progress. An Agent
    session that is also a checkpoint journals every run that uses it.
    """

    def pending(self) -> dict | None: ...
    def begin(self, message: dict, tools: list[dict]) -> None: ...
    def claim(self, call: dict) -> dict | None: ...
    def saved(self, call: dict) -> dict | None: ...
    def record(self, call: dict, message: dict) -> None: ...


class Loop:
    """The settings of a run: model, tools, budget, and the hooks a runtime plugs in.

    `max_turns` bounds model requests; no tools run after the last one. `approve(call)`
    decides whether a tool marked `needs_approval` runs. `cancel`, a threading.Event,
    stops the run from another thread: it is checked before each request and each
    tool call. `hooks` are `Hook`s; they and the tools, through `run_context()`, see
    `context`. With `output_schema`, a JSON schema, requests ask for an answer that
    matches it, and one that does not is sent back with what is wrong, within
    `max_turns`; the run's `output` holds the decoded answer. A runtime plugs in:

        inbox()          entries that arrived from outside the conversation, such as
                         subagent notices; they join the history before each request
        inputs(phase)    admitted user inputs: steering at "request", or steering/follow-up at "idle"
                         after a committed valid answer. Return at most one selected input;
                         selection never splits a tool batch or resets the request budget.
        prepare(run)     a generator called before each request: it may yield events
                         and returns the messages to send, such as a compacted view;
                         hooks change what it returns
        recheck(run, request, sent)
                         a generator called after the hooks: it returns new messages
                         to build the request from again, such as a view compacted
                         for what the hooks added; the rebuilt request is checked
                         again until it returns None to send it as it is
        overflow(run, error)
                         a generator called when the API refuses a request as too
                         large (ContextLimitExceeded): it returns smaller messages
                         to send that request once more, such as a compacted
                         view, or None to let the error stop the run
        on_messages(b)   persist each completed batch before it enters Run.messages; errors propagate
        continuing(run) True to finish a previously prepared request before selecting inputs or draining inbox
        on_response(run) persist received usage/model metadata before response checks or tool dispatch
        on_history(run)  observe a successfully published complete batch, after Run.messages is current
        checkpoint       optional ToolCheckpoint; recover pending work, journal intent and checked results
        limits(model)    a model's ModelLimits, which each Request carries for a hook choosing where to send it;
                         without it, the client is asked and an unreachable list means unknown limits

    Requests go through `client`: by default a `Client` that reads the environment,
    or a `ScriptedClient` for offline runs. `params` join the request body, such
    as `temperature` or `max_tokens`.
    """

    def __init__(self, model: str, tools: ToolRegistry, *, stream: bool, client: ModelClient | None = None,
                 max_turns: int = 10,
                 approve: Callable[[dict], bool] | None = None, cancel=None, hooks: Iterable[Hook] = (),
                 context=None, output_schema: dict | None = None, prepare: Callable | None = None,
                 recheck: Callable | None = None, overflow: Callable | None = None,
                 inbox: Callable[[], list[dict]] | None = None,
                 inputs: Callable[[str], list[dict]] | None = None,
                 on_messages: Callable[[list[dict]], None] | None = None,
                 continuing: Callable[[Run], bool] | None = None,
                 on_response: Callable[[Run], None] | None = None,
                 on_history: Callable[[Run], None] | None = None,
                 checkpoint: ToolCheckpoint | None = None,
                 limits: Callable[[str], ModelLimits] | None = None, **params):
        if max_turns < 1:
            raise ValueError("max_turns must be a positive integer")  # no request would be made, nor an answer
        if params.get("n", 1) != 1:
            raise ValueError("the loop reads one choice per response; n must be 1")
        self.model, self.tools, self.stream = model, tools, stream
        self.client = client if client is not None else Client()
        self.max_turns, self.approve, self.cancel = max_turns, approve, cancel
        self.hooks, self.context, self.output_schema = list(hooks), context, output_schema
        self.prepare, self.recheck, self.inbox, self.on_messages = prepare, recheck, inbox, on_messages
        self.overflow = overflow
        self.continuing, self.on_response, self.on_history = continuing, on_response, on_history
        self.inputs = inputs
        self.checkpoint = checkpoint
        self.limits = limits if limits is not None else self._client_limits
        if output_schema is not None:
            check_schema(output_schema)  # a reference the check cannot follow would let any answer pass
            params.setdefault("response_format", response_format(output_schema))
        self.params = params
        self._stage: str | None = None  # "check" or "approval": an interrupt there means the call did not run

    def run(self, run: Run) -> Generator[dict, None, Run]:
        """Yield the run's events and return it finished; an error that stops it carries it as `run`."""
        try:
            if self.checkpoint is not None and (pending := self.checkpoint.pending()) is not None:
                # Rebuild current permissions, retaining the original offered capability boundary.
                request = self.prepare_request(run, model_messages(run.messages), recovery=True)
                offered = {tool["function"]["name"]: tool for tool in pending["tools"]}
                names = []
                for tool in request.tools.definitions():
                    name = tool["function"]["name"]
                    if name in offered:
                        if json.loads(json.dumps(tool)) != offered[name]:  # as stored: a tuple reads back a list
                            raise ValueError(f"pending tool definition changed: {name}")
                        names.append(name)
                request = replace(request, tools=request.tools.only(names))
                message = pending["message"]
                for call in message["tool_calls"]:
                    yield {"type": "tool_call", "call": call}
                batch = self._execute(run, message, message["tool_calls"], request)
                for result in batch[1:]:
                    yield {"type": "tool_result", "message": result}
            input_ready = False
            for turn in range(1, self.max_turns + 1):
                self._stop_if_cancelled("before a model request")
                continuing = self.continuing is not None and self.continuing(run)
                if not input_ready and not continuing:
                    yield from self._inputs(run, "request")
                input_ready = False
                if self.inbox is not None and not continuing:
                    self._commit(run, self.inbox())
                sent = model_messages(run.messages) if self.prepare is None else (yield from self.prepare(run))
                request = self.prepare_request(run, sent)
                if self.recheck is not None:
                    while (smaller := (yield from self.recheck(run, request, sent))) is not None:
                        self._stop_if_cancelled("while rebuilding a model request")
                        sent = smaller
                        request = self.prepare_request(run, smaller)
                try:
                    response = yield from self._respond(run, request)
                except ContextLimitExceeded as error:  # sent once more, smaller, if the runtime can make it so
                    smaller = None if self.overflow is None else (yield from self.overflow(run, error))
                    if smaller is None:
                        raise
                    self._stop_if_cancelled("before a model request")
                    request = self.prepare_request(run, smaller)
                    if self.recheck is not None:
                        sent = smaller
                        while (smaller := (yield from self.recheck(run, request, sent))) is not None:
                            self._stop_if_cancelled("while rebuilding a model request")
                            sent = smaller
                            request = self.prepare_request(run, smaller)
                    response = yield from self._respond(run, request)
                calls = response.tool_calls
                if not calls:
                    if self.output_schema is not None:
                        try:
                            run.output = parse_output(response.content, self.output_schema)
                        except ValueError as error:  # the model answered, but not as asked: say what is wrong
                            sent_back = notice(f"{OUTPUT_CHECK}{error}. {ANSWER_AGAIN}")
                            self._commit(run, [response.message, sent_back])
                            yield {"type": "output_rejected", "message": sent_back}  # the text so far was not it
                            if turn == self.max_turns:
                                raise MaxTurnsExceeded(self.max_turns) from error
                            continue
                    self._commit(run, [response.message])
                    if turn < self.max_turns and (yield from self._inputs(run, "idle")):
                        run.output = None
                        input_ready = True
                        continue
                    run.content, run.reasoning = response.content, response.reasoning
                    return run
                if turn == self.max_turns:
                    raise MaxTurnsExceeded(self.max_turns, pending_calls=calls)
                if self.checkpoint is not None:
                    self.checkpoint.begin(response.message, request.tools.definitions())
                for call in calls:
                    yield {"type": "tool_call", "call": call}
                batch = self._execute(run, response.message, calls, request)  # no yield until it is recorded
                for message in batch[1:]:
                    yield {"type": "tool_result", "message": message}
        except (Exception, KeyboardInterrupt) as error:
            error.run = run
            raise

    def _inputs(self, run: Run, phase: str) -> Generator[dict, None, bool]:
        """Commit an input selection before sending it; durable callbacks retain unacknowledged selections."""
        if self.inputs is None:
            return False
        self._stop_if_cancelled("before selecting a user input")
        entries = self.inputs(phase)
        self._stop_if_cancelled("before storing a user input")
        self._commit(run, entries)
        for entry in entries:
            yield {"type": "input", "message": entry}
        return bool(entries)

    def _client_limits(self, model: str) -> ModelLimits:
        try:
            return client_limits(self.client, model)
        except APIError:
            return ModelLimits()

    def prepare_request(self, run: Run, sent: list[dict], *, recovery: bool = False) -> Request:
        """Build current request policy for a view, without sending it; hooks may be called again on revalidation."""
        system, first = "", None
        if sent and sent[0]["role"] == "system" and isinstance(sent[0].get("content"), str):
            system, first, sent = sent[0]["content"], sent[0], sent[1:]
        request = Request(system, sent, self.tools, self.model, dict(self.params), run, self.context, first,
                          recovery, self.limits)
        with cancellation(self.cancel):
            for hook in self.hooks:
                request = hook.before_request(request)
        return request

    def _respond(self, run: Run, request: Request) -> Generator[dict, None, Response]:
        """Request one response, record its usage and model, and reject one the loop cannot use."""
        definitions = request.tools.definitions()
        params = {**request.params, **({"tools": definitions} if definitions else {})}
        self._stop_if_cancelled("before a model request")
        try:
            response = yield from respond(self.client, request.chat_messages(), request.model, stream=self.stream,
                                          **params)
        except (APIError, ContextLimitExceeded, KeyboardInterrupt) as error:  # a refusal's cause is the API error
            partial = getattr(error, "partial", None) or getattr(error.__cause__, "partial", None)
            if partial and partial.get("usage") is not None:
                run.usage.append(partial["usage"])
            if self.on_response is not None:
                try:
                    self.on_response(run)
                except BaseException as storage:
                    raise storage from error
            raise
        run.usage.append(response.usage)  # billed even when the checks below reject it
        run.models.append(response.model)
        if self.on_response is not None:
            self.on_response(run)
        _check_response(response)
        return response

    def _execute(self, run: Run, message: dict, calls: list[dict], request: Request) -> list[dict]:
        """Run the calls in order and record their batch, also when a stop cuts it short."""
        results = []
        try:
            for call in calls:
                self._stop_if_cancelled("during a tool batch")
                with cancellation(self.cancel):
                    saved = self.checkpoint.claim(call) if self.checkpoint is not None else None
                    result = saved if saved is not None else self._call(call, request)
                    results.append(result)
                    if self.checkpoint is not None:
                        self.checkpoint.record(call, result)
        except (KeyboardInterrupt, Cancelled) as error:
            # Record what ran, so a resumed request neither repeats nor forgets it.
            remaining = calls[len(results):]
            unfinished = _unfinished(remaining, error, self._stage)
            if self.checkpoint is not None:
                unfinished = [self.checkpoint.saved(call) or result for call, result in zip(remaining, unfinished)]
            self._commit(run, [message, *results, *unfinished])
            raise
        batch = [message, *results]
        self._commit(run, batch)
        return batch

    def _call(self, call: dict, request: Request) -> dict:
        """Run one call with the tools the request offered, as the hooks allow, and return its message."""
        def guard(name: str, arguments: dict) -> str | None:
            try:
                return next((reason for hook in self.hooks
                             if (reason := hook.before_tool(name, arguments, request)) is not None), None)
            except Exception as error:  # a guard that fails lets nothing through
                return f"the call could not be checked: {type(error).__name__}: {error}"
        def check(name: str, arguments: dict) -> str | None:
            self._stage = "check"  # left set by Ctrl+C, which records that the call did not start
            reason = guard(name, arguments)
            self._stage = None
            return reason
        token = _guard.set((threading.current_thread(), guard) if self.hooks else None)
        try:
            execution = request.tools.perform(call, self._ask if self.approve is not None else None, self.cancel,
                                              check=check if self.hooks else None, context=self.context)
        finally:
            _guard.reset(token)
        recorded = {"kind": "tool_execution", "call_id": call["id"], "tool": call["function"]["name"],
                    "failed": execution.failed, "ran": execution.ran}
        request.run.audit.append(recorded)
        message = execution.message
        for hook in self.hooks:
            try:
                message = hook.after_tool(call, message, request)
            except Exception as error:  # nor does a rewrite that fails, such as a mask for secrets
                recorded["filter_failed"] = True
                message = {"role": "tool", "tool_call_id": call["id"], "content": json.dumps({"error": {
                    "type": type(error).__name__, "message": f"the result could not be checked: {error}"}})}
        return message

    def _ask(self, call: dict) -> bool:
        self._stage = "approval"
        answer = self.approve(call)
        self._stage = None
        return answer

    def _commit(self, run: Run, batch: list[dict]) -> None:
        """Add a batch to the run and store it. If storing fails, `error.run` still holds the tools that ran,
        unless a checkpoint journals them: then the run gets only what was stored, and recovery publishes it."""
        if batch:
            if self.checkpoint is None:
                run.messages.extend(batch)
            if self.on_messages is not None:
                self.on_messages(batch)
            if self.checkpoint is not None:
                run.messages.extend(batch)
            if self.on_history is not None:
                self.on_history(run)

    def _stop_if_cancelled(self, when: str) -> None:
        if self.cancel is not None and self.cancel.is_set():
            raise Cancelled(f"the run was cancelled {when}")


_guard: contextvars.ContextVar = contextvars.ContextVar("guard", default=None)


def run_guard(check: Callable[[str, dict], str | None] | None = None) -> Callable[[str, dict], str | None] | None:
    """The guard for calls that a running tool makes itself, as a program or a plan does.

    Returns check(name, arguments) -> a reason to refuse, or None: first `check`, the executor's own, then the
    before_tool hooks of the run whose tool is running, which see the request that made the outer call. Returns
    None when there is neither. A hook that only leaves a tool out of a request does not refuse it here.
    Inherited request guards belong to their thread. A call from another thread is refused before any check
    or hook runs; background orchestration can start a child run with its own hooks and run record.
    """
    inherited = _guard.get()
    if inherited is None:
        return check
    owner, parent = inherited
    def guard(name, arguments):
        if threading.current_thread() is not owner:
            return 'nested tool guards belong to another thread; start a child run with its own hooks'
        if check is not None and (reason := check(name, arguments)) is not None:
            return reason
        return parent(name, arguments)
    return guard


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


OUTPUT_CHECK = "[Output check] "  # starts each notice about an answer that does not match the output schema
ANSWER_AGAIN = "Answer again with only the JSON."
INTERRUPTED = "the user interrupted the run on purpose while this call was running; it may have partially executed"
AT_APPROVAL = "the user interrupted the run on purpose at this call's approval prompt; it did not run"
NOT_STARTED = "the user interrupted the run on purpose before this call started; it did not run"
CANCELLED = "the run was cancelled before this call started; it did not run"  # checked between calls


def _unfinished(calls: list[dict], stop: BaseException, stage: str | None) -> list[dict]:
    """Tool messages for the calls a stop left without a result; the first is the one it caught, at `stage`."""
    if isinstance(stop, Cancelled):
        kind, first, rest = "Cancelled", CANCELLED, CANCELLED
    else:
        first = {"approval": AT_APPROVAL, "check": NOT_STARTED}.get(stage, INTERRUPTED)
        kind, rest = "Interrupted", NOT_STARTED
    return [{"role": "tool", "tool_call_id": call["id"], "content": json.dumps(
        {"error": {"type": kind, "message": first if index == 0 else rest}})}
        for index, call in enumerate(calls)]

