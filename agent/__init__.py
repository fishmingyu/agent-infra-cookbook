"""An agent runtime built from the standard library, in layers that only call down.

    cli                     python -m agent
    ext/                    subagents, evaluation, done checks, memory, async and durable tools, skills,
                            plans, retrieval, programs, coordination, capabilities, budgets
    runtime                 Agent: the loop, a session and context control
    loop                    request, run tool calls, feed results back
    model/  tools/  mcp/  context/
                            talk to the model; what it can do; MCP servers; what it sees
    errors  messages  http  the vocabulary every layer shares

See docs/design.md.
"""

from agent.env import load_env
from agent.errors import (
    APIConnectionError,
    APIError,
    APIStatusError,
    APITimeoutError,
    AgentError,
    AuthenticationError,
    Cancelled,
    ConfigError,
    ContextLimitExceeded,
    ExtractionError,
    InternalServerError,
    MaxTurnsExceeded,
    RateLimitError,
)
from agent.model import (DEFAULT_MODEL, Client, ModelLimits, ScriptedClient, StreamAccumulator, chat, chat_stream,
                         extract_response, iter_sse_data)
from agent.tools import Tool, ToolRegistry, run_context
from agent.tools.files import file_tools
from agent.tools.shell.command import command_tool
from agent.tools.shell.sandbox import Policy, Sandbox, choose
from agent.tools.web import BlockedAddressError, get_json, get_text, private_addresses_allowed
from agent.context import JSONSession, Session, SQLiteSession
from agent.loop import (AnswerView, Extension, ExtensionView, RequestView, Hook, Request, RouteView, Run, Verdict,
                        run_agent, stream_agent)
from agent.runtime import Agent, AgentResult

__all__ = [
    "APIConnectionError",
    "APIError",
    "APIStatusError",
    "APITimeoutError",
    "Agent",
    "AgentError",
    "AgentResult",
    "AnswerView",
    "AuthenticationError",
    "BlockedAddressError",
    "Cancelled",
    "Client",
    "ConfigError",
    "ContextLimitExceeded",
    "DEFAULT_MODEL",
    "Extension",
    "ExtensionView",
    "ExtractionError",
    "Hook",
    "InternalServerError",
    "JSONSession",
    "MaxTurnsExceeded",
    "ModelLimits",
    "Policy",
    "RateLimitError",
    "Request",
    "RequestView",
    "RouteView",
    "Run",
    "SQLiteSession",
    "Sandbox",
    "ScriptedClient",
    "Session",
    "StreamAccumulator",
    "Tool",
    "ToolRegistry",
    "Verdict",
    "chat",
    "chat_stream",
    "choose",
    "command_tool",
    "extract_response",
    "file_tools",
    "get_json",
    "get_text",
    "iter_sse_data",
    "load_env",
    "private_addresses_allowed",
    "run_agent",
    "run_context",
    "stream_agent",
]
