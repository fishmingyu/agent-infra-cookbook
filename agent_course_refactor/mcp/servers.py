"""Lesson 14 · mcp: you write McpServers.update: refresh each server's tools, and keep a registry that a
policy narrowed narrow.

Starting and closing servers is provided in servers_base.py.
"""

from agent.tools.registry import ToolRegistry
from agent.mcp.servers_base import McpServersBase


class McpServers(McpServersBase):
    """Several servers started and closed together; a `with` block closes them."""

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
