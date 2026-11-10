"""Lesson 22 · durable and 23 · approvals: lesson 22 writes DurableSession.submit, resume, pending, begin, claim,
record and saved (persist intent, reuse
checked results); lesson 23 writes approve, pending_approvals and resolve (a pending approval bound to one exact
call).

The rest is provided in durable_base.py.
"""

import time
import uuid

from agent.errors import Paused
from agent.messages import check_tool_calls
from agent.ext.durable_base import DurableSessionBase, dump_json, load_record


class DurableSession(DurableSessionBase):
    """One SQLite conversation and its tool journal; use a dedicated database with one process owner."""

    def submit(self, request_id: str, prompt: str) -> dict:
        """Admit a user input once; return {request_id, status, answer} on both first and repeated submission.

        Conflicting content under an existing id, or a second unfinished input, raises ValueError.
        request_id deduplicates admission only; it is not an external-tool idempotency key.
        """
        if (not isinstance(request_id, str) or not request_id.strip()
                or not isinstance(prompt, str) or not prompt.strip()):
            raise ValueError("request_id and prompt must be nonempty text")
        row = self._db.execute("SELECT prompt, answer FROM durable_inputs WHERE request_id = ?",
                               (request_id,)).fetchone()
        if row is not None:
            if row[0] != prompt:
                raise ValueError("request_id already admitted different content")
            return {"request_id": request_id, "status": "pending" if row[1] is None else "completed",
                    "answer": load_record(row[1]) if row[1] is not None else None}
        if self._db.execute("SELECT 1 FROM durable_inputs WHERE answer IS NULL").fetchone() is not None:
            raise ValueError("resume the unfinished input before submitting another")
        user = {"role": "user", "content": prompt}
        self.validate_items([*self.get_items(), user])
        with self._db:
            self._db.execute("INSERT INTO durable_inputs (request_id, prompt) VALUES (?, ?)", (request_id, prompt))
            self.append_rows([user])
        return {"request_id": request_id, "status": "pending", "answer": None}

    def resume(self, agent, **options):
        """Continue the admitted input with this session and checkpoint; pass current context and approval again.

        Recovered dispatch rebuilds the current before_request policy, intersects it with the original offered
        tools and refuses changed schemas. Cached results were already filtered; handlers that rerun use current
        before_tool guards, approval and context. Each resume has a fresh model-request budget.
        """
        return agent.resume(self, checkpoint=self, **options)

    def pending(self) -> dict | None:
        """Return the unpublished {id, message, tools} checkpoint, or None; never execute a tool."""
        row = self._db.execute("SELECT id, message, tools FROM durable_batches WHERE published = 0").fetchone()
        if row is None:
            return None
        id, message, tools = row[0], load_record(row[1]), load_record(row[2])
        check_tool_calls(message.get("tool_calls"))
        placeholders = [{"role": "tool", "tool_call_id": c["id"], "content": "pending"} for c in message["tool_calls"]]
        self.validate_items([{ "role": "user", "content": "validate"}, message, *placeholders])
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
        with self._db:
            self._db.execute("INSERT INTO durable_batches (id, message, tools) VALUES (?, ?, ?)",
                             (id, dump_json(message), dump_json(tools)))
            self._db.executemany("INSERT INTO durable_calls (batch_id, call_id, name, call, replay_safe) "
                                 "VALUES (?, ?, ?, ?, ?)",
                                 [(id, c["id"], c["function"]["name"], dump_json(c),
                                   int(c["function"]["name"] in self.replay_safe)) for c in message["tool_calls"]])

    def claim(self, call: dict) -> dict | None:
        """Return a stored result or commit an attempt; ambiguous unsafe calls become Interrupted feedback."""
        id, (_, safe, attempts, result) = self.pending_call(call)
        if result is not None:
            return load_record(result)
        decision = self._db.execute('SELECT decision FROM durable_approvals WHERE batch_id = ? AND call_id = ?',
                                    (id, call['id'])).fetchone()
        if decision is not None and decision[0] == 'pending':
            raise Paused('the recorded tool call is waiting for approval')
        if decision is not None and decision[0] == 'rejected':
            result = {'role': 'tool', 'tool_call_id': call['id'], 'content': dump_json({
                'error': {'type': 'Rejected', 'message': 'the recorded approval was rejected'}})}
            self.record(call, result)
            return result
        reason = None
        if attempts >= self.max_attempts:
            reason = "RestartLimit", "the attempt budget is exhausted; the external effect may have happened"
        elif attempts and not (safe and call["function"]["name"] in self.replay_safe):
            reason = "Interrupted", "an earlier attempt has no saved result; the external effect is unknown; inspect it"
        if reason is not None:
            result = {"role": "tool", "tool_call_id": call["id"], "content": dump_json({
                "error": {"type": reason[0], "message": reason[1]}})}
            self.record(call, result)
            return result
        with self._db:
            self._db.execute("UPDATE durable_calls SET attempts = attempts + 1 WHERE batch_id = ? AND call_id = ?",
                             (id, call["id"]))
        return None

    def record(self, call: dict, message: dict) -> None:
        """Store the checked tool result; a storage failure stops execution before the next call."""
        id, row = self.pending_call(call)
        if message.get("role") != "tool" or message.get("tool_call_id") != call["id"]:
            raise ValueError("result does not answer its durable call")
        if row[3] is not None and load_record(row[3]) != message:
            raise ValueError("cannot replace a stored tool result")
        with self._db:
            self.store_result(call, message, id)

    def saved(self, call: dict) -> dict | None:
        """Read an already stored result without claiming another attempt, including while settling cancellation."""
        _, row = self.pending_call(call)
        return load_record(row[3]) if row[3] is not None else None

    def approve(self, call: dict) -> bool:
        """Use as resume(agent, approve=session.approve): persist an exact-call approval or return its decision.

        A new request and the not-yet-executed attempt's release commit atomically before Paused is raised.
        Pending decisions survive restart without spending attempts. Resolution is a trusted host operation,
        never an agent tool. The batch id and full call prevent approval reuse for another call or arguments.
        """
        batch_id, row = self.pending_call(call)
        approval = self._db.execute('SELECT call, decision FROM durable_approvals WHERE batch_id = ? AND call_id = ?',
                                     (batch_id, call['id'])).fetchone()
        if approval is not None:
            if load_record(approval[0]) != call:
                raise ValueError('approval does not match the recorded call')
            if approval[1] != 'pending':
                return approval[1] == 'approved'
        else:
            if row[3] is not None or row[2] < 1:
                raise ValueError('approval must precede handler execution in an admitted attempt')
            with self._db:
                self._db.execute('INSERT INTO durable_approvals '
                    '(id, batch_id, call_id, call, decision, created) VALUES (?, ?, ?, ?, ?, ?)',
                    (uuid.uuid4().hex, batch_id, call['id'], dump_json(call), 'pending', time.time()))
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
        return [{'id': id, 'batch_id': batch, 'call': load_record(call), 'created': created}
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
