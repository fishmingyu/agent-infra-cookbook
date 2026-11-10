"""Lesson 03 · tools: you write ToolRegistry.run_call: the model only proposes a call; this decides whether it runs,
runs it, and turns whatever happens into a tool message. It never raises for the model's mistakes.

Provided: Tool and the run's context (tool.py), and the rest of the registry (registry_base.py).
"""

import json

from agent.tools.registry_base import ToolRegistryBase
from agent.tools.tool import NO_APPROVER, ToolExecution, bounded, failure, invalid_constant, tool_context, tool_message


class ToolRegistry(ToolRegistryBase):
    def run_call(self, call, approve, cancel, check, context) -> ToolExecution:
        # TODO · Lesson 03 tools: write ToolRegistry.run_call
        raise NotImplementedError('Lesson 03 tools: ToolRegistry.run_call not written yet')
