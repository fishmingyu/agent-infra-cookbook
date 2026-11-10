"""Lesson 06 · context: you write RestrictedRegistry: the view of a registry that one request offers.

ToolRegistry.only(names) returns one. A call to a tool outside the view is answered as unknown; a call inside it
runs
through the source registry, so an override of the source's execute() still holds.
"""

from agent.tools.registry import ToolRegistry
from agent.tools.tool import observe_execution, recorder, reported_execution


class RestrictedRegistry(ToolRegistry):
    """The named tools of a source registry, executed through the source, so its `execute()` override still holds."""

    def __init__(self, source, names):
        available = {tool.name: tool for tool in source}
        super().__init__([available[name] for name in names], max_result_bytes=source.max_result_bytes)
        self._source = source

    def with_tools(self, tools):
        additions = list(tools)
        return self._source.with_tools(additions).only([*self._tools, *(tool.name for tool in additions)])

    def execute(self, call, approve=None, cancel=None, *, check=None, context=None, observe=None):
        try:
            offered = call["function"]["name"] in self._tools
        except (KeyError, TypeError):
            offered = False
        if not offered:  # answered here: the source may have the tool, but this view does not offer it
            return super().execute(call, approve, cancel, check=check, context=context, observe=observe)
        if observe is None:
            return self._source.execute(call, approve, cancel, check=check, context=context)
        seen = []  # the handler's own nested executions report here too; pass on only this call's
        with observe_execution(recorder(seen)):
            message = self._source.execute(call, approve, cancel, check=check, context=context)
        observe(reported_execution(seen, call, message))
        return message
