"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Opt-in generative response evidence and exact-request offline replay.

An outermost attempt observer records JSON bodies and ordered SSE lines before they reach the parser.
Accounting delegates retain their own transactions. Complete captured output does not settle a budget,
authorize tools or restore a workflow. Stop the old owner before explicitly recovering an unfinished receipt.
"""

from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from hashlib import sha256
from itertools import count
import json
from pathlib import Path
import sqlite3
from threading import Lock
from time import monotonic_ns
from uuid import uuid4

from agent.errors import APIError, APIStatusError, status_error
from agent.model.attempts import observer_series
from agent.model.client import chat_body, reject_stream_body
from agent.model.response import context_limit_error
from agent.model.stream import StreamAccumulator
from agent.model.stream_base import iter_sse_data


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False)


def _read(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate response evidence key')
            result[key] = value
        return result

    def invalid(value):
        raise ValueError(f'non-finite response evidence: {value}')

    result = json.loads(text, object_pairs_hook=unique, parse_constant=invalid)
    _json(result)
    return result


def _digest(text):
    return sha256(text.encode('utf-8')).hexdigest()


def _complete_stream(lines):
    """Whether captured lines hold a whole stream: to its end, or to a chunk refusing the request for its size.
    A reader stops at that chunk and a replay refuses alike, so it is known as the same body sent at once is."""
    last = None
    try:
        for last in iter_sse_data(iter(lines)):
            pass
    except APIError:
        return last is not None and _refused_for_size(last)
    return True


def _refused_for_size(chunk):
    try:
        StreamAccumulator().feed(chunk)
    except APIStatusError as error:
        return context_limit_error(error) is not None
    except APIError:
        pass
    return False


class ResponseJournal:
    """SQLite response evidence, with bounded storage, separate attempts and explicit owner recovery.

    Bind observer outermost around request/budget/trace observers. Full prompts and provider output are
    stored deliberately; protect the file as conversation history. Lines preserve decoded contents and order,
    not socket bytes or original newline encodings. Per-line durable commits add I/O cost. Read operations
    verify hashes without activating, recovering, replaying or settling anything.
    """

    def __init__(self, path, *, scope: str, max_body_bytes=2_000_000, max_response_bytes=4_000_000, max_lines=100_000):
        self._text(scope)
        if any(type(n) is not int or n < 1 for n in (max_body_bytes, max_response_bytes, max_lines)):
            raise ValueError('response storage limits must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.scope = scope
        self.max_body_bytes, self.max_response_bytes, self.max_lines = max_body_bytes, max_response_bytes, max_lines
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported response journal version')
            db.execute('CREATE TABLE IF NOT EXISTS response_owner (scope TEXT NOT NULL)')
            owner = db.execute('SELECT scope FROM response_owner').fetchone()
            if owner is None:
                db.execute('INSERT INTO response_owner VALUES (?)', (scope,))
            elif owner['scope'] != scope:
                raise ValueError('response journal belongs to another scope')
            db.execute('''CREATE TABLE IF NOT EXISTS response_identity (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL)''')
            db.execute('INSERT OR IGNORE INTO response_identity VALUES (1,?)', (uuid4().hex,))
            self.journal_id = db.execute('SELECT id FROM response_identity WHERE singleton=1').fetchone()[0]
            if (not isinstance(self.journal_id, str) or len(self.journal_id) != 32
                    or any(c not in '0123456789abcdef' for c in self.journal_id)):
                raise ValueError('invalid response journal identity')
            db.execute(
                '''CREATE TABLE IF NOT EXISTS response_attempts (
                id TEXT PRIMARY KEY, label TEXT NOT NULL, target TEXT NOT NULL, policy_version TEXT NOT NULL,
                series TEXT NOT NULL, attempt INTEGER NOT NULL, request TEXT NOT NULL, request_digest TEXT NOT NULL,
                state TEXT NOT NULL, revision INTEGER NOT NULL, delegate_id TEXT,
                payload TEXT, payload_kind TEXT, digest TEXT NOT NULL, bytes INTEGER NOT NULL, lines INTEGER NOT NULL,
                overflow INTEGER NOT NULL, outcome TEXT, error_type TEXT, http_status INTEGER, error_status INTEGER,
                payload_complete INTEGER NOT NULL DEFAULT 0, content_type TEXT)'''
            )
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS response_series ON response_attempts(series, attempt)')
            db.execute(
                '''CREATE TABLE IF NOT EXISTS response_lines (
                attempt TEXT NOT NULL, sequence INTEGER NOT NULL, elapsed_ns INTEGER NOT NULL,
                text TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(attempt, sequence))'''
            )
            db.execute(
                '''CREATE TABLE IF NOT EXISTS response_events (
                attempt TEXT NOT NULL, revision INTEGER NOT NULL, event TEXT NOT NULL, actor TEXT, reason TEXT,
                PRIMARY KEY(attempt, revision))'''
            )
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
            raise ValueError('response scope, labels and recovery provenance must be nonempty text')

    def observer(self, label: str, *, target: str, policy_version: str, admit=None):
        """An outermost Client/ScriptedClient on_attempt callback; optional admit installs independent observers."""
        self._text(label, target, policy_version)
        return ResponseObserver(self, label, target, policy_version, admit)

    def _admit(self, observer, body):
        encoded = _json(body)
        if (
            not isinstance(body, dict)
            or not isinstance(body.get('messages'), list)
            or not isinstance(body.get('model'), str)
            or type(body.get('stream')) is not bool
            or len(encoded.encode()) > self.max_body_bytes
        ):
            raise ValueError('response evidence needs a bounded Chat Completions request')
        id = uuid4().hex
        with self._connection(True) as db:
            db.execute(
                '''INSERT INTO response_attempts
                (id,label,target,policy_version,series,attempt,request,request_digest,state,revision,
                 digest,bytes,lines,overflow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'prepared', 0, '', 0, 0, 0)''',
                (
                    id,
                    observer.label,
                    observer.target,
                    observer.policy_version,
                    observer.series or uuid4().hex,
                    next(observer.counter) if observer.series is not None else 1,
                    encoded,
                    _digest(encoded),
                ),
            )
            db.execute("INSERT INTO response_events VALUES (?, 0, 'prepared', NULL, NULL)", (id,))
        receipt = ResponseReceipt(self, id)
        try:
            delegate = observer.admit(_read(encoded)) if observer.admit is not None else None
        except BaseException as error:
            receipt._change('denied', error_type=type(error).__name__)
            raise
        receipt.delegate = delegate
        receipt._change('active', delegate_id=getattr(delegate, 'id', None))
        return receipt

    def _row(self, db, id):
        row = db.execute('SELECT * FROM response_attempts WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        if (
            row['state'] not in ('prepared', 'active', 'closed', 'denied', 'recovered', 'uncertain', 'not_dispatched')
            or type(row['revision']) is not int
            or row['revision'] < 0
            or type(row['attempt']) is not int
            or row['attempt'] < 1
            or any(type(row[key]) is not int or row[key] < 0 for key in ('bytes', 'lines'))
            or row['overflow'] not in (0, 1)
            or row['payload_complete'] not in (0, 1)
            or row['payload_kind'] not in (None, 'response', 'http_error', 'stream_body', 'stream')
        ):
            raise ValueError('invalid stored response attempt')
        return dict(row)

    def _get(self, db, id):
        row = self._row(db, id)
        if _digest(row['request']) != row['request_digest']:
            raise ValueError('stored response request digest mismatch')
        row['request'] = _read(row['request'])
        if (
            not isinstance(row['request'], dict)
            or type(row['request'].get('stream')) is not bool
            or not isinstance(row['request'].get('messages'), list)
            or not isinstance(row['request'].get('model'), str)
        ):
            raise ValueError('invalid stored response request')
        chunks = [
            dict(chunk)
            for chunk in db.execute(
                'SELECT sequence, elapsed_ns, text, digest FROM response_lines WHERE attempt = ? ORDER BY sequence',
                (id,),
            )
        ]
        digest, size = '', 0
        for sequence, chunk in enumerate(chunks, 1):
            if (
                chunk['sequence'] != sequence
                or type(chunk['elapsed_ns']) is not int
                or chunk['elapsed_ns'] < 0
                or not isinstance(chunk['text'], str)
            ):
                raise ValueError('invalid stored response line')
            digest = _digest(digest + _json([sequence, chunk['elapsed_ns'], chunk['text']]))
            if digest != chunk['digest']:
                raise ValueError('stored response line digest mismatch')
            size += len(chunk['text'].encode()) + 1
        if row['payload'] is not None:
            if chunks or row['payload_kind'] not in ('response', 'http_error', 'stream_body'):
                raise ValueError('mixed stored response payloads')
            digest, size = _digest(row['payload']), len(row['payload'].encode())
        elif row['payload_kind'] in ('response', 'http_error', 'stream_body'):
            raise ValueError('missing stored response body')
        if row['digest'] != digest or row['bytes'] != size or row['lines'] != len(chunks):
            raise ValueError('stored response extent mismatch')
        row['chunks'] = chunks
        row['complete'] = bool(
            not row['overflow']
            and (
                row['payload'] is not None
                and row['payload_complete']
                or row['payload_kind'] == 'stream'
                and _complete_stream([c['text'] for c in chunks])
            )
        )
        return row

    def get(self, id) -> dict:
        """A fresh verified request, raw body or timed lines, and independent transport/completeness facts."""
        with self._connection() as db:
            return self._get(db, id)

    def attempts(self) -> list[dict]:
        """Verified attempts in admission order, including unfinished, denied and incomplete records."""
        with self._connection() as db:
            return [self._get(db, row[0]) for row in db.execute('SELECT id FROM response_attempts ORDER BY rowid')]

    def events(self, id) -> list[dict]:
        """Durable receipt changes and explicit host recovery provenance."""
        with self._connection() as db:
            self._row(db, id)
            return [
                dict(row)
                for row in db.execute('SELECT * FROM response_events WHERE attempt = ? ORDER BY revision', (id,))
            ]

    def recover(self, id, revision: int, *, actor: str, reason: str) -> dict:
        """After stopping/joining the owner, fence its current revision; complete captures become replayable.

        Prepared means dispatch permission was never returned. Missing/partial output remains uncertain.
        This never dispatches, changes a linked budget/request receipt, or declares external effects absent.
        """
        self._text(actor, reason)
        if type(revision) is not int or revision < 0:
            raise ValueError('recovery needs an exact nonnegative revision')
        with self._connection(True) as db:
            row = self._get(db, id)
            if row['revision'] != revision or row['state'] not in ('prepared', 'active'):
                raise ValueError('recovery needs the current unfinished response revision')
            state = (
                'recovered' if row['complete'] else ('not_dispatched' if row['state'] == 'prepared' else 'uncertain')
            )
            db.execute('UPDATE response_attempts SET state = ?, revision = revision + 1 WHERE id = ?', (state, id))
            db.execute('INSERT INTO response_events VALUES (?, ?, ?, ?, ?)', (id, revision + 1, state, actor, reason))
        return self.get(id)

    def replay_client(self, ids) -> 'ReplayClient':
        """Replay the explicitly selected ordered attempts offline; changed requests and incomplete captures fail.

        HTTP errors remain errors. Successful model output is still parsed and tool calls still pass through
        the current runtime's guards. Replay neither invokes admission observers nor settles previous spend.
        """
        return ReplayClient(self, tuple(ids))


@dataclass(frozen=True)
class ResponseObserver:
    journal: ResponseJournal
    label: str
    target: str
    policy_version: str
    admit: object = None
    series: str | None = None
    counter: object = field(default_factory=lambda: count(1), repr=False, compare=False)

    def new_series(self):
        return replace(self, series=uuid4().hex, counter=count(1), admit=observer_series(self.admit))

    def __call__(self, body):
        return self.journal._admit(self, body)


@dataclass
class ResponseReceipt:
    journal: ResponseJournal
    id: str
    revision: int = 0
    delegate: object = None
    started: int = field(default_factory=monotonic_ns, repr=False)

    def _current(self, db):
        row = self.journal._row(db, self.id)
        if row['state'] != 'active' or row['revision'] != self.revision:
            raise ValueError('stale response capture receipt')
        return row

    def _update(self, db, event, **fields):
        db.execute(
            'UPDATE response_attempts SET revision = revision + 1, '
            + ', '.join(key + ' = ?' for key in fields)
            + ' WHERE id = ?',
            (*fields.values(), self.id),
        )
        db.execute('INSERT INTO response_events VALUES (?, ?, ?, NULL, NULL)', (self.id, self.revision + 1, event))

    def _change(self, state, **fields):
        with self.journal._connection(True) as db:
            row = self.journal._row(db, self.id)
            expected = 'prepared' if state in ('active', 'denied') else 'active'
            if row['state'] != expected or row['revision'] != self.revision:
                raise ValueError('stale response capture receipt')
            self._update(db, state, state=state, **fields)
        self.revision += 1

    def _notify(self, local, name, *args, **kwargs):
        first = None
        for callback in (local, getattr(self.delegate, name, None)):
            if callback is not None:
                try:
                    callback(*args, **kwargs)
                except BaseException as error:
                    if first is None:
                        first = error
        if first is not None:
            raise first

    def response(self, raw: str, *, error_status=None, complete=True, content_type=None):
        """Capture the complete decoded body before parsing/accounting, including a complete HTTP error body."""

        def local(raw, *, error_status, complete, content_type):
            size = len(raw.encode('utf-8'))
            overflow = size > self.journal.max_response_bytes
            with self.journal._connection(True) as db:
                row = self._current(db)
                if row['payload_kind'] is not None or row['overflow']:
                    raise ValueError('response body is already captured')
                if overflow:
                    self._update(db, 'overflow', overflow=1)
                else:
                    self._update(
                        db,
                        'body',
                        payload=raw,
                        payload_kind='stream_body'
                        if content_type is not None
                        else ('response' if error_status is None else 'http_error'),
                        digest=_digest(raw),
                        bytes=size,
                        error_status=error_status,
                        payload_complete=int(complete),
                        content_type=content_type,
                    )
            self.revision += 1
            if overflow:
                raise ValueError('response body exceeds the capture limit')

        self._notify(local, 'response', raw, error_status=error_status, complete=complete, content_type=content_type)

    def line(self, raw: str):
        """Commit one decoded SSE line and its local callback elapsed time before forwarding it."""

        def local(raw):
            elapsed = monotonic_ns() - self.started
            with self.journal._connection(True) as db:
                row = self._current(db)
                if row['payload_kind'] not in (None, 'stream') or row['overflow']:
                    raise ValueError('response no longer accepts stream lines')
                sequence, size = row['lines'] + 1, row['bytes'] + len(raw.encode('utf-8')) + 1
                overflow = sequence > self.journal.max_lines or size > self.journal.max_response_bytes
                if overflow:
                    self._update(db, 'overflow', overflow=1)
                else:
                    digest = _digest(row['digest'] + _json([sequence, elapsed, raw]))
                    db.execute(
                        'INSERT INTO response_lines VALUES (?, ?, ?, ?, ?)', (self.id, sequence, elapsed, raw, digest)
                    )
                    self._update(db, 'line', payload_kind='stream', digest=digest, bytes=size, lines=sequence)
            self.revision += 1
            if overflow:
                raise ValueError('stream exceeds the response capture limit')

        self._notify(local, 'line', raw)

    def record(self, usage, *, complete=True):
        self._notify(None, 'record', usage, complete=complete)

    def observe(self, usage):
        self._notify(None, 'observe', usage)

    def finish(self, *, complete=True):
        self._notify(None, 'finish', complete=complete)

    def outcome(self, kind, *, error_type=None, http_status=None, error_status=None):
        def local(kind, **metadata):
            self._change('closed', outcome=kind, **metadata)

        self._notify(local, 'outcome', kind, error_type=error_type, http_status=http_status, error_status=error_status)


class ReplayClient:
    """A finite, ordered, exact-request ModelClient with no network fallback or accounting callbacks.

    Construct a fresh client to replay again. A mismatch does not consume its entry. Successful selection
    consumes it even when the stored HTTP error or later output parser raises. Context windows are unknown;
    the host must explicitly restore any context-control configuration it needs.
    """

    def __init__(self, journal: ResponseJournal, ids: tuple[str, ...]):
        self.journal, self.ids = journal, ids
        self._index, self._lock = 0, Lock()

    def _take(self, messages, model, stream, params):
        body = chat_body(messages, model, stream, params)
        with self._lock:
            if self._index == len(self.ids):
                raise ValueError('response replay is exhausted; no network fallback is installed')
            row = self.journal.get(self.ids[self._index])
            if row['state'] not in ('closed', 'recovered') or not row['complete']:
                raise ValueError('response replay needs a complete closed or recovered capture')
            if json.dumps(body, sort_keys=True, allow_nan=False) != json.dumps(
                row['request'], sort_keys=True, allow_nan=False
            ):
                raise ValueError('response replay request differs from the captured request')
            self._index += 1
        if row['payload_kind'] == 'http_error':
            raise status_error(row['error_status'], row['payload'])
        if row['payload_kind'] == 'stream_body':
            reject_stream_body(row['payload'], row['content_type'])
        return row

    def chat(self, messages: list[dict], model: str, **params) -> str:
        return self._take(messages, model, False, params)['payload']

    def chat_stream(self, messages: list[dict], model: str, **params):
        row = self._take(messages, model, True, params)
        yield from (chunk['text'] for chunk in row['chunks'])

    def context_window(self, model: str) -> int | None:
        return None
