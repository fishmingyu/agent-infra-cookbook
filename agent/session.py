"""Conversation storage: a small session protocol and its JSON backend.

The runtime appends whole batches through `add_items()`: a user input, an
assistant message with all its tool results, or a final answer. A backend
checks each batch and stores it completely or not at all, so stored history
always passes the same checks as loading it: it starts with a user message and
never holds a tool call without its results.

    JSONSession     messages in memory; `save()` writes an explicit snapshot
"""

from abc import ABC, abstractmethod
from copy import deepcopy
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


class Session(ABC):
    """Full conversation history, without system messages, for one synchronous caller."""

    @abstractmethod
    def get_items(self) -> list[dict]:
        """Return an independent copy of the full conversation."""

    @abstractmethod
    def add_items(self, items: list[dict]) -> None:
        """Append one batch of JSON messages; it is stored completely or not at all.

        A batch that the stored history could not be loaded with afterwards, such
        as a tool result without its call or a value JSON cannot hold (NaN),
        is rejected with ValueError and nothing is stored.
        """

    @abstractmethod
    def pop_item(self) -> dict | None:
        """Remove and return the latest message, or None when empty.

        Removing a tool result leaves its call unanswered until the assistant
        message that made the call is removed too.
        """

    @abstractmethod
    def clear(self) -> None:
        """Remove every message of this session."""


class JSONSession(Session):
    """Messages in memory; nothing reaches disk until `save()`."""

    def __init__(self):
        self._messages: list[dict] = []

    def get_items(self) -> list[dict]:
        return deepcopy(self._messages)

    def add_items(self, items: list[dict]) -> None:
        # The JSON round trip copies the batch and rejects what save() could not write.
        batch = json.loads(json.dumps(items, allow_nan=False))
        _validate_messages(batch, first=not self._messages)
        self._messages.extend(batch)

    def pop_item(self) -> dict | None:
        return self._messages.pop() if self._messages else None

    def clear(self) -> None:
        self._messages = []

    def save(self, path: str | Path) -> None:
        """Explicitly save full history; failed writes leave the old file intact."""
        path = Path(path)
        text = json.dumps({"version": 1, "messages": self._messages},
                          ensure_ascii=False, allow_nan=False, indent=2) + "\n"
        temporary = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                    prefix=f".{path.name}.", suffix=".tmp", delete=False) as file:
                temporary = Path(file.name)
                file.write(text)
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    @classmethod
    def load(cls, path: str | Path):
        """Restore a validated conversation; configuration stays with the caller."""
        data = json.loads(Path(path).read_text(encoding="utf-8"), parse_constant=_invalid_number)
        if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1:
            raise ValueError("unsupported session format version")
        messages = data.get("messages")
        _validate_messages(messages)
        session = cls()
        session._messages = messages
        return session


def _invalid_number(value: str):
    raise ValueError(f"session contains a non-JSON number: {value}")


def _validate_messages(messages, *, first: bool = True) -> None:
    """Require conversation roles and contiguous, complete tool-result batches.

    `first` means `messages` start a conversation, so they must open with a user
    message; a batch appended to existing history passes `first=False`.
    """
    if not isinstance(messages, list):
        raise ValueError("session messages must be a list")
    pending: set[str] = set()
    for index, message in enumerate(messages):
        if not isinstance(message, dict) or message.get("role") not in ("user", "assistant", "tool"):
            raise ValueError("session messages require user, assistant or tool roles")
        role = message["role"]
        content = message.get("content")
        if not isinstance(content, (str, list)) and not (role == "assistant" and content is None):
            raise ValueError("message content must be text or a list of parts; only assistants may omit it")
        if first and index == 0 and role != "user":
            raise ValueError("session must start with a user message")
        if pending and role != "tool":
            raise ValueError("tool calls must be followed by all their results")
        if role == "tool":
            call_id = message.get("tool_call_id")
            if not isinstance(call_id, str) or call_id not in pending:
                raise ValueError("orphan or duplicate tool result")
            pending.remove(call_id)
        calls = message.get("tool_calls")
        if calls is not None:
            if role != "assistant" or not isinstance(calls, list):
                raise ValueError("only assistant messages can contain a tool_calls list")
            for call in calls:
                if not isinstance(call, dict):
                    raise ValueError("tool call must be an object")
                call_id, function = call.get("id"), call.get("function")
                if not isinstance(call_id, str) or not call_id or call_id in pending:
                    raise ValueError("tool calls require distinct nonempty IDs")
                if (call.get("type") != "function" or not isinstance(function, dict)
                        or not isinstance(function.get("name"), str) or not function["name"]
                        or not isinstance(function.get("arguments"), str)):
                    raise ValueError("invalid function tool call")
                pending.add(call_id)
    if pending:
        raise ValueError("session ends with unfinished tool calls")
