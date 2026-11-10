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

from agent.mcp.http import HttpServer
from agent.mcp.oauth import OAuth
from agent.mcp.server import McpServer
from agent.mcp.server_base import AuthorizationRequired, McpError, McpToolError, result_text, tool_name
from agent.mcp.servers import McpServers
from agent.mcp.stdio import StdioServer

__all__ = ["AuthorizationRequired", "HttpServer", "McpError", "McpServer", "McpServers", "McpToolError", "OAuth",
           "StdioServer", "result_text", "tool_name"]
