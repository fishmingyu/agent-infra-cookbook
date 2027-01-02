"""The agent loop: request a response, run its tool calls, feed the results back, repeat.

`run_agent()` runs to the end and `stream_agent()` yields what happens as events.
Both drive one `Loop`, so equivalent responses leave equivalent history. A `Hook`
changes what one request sends, or which tool calls run, without changing history.
"""

import contextvars
from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass, field, replace
import json
import threading
from types import MappingProxyType
import warnings
from typing import Callable, Generator, Iterable, Iterator, Protocol, runtime_checkable

from agent.errors import (APIError, AgentError, Cancelled, ConfigError, ContextLimitExceeded,
                          ExtractionError, MaxTurnsExceeded)
from agent.messages import CHECK, OUTPUT_REJECTED, estimate_tokens, model_messages, notice, plain_json
from agent.model.client import Client, ModelClient, ModelLimits, known_limits
from agent.model.output import check_schema, parse_output, response_format
from agent.model.response import Response, respond
from agent.tools.registry import ToolRegistry, cancellation, extension_context


@dataclass
class Run:
    """What one run has done. It is the result when the run finishes, and `error.run` when it stops early."""

    messages: list[dict]  # the input, then each completed batch
    usage: list[dict | None] = field(default_factory=list)  # one entry per response received, even a rejected one
    models: list[str | None] = field(default_factory=list)  # the model that answered each one, which a router varies
    content: str | None = None  # the final answer
    reasoning: str | None = None
    output: object = None  # the final answer decoded, when the run has an output schema
    check: dict | None = None  # the done check's ruling on the last stored answer, until an idle input asks for another
    context_ratio: float = 1.0  # a session run's size of a request: its estimate times this, plus the offset
    context_offset: int = 0
    extension_state: dict = field(default_factory=dict)  # whole per-extension state, committed with tool batches
    audit: list[dict] = field(default_factory=list)  # execution metadata and extension observations, not model context

    @property
    def turns(self) -> int:
        return len(self.models)

    @property
    def model(self) -> str | None:
        return self.models[-1] if self.models else None


def _readonly(value):
    if isinstance(value, Mapping):
        return MappingProxyType({key: _readonly(item) for key, item in value.items()})
    if isinstance(value, (list, tuple)):
        return tuple(_readonly(item) for item in value)
    if isinstance(value, (set, frozenset)):
        return frozenset(_readonly(item) for item in value)
    return value


@dataclass(frozen=True)
class RouteView:
    """Inputs to one model decision, before building the request; containers are read-only snapshots."""

    default_model: str
    context: object
    usage: tuple
    compaction_usage: tuple = ()

    def __post_init__(self):
        for name in ("context", "usage", "compaction_usage"):
            object.__setattr__(self, name, _readonly(getattr(self, name)))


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
    limits: ModelLimits = field(default_factory=ModelLimits, repr=False)  # the decided model's limits

    def chat_messages(self) -> list[dict]:
        if self.system_message is not None and self.system_message["content"] == self.system:
            return [self.system_message, *self.messages]  # as the caller wrote it, with any other fields
        return [{"role": "system", "content": self.system}, *self.messages] if self.system else list(self.messages)


@dataclass(frozen=True)
class ExtensionView:
    """Read-only request inputs; state belongs only to this extension, history is never compacted away."""

    context: object
    history: tuple
    model: str
    limits: ModelLimits
    state: object
    usage: tuple
    compaction_usage: tuple
    input_tokens: int = 0

    @property
    def size(self):
        """The final calibrated input estimate, shared with context control."""
        return self.input_tokens

    def __post_init__(self):
        for name in ("context", "history", "state", "usage", "compaction_usage"):
            object.__setattr__(self, name, _readonly(getattr(self, name)))


@dataclass(frozen=True)
class RequestView:
    """The final request as a check or observer sees it; no mutable registry, parameters or Run escapes."""

    system: str
    messages: tuple
    tools: tuple
    model: str
    params: object
    limits: ModelLimits

    @classmethod
    def of(cls, request):
        return cls(request.system, _readonly(request.chat_messages()), _readonly(request.tools.definitions()),
                   request.model, _readonly(request.params), request.limits)


@dataclass(frozen=True)
class AnswerView:
    """A final answer as `done_check` sees it, before it is stored; containers are read-only snapshots."""

    content: str
    output: object  # the answer decoded, when the run has an output schema
    history: tuple  # the stored conversation before this answer, never compacted away
    audit: tuple  # the run's audit so far, such as each tool execution
    last_turn: bool  # no request can follow this answer, so sending it back is no use
    context: object = None  # what the caller passed as the run's `context`

    def __post_init__(self):
        for name in ("output", "history", "audit", "context"):
            object.__setattr__(self, name, _readonly(getattr(self, name)))


@dataclass(frozen=True)
class Verdict:
    """What `done_check` rules on a final answer.

        "verified"       the check passed
        "refused"        it failed: the answer is sent back with `notice`, and the model answers again
        "unverified"     it failed, and the answer is kept all the same
        "could_not_run"  it found out nothing about the answer, which is kept; never a pass
        "observed"       it only records: the run goes on as if nothing had looked at the answer

    `notice` is what the model is told: what to fix in a refused answer, or what is wrong with one that is kept,
    which it reads when the conversation goes on. Those three need one; a pass and an observation take none. The
    status and `details`, JSON values, become the audit's record of the answer, and `Run.check` unless the check
    only observed. Details may hold parts of the view: they are copied as plain JSON.
    """

    status: str
    notice: str | None = None
    details: dict = field(default_factory=dict)

    def __post_init__(self):
        if self.status not in VERDICTS:
            raise ValueError(f"a verdict is one of {', '.join(VERDICTS)}")  # a misspelt "refused" would let it stand
        if bool(self.notice) == (self.status in ("verified", "observed")):  # else an answer would be kept unmarked
            raise ValueError("refused, unverified and could_not_run need a notice; verified and observed take none")
        try:
            object.__setattr__(self, "details", plain_json(self.details))
        except (TypeError, ValueError) as error:
            raise ValueError(f"a verdict's details must be JSON values: {error}") from error


class Extension:
    """Register request roles once. Policy sets intersect; checks run after compaction and every transform.

    request(action, value, state) returns a complete JSON state, queued only by this extension's own tools.
    It becomes visible after the entire tool batch is stored. observe sees dispatched requests, committed
    tools and compactions; returning an audit entry optionally adds it to the Run without model context.
    registry(tools, view) is asked before the hooks and again with the registry each hook returns, so it returns
    a registry it has already wrapped as it is.
    """

    name = "extension"
    version = 1
    order = 50
    security = False

    def prompt(self, view): return None
    def tools(self, view): return []
    def allowed_tools(self, view): return None
    def transform(self, messages, view): return messages
    def check(self, request, view): return None
    def allow_call(self, call, view): return None
    def registry(self, tools, view): return tools
    def observe(self, event): return None
    def initial_state(self): return {}

    def request(self, action, value, state):
        raise ValueError(f"extension {self.name} has no action {action}")


class ExtensionPipeline:
    """One run's ordered adapters, policy and queued state; persistence is a runtime callback."""

    def __init__(self, extensions=(), *, history=None, record=None):
        self.extensions = sorted((item.extension() if hasattr(item, "extension") else item for item in extensions),
                                 key=lambda item: item.order)
        names = [item.name for item in self.extensions]
        if len(set(names)) != len(names):
            raise ValueError("extension names must be unique")
        self.history, self.record = history, record
        self.pending = {}
        self.owners = {}
        self.sections = []
        self.allowed = None
        self.input_tokens = 0
        self.assembly = None

    def view(self, extension, request):
        history = self.history() if self.history is not None else request.run.messages
        return ExtensionView(request.context, tuple(history), request.model, request.limits,
                             request.run.extension_state.get(extension.name, extension.initial_state()),
                             tuple(request.run.usage), tuple(getattr(request.run, "compaction_usage", ())),
                             self.input_tokens)

    def begin(self, request):
        self.assembly = None
        assembled = self.assemble(request)
        self.assembly = (assembled.tools, deepcopy(self.sections), self.allowed, assembled.system)
        return assembled

    def assemble(self, request):
        if self.assembly is not None:
            tools, self.sections, self.allowed, assembled_system = self.assembly
            system = assembled_system if self.extensions else request.system
            return self.restrict(replace(request, tools=tools, system=system))
        self.allowed, self.owners, self.sections = None, {}, []
        additions = []
        for extension in self.extensions:
            view = self.view(extension, request)
            if (section := extension.prompt(view)):
                self.sections.append({"extension": extension.name, "text": section})
            for tool in extension.tools(view):
                self.owners[tool.name] = extension
                function = tool.function
                additions.append(replace(tool, function=self.owned(extension, function, request)))
            permitted = extension.allowed_tools(view)
            if permitted is not None:
                self.allowed = set(permitted) if self.allowed is None else self.allowed & set(permitted)
        tools = request.tools.with_tools(additions) if additions else request.tools
        # An extension may also wrap the registry, as tool search does to offer some tools and reach others.
        tools = self.registry(tools, request)
        system = self.system(request.system)
        return self.restrict(replace(request, system=system, tools=tools))

    def registry(self, tools, request):
        for extension in self.extensions:
            tools = extension.registry(tools, self.view(extension, request))
        return tools

    def system(self, base):
        return "\n\n".join([base, *(row["text"] for row in self.sections)]).strip() if self.sections else base

    def owned(self, extension, function, request):
        def owned(**arguments):
            before = deepcopy(self.pending)
            owner, active = threading.current_thread(), True
            def enqueue(action, value):
                if not active or threading.current_thread() is not owner:
                    raise ValueError("extension state requests belong to the running owned tool")
                if not action.startswith(extension.name + "."):
                    raise ValueError("a tool can request changes only from its owning extension")
                state = self.pending.get(extension.name,
                    request.run.extension_state.get(extension.name, extension.initial_state()))
                changed = extension.request(action, value, deepcopy(state))
                # State is durable finite JSON, not arbitrary Python objects.
                self.pending[extension.name] = json.loads(json.dumps(changed, allow_nan=False))
            try:
                with extension_context(enqueue):
                    return function(**arguments)
            except BaseException:
                self.pending = before
                raise
            finally:
                active = False
        return owned

    def restrict(self, request):
        if self.allowed is not None:
            names = (t.name for t in request.tools if t.name in self.allowed)
            request = replace(request, tools=request.tools.only(names))
        return request

    def transform(self, request):
        messages = deepcopy(request.messages)
        for extension in self.extensions:
            messages = extension.transform(messages, self.view(extension, request))
        return self.restrict(replace(request, messages=messages))

    def check(self, request):
        frozen = RequestView.of(request)
        for extension in self.extensions:
            if (reason := extension.check(frozen, self.view(extension, request))) is not None:
                raise ConfigError(reason)

    def allow_call(self, name, arguments, request):
        call = _readonly({"name": name, "arguments": arguments})
        for extension in self.extensions:
            reason = extension.allow_call(call, self.view(extension, request))
            self.observe({"type": "call_check", "extension": extension.name, "call": call,
                          "context": request.context, "allowed": reason is None}, request.run)
            if reason is not None:
                return reason
        return None

    def observe(self, event, run):
        for extension in self.extensions:
            record = extension.observe(_readonly(event))
            if record is not None:
                run.audit.append(deepcopy(record))

    def commit(self, batch, run):
        records = [{"role": "state", "extension": name, "value": value} for name, value in self.pending.items()]
        if self.record is not None:
            self.record([*batch, *records])
        run.extension_state.update(deepcopy(self.pending))
        self.pending.clear()


class Hook:
    """Change what a run sends and runs. Override the methods you need.

    A changed request is sent and not stored; a changed tool message is what the run records.

        before_request(request)               the request to send: another system prompt, extra
                                              messages, fewer tools or more params; the model is
                                              chosen earlier, by Agent(route=...)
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


def _offered(tools: ToolRegistry, calls: list[dict]) -> list[dict]:
    """The definitions a batch was offered: those the request showed, and those of the tools its calls resolve to,
    which a registry can hold without showing, as tool search does."""
    shown = tools.definitions()
    names = {tool["function"]["name"] for tool in shown}
    reached = {tools.resolve(call)["function"]["name"] for call in calls} - names
    return [*shown, *(tool.definition() for tool in tools if tool.name in reached)]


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
        done_check(view) rule on a final answer, an AnswerView, before it is stored: it returns a Verdict, and a
                         refused answer is sent back with the verdict's notice, within `max_turns`
        on_messages(b)   persist each completed batch before it enters Run.messages; errors propagate
        continuing(run) True to finish a previously prepared request before selecting inputs or draining inbox
        on_response(run) persist received usage/model metadata before response checks or tool dispatch
        on_history(run)  observe a successfully published complete batch, after Run.messages is current
        checkpoint       optional ToolCheckpoint; recover pending work, journal intent and checked results
        limits(model)    a model's ModelLimits; a Request carries those of the model it goes to, for hooks to read;
                         without it, the client is asked and an unreachable list means unknown limits
        route, on_model, extensions, history, on_assembly, request_size, on_request
                         choose the model and assemble each request; the Runtime hooks section of
                         docs/reference/agent-loop.md describes all nineteen

    Requests go through `client`: by default a `Client` that reads the environment,
    or a `ScriptedClient` for offline runs. `params` join the request body, such
    as `temperature` or `max_tokens`.
    """

    def __init__(self, model: str, tools: ToolRegistry, *, stream: bool, client: ModelClient | None = None,
                 max_turns: int = 10,
                 approve: Callable[[dict], bool] | None = None, cancel=None, hooks: Iterable[Hook] = (),
                 context=None, output_schema: dict | None = None, prepare: Callable | None = None,
                 recheck: Callable | None = None, overflow: Callable | None = None,
                 done_check: Callable[[AnswerView], Verdict] | None = None,
                 inbox: Callable[[], list[dict]] | None = None,
                 inputs: Callable[[str], list[dict]] | None = None,
                 on_messages: Callable[[list[dict]], None] | None = None,
                 continuing: Callable[[Run], bool] | None = None,
                 on_response: Callable[[Run], None] | None = None,
                 on_history: Callable[[Run], None] | None = None,
                 checkpoint: ToolCheckpoint | None = None,
                 limits: Callable[[str], ModelLimits] | None = None,
                 route: Callable[[RouteView], str | None] | None = None,
                 on_model: Callable[[str, Run], None] | None = None,
                 extensions: Iterable[Extension] = (), history: Callable | None = None,
                 on_request: Callable | None = None, request_size: Callable | None = None,
                 on_assembly: Callable | None = None, **params):
        if max_turns < 1:
            raise ValueError("max_turns must be a positive integer")  # no request would be made, nor an answer
        if params.get("n", 1) != 1:
            raise ValueError("the loop reads one choice per response; n must be 1")
        self.model, self.tools, self.stream = model, tools, stream
        self.client = client if client is not None else Client()
        self.max_turns, self.approve, self.cancel = max_turns, approve, cancel
        self.hooks, self.context, self.output_schema = list(hooks), context, output_schema
        self.prepare, self.recheck, self.inbox = prepare, recheck, inbox
        self.overflow, self.done_check = overflow, done_check
        self.continuing, self.on_response, self.on_history = continuing, on_response, on_history
        self.inputs = inputs
        self.checkpoint = checkpoint
        self.limits = limits if limits is not None else lambda model: known_limits(self.client, model)
        self.route, self.on_model = route, on_model
        self.pipeline = ExtensionPipeline(extensions, history=history, record=on_messages)
        self.on_request, self.request_size, self.on_assembly = on_request, request_size, on_assembly
        self.current_model, self.current_limits = self.model, None
        if output_schema is not None:
            check_schema(output_schema)  # a reference the check cannot follow would let any answer pass
            params.setdefault("response_format", response_format(output_schema))
        self.params = params
        self._stage: str | None = None  # "check" or "approval": an interrupt there means the call did not run

    def run(self, run: Run) -> Generator[dict, None, Run]:
        """Yield the run's events and return it finished; an error that stops it carries it as `run`."""
        try:
            for extension in self.pipeline.extensions:
                run.extension_state.setdefault(extension.name, deepcopy(extension.initial_state()))
            yield from self._resume(run)
            input_ready = False
            for turn in range(1, self.max_turns + 1):
                yield from self._begin_turn(run, input_ready)
                input_ready = False
                request = yield from self._build(run)
                request, response = yield from self._send(run, request)
                calls = response.tool_calls
                if not calls:
                    if not (yield from self._output(run, response, turn)):
                        continue  # the answer did not match the schema, and the model was told why
                    if self.done_check is None:
                        self._commit(run, [response.message])
                    elif not (yield from self._done(run, response, turn)):
                        continue  # the application's check refused the answer, and the model was told why
                    if turn < self.max_turns and (yield from self._inputs(run, "idle")):
                        run.output = run.check = None
                        input_ready = True
                        continue
                    run.content, run.reasoning = response.content, response.reasoning
                    return run
                if turn == self.max_turns:
                    raise MaxTurnsExceeded(self.max_turns, pending_calls=calls)
                if self.checkpoint is not None:
                    self.checkpoint.begin(response.message, _offered(request.tools, calls))
                for call in calls:
                    yield {"type": "tool_call", "call": call}
                batch = self._execute(run, response.message, calls, request)  # no yield until it is recorded
                for message in batch[1:]:
                    yield {"type": "tool_result", "message": message}
        except (Exception, KeyboardInterrupt) as error:
            error.run = run
            raise

    def _resume(self, run: Run) -> Generator[dict, None, None]:
        """Finish the batch a stopped run began and the checkpoint still holds, before any new request."""
        if self.checkpoint is None or (pending := self.checkpoint.pending()) is None:
            return
        self.begin_request(run)
        # Rebuild current permissions, retaining the original offered capability boundary.
        request = self.prepare_request(run, model_messages(run.messages), recovery=True)
        offered = {tool["function"]["name"]: tool for tool in pending["tools"]}
        names = []
        for tool in _offered(request.tools, pending["message"]["tool_calls"]):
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

    def _begin_turn(self, run: Run, input_ready: bool) -> Generator[dict, None, None]:
        """Take the user's inputs and the inbox, and choose the model, unless `continuing` resumes a prepared turn."""
        self._stop_if_cancelled("before a model request")
        continuing = self.continuing is not None and self.continuing(run)
        if not input_ready and not continuing:
            yield from self._inputs(run, "request")
        if self.inbox is not None and not continuing:
            self._commit(run, self.inbox())
        if not continuing:
            view = RouteView(self.model, self.context, tuple(run.usage),
                             tuple(getattr(run, "compaction_usage", ()) ))
            selected = self.route(view) if self.route is not None else None
            if selected is not None and (not isinstance(selected, str) or not selected.strip()):
                raise ValueError("route must return a nonempty model name or None")
            self.current_model = self.model if selected is None else selected
            self.current_limits = self.limits(self.current_model)
            if self.on_model is not None:
                self.on_model(self.current_model, run)
            self.begin_request(run)
        elif self.pipeline.extensions:
            self.begin_request(run)

    def _build(self, run: Run) -> Generator[dict, None, Request]:
        """The next request: the messages as `prepare` gives them, through the hooks and `recheck`."""
        sent = model_messages(run.messages) if self.prepare is None else (yield from self.prepare(run))
        return (yield from self._rechecked(run, self.prepare_request(run, sent), sent))

    def _rechecked(self, run: Run, request: Request, sent: list[dict]) -> Generator[dict, None, Request]:
        """Build the request again from each smaller view `recheck` returns, until it returns None."""
        if self.recheck is not None:
            while (smaller := (yield from self.recheck(run, request, sent))) is not None:
                self._stop_if_cancelled("while rebuilding a model request")
                sent = smaller
                request = self.prepare_request(run, smaller)
        return request

    def _send(self, run: Run, request: Request) -> Generator[dict, None, tuple[Request, Response]]:
        """Send the request and return it with its response; one the API refuses for its size is sent once more,
        smaller, when `overflow` can make it so, and that smaller request is the one returned."""
        try:
            return request, (yield from self._respond(run, request))
        except ContextLimitExceeded as error:
            smaller = None if self.overflow is None else (yield from self.overflow(run, error))
            if smaller is None:
                raise
            self._stop_if_cancelled("before a model request")
            request = yield from self._rechecked(run, self.prepare_request(run, smaller), smaller)
            return request, (yield from self._respond(run, request))

    def _output(self, run: Run, response: Response, turn: int) -> Generator[dict, None, bool]:
        """Check an answer against `output_schema`; a wrong one is sent back as a notice and returns False."""
        if self.output_schema is None:
            return True
        try:
            run.output = parse_output(response.content, self.output_schema)
        except ValueError as error:  # the model answered, but not as asked: say what is wrong
            sent_back = {**notice(f"{OUTPUT_CHECK}{error}. {ANSWER_AGAIN}"), OUTPUT_REJECTED: str(error)}
            self._commit(run, [response.message, sent_back])
            run.check = None  # what stood here was the ruling on an earlier answer
            yield {"type": "output_rejected", "message": sent_back}  # the text so far was not it
            if turn == self.max_turns:
                raise MaxTurnsExceeded(self.max_turns) from error
            return False
        return True

    def _done(self, run: Run, response: Response, turn: int) -> Generator[dict, None, bool]:
        """Ask `done_check` about an answer, then store it; False when it is refused and the model must answer again.

        The check runs before anything is stored, and until then the run says nothing of the answer: one that an
        error in the check stops resumes before it. A refused answer is followed by the notice that says why. One
        that stands comes last, after what the model is told of it, since a conversation that ends with an answer is
        an answered one for `resume`, durable inputs and compaction.
        """
        output, run.output = run.output, None
        history = self.pipeline.history() if self.pipeline.history is not None else run.messages
        last_turn = turn == self.max_turns
        view = AnswerView(response.content, output, tuple(history), tuple(run.audit), last_turn, self.context)
        with cancellation(self.cancel):  # a command the check runs stops with the run
            verdict = self.done_check(view)
        refused, check = verdict.status == "refused", {**verdict.details, "status": verdict.status}
        run.audit.append({"kind": "done_check", "check": check})
        told = [{**notice(verdict.notice), CHECK: check}] if verdict.notice else []
        self._commit(run, [response.message, *told] if refused else [*told, response.message])
        run.output = None if refused else output
        run.check = None if verdict.status == "observed" else check
        yield {"type": "done_check", "check": check, "message": told[0] if told else None}
        if refused and last_turn:
            raise MaxTurnsExceeded(self.max_turns)
        return not refused

    def _inputs(self, run: Run, phase: str) -> Generator[dict, None, bool]:
        """Store the input that may join at this phase, before a request sends it; True when there was one."""
        if self.inputs is None:
            return False
        self._stop_if_cancelled("before selecting a user input")
        entries = self.inputs(phase)
        self._stop_if_cancelled("before storing a user input")
        self._commit(run, entries)
        for entry in entries:
            yield {"type": "input", "message": entry}
        return bool(entries)

    def begin_request(self, run):
        sent = model_messages(run.messages)
        first = sent[0] if sent and sent[0]["role"] == "system" else None
        request = Request(first["content"] if first else "", sent[1:] if first else sent, self.tools,
                          self.current_model, dict(self.params), run, self.context, first,
                          limits=self.current_limits or self.limits(self.current_model))
        assembled = self.pipeline.begin(request)
        if self.on_assembly is not None:
            self.on_assembly(assembled)

    def prepare_request(self, run: Run, sent: list[dict], *, recovery: bool = False) -> Request:
        """Build current request policy for a view, without sending it; hooks may be called again on revalidation."""
        system, first = "", None
        if sent and sent[0]["role"] == "system" and isinstance(sent[0].get("content"), str):
            system, first, sent = sent[0]["content"], sent[0], sent[1:]
        model = self.current_model
        limits = self.current_limits if self.current_limits is not None else self.limits(model)
        request = Request(system, sent, self.tools, model, dict(self.params), run, self.context, first,
                          recovery, limits)
        request = self.pipeline.assemble(request)
        with cancellation(self.cancel):
            for hook in self.hooks:
                before = request.model
                request = hook.before_request(request)
                # Wrapped again before the next hook: a hook may return a registry it built without the wrapping,
                # as McpServers.update() does.
                if (tools := self.pipeline.registry(request.tools, request)) is not request.tools:
                    request = replace(request, tools=tools)
                if request.model != before:
                    _warn_model_change(hook.before_request)
                    request = replace(request, limits=self.limits(request.model))
        return self.pipeline.transform(request)

    def _respond(self, run: Run, request: Request) -> Generator[dict, None, Response]:
        """Request one response, record its usage and model, and reject one the loop cannot use."""
        self.pipeline.input_tokens = (self.request_size(request) if self.request_size is not None else
                                      estimate_tokens(request.chat_messages())
                                      + estimate_tokens(request.tools.definitions()))
        self.pipeline.check(request)
        self._stop_if_cancelled("after final request checks")
        if self.on_request is not None:
            self.on_request(request, self.pipeline.sections)
        self._stop_if_cancelled("before observing a model dispatch")
        self.pipeline.observe({"type": "request", "request": RequestView.of(request),
                               "input_tokens": self.pipeline.input_tokens}, run)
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
                    self.pipeline.pending.update(deepcopy(result.get("extension_state", {})))
                    if self.checkpoint is not None:
                        stored = {**result, **({"extension_state": deepcopy(self.pipeline.pending)}
                                              if self.pipeline.pending else {})}
                        self.checkpoint.record(call, stored)
                    results.append({key: value for key, value in result.items() if key != "extension_state"})
        except (KeyboardInterrupt, Cancelled) as error:
            # Record what ran, so a resumed request neither repeats nor forgets it.
            remaining = calls[len(results):]
            unfinished = _unfinished(remaining, error, self._stage)
            if self.checkpoint is not None:
                unfinished = [self.checkpoint.saved(call) or result for call, result in zip(remaining, unfinished)]
                for result in unfinished:
                    self.pipeline.pending.update(deepcopy(result.get("extension_state", {})))
                unfinished = [{key: value for key, value in result.items() if key != "extension_state"}
                              for result in unfinished]
            self._commit(run, [message, *results, *unfinished])
            raise
        batch = [message, *results]
        self._commit(run, batch)
        return batch

    def _call(self, call: dict, request: Request) -> dict:
        """Run one call with the tools the request offered, as the hooks allow, and return its message.

        The registry may resolve the call to another with the same id, as call_tool resolves to the tool it names:
        checks, approval, after_tool hooks and the audit then see that call. The conversation and a checkpoint
        keep the call the model made."""
        target = request.tools.resolve(call)
        def guard(name: str, arguments: dict) -> str | None:
            try:
                # A kept entry point grants nothing; extension policy checks the call it resolves to instead.
                kept = name in request.tools.kept()
                extension_reason = None if kept else self.pipeline.allow_call(name, arguments, request)
                if extension_reason is not None:
                    return extension_reason
                return next((reason for hook in self.hooks
                             if (reason := hook.before_tool(name, arguments, request)) is not None), None)
            except Exception as error:  # a guard that fails lets nothing through
                return f"the call could not be checked: {type(error).__name__}: {error}"
        def check(name: str, arguments: dict) -> str | None:
            self._stage = "check"  # left set by Ctrl+C, which records that the call did not start
            reason = guard(name, arguments)
            self._stage = None
            return reason
        previous_state = deepcopy(self.pipeline.pending)
        ask = self._ask if self.approve is not None else None
        token = _guard.set((threading.current_thread(), guard) if self.hooks or self.pipeline.extensions else None)
        try:
            execution = request.tools.perform(target, ask, self.cancel,
                                              check=check if self.hooks or self.pipeline.extensions else None,
                                              context=self.context)
        finally:
            _guard.reset(token)
        if execution.failed is not False:
            self.pipeline.pending = previous_state
        recorded = {"kind": "tool_execution", "call_id": call["id"], "tool": target["function"]["name"],
                    "failed": execution.failed, "ran": execution.ran}
        if target is not call:
            recorded["through"] = call["function"]["name"]
        request.run.audit.append(recorded)
        message = execution.message
        for hook in [*self.hooks, *(e for e in self.pipeline.extensions if hasattr(e, "after_tool"))]:
            try:
                message = hook.after_tool(target, message, request)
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
            self.pipeline.commit(batch, run)
            if self.checkpoint is not None:
                run.messages.extend(batch)
            if self.on_history is not None:
                self.on_history(run)
            for item in batch:
                if item.get("role") in ("tool", "compaction"):
                    event = {"type": item["role"], "message": item}
                    if item['role'] == 'tool':
                        event['call'] = next((call for message in reversed(run.messages)
                                              for call in message.get('tool_calls') or []
                                              if call['id'] == item['tool_call_id']), None)
                    self.pipeline.observe(event, run)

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
        {"type": "output_rejected", "message": ...}  the answer did not match the schema: its text was not the answer
        {"type": "done_check", "check": ..., "message": ...}  the ruling; on "refused" the text was not the answer
        {"type": "input", "message": ...}        a steering or follow-up input that joined the run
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


def _warn_model_change(before_request: Callable) -> None:
    """Warn that a hook changed the model, and name the hook's own method: by default Python shows a
    DeprecationWarning only to the script it names. The method's module records it, so it is shown once.
    A callable without code of its own, such as a partial, is named by this module."""
    code = getattr(before_request, "__code__", _warn_model_change.__code__)
    names = getattr(before_request, "__globals__", globals())
    warnings.warn_explicit("changing request.model in a hook is deprecated; use Agent(route=...)", DeprecationWarning,
                           code.co_filename, code.co_firstlineno, module=names.get("__name__"),
                           registry=names.setdefault("__warningregistry__", {}))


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
VERDICTS = ("verified", "refused", "unverified", "could_not_run", "observed")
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

