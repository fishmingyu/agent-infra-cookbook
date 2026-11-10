"""Provided: the two entry points that run a Loop without an Agent around it."""

from copy import deepcopy
from typing import Iterator

from agent.loop.base import Run, finish, with_done
from agent.loop.loop import Loop
from agent.tools.registry import ToolRegistry


def run_agent(messages: list[dict], model: str, tools: ToolRegistry, **options) -> Run:
    """Run until a final answer, or raise on limits, API errors or bad protocol.

    Tool exceptions are fed back so the model can correct a call. The client
    retries a failed request; an APIError that still reaches the loop stops it.
    Input messages are copied. See `Loop` for the options and hooks, and
    docs/reference/agent-loop.md for what an error's `run` holds.
    """
    loop = Loop(model, tools, stream=False, **options)
    return finish(loop.run(Run(deepcopy(messages))))


def stream_agent(messages: list[dict], model: str, tools: ToolRegistry, **options) -> Iterator[dict]:
    """Run like `run_agent()`, streaming each response, and yield what happens as events.

        {"type": "reasoning" | "content" | "refusal", "text": ...}   pieces as they arrive
        {"type": "tool_call", "call": ...}       a complete call, before it runs
        {"type": "tool_result", "message": ...}  the tool message it produced
        {"type": "done", "result": Run}          last

    Options are checked on this call; requests start when you iterate. Close
    the iterator if you stop early. All calls in a response are announced before
    any tool runs, and the whole batch is recorded before any result is yielded.
    """
    loop = Loop(model, tools, stream=True, **options)
    return with_done(loop.run(Run(deepcopy(messages))))
