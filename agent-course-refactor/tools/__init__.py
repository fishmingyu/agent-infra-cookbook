"""What the model can do: the tool registry, and the tools that come with the cookbook.

    registry   schemas, approval, execution and bounded results
    builtin    arithmetic and web reads, registered in config/tools.json
    web        HTTP reads that reach only public addresses
    shell/     run_command and the sandboxes it runs in
"""

from agent.tools.tool import DEFAULT_TOOLS_PATH, Tool, cancel_requested, run_context
from agent.tools.registry import ToolRegistry

__all__ = ["DEFAULT_TOOLS_PATH", "Tool", "ToolRegistry", "cancel_requested", "run_context"]
