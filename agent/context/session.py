"""Conversation storage: a small session protocol with two backends.

The runtime appends whole batches through `add_items()`: a user input, an
assistant message with all its tool results, or a final answer. A backend
checks each batch and stores it completely or not at all, so stored history
always passes the same checks as loading it: it starts with a user message and
never holds a tool call without its results.

    JSONSession     messages in memory; `save()` writes an explicit snapshot
    SQLiteSession   each batch is committed to a SQLite database when added
"""

from abc import ABC, abstractmethod
from contextlib import contextmanager
from copy import deepcopy
import json
import os
import re
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile
import threading
from typing import Callable

from agent.messages import CONFIGURATION_ROLES, check_tool_calls, conversation_items, is_request
from agent.context.configuration import SnapshotStore, check_context, check_record, snapshot_id
from agent.context.publication import CompactionPublications, check_compaction_receipt

RATIO_LIMITS = (0.5, 2.0)  # how far reported tokens may move an estimate


@contextmanager
def transaction(path: str | Path, write: bool = False):
    """One transaction on the SQLite journal at `path`, over a connection of its own: committed when the block ends,
    rolled back when it raises. With `write` the block holds the write lock from its start, so what it reads cannot
    change before what it writes."""
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA journal_mode = WAL")
        db.execute("PRAGMA synchronous = FULL")
        with db:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
    finally:
        db.close()


def _json(value, **options) -> str:
    """`value` as the JSON text both backends store: readable, and always text that UTF-8 can hold.

    Half an emoji, or a byte of another encoding in what a user pasted, is stored as its escape and read back as it was.
    """
    text = json.dumps(value, ensure_ascii=False, allow_nan=False, **options)
    return text.encode("utf-8", errors="backslashreplace").decode("utf-8")


def check_snapshots(session, items: list[dict]) -> None:
    """Require context records to reference existing, intact snapshots before accepting stored history."""
    for item in items:
        if item.get("role") == "context":
            check_context(session.get_snapshot(item["tools"]), session.get_snapshot(item["prompt"]))


class Session(ABC):
    """Full conversation history, without system messages, for one synchronous caller, in whichever thread it runs."""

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

    def get_log(self) -> list[dict]:
        """Full typed log including request configuration; legacy backends return their conversation."""
        return self.get_items()

    def put_snapshot(self, value) -> str:
        """Store immutable JSON configuration; backends must persist it with their session format."""
        digest = snapshot_id(value)
        if not hasattr(self, "_configuration_snapshots"):
            self._configuration_snapshots = {}
        self._configuration_snapshots[digest] = json.loads(json.dumps(value, allow_nan=False))
        return digest

    def get_snapshot(self, digest: str):
        """Read immutable JSON configuration; missing or altered content raises ValueError."""
        snapshots = getattr(self, "_configuration_snapshots", {})
        if digest not in snapshots or snapshot_id(snapshots[digest]) != digest:
            raise ValueError(f"missing or altered configuration snapshot: {digest}")
        return deepcopy(snapshots[digest])


class JSONSession(Session):
    """Messages in memory; nothing reaches disk until `save()`."""

    def __init__(self):
        self._messages: list[dict] = []
        self._context_report: dict | None = None

    def get_items(self) -> list[dict]:
        return conversation_items(self.get_log())

    def get_log(self) -> list[dict]:
        return deepcopy(self._messages)

    def add_items(self, items: list[dict]) -> None:
        # The JSON round trip copies the batch and rejects what save() could not write.
        batch = json.loads(json.dumps(items, allow_nan=False))
        empty = not any(item["role"] not in CONFIGURATION_ROLES for item in self._messages)
        _validate_batch(batch, empty=empty, history=lambda: self._messages)
        check_snapshots(self, batch)
        self._messages.extend(batch)

    def pop_item(self) -> dict | None:
        while self._messages and self._messages[-1].get("role") in CONFIGURATION_ROLES:
            self._messages.pop()
        return self._messages.pop() if self._messages else None

    def clear(self) -> None:
        self._messages = []
        self._context_report = None
        self._configuration_snapshots = {}

    def save(self, path: str | Path) -> None:
        """Explicitly save full history; failed writes leave the old file intact."""
        path = Path(path)
        report = self.get_context_report()
        report = {"context_report": report} if report is not None else {}
        snapshots = getattr(self, "_configuration_snapshots", {})
        if snapshots:
            report["snapshots"] = snapshots
        text = _json({"version": 1, "messages": self._messages, **report}, indent=2) + "\n"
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
        """Restore conversation and typed configuration; executable handlers and run context stay with the caller."""
        data = json.loads(Path(path).read_text(encoding="utf-8"), parse_constant=_invalid_number)
        if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1:
            raise ValueError("unsupported session format version")
        messages = data.get("messages")
        validate_history(messages)
        session = cls()
        session._messages = messages
        snapshots = data.get("snapshots", {})
        if not isinstance(snapshots, dict) or any(snapshot_id(value) != key for key, value in snapshots.items()):
            raise ValueError("invalid configuration snapshots")
        session._configuration_snapshots = snapshots
        check_snapshots(session, messages)
        session._context_report = checked_report(data.get("context_report"))
        return session


class SharedConnection(sqlite3.Connection):
    """A connection any thread may use, whose transactions, its `with` blocks, take turns.

    A run may go on in a thread of its own while a person's approval comes from another. A connection has one
    open transaction, not one for each thread: without turns, one thread's commit would end another's halfway.
    """

    def __init__(self, path: str | Path):
        super().__init__(path, check_same_thread=False)
        self._turn = threading.RLock()

    def __enter__(self):
        super().__enter__()  # raises on a closed connection, before a turn is taken
        self._turn.acquire()
        return self

    def __exit__(self, *exc_info):
        try:
            return super().__exit__(*exc_info)
        finally:
            self._turn.release()


class SQLiteSession(Session):
    """Write-through storage: each batch is one transaction, committed when added.

    One database file can hold several conversations, keyed by `session_id`.
    Opening validates the stored conversation like `JSONSession.load()`.
    Any thread may use the session, one run at a time.
    """

    def __init__(self, path: str | Path, session_id: str = "default"):
        if not isinstance(session_id, str) or not session_id:
            raise ValueError("session_id must be a nonempty string")
        self.session_id = session_id
        self._connection = SharedConnection(path)
        try:
            with self._connection:
                self._connection.execute(
                    "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "session_id TEXT NOT NULL, message TEXT NOT NULL)")
                self._connection.execute(
                    "CREATE INDEX IF NOT EXISTS messages_by_session ON messages (session_id, id)")
            validate_history(self.get_log())
            check_snapshots(self, self.get_log())
        except BaseException:
            self._connection.close()
            raise

    def get_items(self) -> list[dict]:
        return conversation_items(self.get_log())

    def get_log(self) -> list[dict]:
        rows = self._connection.execute(
            "SELECT message FROM messages WHERE session_id = ? ORDER BY id", (self.session_id,))
        return [json.loads(text, parse_constant=_invalid_number) for (text,) in rows]

    def put_snapshot(self, value) -> str:
        with self._connection:
            return SnapshotStore(self._connection, self.session_id).put(value)

    def get_snapshot(self, digest: str):
        return SnapshotStore(self._connection, self.session_id).get(digest)

    def add_items(self, items: list[dict]) -> None:
        # Serialize and check first: a rejected batch leaves the database untouched.
        rows = [(self.session_id, _json(item)) for item in items]
        _validate_batch([json.loads(text) for _, text in rows], empty=self._is_empty(), history=self.get_items)
        check_snapshots(self, [json.loads(text) for _, text in rows])
        with self._connection:
            self._connection.executemany(
                "INSERT INTO messages (session_id, message) VALUES (?, ?)", rows)

    def pop_item(self) -> dict | None:
        with self._connection:
            while True:
                row = self._connection.execute(
                    "SELECT id, message FROM messages WHERE session_id = ? ORDER BY id DESC LIMIT 1",
                    (self.session_id,)).fetchone()
                if row is None:
                    return None
                self._connection.execute("DELETE FROM messages WHERE id = ?", (row[0],))
                item = json.loads(row[1], parse_constant=_invalid_number)
                if item.get("role") not in CONFIGURATION_ROLES:
                    return item

    def conversations(self) -> list[tuple[str, int, dict]]:
        """Every conversation in this database as (session_id, message count, first message),
        the most recently written first."""
        groups = {}
        for identity, sequence, text in self._connection.execute(
                "SELECT session_id, id, message FROM messages ORDER BY id"):
            item = json.loads(text, parse_constant=_invalid_number)
            if item.get("role") in CONFIGURATION_ROLES:
                continue
            group = groups.setdefault(identity, [0, item, sequence])
            group[0] += 1
            group[2] = sequence
        return [(identity, count, first) for identity, (count, first, _) in
                sorted(groups.items(), key=lambda row: row[1][2], reverse=True)]

    def compaction_identity(self) -> dict:
        """Allocate/read persistent source identity for summary jobs; change no conversation history."""
        with self._connection:
            self._connection.execute('BEGIN IMMEDIATE')
            return CompactionPublications(self._connection, 'sqlite', self.session_id, create=True).identity

    def compaction_receipt(self, journal_id: str, job_id: str) -> dict | None:
        """Read a published/discarded job receipt; a removed or changed published marker raises ValueError."""
        with self._connection:
            self._connection.execute('BEGIN')
            return CompactionPublications(self._connection, 'sqlite', self.session_id).get(
                journal_id, job_id, self.get_items)

    def publish_compaction(self, journal_id: str, job_id: str, snapshot: list[dict], marker: dict,
                           *, source_identity: dict) -> dict:
        """Atomically append a source-bound marker and receipt, or record stale/superseded disposition.

        Later whole batches are retained. A repeated job reuses its immutable receipt; changed intent or
        removed history raises ValueError. Call on this Session's coordinating thread, never a worker.
        """
        with self._connection:
            self._connection.execute('BEGIN IMMEDIATE')
            store = CompactionPublications(self._connection, 'sqlite', self.session_id, create=True)
            def append(items):
                self._connection.executemany('INSERT INTO messages(session_id,message) VALUES (?,?)',
                    [(self.session_id, _json(item)) for item in items])
            return store.publish(journal_id, job_id, snapshot, marker, source_identity=source_identity,
                                 history=self.get_items, append=append, validate=validate_history)

    def _is_empty(self) -> bool:
        rows = self._connection.execute("SELECT message FROM messages WHERE session_id=? ORDER BY id",
                                        (self.session_id,))
        return not any(json.loads(text)["role"] not in CONFIGURATION_ROLES for (text,) in rows)

    def clear(self) -> None:
        with self._connection:
            self._connection.execute("DELETE FROM messages WHERE session_id = ?", (self.session_id,))
        self._context_report = None
        try:
            with self._connection:
                self._connection.execute("DELETE FROM context_reports WHERE session_id = ?", (self.session_id,))
        except sqlite3.Error:  # no such table yet, or a locked file: a stale report no longer matches anyway
            pass

    def get_context_report(self) -> dict | None:
        report = super().get_context_report()
        return report if report is not None else load_context_report(self._connection, self.session_id)

    def set_context_report(self, report: dict) -> None:
        """Keep the report in memory and, when the file allows it, in its own table."""
        super().set_context_report(report)
        store_context_report(self._connection, self.session_id, report)

    def close(self) -> None:
        self._connection.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()


def load_context_report(connection: sqlite3.Connection, session_id: str) -> dict | None:
    """The report stored for `session_id` in this database, else None: losing this hint only costs an estimate."""
    try:
        row = connection.execute("SELECT report FROM context_reports WHERE session_id = ?", (session_id,)).fetchone()
        return checked_report(json.loads(row[0], parse_constant=_invalid_number)) if row else None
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
    roles = ("compaction", "branch_summary", "input", *CONFIGURATION_ROLES)
    return any(isinstance(item, dict) and item.get("role") in roles
               for item in batch)


def _validate_batch(batch: list[dict], *, empty: bool, history: Callable[[], list[dict]]) -> None:
    """Check a batch before it is appended to stored history.

    A plain batch is checked on its own. Context markers are checked with the whole
    conversation: compaction refers to earlier messages, and branch notes must not
    interrupt a partial undo's unanswered tool batch. `history` is called only then.
    """
    if _has_marker(batch):
        validate_history([*history(), *batch])
    else:
        validate_history(batch, first=empty)


def _invalid_number(value: str):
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
                                                                         "compaction", "branch_summary", "input",
                                                                         *CONFIGURATION_ROLES):
            raise ValueError("session messages require user, assistant, tool, notice, "
                             "compaction, branch_summary or input roles")
        role = message["role"]
        if role in CONFIGURATION_ROLES:
            if pending:
                raise ValueError("configuration cannot split a tool batch")
            check_record(message)
            continue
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
        if first and len(roles) == 1 and not is_request(message):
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

    The suffix starts at a user message or, when the cut fell inside a turn, at an
    assistant message or the done check's mark before it; never at a tool result,
    which belongs to the call before it.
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
