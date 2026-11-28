"""Persistent token reservations shared by model requests, summaries and child clients.

Reserve before dispatch, start before effects, and settle from complete provider
usage. An unstarted reservation can be released. Missing or incomplete usage
freezes the scope until the trusted host reconciles it. Recovery advances a
receipt's revision; a resumed old worker cannot start or overwrite the result.
Actual usage may exceed estimates: record it in full and stop later admission.
This is not an exact tokenizer or a hard provider billing ceiling.
"""

from contextlib import closing, contextmanager
from dataclasses import dataclass
import json
from pathlib import Path
import sqlite3
from typing import Callable
from uuid import uuid4

from agent.context.compaction import estimate_tokens
from agent.errors import ConfigError, TokenBudgetExceeded

_SCHEMA = """
CREATE TABLE IF NOT EXISTS token_scopes (
    scope TEXT PRIMARY KEY,
    token_limit INTEGER NOT NULL CHECK(typeof(token_limit) = 'integer' AND token_limit > 0)
);
CREATE TABLE IF NOT EXISTS token_attempts (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL REFERENCES token_scopes(scope),
    label TEXT NOT NULL,
    model TEXT NOT NULL,
    reserved INTEGER NOT NULL CHECK(typeof(reserved) = 'integer' AND reserved >= 0),
    state TEXT NOT NULL CHECK(state IN ('reserved', 'active', 'settled', 'uncertain', 'released')),
    revision INTEGER NOT NULL,
    reported INTEGER CHECK(reported IS NULL OR (typeof(reported) = 'integer' AND reported >= 0)),
    usage TEXT,
    consistent INTEGER NOT NULL DEFAULT 1 CHECK(consistent IN (0, 1))
);
CREATE INDEX IF NOT EXISTS token_scope_attempts ON token_attempts(scope);
CREATE TABLE IF NOT EXISTS token_events (
    sequence INTEGER PRIMARY KEY,
    attempt TEXT NOT NULL REFERENCES token_attempts(id),
    revision INTEGER NOT NULL,
    state TEXT NOT NULL,
    reported INTEGER,
    actor TEXT NOT NULL,
    reason TEXT NOT NULL
);
"""


def usage_tokens(usage: object) -> tuple[int | None, dict | None]:
    """Validate provider token counts; return their total and bounded evidence, or (None, None).

    Accept total_tokens, or a complete prompt/completion or input/output pair.
    Reject negative, noninteger, contradictory and SQLite-unrepresentable counts.
    Cached and reasoning detail fields are not additional charges or discounts.
    prompt_tokens and input_tokens must count all input, cached input included;
    a client whose provider reports cached input apart adds it in before this call.
    """
    if not isinstance(usage, dict):
        return None, None
    names = ('total_tokens', 'prompt_tokens', 'completion_tokens', 'input_tokens', 'output_tokens')
    evidence = {key: usage[key] for key in names if key in usage}
    if any(type(value) is not int or not 0 <= value <= 2**63 - 1 for value in evidence.values()):
        return None, None
    totals = [evidence['total_tokens']] if 'total_tokens' in evidence else []
    for first, second in (('prompt_tokens', 'completion_tokens'), ('input_tokens', 'output_tokens')):
        if first in evidence and second in evidence:
            totals.append(evidence[first] + evidence[second])
    if not totals or len(set(totals)) != 1 or totals[0] > 2**63 - 1:
        return None, None
    total = totals[0]
    if any(value > total for value in evidence.values()):
        return None, None
    return total, {**evidence, 'total_tokens': total}


def estimate_input(body: dict) -> int:
    """Estimate the outgoing JSON input, including tools and output schemas, without an output cap."""
    omitted = {'max_tokens', 'max_completion_tokens', 'stream', 'stream_options', 'model'}
    return estimate_tokens([{key: value for key, value in body.items() if key not in omitted}])


class TokenLedger:
    """One immutable allowance in a SQLite file; each operation opens its own connection.

    Objects and observers can be shared by threads. Other processes reopen the
    same path, scope and limit. Only trusted host code gets recover()/resolve();
    never expose them as model tools. SQLite or reconciliation errors propagate.
    No process-exit or timeout handler silently releases an admitted request.
    """

    def __init__(self, path: str | Path, scope: str, max_tokens: int):
        if not scope or max_tokens < 1:
            raise ValueError('a token scope needs a name and a positive allowance')
        self.path, self.scope, self.max_tokens = str(Path(path).resolve()), scope, max_tokens
        with closing(sqlite3.connect(self.path, timeout=5)) as connection:
            connection.executescript(_SCHEMA)
        with self._transaction(write=True) as connection:
            connection.execute('INSERT OR IGNORE INTO token_scopes VALUES (?, ?)', (scope, max_tokens))
            limit = connection.execute('SELECT token_limit FROM token_scopes WHERE scope=?', (scope,)).fetchone()[0]
            if limit != max_tokens:
                raise ValueError('an existing scope must reopen with the same token allowance')

    @contextmanager
    def _transaction(self, *, write=False):
        connection = sqlite3.connect(self.path, timeout=5)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute('PRAGMA foreign_keys=ON')
            connection.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield connection
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _snapshot(self, connection) -> dict:
        rows = connection.execute('SELECT state, reserved, reported, consistent FROM token_attempts WHERE scope=?',
                                  (self.scope,)).fetchall()
        spent = sum(row['reported'] for row in rows if row['state'] == 'settled')
        pending = [row for row in rows if row['state'] in ('reserved', 'active', 'uncertain')]
        held = sum(max(row['reserved'], row['reported'] or 0) for row in pending)
        uncertain = sum(row['state'] == 'uncertain' or not row['consistent'] for row in pending)
        return {'scope': self.scope, 'limit': self.max_tokens, 'spent': spent, 'held': held,
                'available': max(0, self.max_tokens - spent - held), 'uncertain': uncertain,
                'in_flight': len(pending), 'overrun': max(0, spent + held - self.max_tokens)}

    def snapshot(self) -> dict:
        """Atomic counts; available headroom cannot be admitted while uncertain is nonzero."""
        with self._transaction() as connection:
            return self._snapshot(connection)

    def attempts(self) -> list[dict]:
        """This scope's persisted attempts in admission order, without prompt or response text."""
        with self._transaction() as connection:
            rows = connection.execute('SELECT * FROM token_attempts WHERE scope=? ORDER BY rowid',
                                      (self.scope,)).fetchall()
            return [{**dict(row), 'usage': json.loads(row['usage']) if row['usage'] is not None else None}
                    for row in rows]

    def events(self) -> list[dict]:
        """Every committed transition, including the trusted host's reconciliation evidence."""
        with self._transaction() as connection:
            return [dict(row) for row in connection.execute(
                'SELECT e.* FROM token_events e JOIN token_attempts a ON a.id=e.attempt '
                'WHERE a.scope=? ORDER BY e.sequence', (self.scope,))]

    def _event(self, connection, id: str, actor: str, reason: str) -> None:
        connection.execute('INSERT INTO token_events(attempt, revision, state, reported, actor, reason) '
                           'SELECT id, revision, state, reported, ?, ? FROM token_attempts WHERE id=?',
                           (actor, reason, id))

    def reserve(self, tokens: int, *, label: str, model: str = '') -> 'Reservation':
        """Reserve tokens atomically, or raise ConfigError for uncertainty / TokenBudgetExceeded for capacity.

        This is a new attempt, never a reusable free retry. Call start() before
        I/O; release() is allowed only while it is demonstrably unstarted.
        """
        if tokens < 0:
            raise ValueError('a token reservation cannot be negative')
        id = uuid4().hex
        with self._transaction(write=True) as connection:
            state = self._snapshot(connection)
            if state['uncertain']:
                raise ConfigError('token scope has unresolved usage; reconcile it before another request')
            if tokens > state['available'] or state['overrun']:
                raise TokenBudgetExceeded(f"scope {self.scope}: {state['spent']} spent, {state['held']} held; "
                                          f"cannot reserve {tokens} of {self.max_tokens} tokens")
            connection.execute('INSERT INTO token_attempts '
                               '(id, scope, label, model, reserved, state, revision, reported, usage) '
                               'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                               (id, self.scope, label, model, tokens, 'reserved', 0, None, None))
            self._event(connection, id, label, 'reserve before dispatch')
        return Reservation(self, id)

    def observer(self, label: str, *, reserve_output: int = 256,
                 estimate: Callable[[dict], int] = estimate_input) -> Callable:
        """Bind Client/ScriptedClient.on_attempt to this scope; inspect each outgoing wire body.

        Reserve estimated input plus its explicit output cap, or reserve_output
        when uncapped. The fallback is an estimate and does not set a wire cap.
        No special-casing of message text distinguishes summaries from runs.
        """
        if reserve_output < 1:
            raise ValueError('the fallback output reservation must be positive')

        def admit(body: dict) -> Reservation:
            output = body.get('max_completion_tokens', body.get('max_tokens', reserve_output))
            if output < 1:
                raise ValueError('the model output reservation must be positive')
            if 'max_tokens' in body and 'max_completion_tokens' in body:
                raise ValueError('a budgeted request needs one output cap, not two')
            input_tokens = estimate(body)
            if input_tokens < 0:
                raise ValueError('an input estimate cannot be negative')
            receipt = self.reserve(input_tokens + output, label=label, model=body.get('model', ''))
            receipt.start()
            return receipt
        return admit

    def _change(self, receipt: 'Reservation', expected: str, state: str, *, reported=None, usage=None) -> int:
        with self._transaction(write=True) as connection:
            changed = connection.execute(
                'UPDATE token_attempts SET state=?, revision=revision+1, reported=?, usage=? '
                'WHERE id=? AND scope=? AND revision=? AND state=?',
                (state, reported, json.dumps(usage) if usage is not None else None,
                 receipt.id, self.scope, receipt.revision, expected))
            if changed.rowcount != 1:
                raise ConfigError('token reservation changed; this receipt no longer owns the attempt')
            self._event(connection, receipt.id, 'client', state)
        return receipt.revision + 1

    def _host_change(self, id: str, revision: int, *, actor: str, reason: str,
                     tokens: int | None = None) -> dict:
        if not actor or not reason:
            raise ValueError('budget recovery needs a trusted actor and evidence')
        if tokens is not None and tokens < 0:
            raise ValueError('reconciled usage cannot be negative')
        with self._transaction(write=True) as connection:
            row = connection.execute('SELECT * FROM token_attempts WHERE id=? AND scope=?',
                                     (id, self.scope)).fetchone()
            if row is None or row['revision'] != revision:
                raise ConfigError('token attempt changed before reconciliation')
            if tokens is None:
                if row['state'] not in ('reserved', 'active'):
                    raise ValueError('recover only an unstarted or active attempt')
                state, reported = ('released', 0) if row['state'] == 'reserved' else ('uncertain', row['reported'])
            else:
                if row['state'] != 'uncertain':
                    raise ValueError('resolve only an uncertain attempt')
                if tokens < (row['reported'] or 0):
                    raise ValueError('reconciled usage cannot erase already reported tokens')
                state, reported = 'settled', tokens
            connection.execute('UPDATE token_attempts SET state=?, reported=?, revision=revision+1 WHERE id=?',
                               (state, reported, id))
            self._event(connection, id, actor, reason)
            result = dict(connection.execute('SELECT * FROM token_attempts WHERE id=?', (id,)).fetchone())
        result['usage'] = json.loads(result['usage']) if result['usage'] is not None else None
        return result

    def _observe(self, receipt: 'Reservation', usage: object, *, supplied: bool = True,
                 finish: bool | None = None) -> int:
        tokens, evidence = usage_tokens(usage) if supplied else (None, None)
        with self._transaction(write=True) as connection:
            row = connection.execute('SELECT * FROM token_attempts WHERE id=? AND scope=? AND revision=? '
                                     "AND state='active'", (receipt.id, self.scope, receipt.revision)).fetchone()
            if row is None:
                raise ConfigError('token reservation changed; this receipt no longer owns the attempt')
            reported, encoded, consistent = row['reported'], row['usage'], row['consistent']
            if supplied:
                if tokens is None or (reported is not None and tokens < reported):
                    consistent = 0
                if tokens is not None and (reported is None or tokens >= reported):
                    reported, encoded = tokens, json.dumps(evidence)
            state = 'active' if finish is None else (
                'settled' if finish and consistent and reported is not None else 'uncertain')
            revision = receipt.revision + (state != 'active')
            connection.execute('UPDATE token_attempts SET state=?, revision=?, reported=?, usage=?, consistent=? '
                               'WHERE id=?', (state, revision, reported, encoded, consistent, receipt.id))
            self._event(connection, receipt.id, 'provider', state if consistent else 'contradictory or invalid usage')
        return revision

    def recover(self, id: str, revision: int, *, actor: str, reason: str) -> dict:
        """Fence a lost owner: release an unstarted attempt, or mark an active one uncertain."""
        return self._host_change(id, revision, actor=actor, reason=reason)

    def resolve(self, id: str, revision: int, tokens: int, *, actor: str, reason: str) -> dict:
        """Settle uncertain usage from trusted external evidence, fencing any older receipt."""
        return self._host_change(id, revision, actor=actor, reason=reason, tokens=tokens)


@dataclass
class Reservation:
    """One attempt's revision-bound receipt; host reconciliation invalidates older receipts."""

    ledger: TokenLedger
    id: str
    revision: int = 0

    def start(self) -> None:
        """Commit that I/O may begin; a released or recovered reservation cannot start."""
        self.revision = self.ledger._change(self, 'reserved', 'active')

    def release(self) -> None:
        """Release only an unstarted reservation; a timeout after start is not proof of zero usage."""
        self.revision = self.ledger._change(self, 'reserved', 'released', reported=0)

    def record(self, usage: object, *, complete: bool = True) -> None:
        """Settle valid complete usage, or retain a lower bound and freeze admission when uncertain."""
        self.revision = self.ledger._observe(self, usage, finish=complete)

    def observe(self, usage: object) -> None:
        """Persist a cumulative usage lower bound; invalid or decreasing reports cannot erase it."""
        self.revision = self.ledger._observe(self, usage)

    def finish(self, *, complete: bool = True) -> None:
        """Finish a stream; only complete, consistent usage settles its reservation."""
        self.revision = self.ledger._observe(self, None, supplied=False, finish=complete)
