"""SQLite tool checkpoints with deduplicated input admission and conservative crash recovery.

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
import time
import uuid
from typing import Iterable

from agent.context.session import (Session, SharedConnection, check_snapshots, load_context_report,
                                   store_context_report, validate_history)
from agent.context.configuration import SnapshotStore
from agent.context.publication import CompactionPublications
from agent.errors import Paused
from agent.ext.scale.skills import CALL_TOOL
from agent.loop import ToolCheckpoint
from agent.messages import CHECK, check_tool_calls, conversation_items, marks_answer
from agent.model.extract import content_text


def _json(value) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def _read(text: str):
    def invalid(value):
        raise ValueError(f"durable record contains non-JSON number: {value}")
    return json.loads(text, parse_constant=invalid)



def _tool(call: dict, search: bool) -> str:
    """The tool a call runs: the one it names, or, for a call to call_tool in a batch offered tool search's
    call_tool, the one call_tool names. A tool of the user's own named call_tool runs itself."""
    name = call["function"]["name"]
    if not search or name != "call_tool":
        return name
    try:
        named = json.loads(call["function"]["arguments"])["name"]
    except (KeyError, TypeError, ValueError, RecursionError):  # the model's text, nested too deep to decode
        return name
    return named if isinstance(named, str) else name


def _same_call(recorded: dict, call: dict, tool: str) -> bool:
    """Whether `call` is the recorded call, which was journaled as a call to `tool`. A call the model made
    through tool search's call_tool is journaled as a call to the tool it names, and run and approved as the call
    to that tool, with the same id and that tool's arguments; that call is it too. call_tool's arguments may be an
    object or its JSON text, decoded as the registry's resolve() decodes them."""
    if recorded == call:
        return True
    try:
        if (recorded["function"]["name"] != "call_tool" or tool == "call_tool" or recorded["id"] != call["id"]
                or call["function"]["name"] != tool):
            return False
        named = json.loads(recorded["function"]["arguments"])
        if not isinstance(named, dict):
            return False
        inner = named.get("arguments", {})
        if isinstance(inner, str):
            inner = json.loads(inner)
        return named["name"] == tool and inner == json.loads(call["function"]["arguments"])
    except (KeyError, TypeError, ValueError, RecursionError):
        return False

class DurableSession(Session, ToolCheckpoint):
    """One SQLite conversation and its tool journal; use a dedicated database with one process owner.

    replay_safe names trusted tools whose interrupted attempt may be repeated. Admission freezes that consent;
    removing a name on reopen revokes replay, adding one cannot authorize an originally unsafe attempt.
    max_attempts bounds started invocations, including attempts cut off by process death. Reaching it produces
    RestartLimit feedback. Opening reads state without running work; resume(agent) explicitly continues it.
    Any thread may use the session, one run at a time; resolve() may come from another thread than the run's.
    """

    def __init__(self, path: str | Path, *, replay_safe: Iterable[str] = (), max_attempts: int = 3):
        if max_attempts < 1:
            raise ValueError("max_attempts must be positive")
        self.replay_safe = set(replay_safe)
        self.max_attempts = max_attempts
        self._db = SharedConnection(path)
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
                CREATE TABLE IF NOT EXISTS durable_marks (request_id TEXT PRIMARY KEY, status TEXT NOT NULL);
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
            self._validate(self.get_log())
            self.pending()  # validate a stored intent before any recovery can act on it
        except BaseException:
            self._db.close()
            raise

    def _validate(self, items: list[dict]) -> None:
        validate_history(items)
        check_snapshots(self, items)

    def get_items(self) -> list[dict]:
        return conversation_items(self.get_log())

    def get_log(self) -> list[dict]:
        return [_read(text) for (text,) in self._db.execute("SELECT message FROM durable_messages ORDER BY seq")]

    def put_snapshot(self, value) -> str:
        with self._db:
            return SnapshotStore(self._db, "durable").put(value)

    def get_snapshot(self, digest: str):
        return SnapshotStore(self._db, "durable").get(digest)

    def _append(self, items: list[dict]) -> None:
        self._db.executemany("INSERT INTO durable_messages (message) VALUES (?)", [(_json(m),) for m in items])

    def add_items(self, items: list[dict]) -> None:
        """Atomically append a complete batch, publish its checkpoint and settle a final input answer.

        Invalid history or a batch conflicting with a pending intent raises ValueError without writing.
        Storage errors propagate; stop this owner and reopen the database before continuing.
        """
        items = _read(_json(items))
        self._validate([*self.get_items(), *items])
        pending = self.pending()
        publish = pending is not None and items and items[0] == pending["message"]
        if pending is not None and not publish:
            raise ValueError("finish the pending tool batch before appending conversation entries")
        with self._db:
            self._append(items)
            if publish:
                results = {result["tool_call_id"]: result for result in items[1:] if result["role"] == "tool"}
                for call in items[0]["tool_calls"]:
                    self._store(call, results[call["id"]], pending["id"])
                self._db.execute("UPDATE durable_batches SET published = 1 WHERE id = ?", (pending["id"],))
                self._db.execute("UPDATE durable_approvals SET decision = 'retired', resolved = ? "
                                 "WHERE batch_id = ? AND decision = 'pending'", (time.time(), pending["id"]))
            stored = conversation_items(items)
            if stored and stored[-1]["role"] == "assistant" and not stored[-1].get("tool_calls"):
                if len(stored) > 1 and marks_answer(stored[-2]):  # a done check did not pass the answer
                    self._db.execute("INSERT INTO durable_marks SELECT request_id, ? FROM durable_inputs "
                                     "WHERE answer IS NULL", (stored[-2][CHECK]["status"],))
                self._db.execute("UPDATE durable_inputs SET answer = ? WHERE answer IS NULL",
                                 (_json(content_text(stored[-1]["content"])),))

    def submit(self, request_id: str, prompt: str) -> dict:
        """Admit a user input once; return {request_id, status, answer} on both first and repeated submission,
        with `check` as in submission().

        Conflicting content under an existing id, or a second unfinished input, raises ValueError.
        request_id deduplicates admission only; it is not an external-tool idempotency key.
        """
        if (not isinstance(request_id, str) or not request_id.strip()
                or not isinstance(prompt, str) or not prompt.strip()):
            raise ValueError("request_id and prompt must be nonempty text")
        admitted = self.submission(request_id)
        if admitted is not None:
            if admitted.pop("prompt") != prompt:
                raise ValueError("request_id already admitted different content")
            return admitted
        if self._db.execute("SELECT 1 FROM durable_inputs WHERE answer IS NULL").fetchone() is not None:
            raise ValueError("resume the unfinished input before submitting another")
        user = {"role": "user", "content": prompt}
        self._validate([*self.get_items(), user])
        with self._db:
            self._db.execute("INSERT INTO durable_inputs (request_id, prompt) VALUES (?, ?)", (request_id, prompt))
            self._append([user])
        return {"request_id": request_id, "status": "pending", "answer": None}

    def resume(self, agent, **options):
        """Continue the admitted input with this session and checkpoint; pass current context and approval again.

        Recovered dispatch rebuilds the current before_request policy, intersects it with the original offered
        tools and refuses changed schemas. Cached results were already filtered; handlers that rerun use current
        before_tool guards, approval and context. Each resume has a fresh model-request budget.
        """
        return agent.resume(self, checkpoint=self, **options)

    def submission(self, request_id: str) -> dict | None:
        """Read an admitted input and its final answer without admitting, resuming or executing anything.

        Return {request_id, prompt, status, answer}, or None for an unknown id. A caller can distinguish a
        committed answer from an interrupted activation without identifying conversation entries by text.
        "completed" says that the input was answered. When a done check did not pass the answer, `check` is
        "unverified" or "could_not_run"; an answer that passed and one nothing checked have no `check`.
        """
        row = self._db.execute('SELECT prompt, answer, durable_marks.status FROM durable_inputs '
                               'LEFT JOIN durable_marks USING (request_id) WHERE request_id = ?',
                               (request_id,)).fetchone()
        if row is None:
            return None
        return {'request_id': request_id, 'prompt': row[0], 'status': 'pending' if row[1] is None else 'completed',
                'answer': _read(row[1]) if row[1] is not None else None, **({'check': row[2]} if row[2] else {})}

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
                append=self._append, validate=self._validate, pending=lambda: self.pending() is not None)

    def pending(self) -> dict | None:
        """Return the unpublished {id, message, tools} checkpoint, or None; never execute a tool."""
        row = self._db.execute("SELECT id, message, tools FROM durable_batches WHERE published = 0").fetchone()
        if row is None:
            return None
        id, message, tools = row[0], _read(row[1]), _read(row[2])
        check_tool_calls(message.get("tool_calls"))
        placeholders = [{"role": "tool", "tool_call_id": c["id"], "content": "pending"} for c in message["tool_calls"]]
        self._validate([{ "role": "user", "content": "validate"}, message, *placeholders])
        if not isinstance(tools, list) or any(not isinstance(t, dict) or t.get("type") != "function"
                or not isinstance(t.get("function"), dict) or not isinstance(t["function"].get("name"), str)
                for t in tools):
            raise ValueError("invalid stored tool definitions")
        return {"id": id, "message": message, "tools": tools}

    def begin(self, message: dict, tools: list[dict]) -> None:
        """Persist a validated assistant tool intent and every call before any handler can start."""
        if self.pending() is not None:
            raise ValueError("a tool batch is already pending")
        check_tool_calls(message["tool_calls"])
        id = uuid.uuid4().hex
        search = CALL_TOOL in tools  # the batch was offered tool search's call_tool, not a tool of that name
        calls = [(call, _tool(call, search)) for call in message["tool_calls"]]
        with self._db:
            self._db.execute("INSERT INTO durable_batches (id, message, tools) VALUES (?, ?, ?)",
                             (id, _json(message), _json(tools)))
            self._db.executemany("INSERT INTO durable_calls (batch_id, call_id, name, call, replay_safe) "
                                 "VALUES (?, ?, ?, ?, ?)",
                                 [(id, c["id"], name, _json(c), int(name in self.replay_safe)) for c, name in calls])

    def _call(self, call: dict):
        pending = self.pending()
        if pending is None:
            raise ValueError("no tool batch is pending")
        row = self._db.execute("SELECT call, replay_safe, attempts, result, name FROM durable_calls "
                               "WHERE batch_id = ? AND call_id = ?", (pending["id"], call["id"])).fetchone()
        if row is None:
            raise ValueError("tool call does not match its durable intent")
        # The tool the call runs, worked out from the batch's offered tools rather than read from the row, which a
        # journal written before tool search's definition was checked may hold as a user's own call_tool's target.
        recorded = _read(row[0])
        try:
            tool = _tool(recorded, CALL_TOOL in pending["tools"])
        except (KeyError, TypeError):
            tool = None
        if tool is None or not _same_call(recorded, call, tool):
            raise ValueError("tool call does not match its durable intent")
        if row[1] not in (0, 1) or type(row[2]) is not int or row[2] < 0:
            raise ValueError("invalid durable replay policy or attempt count")
        if row[3] is not None:
            result = _read(row[3])
            if (not isinstance(result, dict) or result.get("role") != "tool"
                    or result.get("tool_call_id") != call["id"]
                    or not isinstance(result.get("content"), (str, list))):
                raise ValueError("invalid stored tool result")
        return pending["id"], (*row, tool)

    def claim(self, call: dict) -> dict | None:
        """Return a stored result or commit an attempt; ambiguous unsafe calls become Interrupted feedback."""
        id, (_, safe, attempts, result, journaled, name) = self._call(call)
        if result is not None:
            return _read(result)
        decision = self._db.execute('SELECT decision FROM durable_approvals WHERE batch_id = ? AND call_id = ?',
                                    (id, call['id'])).fetchone()
        if decision is not None and decision[0] == 'pending':
            raise Paused('the recorded tool call is waiting for approval')
        if decision is not None and decision[0] == 'rejected':
            result = {'role': 'tool', 'tool_call_id': call['id'], 'content': _json({
                'error': {'type': 'Rejected', 'message': 'the recorded approval was rejected'}})}
            self.record(call, result)
            return result
        reason = None
        if attempts >= self.max_attempts:
            reason = "RestartLimit", "the attempt budget is exhausted; the external effect may have happened"
        elif attempts and not (safe and journaled == name and name in self.replay_safe):  # consent given to name
            reason = "Interrupted", "an earlier attempt has no saved result; the external effect is unknown; inspect it"
        if reason is not None:
            result = {"role": "tool", "tool_call_id": call["id"], "content": _json({
                "error": {"type": reason[0], "message": reason[1]}})}
            self.record(call, result)
            return result
        with self._db:
            self._db.execute("UPDATE durable_calls SET attempts = attempts + 1 WHERE batch_id = ? AND call_id = ?",
                             (id, call["id"]))
        return None

    def _store(self, call: dict, result: dict, id: str) -> None:
        row = self._db.execute("SELECT result FROM durable_calls WHERE batch_id = ? AND call_id = ?",
                               (id, call["id"])).fetchone()
        if row is None:
            raise ValueError("result has no durable call")
        if row[0] is not None:
            stored = _read(row[0])
            # Extension state is journal evidence until the complete batch publishes typed state records.
            published = {key: value for key, value in stored.items() if key != "extension_state"}
            if stored != result and published != result:
                raise ValueError("cannot replace a stored tool result")
            return
        self._db.execute("UPDATE durable_calls SET result = ? WHERE batch_id = ? AND call_id = ?",
                         (_json(result), id, call["id"]))

    def record(self, call: dict, message: dict) -> None:
        """Store the checked tool result; a storage failure stops execution before the next call."""
        id, row = self._call(call)
        if message.get("role") != "tool" or message.get("tool_call_id") != call["id"]:
            raise ValueError("result does not answer its durable call")
        if row[3] is not None and _read(row[3]) != message:
            raise ValueError("cannot replace a stored tool result")
        with self._db:
            self._store(call, message, id)

    def saved(self, call: dict) -> dict | None:
        """Read an already stored result without claiming another attempt, including while settling cancellation."""
        _, row = self._call(call)
        return _read(row[3]) if row[3] is not None else None

    def approve(self, call: dict) -> bool:
        """Use as resume(agent, approve=session.approve): persist an exact-call approval or return its decision.

        A new request and the not-yet-executed attempt's release commit atomically before Paused is raised.
        Pending decisions survive restart without spending attempts. Resolution is a trusted host operation,
        never an agent tool. The batch id and full call prevent approval reuse for another call or arguments.
        """
        batch_id, row = self._call(call)
        approval = self._db.execute('SELECT call, decision FROM durable_approvals WHERE batch_id = ? AND call_id = ?',
                                     (batch_id, call['id'])).fetchone()
        if approval is not None:
            if _read(approval[0]) != call:
                raise ValueError('approval does not match the recorded call')
            if approval[1] != 'pending':
                return approval[1] == 'approved'
        else:
            if row[3] is not None or row[2] < 1:
                raise ValueError('approval must precede handler execution in an admitted attempt')
            with self._db:
                self._db.execute('INSERT INTO durable_approvals '
                    '(id, batch_id, call_id, call, decision, created) VALUES (?, ?, ?, ?, ?, ?)',
                    (uuid.uuid4().hex, batch_id, call['id'], _json(call), 'pending', time.time()))
                self._db.execute('UPDATE durable_calls SET attempts = attempts - 1 '
                                 'WHERE batch_id = ? AND call_id = ?', (batch_id, call['id']))
        raise Paused('the recorded tool call is waiting for approval')

    @property
    def pending_approvals(self) -> list[dict]:
        """Requests a reviewer can still decide, as {id, batch_id, call, created}; resolve() takes the id."""
        rows = self._db.execute('SELECT a.id, a.batch_id, a.call, a.created FROM durable_approvals a '
            'JOIN durable_batches b ON b.id = a.batch_id '
            'JOIN durable_calls c ON c.batch_id = a.batch_id AND c.call_id = a.call_id '
            "WHERE a.decision = 'pending' AND b.published = 0 AND c.result IS NULL")
        return [{'id': id, 'batch_id': batch, 'call': _read(call), 'created': created}
                for id, batch, call, created in rows]

    def resolve(self, id: str, approved: bool, actor: str) -> dict:
        """Resolve one pending approval from a trusted host; conflicting or unknown decisions raise ValueError."""
        if type(approved) is not bool or not isinstance(actor, str) or not actor.strip():
            raise ValueError('approval needs an explicit boolean decision and reviewer identity')
        row = self._db.execute('SELECT a.decision, a.actor, c.result, b.published FROM durable_approvals a '
            'JOIN durable_batches b ON b.id = a.batch_id '
            'JOIN durable_calls c ON c.batch_id = a.batch_id AND c.call_id = a.call_id WHERE a.id = ?',
            (id,)).fetchone()
        if row is None:
            raise ValueError('unknown approval')
        decision = 'approved' if approved else 'rejected'
        if row[0] == 'retired' or (row[0] == 'pending' and (row[2] is not None or row[3])):
            raise ValueError('approval is no longer active')
        if row[0] != 'pending':
            if row[0] != decision:
                raise ValueError('approval already resolved differently')
            return {'id': id, 'decision': row[0], 'actor': row[1]}
        with self._db:
            self._db.execute('UPDATE durable_approvals SET decision = ?, actor = ?, resolved = ? WHERE id = ?',
                             (decision, actor, time.time(), id))
        return {'id': id, 'decision': decision, 'actor': actor}

    @property
    def tasks(self) -> list[dict]:
        """Return durable attempt/result records, including already published batches, in admission order.

        The tool is worked out as a claim works it out, so a row journaled before tool search's definition was
        checked, naming a user's own call_tool's target, reports call_tool and no replay consent."""
        rows = self._db.execute("SELECT c.batch_id, c.call_id, c.name, c.call, c.replay_safe, c.attempts, c.result, "
                                "b.tools FROM durable_calls c JOIN durable_batches b ON b.id = c.batch_id "
                                "ORDER BY c.rowid")
        records = []
        for b, c, n, call, s, a, r, tools in rows:
            try:
                tool = _tool(_read(call), CALL_TOOL in _read(tools))
            except (KeyError, TypeError):
                tool = n
            records.append({"batch_id": b, "call_id": c, "tool": tool, "replay_safe": bool(s) and tool == n,
                            "attempts": a, "result": _read(r) if r is not None else None})
        return records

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
