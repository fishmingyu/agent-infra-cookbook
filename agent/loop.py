"""A bounded, synchronous chat -> tools -> feedback loop."""

from copy import deepcopy
from dataclasses import dataclass
from typing import Callable

from agent.client import chat
from agent.errors import APIError, AgentError, ExtractionError, MaxTurnsExceeded
from agent.extract import extract_response
from agent.tools import ToolRegistry


@dataclass
class AgentResult:
    content: str
    messages: list[dict]
    turns: int
    usage: list[dict | None]
    model: str | None = None
    reasoning: str | None = None
    compacted: bool = False  # the session was compacted after this run
    compaction_usage: dict | None = None  # usage of the summary request, if one was made


def check_run_options(max_turns: int = 10, **params) -> None:
    """Reject invalid loop options before any request or session write."""
    if isinstance(max_turns, bool) or not isinstance(max_turns, int) or max_turns < 1:
        raise ValueError("max_turns must be a positive integer")
    if "stream" in params:
        raise TypeError("do not pass stream=; run_agent() uses chat()")
    choices = params.get("n", 1)
    if type(choices) is not int or choices != 1:
        raise ValueError("run_agent requires single-choice responses")


def run_agent(
    messages: list[dict],
    model: str,
    tools: ToolRegistry,
    *,
    max_turns: int = 10,
    chat_fn: Callable | None = None,
    on_messages: Callable[[list[dict]], None] | None = None,
    **params,
) -> AgentResult:
    """Run until a final answer, or raise on limits, API errors or bad protocol.

    Tool exceptions are fed back so the model can correct a call. The client
    retries a failed request; an APIError that still reaches the loop propagates,
    and the loop never runs tools again. APIError and AgentError carry completed
    history in `messages`, excluding the failed or unexecuted response.
    `max_turns` bounds model requests; no tools run after the final budgeted turn.
    Input messages are copied. `chat_fn` permits offline tests with scripted replies
    and must treat the supplied history as read-only.
    `on_messages` receives each completed batch as soon as it exists: an assistant
    message with all its tool results, or the final answer. Its exceptions propagate.
    """
    check_run_options(max_turns, **params)
    history = deepcopy(messages)
    usage: list[dict | None] = []
    request = chat_fn or chat
    definitions = tools.definitions()
    options = {**params, **({"tools": definitions} if definitions else {})}

    try:
        for turn in range(1, max_turns + 1):
            raw = request(messages=history, model=model, **options)
            result = extract_response(raw, include_message=True)
            message = result["message"]
            if message.get("role") != "assistant":
                raise ExtractionError("expected an assistant message")
            answer, calls = result["content"], result["tool_calls"]
            finish = result["finish_reason"]
            if finish not in ("stop", "tool_calls"):
                raise AgentError(f"model did not finish normally: {finish}")
            if result["refusal"]:
                raise AgentError(f"model refused: {result['refusal']}")
            if calls and turn == max_turns:
                raise MaxTurnsExceeded(history, max_turns, pending_calls=calls)
            if not calls:
                if finish != "stop":
                    raise AgentError(f"model stopped without a final answer: {finish}")
                if not answer:
                    raise AgentError("model stopped without final answer text")
            batch = [message, *(tools.execute(call) for call in calls)]
            history.extend(batch)
            usage.append(result["usage"])
            if on_messages is not None:
                on_messages(batch)
            if calls:
                continue
            return AgentResult(
                answer, history, turn, usage,
                model=result["model"], reasoning=result["reasoning"],
            )
    except (APIError, AgentError) as error:
        error.messages = history
        raise
