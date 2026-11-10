"""Provided: the parts of durable.py that lesson 22 · durable and 23 · approvals does not write.

SQLite tool checkpoints with deduplicated input admission and conservative crash recovery.

Use one owner, one conversation per database, and ordinary synchronous tools. submit(request_id, prompt)
stores an input once. resume(agent) connects this session and checkpoint to the agent's existing loop.
Validated tool intents and offered schemas are stored before execution; filtered results are stored per call.
Only complete batches enter conversation history. A completed result is reused after restart. An interrupted
attempt reruns only if its tool was replay-safe both at admission and now, within max_attempts; otherwise an
Interrupted result tells the model that the effect is unknown. New attempts repeat guards and approval.

This is a small Pi Durable-inspired tool journal, not its task scheduler. It does not persist threads, Python
stacks, model streams, credentials or run context. A handler's external effect and this journal are different
transactions. Exactly-once external effects require the backend's own idempotency or reconciliation.
"""

import json
from pathlib import Path
import sqlite3
import time
from typing import Iterable

from agent.session.json_session import JSONSession
from agent.session.base import Session, load_context_report, store_context_report
from agent.session.publication import CompactionPublications
from agent.loop.base import ToolCheckpoint
from agent.model.extract import content_text


def dump_json(value) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def load_record(text: str):
    def invalid(value):
        raise ValueError(f"durable record contains non-JSON number: {value}")
    return json.loads(text, parse_constant=invalid)


class DurableSessionBase(Session, ToolCheckpoint):
    """One SQLite conversation and its tool journal; use a dedicated database with one process owner.

    replay_safe names trusted tools whose interrupted attempt may be repeated. Admission freezes that consent;
    removing a name on reopen revokes replay, adding one cannot authorize an originally unsafe attempt.
    max_attempts bounds started invocations, including attempts cut off by process death. Reaching it produces
    RestartLimit feedback. Opening reads state without running work; resume(agent) explicitly continues it.
    """

    def __init__(self, path: str | Path, *, replay_safe: Iterable[str] = (), max_attempts: int = 3):
        if max_attempts < 1:
            raise ValueError("max_attempts must be positive")
        self.replay_safe = set(replay_safe)
        self.max_attempts = max_attempts
        self._db = sqlite3.connect(path)
        try:
            self._db.execute("PRAGMA journal_mode = WAL")
            self._db.execute("PRAGMA synchronous = FULL")
            version = self._db.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, 1):
                raise ValueError("unsupported durable database version")
            self._db.executescript("""
                CREATE TABLE IF NOT EXISTS durable_messages (seq INTEGER PRIMARY KEY, message TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS durable_inputs (
                    request_id TEXT PRIMARY KEY, prompt TEXT NOT NULL, answer TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS one_pending_input ON durable_inputs ((1)) WHERE answer IS NULL;
                CREATE TABLE IF NOT EXISTS durable_batches (
                    id TEXT PRIMARY KEY, message TEXT NOT NULL, tools TEXT NOT NULL,
                    published INTEGER NOT NULL DEFAULT 0);
                CREATE UNIQUE INDEX IF NOT EXISTS one_pending_batch ON durable_batches ((1)) WHERE published = 0;
                CREATE TABLE IF NOT EXISTS durable_calls (
                    batch_id TEXT NOT NULL, call_id TEXT NOT NULL, name TEXT NOT NULL, call TEXT NOT NULL,
                    replay_safe INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                    result TEXT, PRIMARY KEY (batch_id, call_id));
                CREATE TABLE IF NOT EXISTS durable_approvals (
                    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, call_id TEXT NOT NULL, call TEXT NOT NULL,
                    decision TEXT NOT NULL, actor TEXT, created REAL NOT NULL, resolved REAL,
                    UNIQUE(batch_id, call_id));
                PRAGMA user_version = 1;
            """)
            self.validate_items(self.get_items())
            self.pending()  # validate a stored intent before any recovery can act on it
        except BaseException:
            self._db.close()
            raise

    def validate_items(self, items: list[dict]) -> None:
        JSONSession().add_items(items)

    def get_items(self) -> list[dict]:
        return [load_record(text) for (text,) in self._db.execute("SELECT message FROM durable_messages ORDER BY seq")]

    def append_rows(self, items: list[dict]) -> None:
        self._db.executemany("INSERT INTO durable_messages (message) VALUES (?)", [(dump_json(m),) for m in items])

    def add_items(self, items: list[dict]) -> None:
        """Atomically append a complete batch, publish its checkpoint and settle a final input answer.

        Invalid history or a batch conflicting with a pending intent raises ValueError without writing.
        Storage errors propagate; stop this owner and reopen the database before continuing.
        """
        items = load_record(dump_json(items))
        self.validate_items([*self.get_items(), *items])
        pending = self.pending()
        publish = pending is not None and items and items[0] == pending["message"]
        if pending is not None and not publish:
            raise ValueError("finish the pending tool batch before appending conversation entries")
        with self._db:
            self.append_rows(items)
            if publish:
                results = {result["tool_call_id"]: result for result in items[1:]}
                for call in items[0]["tool_calls"]:
                    self.store_result(call, results[call["id"]], pending["id"])
                self._db.execute("UPDATE durable_batches SET published = 1 WHERE id = ?", (pending["id"],))
                self._db.execute("UPDATE durable_approvals SET decision = 'retired', resolved = ? "
                                 "WHERE batch_id = ? AND decision = 'pending'", (time.time(), pending["id"]))
            if items and items[-1]["role"] == "assistant" and not items[-1].get("tool_calls"):
                self._db.execute("UPDATE durable_inputs SET answer = ? WHERE answer IS NULL",
                                 (dump_json(content_text(items[-1]["content"])),))

    def submission(self, request_id: str) -> dict | None:
        """Read an admitted input and its final answer without admitting, resuming or executing anything.

        Return {request_id, prompt, status, answer}, or None for an unknown id. A caller can distinguish a
        committed answer from an interrupted activation without identifying conversation entries by text.
        """
        row = self._db.execute('SELECT prompt, answer FROM durable_inputs WHERE request_id = ?',
                               (request_id,)).fetchone()
        if row is None:
            return None
        return {'request_id': request_id, 'prompt': row[0], 'status': 'pending' if row[1] is None else 'completed',
                'answer': load_record(row[1]) if row[1] is not None else None}

    def compaction_identity(self) -> dict:
        """Allocate/read the persistent source identity without changing inputs, tools or conversation history."""
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            return CompactionPublications(self._db, 'durable', 'default', create=True).identity

    def compaction_receipt(self, journal_id: str, job_id: str) -> dict | None:
        """Read checked publication evidence; changed/removed published history requires reconciliation."""
        with self._db:
            self._db.execute('BEGIN')
            return CompactionPublications(self._db, 'durable', 'default').get(journal_id, job_id, self.get_items)

    def publish_compaction(self, journal_id: str, job_id: str, snapshot: list[dict], marker: dict,
                           *, source_identity: dict) -> dict:
        """Publish a source-bound compaction and its receipt atomically, retaining later complete batches.

        A pending tool intent blocks new publication until its batch finishes. Existing receipts are read
        without executing tools or settling an input. Call from the Session's coordinating thread.
        """
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            return CompactionPublications(self._db, 'durable', 'default', create=True).publish(
                journal_id, job_id, snapshot, marker, source_identity=source_identity, history=self.get_items,
                append=self.append_rows, validate=self.validate_items, pending=lambda: self.pending() is not None)

    def pending_call(self, call: dict):
        pending = self.pending()
        if pending is None:
            raise ValueError("no tool batch is pending")
        row = self._db.execute("SELECT call, replay_safe, attempts, result FROM durable_calls "
                               "WHERE batch_id = ? AND call_id = ?", (pending["id"], call["id"])).fetchone()
        if row is None or load_record(row[0]) != call:
            raise ValueError("tool call does not match its durable intent")
        if row[1] not in (0, 1) or type(row[2]) is not int or row[2] < 0:
            raise ValueError("invalid durable replay policy or attempt count")
        if row[3] is not None:
            result = load_record(row[3])
            if (not isinstance(result, dict) or result.get("role") != "tool"
                    or result.get("tool_call_id") != call["id"]
                    or not isinstance(result.get("content"), (str, list))):
                raise ValueError("invalid stored tool result")
        return pending["id"], row

    def store_result(self, call: dict, result: dict, id: str) -> None:
        row = self._db.execute("SELECT result FROM durable_calls WHERE batch_id = ? AND call_id = ?",
                               (id, call["id"])).fetchone()
        if row is None:
            raise ValueError("result has no durable call")
        if row[0] is not None and load_record(row[0]) != result:
            raise ValueError("cannot replace a stored tool result")
        self._db.execute("UPDATE durable_calls SET result = ? WHERE batch_id = ? AND call_id = ?",
                         (dump_json(result), id, call["id"]))

    @property
    def tasks(self) -> list[dict]:
        """Return durable attempt/result records, including already published batches, in admission order."""
        rows = self._db.execute("SELECT batch_id, call_id, name, replay_safe, attempts, result FROM durable_calls "
                                "ORDER BY rowid")
        return [{"batch_id": b, "call_id": c, "tool": n, "replay_safe": bool(s), "attempts": a,
                 "result": load_record(r) if r is not None else None} for b, c, n, s, a, r in rows]

    def pop_item(self) -> dict | None:
        raise ValueError("durable history cannot be popped; use a new database for a new conversation")

    def get_context_report(self) -> dict | None:
        report = super().get_context_report()
        return report if report is not None else load_context_report(self._db, 'conversation')

    def set_context_report(self, report: dict) -> None:
        """Keep the report with the conversation, so a later owner of this file sizes requests from it."""
        super().set_context_report(report)
        store_context_report(self._db, 'conversation', report)

    def clear(self) -> None:
        raise ValueError("durable admission and task history cannot be cleared independently")

    def close(self) -> None:
        self._db.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
