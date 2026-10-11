"""Agent setup and an explicit file loader around the synchronous loop."""

import os
from pathlib import Path
from typing import Iterable

from agent.client import DEFAULT_MODEL, chat
from agent.compaction import compaction_marker, model_view
from agent.errors import ConfigError
from agent.loop import AgentResult, check_run_options, run_agent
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
    ):
        if not isinstance(system_prompt, str):
            raise TypeError("system_prompt must be a string")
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
        return cls(model=model, tools=tools, system_prompt=system_prompt)

    def run(self, prompt: str, *, session: Session | None = None, **params) -> AgentResult:
        """Add a user request; without a session, run a fresh task.

        With a session, the input is stored before the first model request and
        each completed batch is stored as soon as it exists.
        """
        if not isinstance(prompt, str):
            raise TypeError("prompt must be a string")
        if session is not None and not isinstance(session, Session):
            raise TypeError("session must be a Session")
        check_run_options(**params)
        user = {"role": "user", "content": prompt}
        if session is None:
            return self._run([user], None, **params)
        session.add_items([user])
        return self._run(session.get_items(), session, **params)

    def resume(self, session: Session, **params) -> AgentResult:
        """Continue an unanswered request without adding another user message."""
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        stored = [item for item in session.get_items() if item["role"] != "compaction"]
        if not stored or stored[-1]["role"] not in ("user", "tool"):
            raise ValueError("session has no unfinished request to resume")
        return self._run(session.get_items(), session, **params)

    def compact(self, session: Session, **params) -> bool:
        """Summarize the older part of the session now. Returns False when that would not shrink it.

        The full history stays in the session; see agent/compaction.py.
        """
        if not isinstance(session, Session):
            raise TypeError("session must be a Session")
        request = params.pop("chat_fn", None) or chat
        params.pop("max_turns", None)
        marker, _ = compaction_marker(session.get_items(), self.model, request, **params)
        if marker is None:
            return False
        session.add_items([marker])
        return True

    def _run(self, conversation: list[dict], session: Session | None, **params) -> AgentResult:
        messages = []
        if self.system_prompt:
            messages.append({"role": "system", "content": self.system_prompt})
        messages.extend(model_view(conversation))
        record = session.add_items if session is not None else None
        return run_agent(messages, self.model, self.tools, on_messages=record, **params)
