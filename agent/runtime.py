"""Agent setup, file loading and session coordination around the model loop."""

from contextlib import contextmanager
import os
from pathlib import Path
from typing import Iterable, Iterator

from agent.client import DEFAULT_MODEL, chat, context_window
from agent.compaction import (CompactionPlan, compaction_marker, estimate_tokens, is_request, model_view,
                              plan_compaction, summary_output_limit)
from agent.errors import APIError, AgentError, ConfigError
from agent.loop import AgentResult, check_run_options, run_agent, stream_agent
from agent.session import Session
from agent.subagents import Subagents
from agent.tools import DEFAULT_TOOLS_PATH, Tool, ToolRegistry

DEFAULT_SYSTEM_PROMPT_PATH = Path(__file__).resolve().parent.parent / "config" / "system.md"


class Agent:
    def __init__(
        self,
        *,
        model: str | None = None,
        tools: Iterable[Tool] | ToolRegistry = (),
        system_prompt: str = "",
        compact_at: float | None = 0.8,
        context_window: int | None = None,
        subagents: Subagents | None = None,
    ):
        """`compact_at` is the share of the context window at which a session is
        compacted before model requests and after a run (None turns it off).
        `context_window` overrides the size the API reports for the model.
        `subagents` adds spawn_agent, wait_agent and cancel_agent to the tools and
        reports finished children before each model request; see agent/subagents.py."""
        if not isinstance(system_prompt, str):
            raise TypeError("system_prompt must be a string")
        if compact_at is not None and (type(compact_at) not in (int, float) or not 0 < compact_at <= 1):
            raise ValueError("compact_at must be a number in (0, 1] or None")
        if context_window is not None and (type(context_window) is not int or context_window < 1):
            raise ValueError("context_window must be a positive integer or None")
        if subagents is not None and not isinstance(subagents, Subagents):
            raise TypeError("subagents must be a Subagents or None")
        self.compact_at = compact_at
        self.context_window = context_window
        self.subagents = subagents
        self.tools = tools if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
        if subagents is not None:
            self.tools = ToolRegistry([*self.tools, *subagents.tools()], max_result_bytes=self.tools.max_result_bytes)
        self.system_prompt = system_prompt
        self.model = model if model is not None else os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)

    @classmethod
    def from_files(
        cls,
        tools_path: str | Path | None = None,
        system_prompt_path: str | Path | None = None,
        *,
        model: str | None = None,
        tools: Iterable[Tool] | ToolRegistry | None = None,
        system_prompt: str | None = None,
        **options,
    ):
        """Load each missing field once; explicit [] and "" skip its file."""
        if tools is None:
            tools = ToolRegistry.from_file(tools_path if tools_path is not None else DEFAULT_TOOLS_PATH)
        if system_prompt is None:
            path = Path(system_prompt_path) if system_prompt_path is not None else DEFAULT_SYSTEM_PROMPT_PATH
            try:
                system_prompt = path.read_text(encoding="utf-8-sig").strip()
            except (OSError, UnicodeError) as error:
                raise ConfigError(f"cannot load system prompt {path}: {error}") from error
        return cls(model=model, tools=tools, system_prompt=system_prompt, **options)

    def run(self, prompt: str, *, session: Session | None = None,
            compact_after_run: bool = True, **params) -> AgentResult:
        """Add a user request; without a session, run a fresh task.

        With a session, the input is stored before the first model request and
        each completed batch is stored as soon as it exists. If the last non-marker
        message is `user`, a note saying it got no answer is stored before the input.
        `compact_after_run=False` skips the final compaction check; checks before
        model requests still follow `compact_at`.
        """
        self._check_run(prompt, session, params, compact_after_run)
        user = {"role": "user", "content": prompt}
        if session is None:
            return self._run([user], None, **params)
        session.add_items(_new_request(session, user))
        return self._run_and_compact(session, compact_after_run=compact_after_run, **params)

    def resume(self, session: Session, *, compact_after_run: bool = True, **params) -> AgentResult:
        """Continue an unanswered request without adding another user message."""
        self._check_resume(session, compact_after_run)
        return self._run_and_compact(session, compact_after_run=compact_after_run, **params)

    def run_stream(self, prompt: str, *, session: Session | None = None,
                   compact_after_run: bool = True, **params) -> Iterator[dict]:
        """Like `run()`, streaming the response: yields the events of `stream_agent()`.

        Arguments are checked on this call; the input is stored and the request
        sent when you start iterating. The last event, "done", holds the result
        after any compaction. Close the iterator if you stop early. `chat_fn`
        stands in for `chat_stream()`; a compaction summary is requested with `chat()`.
        """
        self._check_run(prompt, session, params, compact_after_run)
        return self._stream({"role": "user", "content": prompt}, session, params, compact_after_run)

    def resume_stream(self, session: Session, *, compact_after_run: bool = True, **params) -> Iterator[dict]:
        """Like `resume()`, streaming the response; see `run_stream()`."""
        self._check_resume(session, compact_after_run)
        return self._stream(None, session, params, compact_after_run)

    def _check_run(self, prompt, session, params: dict, compact_after_run: bool) -> None:
        if not isinstance(prompt, str):
            raise TypeError("prompt must be a string")
        if session is not None and not isinstance(session, Session):
            raise TypeError("session must be a Session")
        _check_compact_after_run(compact_after_run)
        check_run_options(**params)

    def _check_resume(self, session, compact_after_run: bool) -> None:
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        _check_compact_after_run(compact_after_run)
        stored = [item for item in session.get_items() if item["role"] != "compaction"]
        if not stored or stored[-1]["role"] not in ("user", "tool"):
            raise ValueError("session has no unfinished request to resume")

    def _stream(self, user: dict | None, session: Session | None, params: dict,
                compact_after_run: bool) -> Iterator[dict]:
        if session is None:
            conversation = [user]
        else:
            if user is not None:
                session.add_items(_new_request(session, user))
            conversation = session.get_items()
        record = session.add_items if session is not None else None
        compactions: list[tuple[bool, dict | None]] = []
        windows: dict[str, int | None] = {}
        window = self._run_window(session, params, windows)
        prepare = (self._preparer(session, params, compactions, windows, streaming=True)
                   if session is not None else None)
        reported = len(self.subagents.delivered) if self.subagents is not None else 0
        events = stream_agent(self._messages(conversation, window), self.model, self.tools, on_messages=record,
                              prepare=prepare, inbox=self._inbox(), **params)
        with _reporting_errors(compactions), self._reporting_subagents(reported) as subagents:
            for event in events:
                if event["type"] == "done":
                    if session is not None:
                        if compact_after_run:
                            yield from self._compact_if_needed(session, event["result"], params, compactions,
                                                               windows, streaming=True)
                        _report(event["result"], compactions)
                    event["result"].subagents = subagents()
                yield event

    def compact(self, session: Session, **params) -> bool:
        """Summarize the older part of the session now. Returns False when that would not shrink it.

        The full history stays in the session; see agent/compaction.py. Budgets
        follow the model's window, looked up as for automatic compaction.
        """
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        return self._compact(session, window=self._window(params), **params)[0]

    def _compaction_plan(self, session: Session, window: int | None, *,
                         output: int = 0, max_tokens: int | None = None) -> CompactionPlan | None:
        reserve = estimate_tokens(self._messages([], window)) + estimate_tokens(self.tools.definitions()) + output
        return plan_compaction(session.get_items(), window, max_tokens=max_tokens, reserve_tokens=reserve)

    def _compact(self, session: Session, *, window: int | None = None,
                 plan: CompactionPlan | None = None, **params) -> tuple[bool, dict | None, bool]:
        """Compact; report whether a marker was stored, the summary's usage, and whether one was requested.

        An explicit `max_tokens` or `max_completion_tokens` replaces the computed cap.
        """
        chat_fn = params.pop("chat_fn", None) or chat
        params.pop("max_turns", None)
        window = window or self.context_window
        if plan is None:
            plan = self._compaction_plan(session, window, max_tokens=summary_output_limit(params))
        if plan is None:
            return False, None, False
        requested = []

        def request(**kwargs):
            requested.append(True)
            return chat_fn(**kwargs)

        marker, usage = compaction_marker(session.get_items(), self.model, request, window=window, plan=plan, **params)
        if marker is not None:
            session.add_items([marker])
        return marker is not None, usage, bool(requested)

    def _run_and_compact(self, session: Session, *, compact_after_run: bool = True, **params) -> AgentResult:
        compactions: list[tuple[bool, dict | None]] = []
        windows: dict[str, int | None] = {}
        with _reporting_errors(compactions):
            result = self._run(session.get_items(), session, compactions, windows, **params)
        if compact_after_run:
            for _ in self._compact_if_needed(session, result, params, compactions, windows):
                pass  # synchronous runs consume the same compaction notification
        _report(result, compactions)
        return result

    def _compact_if_needed(self, session: Session, result: AgentResult, params: dict,
                           compactions: list, windows: dict | None = None, *,
                           streaming: bool = False) -> Iterator[dict]:
        """Compact once the last request used `compact_at` of the context window.

        A failure leaves the history as it was, since the next request may still fit.
        """
        with _reporting_errors(compactions, result):
            usage = (result.usage[-1] if result.usage else None) or {}
            tokens = sum(n for n in (usage.get("prompt_tokens"), usage.get("completion_tokens")) if type(n) is int)
            if self.compact_at is None or not tokens:
                return
            # The model that answered: with a router such as openrouter/auto it differs from self.model.
            window = self._window(params, result.model, windows)
            if window and tokens >= self.compact_at * window:
                plan = self._compaction_plan(session, window, output=_output_tokens(params))
                if plan is not None:
                    yield {"type": "compacting"}
                    self._try_compact(session, window, params, compactions, streaming, plan)

    def _preparer(self, session: Session, params: dict, compactions: list, windows: dict, *,
                  streaming: bool = False):
        """The loop's `prepare`: send the session's view, compacting first when it may be too large.

        Use reported tokens plus estimated additions, or estimate the full view
        before the first request and after compaction. Stop further attempts at a
        window if a summary is not kept or leaves the view above the threshold.
        The post-run check is independent; the API decides whether a request fits.
        """
        definitions = estimate_tokens(self.tools.definitions())
        # APIs count the requested output toward the context, so it must fit too.
        output = _output_tokens(params)
        state = {"sent": None, "requests": 0}
        gave_up: set[int] = set()  # windows at which compaction stopped helping during the loop

        def size(view: list[dict], usage: list) -> int:
            last = usage[-1] if usage else None
            if state["sent"] is not None and len(usage) > state["requests"] and isinstance(last, dict):
                reported = sum(n for n in (last.get("prompt_tokens"), last.get("completion_tokens")) if type(n) is int)
                if reported:
                    return reported + estimate_tokens(view[len(state["sent"]):])
            return estimate_tokens(view) + definitions

        def prepare(history: list[dict], usage: list, models: list):
            # The window of the model that last answered: a router can pick one smaller than its own.
            answered = next((model for model in reversed(models) if model), None)
            window = self._window(params, answered, windows) if self.compact_at is not None else self.context_window
            view = self._messages(session.get_items(), window)
            if (self.compact_at is not None and window and window not in gave_up
                    and size(view, usage) + output >= self.compact_at * window):
                plan = self._compaction_plan(session, window, output=output)
                if plan is not None:
                    yield {"type": "compacting"}
                    compacted, requested = self._try_compact(session, window, params, compactions, streaming, plan)
                    if compacted:
                        view = self._messages(session.get_items(), window)
                        # Stop further attempts at this window during the loop.
                        if estimate_tokens(view) + definitions + output >= self.compact_at * window:
                            gave_up.add(window)
                    elif requested:  # an unkept summary is not paid for again at this window
                        gave_up.add(window)
            state["sent"], state["requests"] = view, len(usage)
            return view

        return prepare

    def _try_compact(self, session: Session, window: int, params: dict, compactions: list,
                     streaming: bool, plan: CompactionPlan) -> tuple[bool, bool]:
        """Compact with the run's connection settings; returns whether a marker was stored and
        whether a summary was requested. A failed summary's known usage is still recorded."""
        summary_params = {key: value for key, value in params.items()
                          if key in ("base_url", "api_key", "timeout", "max_retries")}
        if not streaming and "chat_fn" in params:
            summary_params["chat_fn"] = params["chat_fn"]
        try:
            compacted, usage, requested = self._compact(session, window=window, plan=plan, **summary_params)
        except (APIError, AgentError) as error:
            partial = getattr(error, "partial", None)
            if isinstance(partial, dict) and partial.get("usage") is not None:
                compactions.append((False, partial["usage"]))
            return False, True
        if requested:
            compactions.append((compacted, usage))
        return compacted, requested

    def _run_window(self, session: Session | None, params: dict, windows: dict) -> int | None:
        """The window for a run's first view: looked up only when automatic compaction can use it."""
        if session is None or self.compact_at is None:
            return self.context_window
        return self._window(params, None, windows)

    def _window(self, params: dict, model: str | None = None, windows: dict | None = None) -> int | None:
        """The context window: the explicit one, else the API's listing for `model`; None when unknown.

        `windows` remembers lookups within one run.
        """
        if self.context_window:
            return self.context_window
        model = model or self.model
        if windows is not None and model in windows:
            return windows[model]
        try:
            window = context_window(model, base_url=params.get("base_url"))
        except (APIError, AgentError):
            window = None
        if windows is not None:
            windows[model] = window
        return window

    def _run(self, conversation: list[dict], session: Session | None, compactions: list | None = None,
             windows: dict | None = None, **params) -> AgentResult:
        record = session.add_items if session is not None else None
        windows = {} if windows is None else windows
        window = self._run_window(session, params, windows)
        prepare = self._preparer(session, params, compactions, windows) if session is not None else None
        reported = len(self.subagents.delivered) if self.subagents is not None else 0
        with self._reporting_subagents(reported) as subagents:
            result = run_agent(self._messages(conversation, window), self.model, self.tools, on_messages=record,
                               prepare=prepare, inbox=self._inbox(), **params)
        result.subagents = subagents()
        return result

    def _inbox(self):
        return self.subagents.finished if self.subagents is not None else None

    @contextmanager
    def _reporting_subagents(self, reported: int):
        """Yield a function returning the records of subagents reported since `reported`; errors carry them too."""
        def since() -> list[dict]:
            return self.subagents.delivered[reported:] if self.subagents is not None else []
        try:
            yield since
        except (APIError, AgentError, KeyboardInterrupt) as error:
            error.subagents = since()
            raise

    def _messages(self, conversation: list[dict], window: int | None = None) -> list[dict]:
        """The current system prompt, then what the model should see of the conversation."""
        system = [{"role": "system", "content": self.system_prompt}] if self.system_prompt else []
        return [*system, *model_view(conversation, window or self.context_window)]


UNANSWERED = "[No answer was given to the request above: it was interrupted or failed.]"


def _new_request(session: Session, user: dict) -> list[dict]:
    """Prepend an unanswered-request note when the last non-marker message is `user`."""
    stored = [item for item in session.get_items()  # a subagent's report is not a request
              if item["role"] != "compaction" and (item["role"] != "user" or is_request(item))]
    if stored and stored[-1]["role"] == "user":
        return [{"role": "user", "content": UNANSWERED}, user]
    return [user]


def _check_compact_after_run(value: bool) -> None:
    if not isinstance(value, bool):
        raise TypeError("compact_after_run must be a bool")


def _output_tokens(params: dict) -> int:
    return next((params[key] for key in ("max_tokens", "max_completion_tokens")
                 if type(params.get(key)) is int), 0)


@contextmanager
def _reporting_errors(compactions: list[tuple[bool, dict | None]], result: AgentResult | None = None):
    """Attach known summary usage and any completed run's history and usage to an error."""
    try:
        yield
    except (APIError, AgentError, KeyboardInterrupt) as error:
        if result is not None:  # the run finished; what followed it failed
            error.messages, error.usage, error.subagents = result.messages, result.usage, result.subagents
        error.compactions = [usage for _, usage in compactions]
        raise


def _report(result: AgentResult, compactions: list[tuple[bool, dict | None]]) -> None:
    """Record on the result the summary requests made during and after the run."""
    result.compactions = [usage for _, usage in compactions]
    result.compacted = any(compacted for compacted, _ in compactions)
    result.compaction_usage = compactions[-1][1] if compactions else None
