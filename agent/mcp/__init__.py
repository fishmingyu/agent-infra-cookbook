"""MCP client: connections to MCP servers, reached over stdio or Streamable HTTP.

A server offers tools, which `tools()` turns into registry tools and `update()`
keeps current when a server's list changes. Its resources reach the model through
two tools of `resource_tools()`, and its prompts the person, who picks one to send.

    server   the protocol, whatever carries it: handshake, tools, requests matched by id
    stdio    a server this process starts, over its stdin and stdout
    http     a server at a URL, over Streamable HTTP with sessions and resumed streams
    oauth    signing in to an HTTP server: discovery, the browser with PKCE, and its tokens

`McpServers` starts several from a Claude-style `mcpServers` file and closes them
together. See docs/phase5-mcp.md.
"""

import json
import os
from pathlib import Path
import re

from agent.errors import ConfigError
from agent.mcp.http import HttpServer
from agent.mcp.oauth import OAuth
from agent.mcp.server import AuthorizationRequired, McpError, McpServer, McpToolError, result_text, tool_name
from agent.mcp.stdio import StdioServer
from agent.tools.registry import Tool, ToolRegistry

COMMON_FIELDS = {"type", "startup_timeout", "call_timeout", "trusted", "enabled_tools", "disabled_tools"}
SERVER_FIELDS = {"stdio": COMMON_FIELDS | {"command", "args", "env", "env_vars", "cwd", "max_restarts"},
                 "http": COMMON_FIELDS | {"url", "headers", "bearer_token_env_var", "oauth"}}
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
    def from_file(cls, path: str | Path, *, elicit=None, sample=None, roots=None) -> "McpServers":
        """Read `{"mcpServers": {name: {command, args, env, ...} or {"type": "http", url, headers, ...}}}`,
        the .mcp.json format, expanding `${VAR}` in command, args, env, cwd, url and headers. `elicit`,
        `sample` and `roots` answer every server's requests for input; see `McpServer`."""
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
                servers.append(SERVER_TYPES[kind](name, **spec, elicit=elicit, sample=sample, roots=roots))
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

    def update(self, tools: ToolRegistry) -> ToolRegistry:
        """`tools` with these servers' tools as they are now, after listing again the servers that announced
        a change. For a hook's `before_request`; see docs/phase5-mcp.md.

        A registry that holds every tool a server offered at its start gets all its current tools, new ones
        included; one that holds some, as a hook that offers fewer leaves it, keeps only those that remain.
        """
        held = {tool.name for tool in tools}
        kept = [tool for tool in tools if not any(tool.name in server.offered for server in self.servers)]
        for server in self.servers:
            if server.offered and not held & server.offered:
                continue  # none of its tools were offered here
            every = (server.started_with or server.offered) <= held
            server.refresh()
            kept += [tool for tool in server.tools() if every or tool.name in held]
        return ToolRegistry(kept, max_result_bytes=tools.max_result_bytes)

    def resource_tools(self) -> list[Tool]:
        """list_mcp_resources and read_mcp_resource, when a server offers resources; none otherwise.

        They need approval as an untrusted server's tools do: the server decides what reading does,
        and the model chooses what to send it. A trusted server's resources are read without asking.
        """
        servers = {server.name: server for server in self.servers if "resources" in server.capabilities}
        if not servers:
            return []

        def chosen(name: str) -> McpServer:
            if name not in servers:
                raise ValueError(f"no MCP server {name} offers resources; choose one of {', '.join(servers)}")
            return servers[name]

        def list_resources(server: str | None = None) -> list[dict]:
            return [{"server": each.name, **{key: resource[key] for key in ("uri", "name", "description", "mimeType")
                                              if key in resource}}
                    for each in ([chosen(server)] if server is not None else servers.values())
                    for resource in each.resources()]

        def read_resource(server: str, uri: str) -> str:
            if not isinstance(uri, str) or not uri:
                raise ValueError("uri must be a nonempty string")
            return chosen(server).read_resource(uri)

        def asks(arguments: dict) -> bool:
            named = arguments.get("server")
            chosen = [servers[named]] if named in servers else [] if named is not None else list(servers.values())
            return not chosen or not all(server.trusted for server in chosen)

        names = {"type": "string", "enum": list(servers)}
        return [Tool("list_mcp_resources", "List the resources MCP servers offer: files, records or documents "
                     "you can read with read_mcp_resource.",
                     {"type": "object", "properties": {"server": names}, "additionalProperties": False},
                     list_resources, asks),
                Tool("read_mcp_resource", "Read one resource of an MCP server by its uri.",
                     {"type": "object", "properties": {"server": names, "uri": {"type": "string"}},
                      "required": ["server", "uri"], "additionalProperties": False}, read_resource, asks)]

    def prompts(self) -> list[tuple[str, dict]]:
        """Each server's prompts, as (server name, prompt) pairs."""
        return [(server.name, prompt) for server in self.servers for prompt in server.prompts()]

    def get_prompt(self, server: str, name: str, arguments: dict[str, str] | None = None) -> list[dict]:
        """A server's prompt filled in, as messages; see `McpServer.get_prompt()`."""
        by_name = {each.name: each for each in self.servers}
        if server not in by_name:
            raise ValueError(f"no MCP server {server}")
        return by_name[server].get_prompt(name, arguments)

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


__all__ = ["AuthorizationRequired", "HttpServer", "McpError", "McpServer", "McpServers", "McpToolError", "OAuth",
           "StdioServer", "result_text", "tool_name"]
