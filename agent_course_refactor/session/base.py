"""Provided: the session protocol, the checks on stored history, and context reports.

Conversation storage: a small session protocol with two backends.

The runtime appends whole batches through `add_items()`: a user input, an
assistant message with all its tool results, or a final answer. A backend
checks each batch and stores it completely or not at all, so stored history
always passes the same checks as loading it: it starts with a user message and
never holds a tool call without its results.

    JSONSession     messages in memory; `save()` writes an explicit snapshot
    SQLiteSession   each batch is committed to a SQLite database when added
"""

from abc import ABC, abstractmethod
from copy import deepcopy
import json
import re
import sqlite3
from typing import Callable

from agent.messages import check_tool_calls, is_request
from agent.session.publication import check_compaction_receipt

RATIO_LIMITS = (0.5, 2.0)  # how far reported tokens may move an estimate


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

    def get_context_report(self) -> dict | None:
        """The tokens the API last reported for this conversation, or None; see `set_context_report`."""
        return getattr(self, "_context_report", None)

    def set_context_report(self, report: dict) -> None:
        """Keep the last report: `tokens`, the `entries` it covers, a `digest` of what they were measured with,
        the estimated `definitions` and `hooked` messages its request carried, and `ratios`, by model, of reported
        to estimated tokens. It is a hint, not history: a
        report that no longer matches the conversation is ignored, and a backend that cannot store one should
        not raise, since that costs only an estimate later. By default it lasts as long as this object."""
        self._context_report = report


def load_context_report(connection: sqlite3.Connection, session_id: str) -> dict | None:
    """The report stored for `session_id` in this database, else None: losing this hint only costs an estimate."""
    try:
        row = connection.execute("SELECT report FROM context_reports WHERE session_id = ?", (session_id,)).fetchone()
        return checked_report(json.loads(row[0], parse_constant=invalid_number)) if row else None
    except (sqlite3.Error, ValueError, TypeError, RecursionError):
        return None


def store_context_report(connection: sqlite3.Connection, session_id: str, report: dict) -> None:
    """Keep `report` in a table of its own, created by the first write; a file that refuses costs only estimates."""
    try:
        with connection:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS context_reports (session_id TEXT PRIMARY KEY, report TEXT NOT NULL)")
            connection.execute("INSERT OR REPLACE INTO context_reports (session_id, report) VALUES (?, ?)",
                               (session_id, json.dumps(report, allow_nan=False)))
    except sqlite3.Error:
        pass


def checked_report(report: object) -> dict | None:
    """A stored context report as it should be, else None: losing this hint only costs an estimate."""
    valid = (isinstance(report, dict) and isinstance(report.get("digest"), str)
             and type(report.get("tokens")) is int and report["tokens"] > 0
             and type(report.get("entries")) is int and report["entries"] > 0
             and all(type(report.get(name)) is int for name in ("definitions", "hooked"))
             and isinstance(report.get("ratios"), dict)
             and all(type(ratio) in (int, float) and RATIO_LIMITS[0] <= ratio <= RATIO_LIMITS[1]
                     for ratio in report["ratios"].values()))
    return report if valid else None


def _has_marker(batch: list[dict]) -> bool:
    return any(isinstance(item, dict) and item.get("role") in ("compaction", "branch_summary", "input")
               for item in batch)


def validate_batch(batch: list[dict], *, empty: bool, history: Callable[[], list[dict]]) -> None:
    """Check a batch before it is appended to stored history.

    A plain batch is checked on its own. Context markers are checked with the whole
    conversation: compaction refers to earlier messages, and branch notes must not
    interrupt a partial undo's unanswered tool batch. `history` is called only then.
    """
    if _has_marker(batch):
        validate_history([*history(), *batch])
    else:
        validate_history(batch, first=empty)


def invalid_number(value: str):
    raise ValueError(f"session contains a non-JSON number: {value}")


def validate_history(messages, *, first: bool = True) -> None:
    """Require conversation roles and contiguous, complete tool-result batches.

    `first` means `messages` start a conversation, so they must open with a user
    message; a batch appended to existing history passes `first=False`.
    """
    if not isinstance(messages, list):
        raise ValueError("session messages must be a list")
    pending: set[str] = set()
    roles: list[str] = []  # roles of the non-marker messages so far
    for index, message in enumerate(messages):
        if not isinstance(message, dict) or message.get("role") not in ("user", "assistant", "tool", "notice",
                                                                         "compaction", "branch_summary", "input"):
            raise ValueError("session messages require user, assistant, tool, notice, "
                             "compaction, branch_summary or input roles")
        role = message["role"]
        if role == "compaction":
            _validate_marker(message, roles, first=first, pending=bool(pending))
            continue
        if role == "branch_summary":
            _validate_branch_summary(message)
        if role == "input":
            _validate_input(message)
        roles.append(role)
        content = message.get("content")
        if not isinstance(content, (str, list)) and not (role == "assistant" and content is None):
            raise ValueError("message content must be text or a list of parts; only assistants may omit it")
        if role == "notice" and not isinstance(content, str):
            raise ValueError("a notice must be text")
        if first and index == 0 and not is_request(message):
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
            check_tool_calls(calls)  # pending is empty here: an assistant message cannot interrupt a batch
            pending.update(call["id"] for call in calls)
    if pending:
        raise ValueError("session ends with unfinished tool calls")


def _validate_marker(marker: dict, roles: list[str], *, first: bool, pending: bool) -> None:
    """A compaction marker sits between whole batches and keeps a suffix that starts a turn or a batch.

    The suffix starts at a user message, or at an assistant message when the cut
    fell inside a turn; never at a tool result, which belongs to the call before it.
    The optional `added` counts the end of that suffix that arrived while a background
    summary was made; it starts a batch too, so it never starts at a tool result.
    """
    keep, added = marker.get("keep"), marker.get("added", 0)
    if not isinstance(marker.get("summary"), str) or not marker["summary"].strip():
        raise ValueError("a compaction marker needs a nonempty summary")
    if type(keep) is not int or keep < 0:
        raise ValueError("a compaction marker needs a nonnegative keep count")
    if type(added) is not int or not 0 <= added <= keep:
        raise ValueError("a compaction marker's added count must lie between 0 and its keep count")
    if 'receipt' in marker:
        check_compaction_receipt(marker['receipt'])
    if pending:
        raise ValueError("tool calls must be followed by all their results")
    if first:  # the whole conversation is known: check what the marker keeps
        if not roles:
            raise ValueError("session must start with a user message")
        if keep > len(roles) or (keep and roles[-keep] == "tool"):
            raise ValueError("a compaction marker must keep whole batches, not start at a tool result")
        if keep and roles[-keep] == "assistant" and not {"user", "input"}.intersection(roles[:-keep]):
            raise ValueError("a compaction marker inside a turn needs that turn's user request before it")
        if added and roles[-added] == "tool":
            raise ValueError("a compaction marker's added messages must start a batch, not a tool result")


def _validate_input(message):
    """Require a persistent queue's typed user input and its exact admission identity."""
    if (not isinstance(message.get('content'), str) or not message['content'].strip()
            or message.get('mode') not in ('steering', 'follow_up')
            or not isinstance(message.get('request_id'), str) or not message['request_id'].strip()
            or type(message.get('input_id')) is not int or message['input_id'] < 1
            or not isinstance(message.get('journal_id'), str)
            or not re.fullmatch(r'[0-9a-f]{32}', message['journal_id'])):
        raise ValueError('an admitted input needs nonempty text, a queue identity and an explicit mode')


def _validate_branch_summary(message):
    """Require bounded provenance identifiers for cross-branch notes, distinct from linear compaction."""
    if not isinstance(message.get('content'), str) or not message['content'].strip():
        raise ValueError('a branch summary needs nonempty text')
    for key in ('journal_id', 'summary_id', 'source_head', 'ancestor', 'prepared_target', 'published_target'):
        value = message.get(key)
        if key in ('ancestor', 'prepared_target', 'published_target') and key in message and value is None:
            continue
        if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{32}', value):
            raise ValueError('a branch summary needs explicit node and summary provenance')
    omitted = message.get('omitted_batches')
    if type(omitted) is not int or omitted < 0:
        raise ValueError('a branch summary needs a nonnegative omitted-batch count')


class JSONSessionBase(Session):
    """Messages in memory; nothing reaches disk until `save()`. JSONSession adds add_items (lesson 02) and
    save/load (lesson 18)."""

    def __init__(self):
        self._messages: list[dict] = []
        self._context_report: dict | None = None

    def get_items(self) -> list[dict]:
        return deepcopy(self._messages)

    def pop_item(self) -> dict | None:
        return self._messages.pop() if self._messages else None

    def clear(self) -> None:
        self._messages = []
        self._context_report = None


