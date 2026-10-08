"""Agent setup and an explicit file loader around the synchronous loop."""

import os
from pathlib import Path
from typing import Iterable

from agent.client import DEFAULT_MODEL
from agent.errors import ConfigError
from agent.loop import AgentResult, run_agent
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

    def run(self, prompt: str, **params) -> AgentResult:
        """Run a fresh task; transport options and limits go to run_agent()."""
        if not isinstance(prompt, str):
            raise TypeError("prompt must be a string")
        messages = []
        if self.system_prompt:
            messages.append({"role": "system", "content": self.system_prompt})
        messages.append({"role": "user", "content": prompt})
        return run_agent(messages, self.model, self.tools, **params)
