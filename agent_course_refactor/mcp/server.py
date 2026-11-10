"""Lesson 14 · mcp: you write McpServer.refresh and adapt_tool: a server's changed tool list becomes registry
tools under prefixed names, without widening what a request already offers.

The rest of the protocol is provided in server_base.py.
"""

import time

from agent.tools.tool import Tool
from agent.mcp.server_base import McpError, McpServerBase, tool_name


class McpServer(McpServerBase):
    """One MCP server. Call `start()` before `tools()` and `close()` when done."""

    def refresh(self) -> bool:
        """List the tools again if the server announced a change; on failure keep the old list.

        Returns whether the list was fetched again.
        """
        if not self.changed:
            return False
        self.changed = False
        try:
            self._listed = self.list_server_tools(time.monotonic() + self.startup_timeout)
        except McpError:
            self.changed = True  # try again next time
            return False
        except BaseException:  # Ctrl+C or a cancelled run: the change is still to be fetched
            self.changed = True
            raise
        return True

    def adapt_tool(self, tool: dict, names: set[str]) -> Tool:
        raw = tool["name"]
        schema = tool.get("inputSchema") if isinstance(tool.get("inputSchema"), dict) else {}
        parameters = {**schema, "type": "object", "properties": schema.get("properties") or {}}
        description = tool.get("description") or tool.get("title") or raw
        hints = tool.get("annotations") if isinstance(tool.get("annotations"), dict) else {}
        read_only = hints.get("readOnlyHint") is True and hints.get("destructiveHint") is not True
        return Tool(tool_name(self.name, raw, names), f"{description} (MCP server {self.name})", parameters,
                    lambda **arguments: self.call(raw, arguments), not (self.trusted and read_only))
