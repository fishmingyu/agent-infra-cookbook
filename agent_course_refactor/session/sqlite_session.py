"""Lesson 18 · sessions: you write SQLiteSession.get_items and add_items: each batch is one transaction.

Opening the database, popping, clearing and compaction records are provided in sqlite_base.py.
"""

import json

from agent.session.base import invalid_number, validate_batch
from agent.session.sqlite_base import SQLiteSessionBase


class SQLiteSession(SQLiteSessionBase):
    """Write-through storage: each batch is one transaction, committed when added.

    One database file can hold several conversations, keyed by `session_id`.
    Opening validates the stored conversation like `JSONSession.load()`.
    """

    def get_items(self) -> list[dict]:
        rows = self._connection.execute(
            "SELECT message FROM messages WHERE session_id = ? ORDER BY id", (self.session_id,))
        return [json.loads(text, parse_constant=invalid_number) for (text,) in rows]

    def add_items(self, items: list[dict]) -> None:
        # Serialize and check first: a rejected batch leaves the database untouched.
        rows = [(self.session_id, json.dumps(item, ensure_ascii=False, allow_nan=False))
                for item in items]
        validate_batch([json.loads(text) for _, text in rows], empty=self._is_empty(), history=self.get_items)
        with self._connection:
            self._connection.executemany(
                "INSERT INTO messages (session_id, message) VALUES (?, ?)", rows)
