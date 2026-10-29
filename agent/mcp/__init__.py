"""MCP client: connections to MCP servers, reached over stdio or Streamable HTTP.

A server offers tools, which `tools()` turns into registry tools; MCP's
resources and prompts, which would go into the model's context, are not read yet.

    server   the protocol, whatever carries it: handshake, tools, requests matched by id
    stdio    a server this process starts, over its stdin and stdout
    http     a server at a URL, over Streamable HTTP with sessions and resumed streams

`McpServers` starts several from a Claude-style `mcpServers` file and closes them
together. See docs/phase5-mcp.md.
"""

import json
import os
from pathlib import Path
import re

from agent.errors import ConfigError
from agent.mcp.http import HttpServer
from agent.mcp.server import McpError, McpServer, McpToolError, result_text, tool_name
from agent.mcp.stdio import StdioServer
from agent.tools.registry import Tool

COMMON_FIELDS = {"type", "startup_timeout", "call_timeout", "trusted", "enabled_tools", "disabled_tools"}
SERVER_FIELDS = {"stdio": COMMON_FIELDS | {"command", "args", "env", "env_vars", "cwd"},
                 "http": COMMON_FIELDS | {"url", "headers", "bearer_token_env_var"}}
SERVER_TYPES = {"stdio": StdioServer, "http": HttpServer}
EXPANDED_FIELDS = {"command", "args", "env", "url", "headers", "cwd"}
VARIABLE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(:-[^}]*)?\}")


class McpServers:
    """Several servers started and closed together; a `with` block closes them."""

    def __init__(self, servers: list[McpServer]):
        names = [server.name for server in servers]
        if len(set(names)) != len(names):
            raise ValueError("MCP server names must be distinct")
        self.servers = list(servers)

    @classmethod
    def from_file(cls, path: str | Path) -> "McpServers":
        """Read `{"mcpServers": {name: {command, args, env, ...} or {"type": "http", url, headers, ...}}}`,
        the .mcp.json format, expanding `${VAR}` in command, args, env, cwd, url and headers."""
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
            if not isinstance(data, dict) or not isinstance(data.get("mcpServers"), dict):
                raise ValueError("an MCP file needs an mcpServers object")
            servers = []
            for name, spec in data["mcpServers"].items():
                if not isinstance(spec, dict):
                    raise ValueError(f"MCP server {name} must be an object")
                kind = spec.get("type", "stdio")
                if kind not in SERVER_FIELDS:
                    raise ValueError(f"MCP server {name}: type {kind!r} is not supported; use stdio or http"
                                     + (" (the HTTP+SSE transport is deprecated)" if kind == "sse" else ""))
                unknown = set(spec) - SERVER_FIELDS[kind]
                if unknown:
                    raise ValueError(f"MCP server {name} has unknown fields: {', '.join(sorted(unknown))}")
                spec = {key: expand(value, name) if key in EXPANDED_FIELDS else value
                        for key, value in spec.items() if key != "type"}
                servers.append(SERVER_TYPES[kind](name, **spec))
            return cls(servers)
        except (OSError, ValueError, TypeError) as error:
            raise ConfigError(f"cannot load MCP servers {path}: {error}") from error

    def start(self) -> "McpServers":
        """Start every server; if one fails, close those already started and raise."""
        started = []
        try:
            for server in self.servers:
                server.start()
                started.append(server)
        except BaseException:
            for server in started:
                server.close()
            raise
        return self

    def tools(self) -> list[Tool]:
        return [tool for server in self.servers for tool in server.tools()]

    def close(self) -> None:
        for server in self.servers:
            server.close()

    def __enter__(self) -> "McpServers":
        return self.start()

    def __exit__(self, *exc) -> None:
        self.close()


def expand(value, server: str):
    """`${VAR}` and `${VAR:-default}` replaced from this process's environment in a string, the
    strings of a list or the values of an object. As in a shell,
    the default also replaces an empty value; a variable without one must be set."""
    if isinstance(value, list):
        return [expand(item, server) for item in value]
    if isinstance(value, dict):
        return {key: expand(item, server) for key, item in value.items()}
    if not isinstance(value, str):
        return value
    def replace(match):
        found = os.environ.get(match[1])
        if match[2] is not None and not found:
            return match[2][2:]
        if found is None:
            raise ValueError(f"MCP server {server}: the variable {match[1]} is not set and has no default")
        return found
    return VARIABLE.sub(replace, value)


__all__ = ["HttpServer", "McpError", "McpServer", "McpServers", "McpToolError", "StdioServer", "result_text",
           "tool_name"]
