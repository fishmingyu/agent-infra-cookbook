"""Lesson 06 · context: you write apply_request_hooks, tool_checks and filtered: how the run's hooks change one
request, refuse a tool call, and rewrite a tool's result, without changing what history records.

Hook itself, and the loop that calls these, are provided in base.py.
"""

import json
from typing import Callable

from agent.tools.tool import cancellation


def apply_request_hooks(hooks, request, cancel):
    """`request` as each hook in turn returns it; a hook sees what the one before returned."""
    with cancellation(cancel):
        for hook in hooks:
            request = hook.before_request(request)
    return request


def tool_checks(loop, request: "Request") -> tuple[Callable, Callable]:
    """The before_tool hooks as a guard for nested calls, and as this call's check, which marks its stage."""
    def guard(name: str, arguments: dict) -> str | None:
        try:
            return next((reason for hook in loop.hooks
                         if (reason := hook.before_tool(name, arguments, request)) is not None), None)
        except Exception as error:  # a guard that fails lets nothing through
            return f"the call could not be checked: {type(error).__name__}: {error}"
    def check(name: str, arguments: dict) -> str | None:
        loop.stage = "check"  # left set by Ctrl+C, which records that the call did not start
        reason = guard(name, arguments)
        loop.stage = None
        return reason
    return guard, check


def filtered(hooks, call: dict, message: dict, request: "Request", recorded: dict) -> dict:
    """The tool message after the after_tool hooks; one that fails replaces it with the error."""
    for hook in hooks:
        try:
            message = hook.after_tool(call, message, request)
        except Exception as error:  # nor does a rewrite that fails, such as a mask for secrets
            recorded["filter_failed"] = True
            message = {"role": "tool", "tool_call_id": call["id"], "content": json.dumps({"error": {
                "type": type(error).__name__, "message": f"the result could not be checked: {error}"}})}
    return message
