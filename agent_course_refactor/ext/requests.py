"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Persistent model-request bodies and physical-attempt evidence, outside model-visible conversation history.

observer admits the final body after runtime hooks and client construction. Every retry gets a new id.
The stored JSON preserves values and object/list order, not HTTP serialization bytes, headers or credentials.
Reconstruction reads and verifies this frozen body without dispatching anything. Provider response content and
business validation are not recorded; bounded usage observations and transport outcomes have their own fields.

An optional admit callback composes an accounting receipt, such as TokenLedger.observer. These journals do
not share a transaction: admission failure prevents dispatch, but interrupted accounting still needs its own
reconciliation. After I/O, both receipts are offered every usage update even if one write fails. Recovery fences
only this journal; it never replays a request or releases someone else's token reservation.
"""

from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from hashlib import sha256
from itertools import count
import json
from pathlib import Path
import sqlite3
from typing import Callable
from uuid import uuid4


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False)


def _read(value):
    def unique(pairs):
        result = {}
        for key, item in pairs:
            if key in result:
                raise ValueError('duplicate key in stored request evidence')
            result[key] = item
        return result
    def invalid(value):
        raise ValueError(f'non-JSON number in request evidence: {value}')
    result = json.loads(value, object_pairs_hook=unique, parse_constant=invalid)
    _json(result)  # exponent overflow is also outside finite JSON
    return result


class RequestJournal:
    """Opt-in SQLite request evidence with immutable body hashes and revisioned receipt writes.

    Every operation uses its own connection. Store full prompts, schemas and tool results deliberately and
    protect the file like a conversation database. protocol, target, policy_version and label are host assertions,
    not provider attestations. Body limits apply before dispatch; observation limits retain explicit truncation.
    A closed attempt does not imply valid usage, a good model answer, successful tools or a settled budget.
    """

    def __init__(self, path, *, max_body_bytes=2_000_000, max_usage_bytes=16_000, max_observations=32):
        if any(type(n) is not int or n < 1 for n in (max_body_bytes, max_usage_bytes, max_observations)):
            raise ValueError('request and observation limits must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.max_body_bytes, self.max_usage_bytes, self.max_observations = (
            max_body_bytes, max_usage_bytes, max_observations)
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported request evidence database version')
            for statement in (
                '''CREATE TABLE IF NOT EXISTS request_attempts (
                    id TEXT PRIMARY KEY, label TEXT NOT NULL, protocol TEXT NOT NULL, target TEXT NOT NULL,
                    policy_version TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
                    series TEXT NOT NULL, attempt INTEGER NOT NULL,
                    state TEXT NOT NULL, revision INTEGER NOT NULL, outcome TEXT, error_type TEXT,
                    http_status INTEGER, error_status INTEGER,
                    usage TEXT, usage_state TEXT NOT NULL, observation_complete INTEGER,
                    observations INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0,
                    admission_id TEXT)''',
                'CREATE UNIQUE INDEX IF NOT EXISTS request_series_attempt ON request_attempts(series, attempt)',
                '''CREATE TABLE IF NOT EXISTS request_observations (
                    attempt TEXT NOT NULL, sequence INTEGER NOT NULL, usage TEXT, usage_state TEXT NOT NULL,
                    PRIMARY KEY(attempt, sequence))''',
                '''CREATE TABLE IF NOT EXISTS request_events (
                    attempt TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL, actor TEXT, reason TEXT,
                    PRIMARY KEY(attempt, revision))''',
            ):
                db.execute(statement)
            db.execute('PRAGMA user_version = 1')

    @contextmanager
    def _connection(self, write=False):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA journal_mode = WAL')
            db.execute('PRAGMA synchronous = FULL')
            with db:
                db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
                yield db
        finally:
            db.close()

    @staticmethod
    def _text(*values):
        if any(not isinstance(value, str) or not value.strip() for value in values):
            raise ValueError('request labels, protocol, target and policy version must be nonempty text')

    def observer(self, label: str, *, protocol: str, target: str, policy_version: str,
                 admit: Callable | None = None):
        """Return a Client/ScriptedClient/DecisionClient on_attempt callback, optionally wrapping budget admission.

        target is a host-declared route label, not a captured HTTP URL. Keep authentication in the configured
        client. A prepared record precedes nested admission; only after an active commit may dispatch begin.
        """
        self._text(label, protocol, target, policy_version)
        return RequestObserver(self, label, protocol, target, policy_version, admit)

    def _admit(self, observer, body):
        encoded = _json(body)
        if not isinstance(body, dict) or len(encoded.encode()) > self.max_body_bytes:
            raise ValueError('request evidence needs an object within the configured body limit')
        id = uuid4().hex
        series = observer.series or uuid4().hex
        attempt = next(observer.counter) if observer.series is not None else 1
        with self._connection(True) as db:
            db.execute('''INSERT INTO request_attempts
                (id, label, protocol, target, policy_version, body, digest, series, attempt,
                 state, revision, usage_state)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', 0, 'absent')''',
                (id, observer.label, observer.protocol, observer.target, observer.policy_version,
                 encoded, sha256(encoded.encode()).hexdigest(), series, attempt))
            db.execute("INSERT INTO request_events VALUES (?, 0, 'prepared', NULL, NULL)", (id,))
        receipt = RequestReceipt(self, id)
        try:
            delegate = observer.admit(_read(encoded)) if observer.admit is not None else None
        except BaseException as error:
            receipt._change('denied', error_type=type(error).__name__, outcome='admission_error')
            raise
        receipt.delegate = delegate
        receipt._change('active', admission_id=getattr(delegate, 'id', None))
        return receipt

    def _row(self, db, id):
        row = db.execute('SELECT * FROM request_attempts WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        if (row['state'] not in ('prepared', 'active', 'observed', 'closed', 'denied', 'not_dispatched', 'uncertain')
                or type(row['revision']) is not int or row['revision'] < 0
                or type(row['attempt']) is not int or row['attempt'] < 1
                or row['observation_complete'] not in (None, 0, 1) or row['truncated'] not in (0, 1)
                or row['usage_state'] not in ('absent', 'stored', 'invalid', 'oversize')
                or type(row['observations']) is not int or row['observations'] < 0):
            raise ValueError('invalid stored request receipt')
        return row

    def get(self, id) -> dict:
        """Read an attempt and its reconstructed body; verify its stored hash before returning a fresh copy."""
        with self._connection() as db:
            row = dict(self._row(db, id))
            if sha256(row['body'].encode()).hexdigest() != row['digest']:
                raise ValueError('stored request body does not match its digest')
            row['body'] = _read(row['body'])
            if not isinstance(row['body'], dict):
                raise ValueError('stored request body is not an object')
            row['usage'] = _read(row['usage']) if row['usage'] is not None else None
            row['observation_complete'] = (bool(row['observation_complete'])
                                            if row['observation_complete'] is not None else None)
            row['truncated'] = bool(row['truncated'])
            return row

    def reconstruct(self, id) -> dict:
        """Return the exact stored JSON body values/order; do not execute, replay or recover anything."""
        return self.get(id)['body']

    def attempts(self) -> list[dict]:
        """All attempts in admission order, including denied, failed and unfinished ones."""
        with self._connection() as db:
            ids = [row[0] for row in db.execute('SELECT id FROM request_attempts ORDER BY rowid')]
        return [self.get(id) for id in ids]

    def observations(self, id) -> list[dict]:
        """Bounded raw usage observations; the attempt row says whether this history was truncated."""
        with self._connection() as db:
            self._row(db, id)
            return [{**dict(row), 'usage': _read(row['usage']) if row['usage'] is not None else None}
                    for row in db.execute('SELECT sequence, usage, usage_state FROM request_observations '
                                           'WHERE attempt = ? ORDER BY sequence', (id,))]

    def events(self, id) -> list[dict]:
        """Committed receipt transitions and host recovery provenance, in revision order."""
        with self._connection() as db:
            self._row(db, id)
            return [dict(row) for row in db.execute('SELECT * FROM request_events WHERE attempt = ? '
                                                  'ORDER BY revision', (id,))]

    def recover(self, id, revision, *, actor, reason) -> dict:
        """After stopping an owner, fence its receipt: prepared is not_dispatched, others remain uncertain.

        A prepared callback had not returned permission to the transport. Active/observed records cannot prove
        that a request was free or safe to repeat. This never resolves a linked accounting receipt.
        """
        self._text(actor, reason)
        with self._connection(True) as db:
            row = self._row(db, id)
            if row['revision'] != revision or row['state'] not in ('prepared', 'active', 'observed'):
                raise ValueError('recovery needs the current unfinished request revision')
            state = 'not_dispatched' if row['state'] == 'prepared' else 'uncertain'
            db.execute('UPDATE request_attempts SET state = ?, revision = revision + 1 WHERE id = ?', (state, id))
            db.execute('INSERT INTO request_events VALUES (?, ?, ?, ?, ?)',
                       (id, revision + 1, state, actor, reason))
        return self.get(id)

    def _usage(self, usage):
        if usage is None:
            return None, 'absent'
        try:
            encoded = _json(usage)
        except (TypeError, ValueError, RecursionError):
            return None, 'invalid'
        return (None, 'oversize') if len(encoded.encode()) > self.max_usage_bytes else (encoded, 'stored')


@dataclass(frozen=True)
class RequestObserver:
    """A host-bound request observer; supported clients bind a fresh series around each logical call."""
    journal: RequestJournal
    label: str
    protocol: str
    target: str
    policy_version: str
    admit: object = None
    series: str | None = None
    counter: object = field(default_factory=lambda: count(1), repr=False, compare=False)

    def new_series(self):
        return replace(self, series=uuid4().hex, counter=count(1))

    def __call__(self, body):
        return self.journal._admit(self, body)


@dataclass
class RequestReceipt:
    """One revision-bound observer receipt; accounting delegates remain independently owned by their ledger."""
    journal: RequestJournal
    id: str
    revision: int = 0
    delegate: object = None

    def _change(self, state, **fields):
        with self.journal._connection(True) as db:
            row = self.journal._row(db, self.id)
            expected = {'active': 'prepared', 'denied': 'prepared', 'observed': 'active', 'closed': 'observed'}[state]
            if row['revision'] != self.revision or row['state'] != expected:
                raise ValueError('stale request evidence receipt')
            names = ', '.join(f'{key} = ?' for key in fields)
            suffix = ', ' + names if names else ''
            db.execute(f'UPDATE request_attempts SET state = ?, revision = revision + 1{suffix} WHERE id = ?',
                       (state, *fields.values(), self.id))
            db.execute('INSERT INTO request_events VALUES (?, ?, ?, NULL, NULL)',
                       (self.id, self.revision + 1, state))
            revision = self.revision + 1
        self.revision = revision

    def _notify(self, local, method, *args, **kwargs):
        first = None
        for callback in (local, getattr(self.delegate, method, None)):
            if callback is not None:
                try:
                    callback(*args, **kwargs)
                except BaseException as error:
                    if first is None:
                        first = error
        if first is not None:
            raise first

    def _observe(self, usage):
        encoded, status = self.journal._usage(usage)
        with self.journal._connection(True) as db:
            row = self.journal._row(db, self.id)
            if row['revision'] != self.revision or row['state'] != 'active':
                raise ValueError('stale request evidence receipt')
            sequence = row['observations'] + 1
            if sequence <= self.journal.max_observations:
                db.execute('INSERT INTO request_observations VALUES (?, ?, ?, ?)',
                           (self.id, sequence, encoded, status))
            db.execute('''UPDATE request_attempts SET usage = ?, usage_state = ?, observations = ?,
                truncated = ?, revision = revision + 1 WHERE id = ?''',
                (encoded, status, sequence, int(sequence > self.journal.max_observations), self.id))
            db.execute("INSERT INTO request_events VALUES (?, ?, 'active', NULL, NULL)",
                       (self.id, self.revision + 1))
            revision = self.revision + 1
        self.revision = revision

    def observe(self, usage):
        """Offer one cumulative usage observation to both journals, even if one update fails."""
        self._notify(self._observe, 'observe', usage)

    def record(self, usage, *, complete=True):
        """Record one response's raw usage evidence; completeness is separate from token validity/outcome."""
        def local(usage, *, complete):
            self._observe(usage)
            self._change('observed', observation_complete=int(complete))
        self._notify(local, 'record', usage, complete=complete)

    def finish(self, *, complete=True):
        """Finish streaming observations; a later outcome callback classifies transport completion."""
        def local(*, complete):
            self._change('observed', observation_complete=int(complete))
        self._notify(local, 'finish', complete=complete)

    def outcome(self, kind, *, error_type=None, http_status=None, error_status=None):
        """Close with transport facts, after accounting; never treat response arrival as application success."""
        def local(kind, *, error_type, http_status, error_status):
            self._change('closed', outcome=kind, error_type=error_type,
                         http_status=http_status, error_status=error_status)
        self._notify(local, 'outcome', kind, error_type=error_type, http_status=http_status, error_status=error_status)
