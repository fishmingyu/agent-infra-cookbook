"""What the model can do: the tool registry, and the tools that come with the cookbook.

    registry   schemas, approval, execution and bounded results
    builtin    arithmetic and web reads, registered in config/tools.json
    web        HTTP reads that reach only public addresses
    shell/     run_command and the sandboxes it runs in
    files      read, search and edit the files of one workspace
"""

from agent.tools.registry import DEFAULT_TOOLS_PATH, Tool, ToolRegistry, cancel_requested, run_context

__all__ = ["DEFAULT_TOOLS_PATH", "Tool", "ToolRegistry", "cancel_requested", "run_context"]
