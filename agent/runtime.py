"""The Agent: the loop, with a session to record it and context control to keep it within the window.

An `Agent` holds what stays the same between runs: model, client, tools, system
prompt and hooks. Each run builds a `Loop` and, with a session, a `_ContextControl`
that the loop calls before every request.
"""

from concurrent.futures import Future, wait
from copy import copy, deepcopy
from dataclasses import asdict, dataclass, field, replace
import hashlib
import json
import os
from pathlib import Path
import threading
from typing import Callable, Generator, Iterable, Iterator
from weakref import ReferenceType, ref

from agent.context.configuration import latest
from agent.context.compaction import (SUMMARY_MAX_TOKENS, CompactionPlan, capped_plan, compaction_marker,
                                      estimate_tokens, marker_from_summary, model_view, plan_compaction,
                                      prefix_summary_request, summary_max_tokens, summary_output_limit)
from agent.context.background import SummaryDriver
from agent.context.session import RATIO_LIMITS, Session, checked_report
from agent.context.control import ControlCheckpoint, check_control_state
from agent.errors import APIError, APIStatusError, Cancelled, ConfigError, ContextLimitExceeded, MaxTurnsExceeded
from agent.loop import AnswerView, Hook, Loop, Request, Run, ToolCheckpoint, Verdict, finish, with_done
from agent.messages import is_request, marks_answer, model_messages, sends_back
from agent.model.client import (DEFAULT_MODEL, Client, ModelClient, ModelLimits, chat_body, client_limits,
                                known_limits, origin_client, read_limits)
from agent.model.extract import extract_response
from agent.tools.registry import DEFAULT_TOOLS_PATH, Tool, ToolRegistry

DEFAULT_SYSTEM_PROMPT_PATH = Path(__file__).resolve().parent.parent / "config" / "system.md"
PROJECT_FILE = "AGENTS.md"  # the project's instructions, a name Codex, OpenCode and Pi also read
PROJECT_HEADING = f"Project instructions, from {PROJECT_FILE}:"
MAX_PROJECT_FILE = 32 * 1024  # bytes: the file goes in every request, so a larger one is refused, not sent
BELIEVED_FROM = 0.4  # reported per estimated tokens: below this, as when OpenRouter silently compresses, no report
CALIBRATE_FROM = 1000  # estimated tokens: below this, what a request adds around its messages skews the ratio


@dataclass
class AgentResult(Run):
    """A run of an `Agent`: the loop's record, plus summary work collected for its session."""

    compaction_usage: list[dict | None] = field(default_factory=list)  # usage of each summary request, in order
    @property
    def compactions(self):
        """Compatibility alias for callers from before compaction_usage was named explicitly."""
        return self.compaction_usage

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
        summary_driver: SummaryDriver | None = None,
        route: Callable | None = None,
        summary_model: str | None = None,
        compact_on_switch: bool = False,
        extensions=(),
        confirm_extension_removal: Callable | None = None,
        done_check: Callable[[AnswerView], Verdict] | None = None,
    ):
        """`client` sends the requests; the default reads the environment.
        `compact_at` is the share of the context window at which a session is
        compacted before model requests and after a run (None turns it off).
        `context_window` overrides the size the API reports for the model.
        `inbox()` returns entries that arrived from outside the conversation, such
        as `Subagents.finished`; they are stored before each model request.
        `hooks` change each request and tool call of every run; see `Hook`.
        `done_check(view)` rules on each run's final answer before it is stored, as
        agent.ext.verification.gate.DoneCheck does by running a command.

        With `compact_while_running`, reaching `compact_at` starts the summary on
        another thread instead of waiting for it: requests keep going with the
        current context, and the summary is stored before the first request after
        it is ready, keeping what was added meanwhile. A request waits for it only
        from `wait_at` of the window, which must lie above `compact_at`. Runs with
        `compact_after_run=False`, such as subagents and evaluation trials, whose
        session may not outlive them, compact as without it.

        With `summarize_with_prefix`, an automatic summary resends the run's last
        request up to the first message the summary keeps, with what was stored
        since and the instruction after it, so that a provider that caches
        prompt prefixes reads most of it from its cache; it falls back to a
        transcript when that does not fit or the reply is no summary. Without a
        prefix cache, it sends more than a transcript. With both options, the
        background request uses a frozen prefix and session snapshot; fallback
        usage is collected with it, and cancellation leaves it pending.

        An optional `summary_driver` owns persistent background jobs. It receives
        frozen inputs through the context-layer protocol; current clients and
        recovery policy remain with its host. With that driver, background work
        during a run also supports `compact_after_run=False`. Model-controlled
        inputs require versioned control capture and collect through their owned
        runtime; idle manual collection cannot bypass a prepared generation."""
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
        self.summary_driver = summary_driver
        self.route = route
        self.summary_model = summary_model
        self.compact_on_switch = compact_on_switch
        self._model_switch = None
        self.extensions = list(extensions)
        self.confirm_extension_removal = confirm_extension_removal
        self.done_check = done_check
        self._summary_jobs: dict[str, dict] = {}

        self.summarize_with_prefix = summarize_with_prefix
        self.inbox = inbox
        self.hooks = list(hooks)
        self.tools = tools if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
        self.system_prompt = system_prompt
        self.model = model if model is not None else os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
        self.client = client if client is not None else Client()

    def set_model(self, model: str, *, session: Session | None = None) -> None:
        """Change the default for later requests, checking a supplied session before accepting a smaller window.

        An unfittable switch raises ContextLimitExceeded and retains the previous default. Without a session,
        the same check is deferred to the first request; routing remains a per-request decision.
        """
        if isinstance(session, ToolCheckpoint) and session.pending() is not None:
            raise ConfigError("finish the pending tool batch before changing the default model")
        previous = self.model
        if model == previous:
            return
        self.model, self._model_switch = model, previous
        if session is not None:
            try:
                control = _ContextControl(self, session, self.client)
                control.check_switch()
                session.add_items([{"role": "model", "model": model}])
            except BaseException:
                self.model, self._model_switch = previous, None
                raise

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
        such as `context` for the hooks and tools; a `client`, `hooks` or `done_check`
        there replaces the agent's for this run. Transient summaries use that client;
        a durable summary driver uses its host's separately bound clients.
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
        if self.summary_driver is not None:
            return self._pending_summary_job(session) is not None
        return id(session) in self._background

    def _summary_key(self, session: Session) -> str:
        identity = getattr(session, 'compaction_identity', None)
        if identity is None:
            raise ConfigError('durable automatic summaries require a persistent compaction source')
        return json.dumps(identity(), sort_keys=True, ensure_ascii=True, allow_nan=False)

    def _pending_summary_job(self, session: Session) -> dict | None:
        key = self._summary_key(session)
        if key not in self._summary_jobs:
            handle = self.summary_driver.pending(session)
            if handle is not None:
                self._summary_jobs[key] = {'handle': handle, 'reported': False}
        return self._summary_jobs.get(key)

    def apply_pending_compaction(self, session: Session, *, wait: bool = False) -> bool:
        """Store the summary `compact_while_running` is making for `session` once it is ready; with `wait`,
        wait for it first. Returns whether its summary was applied; a durable source receipt may already
        contain that marker after a failed final checkpoint, without writing a second marker.

        Runs store it at their next check anyway; call this when the agent is idle, such as before saving
        a session or exiting, so that a finished summary is kept rather than lost. Call it from the
        thread that uses the session. A stale, failed or unhelpful summary is discarded. As for `compact()`,
        the summary's usage is not reported.
        Storage errors propagate and leave the finished summary pending for retry.
        """
        if self.summary_driver is not None:
            pending = self._pending_summary_job(session)
            if pending is None:
                return False
            if self.summary_driver.control_owner(pending['handle']) is not None:
                raise ConfigError('resume the owning runtime control before collecting its background summary')
            outcome = self.summary_driver.collect(session, pending['handle'], wait=wait)
            if outcome is None:
                return False
            del self._summary_jobs[self._summary_key(session)]
            return outcome['applied']
        pending = self._background.get(id(session))
        if pending is None or not (wait or pending.future.done()):
            return False
        return self._store_pending(session, [])[0]

    def _store_pending(self, session: Session, compaction_usage: list, *, cancel=None) -> tuple[bool, bool, int]:
        """Wait for the background summary of `session` and store it if it still applies.

        It applies while the session still begins with the snapshot it summarized
        and no marker was stored since. The marker then also keeps every message
        added meanwhile, counted as `added` so that the view sends them whole. Its
        usage joins the first collector's `compaction_usage`, even on a storage error;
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
            compaction_usage.extend(pending.usage)
            if not isinstance(error, APIError):
                raise
            return False, True, 0
        if not pending.reported:
            compaction_usage.extend(pending.usage)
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
        session.add_items([_configured_marker(session, marker, self.summary_model or self.model)])
        del self._background[id(session)]
        return True, False, len(added)

    def _start(self, user: dict | None, session: Session | None, compact_after_run: bool, *, stream: bool,
               client: ModelClient | None = None, **options) -> Generator[dict, None, AgentResult]:
        """Check the options now and return the run, which starts when iterated."""
        client = client if client is not None else self.client
        if isinstance(session, ToolCheckpoint):  # its journal guards every run, so no entry point skips it
            options.setdefault("checkpoint", session)
        hooks = list(options.pop("hooks", self.hooks))
        control = (_ContextControl(self, session, client, output_tokens(options), defer_tools=bool(hooks),
                                   background=self.compact_while_running and (compact_after_run or
                                                                            self.summary_driver is not None),
                                   cancel=options.get('cancel'))
                   if session is not None else None)
        loop = Loop(self.model, self.tools, stream=stream, client=client,
                    on_messages=session.add_items if session is not None else None,
                    prepare=control.prepare if control is not None else None,
                    recheck=control.recheck if control is not None else None,
                    overflow=control.overflow if control is not None else None,
                    limits=control.limits if control is not None else self._limits_for(client),
                    route=options.pop("route", self.route),
                    on_model=control.select_model if control is not None else None,
                    extensions=options.pop("extensions", self.extensions),
                    history=session.get_items if session is not None else None,
                    on_assembly=control.assembled if control is not None else None,
                    request_size=control.final_size if control is not None else None,
                    inbox=options.pop('inbox', self.inbox), hooks=hooks,
                    done_check=options.pop("done_check", self.done_check), **options)
        owner = copy(self)
        owner.route = loop.route
        if control is not None:
            control.agent = owner
        return owner._steps(loop, user, session, control, compact_after_run, model_owner=self)

    def _limits_for(self, client: ModelClient) -> Callable[[str], ModelLimits]:
        """A run's lookup of model limits without a session: `context_window` for every model when set."""
        if self.context_window:
            return lambda model: ModelLimits(window=self.context_window)
        return lambda model: known_limits(client, model)

    def _steps(self, loop: Loop, user: dict | None, session: Session | None, control: "_ContextControl | None",
               compact_after_run: bool, model_owner=None) -> Generator[dict, None, AgentResult]:
        configuration = _SessionConfiguration(self, session, loop.pipeline) if session is not None else None
        if configuration is not None:
            configuration.restore(new_turn=user is not None)
            loop.model = loop.current_model = self.model
            loop.on_request = configuration.record_request
            old_assembly = loop.on_assembly
            def assembled(request):
                if old_assembly is not None and loop.pipeline.extensions:
                    old_assembly(request)
                if loop.checkpoint is None or loop.checkpoint.pending() is None:
                    configuration.record_request(request, loop.pipeline.sections)
            loop.on_assembly = assembled
        if session is not None and user is not None:
            session.add_items(_new_request(session, user))
        conversation = [user] if session is None else session.get_items()
        if control is not None:
            control.select_model(self.model)
            if not loop.pipeline.extensions:
                control.system_prompt = self.system_prompt
        window = (control.window() if control is not None and self.compact_at is not None and loop.route is None
                  else self.context_window)
        run = AgentResult(self._messages(conversation, window))
        if configuration is not None:
            run.extension_state = deepcopy(configuration.states)
            loop.pipeline.record = configuration.record_batch
        try:
            if control is not None and self._model_switch is not None:
                previous = self._model_switch
                try:
                    control.check_switch()
                    if model_owner is not None:
                        model_owner._model_switch = None
                except BaseException:
                    if model_owner is not None:
                        model_owner.model, model_owner._model_switch = previous, None
                    raise
            if control is not None:
                control.bind(loop, run, compact_after_run)
            if session is not None:
                capture = control.snapshot if control is not None and control.checkpoint is not None else None
                loop.client = origin_client(loop.client, session, 'generation', session.get_items, run.audit.append,
                                            capture)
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


def _configured_marker(session, marker, summary_model):
    context = latest(session.get_log(), "context")
    return {**marker, "context": context, "summary_model": marker.get("summary_model", summary_model)}


class _SessionConfiguration:
    """Restore authoritative configuration before runtime control; record changes before dispatch.

    Conversation access remains a projection. Whole extension states join tool batches in the same write;
    immutable tool/prompt bodies are stored once and referenced by SHA-256 from the append-only log.
    """

    def __init__(self, agent, session, pipeline):
        self.agent, self.session, self.pipeline = agent, session, pipeline
        self.states = {}
        self.manifest = [{"name": e.name, "version": e.version, "security": e.security} for e in pipeline.extensions]
        self.base = agent.system_prompt
        self.pending = []

    def restore(self, *, new_turn):
        log = self.session.get_log()
        saved_manifest = latest(log, "extensions")
        saved_model, context = latest(log, "model"), latest(log, "context")
        previous = {e["name"]: {**e, "security": e.get("security", False)}
                    for e in saved_manifest["enabled"]} if saved_manifest else {}
        current = {e.name: e for e in self.pipeline.extensions}
        self.states = {row["extension"]: deepcopy(row["value"]) for row in log if row["role"] == "state"}
        items = [item for item in self.session.get_items() if item["role"] not in ("compaction", "branch_summary")]
        pending = isinstance(self.session, ToolCheckpoint) and self.session.pending() is not None
        unfinished = pending or bool(items and items[-1]["role"] != "assistant")
        changed = saved_manifest is not None and previous != {e["name"]: e for e in self.manifest}
        if changed and self.agent.has_pending_compaction(self.session):
            unfinished = True
        if changed and unfinished:
            raise ConfigError("extensions changed while work is unfinished; reconcile the session before resuming")
        for name, entry in previous.items():
            if name not in current and entry.get("security", False):
                confirm = self.agent.confirm_extension_removal
                if confirm is None or confirm(name, deepcopy(self.states.get(name))) is not True:
                    raise ConfigError(f"removing security extension {name} requires application confirmation")
            if name in current and entry["version"] != current[name].version:
                migrate = getattr(current[name], "migrate", None)
                if migrate is None:
                    raise ConfigError(f"extension {name} changed version without a state migration")
                self.states[name] = migrate(entry["version"], deepcopy(self.states.get(name, {})))
                self.pending.append({"role": "state", "extension": name, "value": self.states[name]})
            if name not in current and name in self.states:
                self.pending.append({"role": "notice",
                                     "content": f"Extension {name} is disabled; its saved state is inactive."})
        if saved_model is not None and self.agent._model_switch is None and not new_turn:
            self.agent.model = saved_model["model"]
        if context is not None:
            prompt = self.session.get_snapshot(context["prompt"])
            if not new_turn:
                self.base = prompt["base"]
                self.agent.system_prompt = self.base
            # Functions come from current Python registrations; old definitions are recovery evidence.
            self.session.get_snapshot(context["tools"])
        for name, extension in current.items():
            if name not in self.states:
                self.states[name] = extension.initial_state()
                self.pending.append({"role": "state", "extension": name, "value": self.states[name]})
        if saved_manifest is None or changed:
            self.pending.append({"role": "extensions", "enabled": self.manifest})
        if saved_model is None or saved_model["model"] != self.agent.model:
            self.pending.append({"role": "model", "model": self.agent.model})

    def record_batch(self, batch):
        self.session.add_items([*batch, *self.pending])
        self.pending.clear()

    def record_request(self, request, sections):
        tools = self.session.put_snapshot(request.tools.definitions())
        prompt = self.session.put_snapshot({"base": self.base, "sections": sections, "system": request.system})
        context = {"role": "context", "tools": tools, "prompt": prompt, "model": request.model}
        if latest(self.session.get_log(), "context") != context:
            self.pending.append(context)
        if self.pending:
            self.session.add_items(self.pending)
            self.pending.clear()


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
        self.background = background
        self.background_job = None
        self.cancel = cancel
        self.output = output  # the requested output cap: APIs count it toward the context
        self.definitions = 0 if defer_tools else estimate_tokens(agent.tools.definitions())
        self.system_prompt = agent.system_prompt
        self.selected_definitions = None
        if agent.extensions and (context := latest(session.get_log(), 'context')) is not None:
            self.system_prompt = session.get_snapshot(context['prompt'])['system']
            self.definitions = estimate_tokens(session.get_snapshot(context['tools']))
        self.known: dict[str, ModelLimits] = {}  # limits looked up during this run
        self.gave_up: set[int] = set()  # windows at which compaction stopped helping
        self.sent: list[dict] | None = None  # the last view sent, for a durable control record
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
        self.checked = None
        self.checkpoint: ControlCheckpoint | None = None
        self.reported, self.answered_model, self.has_response = None, None, False
        self.unmeasured = False  # a restored response, not yet taken into the session's context report
        self.summary, self.pending_generation, self.phase = None, None, 'idle'
        self.seen_usage, self.seen_models = 0, 0
        self.prepare_saved, self.prefix_checked, self.summary_step = None, True, False
        self.ready_request, self.expected_request, self.streaming = None, None, False
        self.logical_turn, self.turn_open, self.published_length = 0, False, 0
        self.overflow_used = False

    def bind(self, loop: Loop, run: AgentResult, compact_after_run: bool) -> None:
        """Bind an optional owned checkpoint after the actual Run exists, and restore its control position."""
        self.run, self.pipeline = run, loop.pipeline
        factory = getattr(self.client, 'control_checkpoint', None)
        if factory is None:
            return
        config = {'version': 1, 'session_configuration': 1, 'compact_at': self.agent.compact_at,
                  'context_window': self.agent.context_window, 'wait_at': self.agent.wait_at,
                  'summarize_with_prefix': self.agent.summarize_with_prefix, 'summary_model': self.agent.summary_model,
                  'background': self.background,
                  'compact_after_run': compact_after_run, 'output': self.output,
                  'params': loop.params, 'stream': loop.stream, 'max_turns': loop.max_turns}
        if self.agent.summary_driver is not None:
            config.update(version=2, summary_driver=self.agent.summary_driver.configuration())
        self.checkpoint = factory(self.session, config)
        if self.checkpoint is None:
            return
        self.streaming = loop.stream
        loaded = (self.checkpoint.load(self.session.get_items(), validate_background=self.validate_background)
                  if self.agent.summary_driver is not None else self.checkpoint.load(self.session.get_items()))
        if loaded is not None:
            state = check_control_state(loaded['state'])
            saved_configuration = state.get("configuration")
            if saved_configuration is not None:
                log = self.session.get_log()
                if any(record is not None and record not in log for record in saved_configuration.values()):
                    raise ConfigError("saved runtime control points to missing session configuration")
            for model, previous in state['windows'].items():
                try:
                    current = client_limits(self.client, model)
                except APIError as error:
                    raise ConfigError('cannot revalidate the saved model context window') from error
                if current.window is None and previous is not None:
                    raise ConfigError('cannot revalidate the saved model context window')
                if current.window != previous:
                    raise ConfigError('the saved model context window changed')
                self.known[model] = current
            for name in ('definitions', 'sent', 'reported', 'has_response', 'answered_model',
                         'summary', 'phase', 'ready_request', 'logical_turn', 'turn_open', 'overflow_used'):
                setattr(self, name, deepcopy(state[name]))
            self.gave_up = set(state['gave_up'])
            self.checked = tuple(state['checked']) if state['checked'] is not None else None
            self.last = ((deepcopy(state['last']['request']), deepcopy(state['last']['sent']))
                         if state['last'] is not None else None)
            self.background_job = deepcopy(state.get('background_job'))
            if self.background_job is not None:
                self.agent.summary_driver.status(self.session, self.background_job['handle'])
                self.agent._summary_jobs[self.agent._summary_key(self.session)] = self.background_job
            self.pending_generation = deepcopy(loaded['pending_generation'])
            self.summary_step = loaded.get('summary_step', False)  # a checkpoint without model steps has none
            self.prefix_checked = self.last is None
            for name, stored in state.get('sizing', {}).items():  # a record saved before these has none
                setattr(self, name, deepcopy(stored))
            self.ratio = self.ratios.get(self.answered_model or self.request_model, 1.0)
            loop.current_model = self.request_model
            loop.current_limits = self.limits(self.request_model)
            self.unmeasured = self.has_response and self.pending_generation is None
            remaining = loop.max_turns - self.logical_turn + int(self.turn_open and not loaded['pending_tool'])
            run.audit.append({'type': 'control_restored', 'sequence': loaded['sequence'], 'phase': self.phase,
                              'logical_turn': self.logical_turn, 'remaining_turns': remaining})
            if remaining < 1:
                raise MaxTurnsExceeded(loop.max_turns)
            loop.max_turns = remaining
        self.published_length = len(run.messages)
        self.prepare_saved = lambda sent: loop.prepare_request(run, deepcopy(sent))
        old_response, old_history, old_continuing = loop.on_response, loop.on_history, loop.continuing
        def received(actual):
            self.received(actual)
            if old_response is not None:
                old_response(actual)
        def published(actual):
            batch = actual.messages[self.published_length:]
            self.published_length = len(actual.messages)
            self.published(batch)
            if old_history is not None:
                old_history(actual)
        loop.on_response, loop.on_history = received, published
        loop.continuing = lambda actual: (self.pending_generation is not None or
                                         old_continuing is not None and old_continuing(actual))

    def configuration(self):
        """Pointers into the authoritative session log, without copying prompt bodies or tool definitions."""
        log = self.session.get_log()
        return {role: latest(log, role) for role in ("model", "context", "extensions")}

    def snapshot(self) -> dict:
        """Versioned control data; no current run context, credentials or historical Run metrics."""
        return deepcopy({'version': 2 if self.agent.summary_driver is not None else 1,
                         **({'background_job': self.background_job} if self.agent.summary_driver is not None else {}),
                         'configuration': self.configuration(), 'definitions': self.definitions,
                         'windows': {model: limits.window for model, limits in self.known.items()},
                         'gave_up': sorted(self.gave_up), 'sent': self.sent, 'reported': self.reported,
                         'has_response': self.has_response, 'answered_model': self.answered_model,
                         'checked': list(self.checked) if self.checked is not None else None,
                         'last': {'request': self.last[0], 'sent': self.last[1]} if self.last is not None else None,
                         'summary': self.summary, 'phase': self.phase, 'ready_request': self.ready_request,
                         'logical_turn': self.logical_turn, 'turn_open': self.turn_open,
                         'overflow_used': self.overflow_used,
                         'sizing': {'ratios': self.ratios, 'stated': self.stated, 'hooked': self.hooked,
                                    'request_model': self.request_model, 'request_tokens': self.request_tokens,
                                    'measured_at': self.measured_at, 'last_tokens': self.last_tokens,
                                    'last_prompt': self.last_prompt}})

    def validate_background(self, state: dict, before: list[dict], after: list[dict]) -> bool:
        """Accept only the exact owned marker in the source-to-control commit gap, with no pending generation."""
        pending = state.get('background_job')
        if pending is None or not pending['reported']:
            return False
        receipt = self.agent.summary_driver.receipt(self.session, pending['handle'])
        added = after[len(before):]
        return (receipt is not None and receipt['status'] == 'published'
                and receipt['position'] >= len(before) and after[receipt['position']] == receipt['marker']
                and [item for item in added if item['role'] != 'notice'] == [receipt['marker']])

    def save(self) -> None:
        if self.checkpoint is not None:
            self.checkpoint.save(self.session.get_items(), self.snapshot())

    def received(self, run: AgentResult) -> None:
        """Record only newly received metadata; errors may add partial usage without another model value."""
        self.has_response = len(run.usage) > self.seen_usage
        if self.has_response:
            self.reported = deepcopy(run.usage[-1])
        if len(run.models) > self.seen_models:
            self.answered_model = next((m for m in reversed(run.models[self.seen_models:]) if m),
                                       self.answered_model)
        self.seen_usage, self.seen_models = len(run.usage), len(run.models)
        self.phase = 'received'
        self.expected_request = None
        self.save()

    def published(self, batch: list[dict]) -> None:
        """Observe a committed whole batch; notices may extend a pending frozen summary's history."""
        self.pending_generation = None
        self.expected_request = None
        if any(item['role'] == 'assistant' for item in batch):
            self.turn_open = False
        if self.summary is None:
            self.phase = 'idle'
        self.save()

    def revalidate_prefix(self) -> bool:
        """Rebuild a restored last request once with the current hooks and run context; False, dropping it, when
        it builds differently, so a new summary, or a frozen one whose prefix no model step fixed, uses its
        transcript form instead of sending old policy. A hook may read state that the tool batch after that
        request changed, so a difference is not an error."""
        if self.prefix_checked or self.last is None or self.prepare_saved is None:
            return True
        saved, sent = self.last
        request = self.prepare_saved(sent)
        definitions = request.tools.definitions()
        current = {'messages': request.chat_messages(), 'model': request.model,
                   **({'tools': definitions} if definitions else {})}
        canonical = lambda value: json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)
        if canonical(current) != canonical(saved):
            self.last = None
            return False
        self.prefix_checked = True
        return True

    def limits(self, model: str | None = None) -> ModelLimits:
        """What `model` allows in this run: the client's limits, looked up once, with no more window than a
        refusal stated. An explicit `context_window` holds for every model and skips the lookup, so no output
        limit is known with it. The window is the smaller of the window and the input limit, since compaction
        can only shrink the input. Each limit is None when unknown."""
        model = model or self.request_model
        if self.agent.context_window:
            found = ModelLimits(window=self.agent.context_window)
        else:
            if model not in self.known:
                self.known[model] = known_limits(self.client, model)
            found = self.known[model]
        window = min((limit for limit in (found.window, found.input) if limit), default=None)
        return replace(found, window=min(window, self.stated) if window and self.stated else window or self.stated)

    def assembled(self, request) -> None:
        """Reserve selected prompt sections and tools before deciding whether history must be compacted."""
        self.remember(request.run)
        self.system_prompt = request.system
        self.selected_definitions = self.definitions = estimate_tokens(request.tools.definitions())

    def messages(self, items, window=None):
        """The prepared view includes assembled prompt sections, so its first summary reserves their space."""
        system = [{"role": "system", "content": self.system_prompt}] if self.system_prompt else []
        return [*system, *model_view(items, window or self.agent.context_window)]

    def final_size(self, request) -> int:
        """The calibrated final input estimate shared by every extension check."""
        return max(0, self._calibrated(self.request_tokens) + request.run.context_offset)

    def check_switch(self) -> None:
        """Fit the current session before accepting a new default; failure retains its previous model."""
        window = self.window(self.agent.model)
        size = estimate_tokens(self.messages(self.session.get_items(), window)) + self.definitions + self.output
        if self.agent.compact_on_switch or window and size >= window:
            self.compact(window)
            size = (estimate_tokens(self.messages(self.session.get_items(), window))
                    + self.definitions + self.output)
        if window and size >= window:
            raise ContextLimitExceeded("the session cannot fit the selected model's context window")
        self.agent._model_switch = None

    @property
    def summary_model(self) -> str:
        return self.agent.summary_model or self.agent.model

    def select_model(self, model: str, run: AgentResult | None = None) -> None:
        """Use one route decision for preparation, compaction and final checks of this request."""
        if run is not None:
            self.remember(run)
        self.request_model = model
        self.ratio = self.ratios.get(model, 1.0)

    def window(self, model: str | None = None) -> int | None:
        """The context window `model` has in this run; see `limits`."""
        return self.limits(model).window

    def _answered_window(self, run: AgentResult) -> int | None:
        """The window of the model that last answered: a router can pick one smaller than its own."""
        return self.window(next((model for model in reversed(run.models) if model), self.answered_model))

    def prepare(self, run: AgentResult) -> Generator[dict, None, list[dict]]:
        """The loop's `prepare`: send the session's view, compacting first when it may be too large."""
        if self.checkpoint is not None and (view := (yield from self._continued(run))) is not None:
            return view
        items = self.session.get_items()
        self.remember(run, items)
        compact_at = self.agent.compact_at
        window = ((self.window() if self.agent.route is not None else self._answered_window(run))
                  if compact_at is not None else self.agent.context_window)
        view = self.messages(items, window)
        self.checked = None  # the window and the size this request was checked at, for recheck()
        self.measured_at = window
        self.ratio = self.ratios.get(self.request_model if self.agent.route is not None else
                                     run.model or self.request_model, 1.0)
        # What hooks add is checked in recheck(), each time anew.
        size = self._measured(run, view, self._known_size(items, window))
        if compact_at is not None and window:
            size += self.output
            if self.background:
                compacted = yield from self._while_running(run, window, size)
            elif window not in self.gave_up and size >= compact_at * window:
                compacted = yield from self._compact(run, window, size=size)
            else:
                compacted = None
            if compacted is not None:
                view, size = compacted, self._measured(run, compacted) + self.output
            self.checked = window, size
        elif compact_at is not None:  # a hook may still send it to a model whose window is known
            self.checked = None, size + self.output
        self.sent = view
        self.has_response = False
        return view

    def recheck(self, run: AgentResult, request: Request, sent: list[dict]) -> Generator[dict, None, list[dict] | None]:
        """The loop's `recheck`, after the hooks changed the request: compact when what they added would
        take it past `compact_at`, and return the view to build the request from again; None to keep it,
        which also keeps it as the last request, the prefix a later summary can resend."""
        if self.expected_request is not None:
            current = self.request_body(request)
            canonical = lambda value: json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)
            if canonical(current) != canonical(self.expected_request):
                raise ConfigError('the prepared model request changed under current request policy')
            self._record_request(request, estimate_tokens(request.tools.definitions()),
                                 estimate_tokens(request.chat_messages()) - estimate_tokens(sent))
            view = None
        else:
            view = yield from self._recheck(run, request, sent)
        if view is None and self.agent.summarize_with_prefix:
            definitions = request.tools.definitions()
            prefix = {"messages": request.chat_messages(), "model": request.model,
                      **({"tools": definitions} if definitions else {})}
            self.last, self.last_tokens, self.last_prompt = (deepcopy(prefix), deepcopy(sent)), None, None
            self.prefix_checked = True
        if view is None:
            self.phase, self.has_response = 'ready', False
            if self.checkpoint is not None:
                self.ready_request = self.request_body(request)
            self.save()
        return view

    def request_body(self, request: Request) -> dict:
        definitions = request.tools.definitions()
        params = {**request.params, **({'tools': definitions} if definitions else {})}
        return chat_body(request.chat_messages(), request.model, self.streaming, params)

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
                     + output_tokens(request.params) - self.output)
            if (added <= 0 and not narrower) or size + added < self.agent.compact_at * window:
                return None
            if self.background:
                view = yield from self._while_running(run, window, size, max(added, 0))
            else:
                view = yield from self._compact(run, window, max(added, 0), source='recheck',
                                                after_definitions=definitions)
            if view is not None:
                self.sent = view
                self.definitions, self.measured_at = definitions, window
                self.checked = window, self._measured(run, view) + self.output
            return view
        finally:
            self._record_request(request, definitions, hooked)

    def _record_request(self, request: Request, definitions: int, hooked: int) -> None:
        """What the reply to `request` is measured against: its estimate and what the hooks added to it."""
        self.definitions, self.hooked, self.request_model = definitions, hooked, request.model
        self.request_tokens = estimate_tokens(request.chat_messages()) + definitions

    def _compact(self, run: AgentResult, window: int, extra: int = 0, *, source='prepare', size=None,
                 after_definitions=None) -> Generator[dict, None, list[dict] | None]:
        """Summarize the older history to fit `extra` more tokens besides; the new view, or None if none was
        stored. A window where it did not help is not tried again during the run."""
        plan = self._plan(window, extra=extra)
        if plan is None:
            return None
        yield {"type": "compacting"}
        compacted, requested = self._try(run, window, plan, source=source, extra=extra, size=size,
                                         after_definitions=after_definitions)
        if not compacted:
            if requested:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            self.save()
            return None
        view = self.messages(self.session.get_items(), window)
        if self._measured(run, view) + self.output + extra >= self.agent.compact_at * window:
            self.gave_up.add(window)
        self.has_response = False
        self.save()
        return view

    def overflow(self, run: AgentResult, error: ContextLimitExceeded) -> Generator[dict, None, list[dict] | None]:
        """The loop's `overflow`: compact for a request the API refused as too large; the new view, or None.

        A background summary is stored first, waiting for it if it is still being
        made; unless that brings the view below `compact_at`, older history is then
        summarized at once. A window the API stated holds for the rest of the run.
        """
        self.stated = error.window or self.stated
        if self.checkpoint is not None:
            if self.overflow_used:
                return None
            self.overflow_used = True
            self.save()
        agent = self.agent
        if agent.compact_at is None:
            return None
        # The refused request's model, or a smaller one a router answered with before.
        windows = [w for w in (self.window(self.request_model), self._answered_window(run)) if w]
        window = self.measured_at = min(windows) if windows else None
        view = None
        if self._has_background():
            if not self._background_ready():
                yield {"type": "compacting"}
            if self._store_background(run)[0]:
                view = self.messages(self.session.get_items(), window)
        if view is None or (window and self._measured(run, view) + self.output >= agent.compact_at * window):
            plan = self._plan(window)
            if plan is not None:
                yield {"type": "compacting"}
                cause = error.__cause__
                overflow = {'message': str(error), 'requested': error.requested, 'window': error.window,
                            'cause': {'status': cause.status, 'body': cause.body, 'message': cause.message}
                            if isinstance(cause, APIStatusError) else None}
                if self._try(run, window, plan, source='overflow', overflow=overflow)[0]:
                    view = self.messages(self.session.get_items(), window)
        if view is not None:  # the retry's recheck starts from this size, not the refused one
            self.sent = view
            self.has_response = False
            size = self._measured(run, view)
            self.checked = (window, size + self.output) if window else None
        self.save()
        return view

    def after_run(self, run: AgentResult) -> Iterator[dict]:
        """Compact once the last request used `compact_at` of the context window.

        A failure leaves the history as it was, since the next request may still fit.
        """
        if self._has_background() and self._background_ready() and self._store_background(run)[0]:
            return  # the last request's usage predates this summary
        usage = (run.usage[-1] if run.usage else None) or {}
        tokens = _reported_tokens(usage)
        if self.agent.compact_at is None or not tokens:
            return
        window = self.window(run.model)  # the model that answered, which a router such as openrouter/auto varies
        if self.agent.summary_driver is not None and window in self.gave_up:
            return
        if window and self.background:
            if tokens >= self.agent.wait_at * window:
                if self._has_background():  # still being made: wait for it
                    yield {"type": "compacting"}
                    if self._store_background(run)[0]:
                        return
                plan = self._plan(window)
                if plan is not None:
                    yield {"type": "compacting"}
                    self._try(run, window, plan)
            elif tokens >= self.agent.compact_at * window and not self._has_background():
                self._start_background(window)
            return
        if window and tokens >= self.agent.compact_at * window:
            plan = self._plan(window)
            if plan is not None:
                yield {"type": "compacting"}
                self._try(run, window, plan)

    def store_marker(self, marker):
        marker = _configured_marker(self.session, marker, self.summary_model)
        self.session.add_items([marker])
        if hasattr(self, "pipeline"):
            self.run.compacted = True
            self.pipeline.observe({"type": "compaction", "message": marker}, self.run)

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
        items = self.session.get_items()
        chat = origin_client(self.client, self.session, 'summary', lambda: items).chat
        marker, usage = compaction_marker(items, self.summary_model, chat,
                                          window=window, plan=plan, **params)
        if marker is not None:
            self.store_marker(marker)
        return marker is not None, usage

    def _try(self, run: AgentResult, window: int, plan: CompactionPlan, *, source='prepare', extra=0,
             size=None, after_definitions=None, overflow=None) -> tuple[bool, bool]:
        """Compact and record the summary request on the run, also a failed one with known usage.

        Returns whether a marker was stored and whether a summary was paid for.
        With `summarize_with_prefix`, the prefix form is tried first.
        """
        if self.background and self.agent.summary_driver is not None:
            self._start_background(window, extra)
            if not self._has_background():
                return False, False
            return self._store_background(run)[0], True
        items = self.session.get_items()
        prefix = self._prefix_options(window, plan, items)
        if self.checkpoint is not None:
            self.summary = {'items': items, 'window': window, 'plan': asdict(plan), 'prefix': prefix,
                            'model': self.summary_model,
                            'stage': 'prefix' if prefix is not None else 'transcript', 'source': source,
                            'extra': extra, 'size': size, 'after_definitions': after_definitions,
                            'resume_view': self.messages(items, window), 'past_usage': [], 'overflow': overflow}
            self.phase = 'summary'
            return self.perform_summary(run)
        chat = origin_client(self.client, self.session, 'summary', lambda: items, run.audit.append).chat
        try:
            marker = _request_summary(items, self.summary_model, chat, window, plan, prefix,
                                      run.compaction_usage)
        except APIError:
            return False, True
        if marker is not None:
            self.store_marker(marker)
            run.compacted = True
        return marker is not None, True

    def perform_summary(self, run: AgentResult) -> tuple[bool, bool]:
        """Continue one frozen summary stage; current invocation usage stays separate from historical prefix data."""
        pending = self.summary
        items, window = pending['items'], pending['window']
        if pending['stage'] == 'prefix' and not self.summary_step and not self.revalidate_prefix():
            pending['prefix'], pending['stage'] = None, 'transcript'  # not sent yet, and now built differently
        start, previous = len(run.compaction_usage), deepcopy(pending['past_usage'])
        storage_failed = False
        def progress(stage, usage):
            nonlocal storage_failed
            pending['stage'] = stage
            pending['past_usage'] = [*previous, *deepcopy(usage[start:])]
            try:
                self.save()
            except BaseException:
                storage_failed = True
                raise
        chat = origin_client(self.client, self.session, 'summary', lambda: items, run.audit.append,
                             self.snapshot).chat
        try:
            marker = _request_summary(items, pending.get('model', self.summary_model), chat, window,
                                      CompactionPlan(**pending['plan']), pending['prefix'], run.compaction_usage,
                                      stage=pending['stage'], progress=progress)
        except APIError:
            if storage_failed:
                raise
            self.summary, self.phase = None, 'idle'
            return False, True
        current = self.session.get_items()
        if current[:len(items)] != items:
            raise ConfigError('the frozen summary history changed before publication')
        added = current[len(items):]
        if any(item['role'] == 'compaction' for item in added):
            marker = None
        if marker is not None:
            if added:
                marker = {**marker, 'keep': marker['keep'] + len(added), 'added': len(added)}
            self.store_marker(marker)
            run.compacted = True
        self.summary, self.phase = None, 'idle'
        return marker is not None, True

    def _continued(self, run: AgentResult) -> Generator[dict, None, list[dict] | None]:
        """Before a run with a control checkpoint prepares a request: count a new turn, unless it stopped inside this
        one, and return the view it goes on with, that of the request it had prepared or the one its unfinished
        summary leaves. None when there is neither, to prepare as usual."""
        if not self.turn_open:
            self.logical_turn += 1
            self.turn_open = True
            self.overflow_used = False
        if self.pending_generation is not None:
            pending, self.pending_generation = self.pending_generation, None
            view, self.expected_request = pending['view'], pending['request']
            self.sent = view
            self._measured(run, view, self._known_size(self.session.get_items(), self.measured_at))
            return view
        if self.summary is not None:
            yield {'type': 'compacting'}
            view = self.resume_summary(run)
            if view is not None:
                self.sent, self.has_response = view, False
                self.save()
                return view
        return None

    def resume_summary(self, run: AgentResult) -> list[dict] | None:
        """Finish a saved summary operation, preserving later batches; a newer marker supersedes the old work."""
        pending = deepcopy(self.summary)
        current = self.session.get_items()
        items = pending['items']
        if current[:len(items)] != items:
            raise ConfigError('the frozen summary history is no longer an ancestor')
        if any(item['role'] == 'compaction' for item in current[len(items):]):
            self.summary, self.phase, self.has_response = None, 'idle', False
            self.save()
            return None
        compacted, requested = self.perform_summary(run)
        window, extra = pending['window'], pending['extra']
        # A request whose summary for what hooks added was not kept goes out as built, at its view's own window.
        kept = pending['source'] == 'recheck' and not compacted
        if pending['source'] == 'recheck' and compacted:
            self.measured_at = window
        view = self.messages(self.session.get_items(), self.measured_at if kept else window)
        known = (self.checked[1] - self.output + self._calibrated(estimate_tokens(current[len(items):]))
                 if kept else None)
        measured = self._measured(run, view, known)
        if pending['source'] == 'overflow':
            if not compacted:
                self.save()
                error = pending['overflow']
                cause = APIStatusError(**error['cause']) if error.get('cause') is not None else None
                failure = ContextLimitExceeded(error['message'], requested=error['requested'], window=error['window'])
                raise failure from cause
            self.checked = (window, measured + self.output) if window else None
            return view
        if (not compacted and requested or compacted and measured + self.output + extra
                >= self.agent.compact_at * window):
            self.gave_up.add(window)
        if pending['source'] == 'prepare':
            size = (measured + self.output if compacted
                    else pending['size'] + self._calibrated(estimate_tokens(current[len(items):])))
            self.checked = window, size
            if not compacted:
                self._measured(run, view, size - self.output)
        elif pending['after_definitions'] is not None:
            self.definitions = pending['after_definitions']
            self.checked = (window if compacted else self.checked[0]), measured + self.output
        return view

    def _prefix_options(self, window: int | None, plan: CompactionPlan, items: list[dict]) -> dict | None:
        """Build a summary request from the frozen last request and this snapshot; None for a transcript.

        It falls back when the view no longer extends what that request was built from,
        when request hooks omitted or rewrote any of that history,
        when a restored last request builds differently with the current hooks and run context,
        or when the request and a summary would not fit the window, or no window is known to say so.
        No session access or hooks are needed by the thread that sends the returned request.
        """
        if not self.agent.summarize_with_prefix or self.last is None or not window:
            return None
        request, sent = self.last
        view = self.messages(items, window)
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
        if self.checkpoint is not None and not self.revalidate_prefix():
            return None
        cut = len(view) - (len(plan.view) - plan.split)  # where the kept messages start
        # Inside the last request, it stops where that message went out, with what hooks added before it.
        repeated = request["messages"][:found[cut - system]] if cut < len(sent) else request["messages"]
        since = view[len(sent):cut]
        messages = prefix_summary_request([*repeated, *since])
        definitions = estimate_tokens(request.get("tools", []))
        if since and self.last_tokens is not None:  # for that request and the reply after it, with its mark if any
            reply = next((index for index, message in enumerate(since) if message["role"] == "assistant"), 0)
            tokens = self.last_tokens + self._calibrated(estimate_tokens([*since[reply + 1:], messages[-1]]))
        elif not since and self.last_prompt is not None:  # its share of that request's reported tokens
            share = (estimate_tokens(repeated) + definitions) / (estimate_tokens(request["messages"]) + definitions)
            tokens = int(self.last_prompt * share) + self._calibrated(estimate_tokens(messages[-1:]))
        else:
            tokens = self._calibrated(estimate_tokens(messages) + definitions)
        prefix_window = self.window(request["model"])
        window = min((n for n in (window, prefix_window) if n), default=window)
        cap = summary_max_tokens(window, tokens)
        if cap is not None and plan.max_tokens is not None:
            cap = min(cap, plan.max_tokens)  # the summary must also leave room for the view after it
        allowed = self.limits(request["model"]).output
        if cap is not None and allowed:
            cap = min(cap, allowed)
        if cap is None or cap < min(SUMMARY_MAX_TOKENS, window // 4, allowed or SUMMARY_MAX_TOKENS):
            return None
        return {**request, "messages": messages, "max_tokens": cap}

    def _plan(self, window: int | None, *, max_tokens: int | None = None, extra: int = 0,
              items: list[dict] | None = None) -> CompactionPlan | None:
        items = self.session.get_items() if items is None else items
        summary_window = self.limits(self.summary_model).window
        plan = plan_compaction(items, window, max_tokens=max_tokens, reserve_tokens=self._reserve(window, extra),
                               ratio=self.ratio, summary_window=summary_window)
        return capped_plan(plan, self.limits(self.summary_model).output)  # the model that writes a transcript summary

    def _reserve(self, window: int | None, extra: int = 0) -> int:
        """What the view after a summary must leave room for besides its history."""
        return (self._calibrated(estimate_tokens(self.messages([], window)) + self.definitions)
                + self.output + extra)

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
        pending = self._has_background()
        ready = pending and self._background_ready()
        if pending and (ready or size + extra >= agent.wait_at * window):
            if not ready:
                yield {"type": "compacting"}
            stored, unkept, added = self._store_background(run)
            if unkept:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            if stored:
                view = self.messages(self.session.get_items(), window)
                size = self._measured(run, view) + self.output
                if not added and size + extra >= agent.compact_at * window:
                    self.gave_up.add(window)  # nothing came after it, so summarizing again would not help either
        if self._has_background() or window in self.gave_up:
            return view
        if size + extra >= agent.wait_at * window:
            compacted = yield from self._compact(run, window, extra, size=size)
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
        prefix = self._prefix_options(window, plan, snapshot)
        driver = self.agent.summary_driver
        if driver is not None:
            owner = self.checkpoint.identity() if self.checkpoint is not None else None
            handle = driver.start(self.session, snapshot=snapshot, plan=plan, model=self.summary_model,
                                  window=window, prefix=prefix, reserve_tokens=self._reserve(window, extra),
                                  owner=owner, ratio=self.ratio, output_limit=self.limits(self.summary_model).output,
                                  **({'summary_window': self.window(self.summary_model)}
                                     if self.window(self.summary_model) != window else {}))
            if handle is not None:
                self.background_job = {'handle': handle, 'reported': False}
                self.agent._summary_jobs[self.agent._summary_key(self.session)] = self.background_job
                self.save()
                driver.schedule(self.session, handle)
            return
        chat = origin_client(self.client, self.session, 'summary', lambda: snapshot).chat
        model, future = self.summary_model, Future()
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
        driver = self.agent.summary_driver
        if driver is not None:
            pending = self._pending_background_job()
            def report(reports):
                if not pending['reported']:
                    run.compaction_usage.extend(deepcopy(item['reported_usage']) for item in reports)
                    run.audit.append({'type': 'background_summary_collected', 'handle': deepcopy(pending['handle']),
                                      'reports': deepcopy(reports)})
                    pending['reported'] = True
                    self.save()
            outcome = driver.collect(self.session, pending['handle'], wait=True, cancel=self.cancel,
                                     before_publish=report)
            run.compacted = run.compacted or outcome['stored']
            del self.agent._summary_jobs[self.agent._summary_key(self.session)]
            self.background_job = None
            if outcome['stored']:
                self.observe_background(run)
            return outcome['applied'], outcome['unkept'], outcome['added']
        stored, unkept, added = self.agent._store_pending(self.session, run.compaction_usage, cancel=self.cancel)
        run.compacted = run.compacted or stored
        if stored:
            self.observe_background(run)
        return stored, unkept, added

    def observe_background(self, run):
        marker = next(item for item in reversed(self.session.get_items()) if item['role'] == 'compaction')
        self.pipeline.observe({'type': 'compaction', 'message': marker}, run)

    def _pending_background_job(self) -> dict | None:
        if self.background_job is None:
            self.background_job = self.agent._pending_summary_job(self.session)
            if self.background_job is not None:
                self.save()
        return self.background_job

    def _has_background(self) -> bool:
        if self.agent.summary_driver is not None:
            return self._pending_background_job() is not None
        return id(self.session) in self.agent._background

    def _background_ready(self) -> bool:
        driver = self.agent.summary_driver
        if driver is not None:
            handle = self._pending_background_job()['handle']
            driver.schedule(self.session, handle)
            return driver.status(self.session, handle)['ready']
        return self.agent._background[id(self.session)].future.done()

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
        give a report, and a ratio only for a model that has none. A small request leaves the ratio as it was.
        A done check's mark is stored before that reply but was in no request yet, so its estimate is added.
        A control record's response from before a restart counts as the latest, since this Run never saw it."""
        if len(run.usage) > self.responses:
            self.responses = len(run.usage)
            usage, answered = run.usage[-1], run.model
        elif self.unmeasured and self.has_response:
            usage, answered = self.reported, self.answered_model
        else:
            return
        self.unmeasured = False
        if not isinstance(usage, dict):
            return
        items = self.session.get_items() if items is None else items
        covered = next((index for index in range(len(items), 0, -1) if items[index - 1]["role"] == "assistant"), 0)
        prompt, total = usage.get("prompt_tokens"), usage.get("total_tokens")
        if type(prompt) is int and prompt > 0:
            counted, estimated, calibrate = prompt, self.request_tokens, True
        elif type(total) is int and total > 0 and covered:
            counted, estimated = total, self.request_tokens + estimate_tokens(items[covered - 1:covered])
            calibrate = (answered or self.request_model) not in self.ratios
        else:
            return
        if not covered or counted < BELIEVED_FROM * estimated:
            return
        if calibrate and estimated >= CALIBRATE_FROM:
            self.ratio = max(RATIO_LIMITS[0], min(counted, RATIO_LIMITS[1] * estimated) / estimated)
            self.ratios.update({self.request_model: self.ratio, **({answered: self.ratio} if answered else {})})
        self.last_tokens = _reported_tokens(usage)
        if covered > 1 and marks_answer(items[covered - 2]):
            self.last_tokens += self._calibrated(estimate_tokens(model_messages(items[covered - 2:covered - 1])))
        self.last_prompt = prompt if type(prompt) is int and prompt > 0 else None
        system = self.system_prompt
        if self.sent is not None:
            system = self.sent[0]['content'] if self.sent and self.sent[0]['role'] == 'system' else ''
        report = {"tokens": self.last_tokens, "entries": covered,
                  "digest": self._digest(items[:covered], self.measured_at, system=system),
                  "definitions": self.definitions, "hooked": self.hooked, "ratios": self.ratios}
        try:
            self.session.set_context_report(report)
        except Exception:  # the answer is already stored: this costs only an estimate later
            pass

    def _digest(self, covered: list[dict], window: int | None, *, system: str | None = None) -> str:
        """What a report was measured with: the history it covers, the system prompt, the model, and the window,
        which decides how much of that history a view keeps."""
        measured = [self.system_prompt if system is None else system, self.request_model, window, covered]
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
        self.hooked = report["hooked"]
        definitions = report["definitions"] if self.selected_definitions is None else self.selected_definitions
        adjusted = self._calibrated(definitions - report["definitions"])
        self.definitions = definitions
        return max(0, report["tokens"] + adjusted + self._calibrated(estimate_tokens(model_messages(rest)))
                   - self._calibrated(report["hooked"]))


def _request_summary(items: list[dict], model: str, chat: Callable, window: int, plan: CompactionPlan,
                     prefix: dict | None, usage: list, *, stage='prefix', progress=None) -> dict | None:
    """Produce a marker from a snapshot, trying its optional prefix before a transcript.

    Append every summary response's usage, including known partial usage on API
    errors. A prefix API error or unusable reply falls back; a transcript error
    propagates. This function touches neither the session nor the collecting run.
    """
    if prefix is not None and stage == 'prefix':
        if progress is not None:
            progress('prefix', usage)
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
                    marker = marker_from_summary(items, plan, raw, window)[0]
                    return {**marker, "summary_model": prefix["model"]} if marker is not None else None
    if progress is not None:
        progress('transcript', usage)
    try:
        marker, reported = compaction_marker(items, model, chat, window=window, plan=plan)
    except APIError as error:
        if error.partial is not None and error.partial.get("usage") is not None:
            usage.append(error.partial["usage"])
        raise
    usage.append(reported)
    return {**marker, "summary_model": model} if marker is not None else None


def load_system_prompt(path: str | Path | None = None) -> str:
    """The system prompt in `path`, config/system.md by default."""
    path = Path(path) if path is not None else DEFAULT_SYSTEM_PROMPT_PATH
    try:
        return path.read_text(encoding="utf-8-sig").strip()
    except (OSError, UnicodeError) as error:
        raise ConfigError(f"cannot load system prompt {path}: {error}") from error


def project_instructions(workspace: str | Path) -> str:
    """The text of PROJECT_FILE at the root of `workspace`, stripped; "" when there is no such file.

    The file is the project's, kept with its code and edited by the people who work on it, unlike the facts the
    model saves for one person. Whatever it says joins the system prompt with the same authority, so a repository
    you did not write can give the model orders: read it only from a workspace you trust. Only the root's file is
    read, not one in a subdirectory. Raises ConfigError when the path is not a regular file, is over
    MAX_PROJECT_FILE bytes, or is not UTF-8 text.
    """
    path = Path(workspace) / PROJECT_FILE
    try:
        if not path.exists():
            return ""
        if not path.is_file():  # a named pipe would wait for a writer
            raise ConfigError(f"{path} is not a regular file")
        with path.open("rb") as file:
            data = file.read(MAX_PROJECT_FILE + 1)
        if len(data) > MAX_PROJECT_FILE:
            raise ConfigError(f"{path} is over {MAX_PROJECT_FILE:,} bytes; shorten it, or leave it out")
        return data.decode("utf-8-sig").strip()
    except (OSError, UnicodeError) as error:
        raise ConfigError(f"cannot load project instructions {path}: {error}") from error


def join_project_instructions(system_prompt: str, instructions: str) -> str:
    """`system_prompt`, then `instructions` under a heading that names PROJECT_FILE, so the model can tell the
    app's rules from the project's; `system_prompt` unchanged when `instructions` is empty."""
    if not instructions:
        return system_prompt
    return "\n\n".join(part for part in (system_prompt, f"{PROJECT_HEADING}\n{instructions}") if part)


UNANSWERED = "[No answer was given to the request above: it was interrupted or failed.]"


def _check_resumable(session: Session) -> None:
    stored = [item for item in session.get_items() if item["role"] not in ("compaction", "branch_summary")]
    if not stored or stored[-1]["role"] not in ("user", "input", "notice", "tool"):
        raise ValueError("session has no unfinished request to resume")


def _new_request(session: Session, user: dict) -> list[dict]:
    """Prepend an unanswered-request note when the last message of the conversation is a request, or the notice
    that sent an answer back."""
    last = next((item for item in reversed(session.get_items())
                 if item["role"] in ("user", "input", "assistant", "tool") or sends_back(item)), None)
    if last is not None and (is_request(last) or sends_back(last)):
        return [{"role": "user", "content": UNANSWERED}, user]
    return [user]


def output_tokens(params: dict) -> int:
    """The output cap request `params` ask for, max_tokens or max_completion_tokens, else 0: an API counts it toward
    the context window, so compaction adds it to a request's size."""
    return next((params[key] for key in ("max_tokens", "max_completion_tokens")
                 if type(params.get(key)) is int), 0)


def _reported_tokens(usage: dict) -> int:
    """Prompt and completion tokens, or the total when those say nothing."""
    parts = sum(n for n in (usage.get("prompt_tokens"), usage.get("completion_tokens")) if type(n) is int and n > 0)
    total = usage.get("total_tokens")
    return parts or (total if type(total) is int and total > 0 else 0)
