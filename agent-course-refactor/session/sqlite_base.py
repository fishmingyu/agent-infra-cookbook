"""Provided: everything SQLiteSession does besides storing and reading its messages, which lesson 18 writes."""

import json
import sqlite3
from pathlib import Path

from agent.session.publication import CompactionPublications
from agent.session.base import Session, invalid_number, load_context_report, store_context_report, validate_history


class SQLiteSessionBase(Session):
    """Write-through storage: each batch is one transaction, committed when added.

    One database file can hold several conversations, keyed by `session_id`.
    Opening validates the stored conversation like `JSONSession.load()`.
    """

    def __init__(self, path: str | Path, session_id: str = "default"):
        if not isinstance(session_id, str) or not session_id:
            raise ValueError("session_id must be a nonempty string")
        self.session_id = session_id
        self._connection = sqlite3.connect(path)
        try:
            with self._connection:
                self._connection.execute(
                    "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "session_id TEXT NOT NULL, message TEXT NOT NULL)")
                self._connection.execute(
                    "CREATE INDEX IF NOT EXISTS messages_by_session ON messages (session_id, id)")
            validate_history(self.get_items())
        except BaseException:
            self._connection.close()
            raise

    def pop_item(self) -> dict | None:
        with self._connection:
            row = self._connection.execute(
                "SELECT id, message FROM messages WHERE session_id = ? ORDER BY id DESC LIMIT 1",
                (self.session_id,)).fetchone()
            if row is None:
                return None
            self._connection.execute("DELETE FROM messages WHERE id = ?", (row[0],))
        return json.loads(row[1], parse_constant=invalid_number)

    def conversations(self) -> list[tuple[str, int, dict]]:
        """Every conversation in this database as (session_id, message count, first message),
        the most recently written first."""
        rows = self._connection.execute(
            "SELECT counts.session_id, counts.n, messages.message FROM (SELECT session_id, COUNT(*) AS n, "
            "MIN(id) AS first, MAX(id) AS last FROM messages GROUP BY session_id) AS counts "
            "JOIN messages ON messages.id = counts.first ORDER BY counts.last DESC")
        return [(id, count, json.loads(text, parse_constant=invalid_number)) for id, count, text in rows]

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
                    [(self.session_id, json.dumps(item, ensure_ascii=False, allow_nan=False)) for item in items])
            return store.publish(journal_id, job_id, snapshot, marker, source_identity=source_identity,
                                 history=self.get_items, append=append, validate=validate_history)

    def _is_empty(self) -> bool:
        return self._connection.execute(
            "SELECT 1 FROM messages WHERE session_id = ? LIMIT 1", (self.session_id,)).fetchone() is None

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
