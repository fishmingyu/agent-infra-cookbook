"""Agent setup and an explicit file loader around the synchronous loop."""

import os
from pathlib import Path
from typing import Iterable, Iterator

from agent.client import DEFAULT_MODEL, chat, context_window
from agent.compaction import compaction_marker, model_view, summary_max_tokens
from agent.errors import APIError, AgentError, ConfigError
from agent.loop import AgentResult, check_run_options, run_agent, stream_agent
from agent.session import Session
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
    ):
        """`compact_at` is the share of the context window at which a session is
        compacted after a run (None turns it off). `context_window` overrides the
        size the API reports for the model."""
        if not isinstance(system_prompt, str):
            raise TypeError("system_prompt must be a string")
        if compact_at is not None and (type(compact_at) not in (int, float) or not 0 < compact_at <= 1):
            raise ValueError("compact_at must be a number in (0, 1] or None")
        if context_window is not None and (type(context_window) is not int or context_window < 1):
            raise ValueError("context_window must be a positive integer or None")
        self.compact_at = compact_at
        self.context_window = context_window
        self.tools = tools if isinstance(tools, ToolRegistry) else ToolRegistry(tools)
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

    def run(self, prompt: str, *, session: Session | None = None, **params) -> AgentResult:
        """Add a user request; without a session, run a fresh task.

        With a session, the input is stored before the first model request and
        each completed batch is stored as soon as it exists.
        """
        self._check_run(prompt, session, params)
        user = {"role": "user", "content": prompt}
        if session is None:
            return self._run([user], None, **params)
        session.add_items([user])
        return self._run_and_compact(session, **params)

    def resume(self, session: Session, **params) -> AgentResult:
        """Continue an unanswered request without adding another user message."""
        self._check_resume(session)
        return self._run_and_compact(session, **params)

    def run_stream(self, prompt: str, *, session: Session | None = None, **params) -> Iterator[dict]:
        """Like `run()`, streaming the response: yields the events of `stream_agent()`.

        Arguments are checked on this call; the input is stored and the request
        sent when you start iterating. The last event, "done", holds the result
        after any compaction. Close the iterator if you stop early. `chat_fn`
        stands in for `chat_stream()`; a compaction summary is requested with `chat()`.
        """
        self._check_run(prompt, session, params)
        return self._stream({"role": "user", "content": prompt}, session, params)

    def resume_stream(self, session: Session, **params) -> Iterator[dict]:
        """Like `resume()`, streaming the response; see `run_stream()`."""
        self._check_resume(session)
        return self._stream(None, session, params)

    def _check_run(self, prompt, session, params: dict) -> None:
        if not isinstance(prompt, str):
            raise TypeError("prompt must be a string")
        if session is not None and not isinstance(session, Session):
            raise TypeError("session must be a Session")
        check_run_options(**params)

    def _check_resume(self, session) -> None:
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        stored = [item for item in session.get_items() if item["role"] != "compaction"]
        if not stored or stored[-1]["role"] not in ("user", "tool"):
            raise ValueError("session has no unfinished request to resume")

    def _stream(self, user: dict | None, session: Session | None, params: dict) -> Iterator[dict]:
        if session is None:
            conversation = [user]
        else:
            if user is not None:
                session.add_items([user])
            conversation = session.get_items()
        record = session.add_items if session is not None else None
        for event in stream_agent(self._messages(conversation), self.model, self.tools, on_messages=record, **params):
            if event["type"] == "done" and session is not None:
                yield from self._compact_if_needed(session, event["result"], params, streaming=True)
            yield event

    def compact(self, session: Session, **params) -> bool:
        """Summarize the older part of the session now. Returns False when that would not shrink it.

        The full history stays in the session; see agent/compaction.py.
        """
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        return self._compact(session, **params)[0]

    def _compact(self, session: Session, *, window: int | None = None, **params) -> tuple[bool, dict | None]:
        """Compact and report whether a marker was stored, plus the summary request's usage.

        The summary's length is capped (see `summary_max_tokens`) unless `max_tokens` is given.
        """
        request = params.pop("chat_fn", None) or chat
        params.pop("max_turns", None)
        window = window or self.context_window
        params.setdefault("max_tokens", summary_max_tokens(window))
        marker, usage = compaction_marker(session.get_items(), self.model, request, window=window, **params)
        if marker is not None:
            session.add_items([marker])
        return marker is not None, usage

    def _run_and_compact(self, session: Session, **params) -> AgentResult:
        result = self._run(session.get_items(), session, **params)
        for _ in self._compact_if_needed(session, result, params):
            pass  # synchronous runs consume the same compaction notification
        return result

    def _compact_if_needed(self, session: Session, result: AgentResult, params: dict,
                           *, streaming: bool = False) -> Iterator[dict]:
        """Compact once the last request used `compact_at` of the context window.

        Sets `result.compacted` and `result.compaction_usage`; a failure leaves the
        history as it was, since the next request may still fit.
        """
        usage = (result.usage[-1] if result.usage else None) or {}
        tokens = sum(n for n in (usage.get("prompt_tokens"), usage.get("completion_tokens")) if type(n) is int)
        if self.compact_at is None or not tokens:
            return
        try:
            # The model that answered: with a router such as openrouter/auto it differs from self.model.
            model = result.model or self.model
            window = self.context_window or context_window(model, base_url=params.get("base_url"))
            if window and tokens >= self.compact_at * window:
                summary_params = {key: value for key, value in params.items()
                                  if key in ("base_url", "api_key", "timeout", "max_retries")}
                if not streaming and "chat_fn" in params:
                    summary_params["chat_fn"] = params["chat_fn"]
                yield {"type": "compacting"}
                result.compacted, result.compaction_usage = self._compact(session, window=window, **summary_params)
        except (APIError, AgentError):
            pass

    def _run(self, conversation: list[dict], session: Session | None, **params) -> AgentResult:
        record = session.add_items if session is not None else None
        return run_agent(self._messages(conversation), self.model, self.tools, on_messages=record, **params)

    def _messages(self, conversation: list[dict]) -> list[dict]:
        """The current system prompt, then what the model should see of the conversation."""
        system = [{"role": "system", "content": self.system_prompt}] if self.system_prompt else []
        return [*system, *model_view(conversation, self.context_window)]
