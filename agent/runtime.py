"""The Agent: the loop, with a session to record it and context control to keep it within the window.

An `Agent` holds what stays the same between runs: model, client, tools, system
prompt and hooks. Each run builds a `Loop` and, with a session, a `_ContextControl`
that the loop calls before every request.
"""

from concurrent.futures import Future, wait
from copy import deepcopy
from dataclasses import dataclass, field, replace
import hashlib
import json
import os
from pathlib import Path
import threading
from typing import Callable, Generator, Iterable, Iterator
from weakref import ReferenceType, ref

from agent.context.compaction import (SUMMARY_MAX_TOKENS, CompactionPlan, compaction_marker, estimate_tokens,
                                      marker_from_summary, model_view, plan_compaction, prefix_summary_request,
                                      summary_max_tokens, summary_output_limit)
from agent.context.session import RATIO_LIMITS, Session, checked_report
from agent.errors import APIError, AgentError, Cancelled, ConfigError, ContextLimitExceeded
from agent.loop import Hook, Loop, Request, Run, ToolCheckpoint, finish, with_done
from agent.messages import model_messages
from agent.model.client import DEFAULT_MODEL, Client, ModelClient, ModelLimits, client_limits, read_limits
from agent.model.extract import extract_response
from agent.tools.registry import DEFAULT_TOOLS_PATH, Tool, ToolRegistry

DEFAULT_SYSTEM_PROMPT_PATH = Path(__file__).resolve().parent.parent / "config" / "system.md"
BELIEVED_FROM = 0.4  # reported per estimated tokens: below this, as when OpenRouter silently compresses, no report
CALIBRATE_FROM = 1000  # estimated tokens: below this, what a request adds around its messages skews the ratio


@dataclass
class AgentResult(Run):
    """A run of an `Agent`: the loop's record, plus the summary requests made for its session."""

    compactions: list[dict | None] = field(default_factory=list)  # usage of each summary request, in order
    compacted: bool = False  # a summary was stored during or after the run


@dataclass
class _Background:
    """A summary of `snapshot` being made on another thread, which never touches the session."""
    snapshot: list[dict]
    future: Future
    owner: ReferenceType[Session]
    usage: list[dict | None] = field(default_factory=list)
    reported: bool = False


class Agent:
    def __init__(
        self,
        *,
        model: str | None = None,
        client: ModelClient | None = None,
        tools: Iterable[Tool] | ToolRegistry = (),
        system_prompt: str = "",
        compact_at: float | None = 0.8,
        context_window: int | None = None,
        inbox: Callable[[], list[dict]] | None = None,
        hooks: Iterable[Hook] = (),
        compact_while_running: bool = False,
        wait_at: float = 0.9,
        summarize_with_prefix: bool = False,
    ):
        """`client` sends the requests; the default reads the environment.
        `compact_at` is the share of the context window at which a session is
        compacted before model requests and after a run (None turns it off).
        `context_window` overrides the size the API reports for the model.
        `inbox()` returns entries that arrived from outside the conversation, such
        as `Subagents.finished`; they are stored before each model request.
        `hooks` change each request and tool call of every run; see `Hook`.

        With `compact_while_running`, reaching `compact_at` starts the summary on
        another thread instead of waiting for it: requests keep going with the
        current context, and the summary is stored before the first request after
        it is ready, keeping what was added meanwhile. A request waits for it only
        from `wait_at` of the window, which must lie above `compact_at`. Runs with
        `compact_after_run=False`, such as subagents and evaluation trials, whose
        session may not outlive them, compact as without it.

        With `summarize_with_prefix`, an automatic summary resends the run's last
        request with the instruction after it, so that a provider that caches
        prompt prefixes reads most of it from its cache; it falls back to a
        transcript when that does not fit or the reply is no summary. Without a
        prefix cache, it sends more than a transcript. With both options, the
        background request uses a frozen prefix and session snapshot; fallback
        usage is collected with it, and cancellation leaves it pending."""
        if compact_at is not None and not 0 < compact_at <= 1:
            raise ValueError("compact_at must be a number in (0, 1] or None")
        if context_window is not None and context_window < 1:
            raise ValueError("context_window must be a positive integer or None")
        if not 0 < wait_at <= 1:
            raise ValueError("wait_at must be a number in (0, 1]")
        if compact_while_running and (compact_at is None or wait_at <= compact_at):
            raise ValueError("compact_while_running needs compact_at, below wait_at")
        self.compact_at = compact_at
        self.context_window = context_window
        self.compact_while_running = compact_while_running
        self.wait_at = wait_at
        self._background: dict[int, _Background] = {}

        self.summarize_with_prefix = summarize_with_prefix
        self.inbox = inbox
        self.hooks = list(hooks)
        self.tools = tools if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
        self.system_prompt = system_prompt
        self.model = model if model is not None else os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
        self.client = client if client is not None else Client()

    @classmethod
    def from_files(
        cls,
        tools_path: str | Path | None = None,
        system_prompt_path: str | Path | None = None,
        *,
        models_path: str | Path | None = None,
        model: str | None = None,
        tools: Iterable[Tool] | ToolRegistry | None = None,
        system_prompt: str | None = None,
        **options,
    ):
        """Load each missing field once; explicit [] and "" skip its file. Without a `client`, the default
        one gets the model limits in `models_path`, or in config/models.json when that exists."""
        if options.get("client") is not None and models_path is not None:
            raise ValueError("models_path configures the default client; give the limits to your client instead")
        if options.get("client") is None:
            options["client"] = Client(limits=read_limits(models_path))
        if tools is None:
            tools = ToolRegistry.from_file(tools_path if tools_path is not None else DEFAULT_TOOLS_PATH)
        if system_prompt is None:
            system_prompt = load_system_prompt(system_prompt_path)
        return cls(model=model, tools=tools, system_prompt=system_prompt, **options)

    def run(self, prompt: str, *, session: Session | None = None,
            compact_after_run: bool = True, **options) -> AgentResult:
        """Add a user request; without a session, run a fresh task.

        With a session, the input is stored before the first model request and
        each completed batch is stored as soon as it exists; a session that is also
        a `ToolCheckpoint`, such as `DurableSession`, journals each call. If the last stored
        request got no answer, a note saying so is stored before the input.
        `compact_after_run=False` skips the final compaction check; checks before
        model requests still follow `compact_at`. `options` are those of `Loop`,
        such as `context` for the hooks and tools; a `client` or `hooks` there
        replaces the agent's for this run, a client for summaries too.
        """
        return finish(self._start({"role": "user", "content": prompt}, session, compact_after_run, stream=False,
                                  **options))

    def resume(self, session: Session, *, compact_after_run: bool = True, **options) -> AgentResult:
        """Continue an unanswered request without adding another user message."""
        _check_resumable(session)
        return finish(self._start(None, session, compact_after_run, stream=False, **options))

    def run_stream(self, prompt: str, *, session: Session | None = None,
                   compact_after_run: bool = True, **options) -> Iterator[dict]:
        """Like `run()`, streaming the response: yields the events of `stream_agent()`.

        Arguments are checked on this call; the input is stored and the request
        sent when you start iterating. The last event, "done", holds the result
        after any compaction. Close the iterator if you stop early. A compaction
        summary is still requested whole, with the client's `chat()`.
        """
        return with_done(self._start({"role": "user", "content": prompt}, session, compact_after_run, stream=True,
                                     **options))

    def resume_stream(self, session: Session, *, compact_after_run: bool = True, **options) -> Iterator[dict]:
        """Like `resume()`, streaming the response; see `run_stream()`."""
        _check_resumable(session)
        return with_done(self._start(None, session, compact_after_run, stream=True, **options))

    def compact(self, session: Session, *, client: ModelClient | None = None, **params) -> bool:
        """Summarize the older part of the session now. Returns False when that would not shrink it.

        The full history stays in the session; see agent/context/compaction.py. Budgets
        follow the model's window, looked up as for automatic compaction. An
        explicit `max_tokens` or `max_completion_tokens` caps the summary. A summary
        `compact_while_running` is making for the session is waited for and stored
        instead when it still applies, so that one is not paid for twice.
        """
        if self.has_pending_compaction(session) and self.apply_pending_compaction(session, wait=True):
            return True
        control = _ContextControl(self, session, client or self.client)
        return control.compact(control.window(), **params)[0]

    def has_pending_compaction(self, session: Session) -> bool:
        """Whether a summary `compact_while_running` started for `session` is being made or waits to be stored."""
        return id(session) in self._background

    def apply_pending_compaction(self, session: Session, *, wait: bool = False) -> bool:
        """Store the summary `compact_while_running` is making for `session` once it is ready; with `wait`,
        wait for it first. Returns whether a marker was stored.

        Runs store it at their next check anyway; call this when the agent is idle, such as before saving
        a session or exiting, so that a finished summary is kept rather than lost. Call it from the
        thread that uses the session. A stale, failed or unhelpful summary is discarded. As for `compact()`,
        the summary's usage is not reported.
        Storage errors propagate and leave the finished summary pending for retry.
        """
        pending = self._background.get(id(session))
        if pending is None or not (wait or pending.future.done()):
            return False
        return self._store_pending(session, [])[0]

    def _store_pending(self, session: Session, compactions: list, *, cancel=None) -> tuple[bool, bool, int]:
        """Wait for the background summary of `session` and store it if it still applies.

        It applies while the session still begins with the snapshot it summarized
        and no marker was stored since. The marker then also keeps every message
        added meanwhile, counted as `added` so that the view sends them whole. Its
        usage joins the first collector's `compactions`, even on a storage error;
        retrying a finished result does not report it again. Returns whether it was stored, whether
        a summary was paid for but not kept, and how many messages were added after
        the snapshot. An interrupt while waiting leaves it pending for a later check.
        """
        pending = self._background[id(session)]
        while cancel is not None:
            if cancel.is_set():
                raise Cancelled('cancelled while waiting for background compaction')
            if pending.future.done():
                break
            wait((pending.future,), timeout=0.05)
        try:
            marker = pending.future.result()
        except BaseException as error:
            if not pending.future.done():  # interrupted while waiting: still pending for a later check
                raise
            del self._background[id(session)]
            compactions.extend(pending.usage)
            if not isinstance(error, APIError):
                raise
            return False, True, 0
        if not pending.reported:
            compactions.extend(pending.usage)
            pending.reported = True
        if marker is None:
            del self._background[id(session)]
            return False, True, 0
        items = session.get_items()
        added = items[len(pending.snapshot):]
        if items[:len(pending.snapshot)] != pending.snapshot or any(m["role"] == "compaction" for m in added):
            del self._background[id(session)]
            return False, False, 0  # stale: another summary or a change to the history came first
        if added:
            marker = {**marker, "keep": marker["keep"] + len(added), "added": len(added)}
        session.add_items([marker])
        del self._background[id(session)]
        return True, False, len(added)

    def _start(self, user: dict | None, session: Session | None, compact_after_run: bool, *, stream: bool,
               client: ModelClient | None = None, **options) -> Generator[dict, None, AgentResult]:
        """Check the options now and return the run, which starts when iterated."""
        client = client if client is not None else self.client
        if isinstance(session, ToolCheckpoint):  # its journal guards every run, so no entry point skips it
            options.setdefault("checkpoint", session)
        hooks = list(options.pop("hooks", self.hooks))
        control = (_ContextControl(self, session, client, _output_tokens(options), defer_tools=bool(hooks),
                                   background=self.compact_while_running and compact_after_run,
                                   cancel=options.get('cancel'))
                   if session is not None else None)
        loop = Loop(self.model, self.tools, stream=stream, client=client,
                    on_messages=session.add_items if session is not None else None,
                    prepare=control.prepare if control is not None else None,
                    recheck=control.recheck if control is not None else None,
                    overflow=control.overflow if control is not None else None,
                    limits=control.limits if control is not None else self._limits_for(client),
                    inbox=self.inbox, hooks=hooks, **options)
        return self._steps(loop, user, session, control, compact_after_run)

    def _limits_for(self, client: ModelClient) -> Callable[[str], ModelLimits]:
        """A run's lookup of model limits without a session: `context_window` for every model when set."""
        if self.context_window:
            return lambda model: ModelLimits(window=self.context_window)
        return lambda model: _client_limits(client, model)

    def _steps(self, loop: Loop, user: dict | None, session: Session | None, control: "_ContextControl | None",
               compact_after_run: bool) -> Generator[dict, None, AgentResult]:
        if session is not None and user is not None:
            session.add_items(_new_request(session, user))
        conversation = [user] if session is None else session.get_items()
        window = control.window() if control is not None and self.compact_at is not None else self.context_window
        run = AgentResult(self._messages(conversation, window))
        try:
            yield from loop.run(run)
            if control is not None:
                control.remember(run)
            if control is not None and compact_after_run:
                yield from control.after_run(run)
            return run
        except (Exception, KeyboardInterrupt) as error:
            error.run = run  # the loop has set it already, unless the run ended and compaction failed
            raise

    def _messages(self, conversation: list[dict], window: int | None = None) -> list[dict]:
        """The current system prompt, then what the model should see of the conversation."""
        system = [{"role": "system", "content": self.system_prompt}] if self.system_prompt else []
        return [*system, *model_view(conversation, window or self.context_window)]


class _ContextControl:
    """When one session run compacts: before a request that may not fit, and once after the run.

    Sizes use the tokens the API last reported for the session, kept with it across
    runs, plus estimates of what was added since; with no report that still matches,
    such as after compaction, they estimate the whole view. Estimates are scaled by the
    model's ratio of reported to estimated tokens, kept with the session. A
    window where compaction stopped helping is not tried again during the run.
    The API decides whether a request fits; these checks only try to stay below.
    With request hooks, the initial schema budget waits for selection; later checks use the last actual
    definitions rather than the whole host catalog. Manual compaction reserves the configured registry.
    """

    def __init__(self, agent: Agent, session: Session, client: ModelClient, output: int = 0, *, defer_tools=False,
                 background: bool = False, cancel=None):
        self.agent, self.session, self.client = agent, session, client
        self.background = background  # compact_while_running, in a run that also checks after it ends
        self.cancel = cancel
        self.output = output  # the requested output cap: APIs count it toward the context
        self.definitions = 0 if defer_tools else estimate_tokens(agent.tools.definitions())
        self.known: dict[str, ModelLimits] = {}  # limits looked up during this run
        self.gave_up: set[int] = set()  # windows at which compaction stopped helping
        self.stated: int | None = None  # the window a refusal stated, which holds for the rest of the run
        self.responses = 0  # the responses already taken into the session's context report
        self.hooked = 0  # estimated messages the hooks added to the last request
        self.measured_at: int | None = None  # the window of the last view prepared
        report = self._report()
        self.ratios: dict[str, float] = report["ratios"] if report else {}  # reported tokens per estimated, by model
        self.request_model = agent.model  # the model of the last request as the hooks left it
        self.ratio = self.ratios.get(agent.model, 1.0)  # the ratio in use
        self.request_tokens = 0  # the estimate of the last request as the hooks left it
        self.last: tuple[dict, list[dict]] | None = None  # the last request's wire prefix and original view
        self.last_tokens: int | None = None  # the tokens reported for that request and its reply
        self.last_prompt: int | None = None  # the input tokens among them

    def limits(self, model: str | None = None) -> ModelLimits:
        """What `model` allows in this run: the client's limits, looked up once, with no more window than a
        refusal stated. An explicit `context_window` holds for every model and skips the lookup, so no output
        limit is known with it. The window is the smaller of the window and the input limit, since compaction
        can only shrink the input. Each limit is None when unknown."""
        model = model or self.agent.model
        if self.agent.context_window:
            found = ModelLimits(window=self.agent.context_window)
        else:
            if model not in self.known:
                self.known[model] = _client_limits(self.client, model)
            found = self.known[model]
        window = min((limit for limit in (found.window, found.input) if limit), default=None)
        return replace(found, window=min(window, self.stated) if window and self.stated else window or self.stated)

    def window(self, model: str | None = None) -> int | None:
        """The context window `model` has in this run; see `limits`."""
        return self.limits(model).window

    def _answered_window(self, run: AgentResult) -> int | None:
        """The window of the model that last answered: a router can pick one smaller than its own."""
        return self.window(next((model for model in reversed(run.models) if model), None))

    def prepare(self, run: AgentResult) -> Generator[dict, None, list[dict]]:
        """The loop's `prepare`: send the session's view, compacting first when it may be too large."""
        items = self.session.get_items()
        self.remember(run, items)
        compact_at = self.agent.compact_at
        window = self._answered_window(run) if compact_at is not None else self.agent.context_window
        view = self.agent._messages(items, window)
        self.checked = None  # the window and the size this request was checked at, for recheck()
        self.measured_at = window
        self.ratio = self.ratios.get(run.model or self.request_model, 1.0)
        # What hooks add is checked in recheck(), each time anew.
        size = self._measured(run, view, self._known_size(items, window))
        if compact_at is not None and window:
            size += self.output
            if self.background:
                compacted = yield from self._while_running(run, window, size)
            elif window not in self.gave_up and size >= compact_at * window:
                compacted = yield from self._compact(run, window)
            else:
                compacted = None
            if compacted is not None:
                view, size = compacted, self._measured(run, compacted) + self.output
            self.checked = window, size
        elif compact_at is not None:  # a hook may still send it to a model whose window is known
            self.checked = None, size + self.output
        return view

    def recheck(self, run: AgentResult, request: Request, sent: list[dict]) -> Generator[dict, None, list[dict] | None]:
        """The loop's `recheck`, after the hooks changed the request: compact when what they added would
        take it past `compact_at`, and return the view to build the request from again; None to keep it,
        which also keeps it as the last request, the prefix a later summary can resend."""
        view = yield from self._recheck(run, request, sent)
        if view is None and self.agent.summarize_with_prefix:
            definitions = request.tools.definitions()
            prefix = {"messages": request.chat_messages(), "model": request.model,
                      **({"tools": definitions} if definitions else {})}
            self.last, self.last_tokens, self.last_prompt = (deepcopy(prefix), deepcopy(sent)), None, None
        return view

    def _recheck(self, run: AgentResult, request: Request,
                 sent: list[dict]) -> Generator[dict, None, list[dict] | None]:
        definitions = estimate_tokens(request.tools.definitions())
        hooked = estimate_tokens(request.chat_messages()) - estimate_tokens(sent)
        try:
            if self.checked is None:
                return None
            window, size = self.checked
            routed = self.window(request.model)
            # a hook sent it to a model with a smaller window, or one known where the agent's model has none
            narrower = routed is not None and (window is None or routed < window)
            window = routed if narrower else window
            if window is None or window in self.gave_up:
                return None
            added = (self._calibrated(hooked + definitions - self.definitions)
                     + _output_tokens(request.params) - self.output)
            if (added <= 0 and not narrower) or size + added < self.agent.compact_at * window:
                return None
            if self.background:
                view = yield from self._while_running(run, window, size, max(added, 0))
            else:
                view = yield from self._compact(run, window, max(added, 0))
            if view is not None:
                self.definitions, self.measured_at = definitions, window
                self.checked = window, self._measured(run, view) + self.output
            return view
        finally:
            self.definitions, self.hooked, self.request_model = definitions, hooked, request.model
            self.request_tokens = estimate_tokens(request.chat_messages()) + definitions

    def _compact(self, run: AgentResult, window: int, extra: int = 0) -> Generator[dict, None, list[dict] | None]:
        """Summarize the older history to fit `extra` more tokens besides; the new view, or None if none was
        stored. A window where it did not help is not tried again during the run."""
        plan = self._plan(window, extra=extra)
        if plan is None:
            return None
        yield {"type": "compacting"}
        compacted, requested = self._try(run, window, plan)
        if not compacted:
            if requested:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            return None
        view = self.agent._messages(self.session.get_items(), window)
        if self._measured(run, view) + self.output + extra >= self.agent.compact_at * window:
            self.gave_up.add(window)
        return view

    def overflow(self, run: AgentResult, error: ContextLimitExceeded) -> Generator[dict, None, list[dict] | None]:
        """The loop's `overflow`: compact for a request the API refused as too large; the new view, or None.

        A background summary is stored first, waiting for it if it is still being
        made; unless that brings the view below `compact_at`, older history is then
        summarized at once. A window the API stated holds for the rest of the run.
        """
        agent = self.agent
        if agent.compact_at is None:
            return None
        self.stated = error.window or self.stated
        # The refused request's model, or a smaller one a router answered with before.
        windows = [w for w in (self.window(self.request_model), self._answered_window(run)) if w]
        window = self.measured_at = min(windows) if windows else None
        view = None
        if id(self.session) in agent._background:
            if not agent._background[id(self.session)].future.done():
                yield {"type": "compacting"}
            if self._store_background(run)[0]:
                view = agent._messages(self.session.get_items(), window)
        if view is None or (window and self._measured(run, view) + self.output >= agent.compact_at * window):
            plan = self._plan(window)
            if plan is not None:
                yield {"type": "compacting"}
                if self._try(run, window, plan)[0]:
                    view = agent._messages(self.session.get_items(), window)
        if view is not None:  # the retry's recheck starts from this size, not the refused one
            size = self._measured(run, view)
            self.checked = (window, size + self.output) if window else None
        return view

    def after_run(self, run: AgentResult) -> Iterator[dict]:
        """Compact once the last request used `compact_at` of the context window.

        A failure leaves the history as it was, since the next request may still fit.
        """
        pending = self.agent._background.get(id(self.session))
        if pending is not None and pending.future.done() and self._store_background(run)[0]:
            return  # the last request's usage predates this summary
        usage = (run.usage[-1] if run.usage else None) or {}
        tokens = _reported_tokens(usage)
        if self.agent.compact_at is None or not tokens:
            return
        window = self.window(run.model)  # the model that answered, which a router such as openrouter/auto varies
        if window and self.background:
            if tokens >= self.agent.wait_at * window:
                if id(self.session) in self.agent._background:  # still being made: wait for it
                    yield {"type": "compacting"}
                    if self._store_background(run)[0]:
                        return
                plan = self._plan(window)
                if plan is not None:
                    yield {"type": "compacting"}
                    self._try(run, window, plan)
            elif tokens >= self.agent.compact_at * window and id(self.session) not in self.agent._background:
                self._start_background(window)
            return
        if window and tokens >= self.agent.compact_at * window:
            plan = self._plan(window)
            if plan is not None:
                yield {"type": "compacting"}
                self._try(run, window, plan)

    def compact(self, window: int | None, *, plan: CompactionPlan | None = None,
                **params) -> tuple[bool, dict | None]:
        """Request a summary when there is something to summarize, and store its marker if it shrinks the view.

        Returns whether a marker was stored and the summary's usage, None when none
        was requested. `params` join the summary request, such as an explicit
        `max_tokens`, which replaces the computed cap.
        """
        window = window or self.agent.context_window
        if plan is None:
            plan = self._plan(window, max_tokens=summary_output_limit(params))
        if plan is None:
            return False, None
        marker, usage = compaction_marker(self.session.get_items(), self.agent.model, self.client.chat,
                                          window=window, plan=plan, **params)
        if marker is not None:
            self.session.add_items([marker])
        return marker is not None, usage

    def _try(self, run: AgentResult, window: int, plan: CompactionPlan) -> tuple[bool, bool]:
        """Compact and record the summary request on the run, also a failed one with known usage.

        Returns whether a marker was stored and whether a summary was paid for.
        With `summarize_with_prefix`, the prefix form is tried first.
        """
        items = self.session.get_items()
        prefix = self._prefix_options(window, plan, items)
        try:
            marker = _request_summary(items, self.agent.model, self.client.chat, window, plan, prefix,
                                      run.compactions)
        except APIError:
            return False, True
        if marker is not None:
            self.session.add_items([marker])
            run.compacted = True
        return marker is not None, True

    def _prefix_options(self, window: int, plan: CompactionPlan, items: list[dict]) -> dict | None:
        """Build a summary request from the frozen last request and this snapshot; None for a transcript.

        It falls back when the view no longer extends what that request was built from,
        when request hooks omitted or rewrote any of that history,
        or when the request and a summary would not fit the window. No session access
        or hooks are needed by the thread that sends the returned request.
        """
        if not self.agent.summarize_with_prefix or self.last is None:
            return None
        request, sent = self.last
        view = self.agent._messages(items, window)
        if view[:len(sent)] != sent:  # compacted, or rebuilt for another window, since that request
            return None
        system = 1 if sent and sent[0]["role"] == "system" else 0
        found, at = [], system
        for original in sent[system:]:
            while at < len(request["messages"]) and request["messages"][at] != original:
                at += 1
            if at == len(request["messages"]):
                return None  # a filtering or rewriting hook omitted history this marker would replace
            found.append(at)
            at += 1
        cut = len(view) - (len(plan.view) - plan.split)  # where the kept messages start
        # Inside the last request, it stops where that message went out, with what hooks added before it.
        repeated = request["messages"][:found[cut - system]] if cut < len(sent) else request["messages"]
        since = view[len(sent):cut]
        messages = prefix_summary_request([*repeated, *since])
        definitions = estimate_tokens(request.get("tools", []))
        if since and self.last_tokens is not None:  # reported for that request and the reply after it
            tokens = self.last_tokens + self._calibrated(estimate_tokens([*since[1:], messages[-1]]))
        elif not since and self.last_prompt is not None:  # its share of that request's reported tokens
            share = (estimate_tokens(repeated) + definitions) / (estimate_tokens(request["messages"]) + definitions)
            tokens = int(self.last_prompt * share) + self._calibrated(estimate_tokens(messages[-1:]))
        else:
            tokens = self._calibrated(estimate_tokens(messages) + definitions)
        cap = summary_max_tokens(window, tokens)
        if cap is not None and plan.max_tokens is not None:
            cap = min(cap, plan.max_tokens)  # the summary must also leave room for the view after it
        allowed = self.limits(request["model"]).output
        if cap is not None and allowed:
            cap = min(cap, allowed)
        if cap is None or cap < min(SUMMARY_MAX_TOKENS, window // 4):
            return None
        return {**request, "messages": messages, "max_tokens": cap}

    def _plan(self, window: int | None, *, max_tokens: int | None = None, extra: int = 0,
              items: list[dict] | None = None) -> CompactionPlan | None:
        reserve = (self._calibrated(estimate_tokens(self.agent._messages([], window)) + self.definitions)
                   + self.output + extra)
        items = self.session.get_items() if items is None else items
        plan = plan_compaction(items, window, max_tokens=max_tokens, reserve_tokens=reserve, ratio=self.ratio)
        allowed = self.limits(self.agent.model).output  # the model that writes a transcript summary
        if plan is not None and allowed and plan.max_tokens is not None and plan.max_tokens > allowed:
            plan = replace(plan, max_tokens=allowed)
        return plan

    def _while_running(self, run: AgentResult, window: int, size: int,
                       extra: int = 0) -> Generator[dict, None, list[dict] | None]:
        """Compaction with `compact_while_running`, before a request of `size` tokens plus `extra`.

        Store the background summary if it is ready, or wait for it from `wait_at`.
        Then, as without one: from `wait_at`, compact now; from `compact_at`, start
        one. A stored summary is followed by these checks on the new view, since the
        messages added while it was made can take that past either threshold again.
        Returns the new view, or None when the request can be sent as it is.
        """
        agent, view = self.agent, None
        pending = agent._background.get(id(self.session))
        if pending is not None and (pending.future.done() or size + extra >= agent.wait_at * window):
            if not pending.future.done():
                yield {"type": "compacting"}
            stored, unkept, added = self._store_background(run)
            if unkept:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            if stored:
                view = agent._messages(self.session.get_items(), window)
                size = self._measured(run, view) + self.output
                if not added and size + extra >= agent.compact_at * window:
                    self.gave_up.add(window)  # nothing came after it, so summarizing again would not help either
        if id(self.session) in agent._background or window in self.gave_up:
            return view
        if size + extra >= agent.wait_at * window:
            compacted = yield from self._compact(run, window, extra)
            return compacted if compacted is not None else view
        if size + extra >= agent.compact_at * window:
            self._start_background(window, extra)
        return view

    def _start_background(self, window: int, extra: int = 0) -> None:
        """Summarize a snapshot of the session on a daemon thread; the thread never touches the session."""
        snapshot = self.session.get_items()
        plan = self._plan(window, extra=extra, items=snapshot)
        if plan is None:
            return
        model, chat, future = self.agent.model, self.client.chat, Future()
        prefix = self._prefix_options(window, plan, snapshot)
        usage = []

        def work() -> None:
            try:
                future.set_result(_request_summary(snapshot, model, chat, window, plan, prefix, usage))
            except BaseException as error:  # raised again on the thread that stores the result
                future.set_exception(error)

        entries, key = self.agent._background, id(self.session)
        owner = ref(self.session, lambda _: entries.pop(key, None))
        entries[key] = _Background(snapshot, future, owner, usage)
        threading.Thread(target=work, name="agent-compaction", daemon=True).start()

    def _store_background(self, run: AgentResult) -> tuple[bool, bool, int]:
        """`Agent._store_pending` for this run's session, recording the summary on the run."""
        stored, unkept, added = self.agent._store_pending(self.session, run.compactions, cancel=self.cancel)
        run.compacted = run.compacted or stored
        return stored, unkept, added

    def _calibrated(self, estimate: int) -> int:
        return round(estimate * self.ratio)

    def _measured(self, run: AgentResult, view: list[dict], known: int | None = None) -> int:
        """A view's size, `known` or else its estimate scaled, and what relates the two for `run`."""
        whole = self._calibrated(estimate_tokens(view) + self.definitions)
        run.context_ratio, run.context_offset = self.ratio, (whole if known is None else known) - whole
        return whole if known is None else known

    def _report(self) -> dict | None:
        """The session's report as it should be, else None; a backend's failure here costs only an estimate."""
        try:
            return checked_report(self.session.get_context_report())
        except Exception:
            return None

    def remember(self, run: AgentResult, items: list[dict] | None = None) -> None:
        """Keep the latest response's reported tokens with the session, as covering history up to that reply,
        with the model's ratio to the estimate of what they count. A report without input tokens or too far below
        the estimate leaves the earlier one in place, and with it the base for later sizes. Total tokens alone
        give a report, and a ratio only for a model that has none. A small request leaves the ratio as it was."""
        if len(run.usage) <= self.responses:
            return
        self.responses = len(run.usage)
        usage = run.usage[-1]
        if not isinstance(usage, dict):
            return
        items = self.session.get_items() if items is None else items
        covered = next((index for index in range(len(items), 0, -1) if items[index - 1]["role"] == "assistant"), 0)
        prompt, total = usage.get("prompt_tokens"), usage.get("total_tokens")
        if type(prompt) is int and prompt > 0:
            counted, estimated, calibrate = prompt, self.request_tokens, True
        elif type(total) is int and total > 0 and covered:
            counted, estimated = total, self.request_tokens + estimate_tokens(items[covered - 1:covered])
            calibrate = (run.model or self.request_model) not in self.ratios
        else:
            return
        if not covered or counted < BELIEVED_FROM * estimated:
            return
        if calibrate and estimated >= CALIBRATE_FROM:
            self.ratio = max(RATIO_LIMITS[0], min(counted, RATIO_LIMITS[1] * estimated) / estimated)
            self.ratios.update({self.request_model: self.ratio, **({run.model: self.ratio} if run.model else {})})
        self.last_tokens = _reported_tokens(usage)
        self.last_prompt = prompt if type(prompt) is int and prompt > 0 else None
        report = {"tokens": self.last_tokens, "entries": covered,
                  "digest": self._digest(items[:covered], self.measured_at),
                  "definitions": self.definitions, "hooked": self.hooked, "ratios": self.ratios}
        try:
            self.session.set_context_report(report)
        except Exception:  # the answer is already stored: this costs only an estimate later
            pass

    def _digest(self, covered: list[dict], window: int | None) -> str:
        """What a report was measured with: the history it covers, the system prompt, the model, and the window,
        which decides how much of that history a view keeps."""
        measured = [self.agent.system_prompt, self.request_model, window, covered]
        return hashlib.sha256(json.dumps(measured, sort_keys=True).encode()).hexdigest()

    def _known_size(self, items: list[dict], window: int | None) -> int | None:
        """The session's last report plus scaled estimates of what joined since, without what hooks added to that
        request; None without a report that still matches.

        A later compaction, a change to what the report covers, or a different system prompt, model or window
        leaves it behind. A match also restores what the reported request carried.
        """
        report = self._report()
        if report is None or report["entries"] > len(items):
            return None
        rest = items[report["entries"]:]
        if (self._digest(items[:report["entries"]], window) != report["digest"]
                or any(item["role"] == "compaction" for item in rest)):
            return None
        self.definitions, self.hooked = report["definitions"], report["hooked"]
        return (report["tokens"] + self._calibrated(estimate_tokens(model_messages(rest)))
                - self._calibrated(report["hooked"]))


def _request_summary(items: list[dict], model: str, chat: Callable, window: int, plan: CompactionPlan,
                     prefix: dict | None, usage: list) -> dict | None:
    """Produce a marker from a snapshot, trying its optional prefix before a transcript.

    Append every summary response's usage, including known partial usage on API
    errors. A prefix API error or unusable reply falls back; a transcript error
    propagates. This function touches neither the session nor the collecting run.
    """
    if prefix is not None:
        try:
            raw = chat(**prefix)
            reply = extract_response(raw)
        except APIError as error:
            if error.partial is not None and error.partial.get("usage") is not None:
                usage.append(error.partial["usage"])
        else:
            usage.append(reply["usage"])
            if not reply["tool_calls"] and reply["finish_reason"] == "stop" and not reply["refusal"]:
                if (reply["content"] or "").strip():
                    return marker_from_summary(items, plan, raw, window)[0]
    try:
        marker, reported = compaction_marker(items, model, chat, window=window, plan=plan)
    except APIError as error:
        if error.partial is not None and error.partial.get("usage") is not None:
            usage.append(error.partial["usage"])
        raise
    usage.append(reported)
    return marker


def load_system_prompt(path: str | Path | None = None) -> str:
    """The system prompt in `path`, config/system.md by default."""
    path = Path(path) if path is not None else DEFAULT_SYSTEM_PROMPT_PATH
    try:
        return path.read_text(encoding="utf-8-sig").strip()
    except (OSError, UnicodeError) as error:
        raise ConfigError(f"cannot load system prompt {path}: {error}") from error


UNANSWERED = "[No answer was given to the request above: it was interrupted or failed.]"


def _check_resumable(session: Session) -> None:
    stored = [item for item in session.get_items() if item["role"] not in ("compaction", "branch_summary")]
    if not stored or stored[-1]["role"] not in ("user", "input", "notice", "tool"):
        raise ValueError("session has no unfinished request to resume")


def _new_request(session: Session, user: dict) -> list[dict]:
    """Prepend an unanswered-request note when the last message of the conversation is a request."""
    stored = [item for item in session.get_items() if item["role"] in ("user", "input", "assistant", "tool")]
    if stored and stored[-1]["role"] in ("user", "input"):
        return [{"role": "user", "content": UNANSWERED}, user]
    return [user]


def _client_limits(client: ModelClient, model: str) -> ModelLimits:
    """What `client` reports for `model`; unknown when its model list cannot be read."""
    try:
        return client_limits(client, model)
    except APIError:
        return ModelLimits()


def _output_tokens(params: dict) -> int:
    return next((params[key] for key in ("max_tokens", "max_completion_tokens")
                 if type(params.get(key)) is int), 0)


def _reported_tokens(usage: dict) -> int:
    """Prompt and completion tokens, or the total when only that was reported."""
    parts = [n for n in (usage.get("prompt_tokens"), usage.get("completion_tokens")) if type(n) is int]
    total = usage.get("total_tokens")
    return sum(parts) if parts or type(total) is not int else total
