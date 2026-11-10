"""Provided: the Agent, which holds what stays the same between runs and starts each run as a Loop, with a
session and context control (context/window/); and AgentResult, what one run of an Agent gives back."""

from concurrent.futures import wait
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
from typing import Callable, Generator, Iterable, Iterator

from agent.context.view import model_view
from agent.context.window.background import SummaryDriver
from agent.context.window.base import Background, limits_or_unknown, output_tokens
from agent.context.window.control import ContextControl
from agent.errors import APIError, Cancelled, ConfigError
from agent.loop.base import finish, Hook, Run, ToolCheckpoint, with_done
from agent.loop.loop import Loop
from agent.model.client import Client, DEFAULT_MODEL, ModelClient, ModelLimits, origin_client, read_limits
from agent.session.base import Session
from agent.session.resume import check_resumable, new_request
from agent.tools.registry import ToolRegistry
from agent.tools.tool import DEFAULT_TOOLS_PATH, Tool


DEFAULT_SYSTEM_PROMPT_PATH = Path(__file__).resolve().parents[1] / "config" / "system.md"


@dataclass
class AgentResult(Run):
    """A run of an `Agent`: the loop's record, plus summary work collected for its session."""

    compactions: list[dict | None] = field(default_factory=list)  # usage of each summary request, in order
    compacted: bool = False  # a summary was stored during or after the run


def load_system_prompt(path: str | Path | None = None) -> str:
    """The system prompt in `path`, config/system.md by default."""
    path = Path(path) if path is not None else DEFAULT_SYSTEM_PROMPT_PATH
    try:
        return path.read_text(encoding="utf-8-sig").strip()
    except (OSError, UnicodeError) as error:
        raise ConfigError(f"cannot load system prompt {path}: {error}") from error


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
        self._background: dict[int, Background] = {}
        self.summary_driver = summary_driver
        self._summary_jobs: dict[str, dict] = {}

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
        replaces the agent's for this run. Transient summaries use that client;
        a durable summary driver uses its host's separately bound clients.
        """
        return finish(self._start({"role": "user", "content": prompt}, session, compact_after_run, stream=False,
                                  **options))

    def resume(self, session: Session, *, compact_after_run: bool = True, **options) -> AgentResult:
        """Continue an unanswered request without adding another user message."""
        check_resumable(session)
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
        check_resumable(session)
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
        control = ContextControl(self, session, client or self.client)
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
        control = (ContextControl(self, session, client, output_tokens(options), defer_tools=bool(hooks),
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
                    inbox=options.pop('inbox', self.inbox), hooks=hooks, **options)
        return self._steps(loop, user, session, control, compact_after_run)

    def _limits_for(self, client: ModelClient) -> Callable[[str], ModelLimits]:
        """A run's lookup of model limits without a session: `context_window` for every model when set."""
        if self.context_window:
            return lambda model: ModelLimits(window=self.context_window)
        return lambda model: limits_or_unknown(client, model)

    def _steps(self, loop: Loop, user: dict | None, session: Session | None, control: "ContextControl | None",
               compact_after_run: bool) -> Generator[dict, None, AgentResult]:
        if session is not None and user is not None:
            session.add_items(new_request(session, user))
        conversation = [user] if session is None else session.get_items()
        window = control.window() if control is not None and self.compact_at is not None else self.context_window
        run = AgentResult(self._messages(conversation, window))
        try:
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
