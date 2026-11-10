"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Durable trace carriers, parent/link relationships and opt-in child/request instrumentation.

Starts commit before work; passive reads never dispatch. remember freezes a parent before separate child
admission. Restarts create new activation/attempt spans under that saved parent. Recovery marks only trace
evidence interrupted: it cannot cancel a socket, release a budget or authorize replay. Keep the database
private; host-supplied labels and scalar metadata can still be sensitive. No prompts or exception messages
are captured automatically, and ids never enter model context or provider headers.
"""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from hashlib import sha256
from itertools import count
import json
import math
from pathlib import Path
import re
import sqlite3
import time
from uuid import uuid4

from agent.errors import Cancelled, Paused
from agent.loop.base import Hook
from agent.model.attempts import observer_series


_CURRENT = ContextVar('cookbook_trace', default=None)
_INHERIT = object()
_STATES = {'ok', 'error', 'cancelled', 'paused', 'blocked', 'uncertain', 'response',
           'denied', 'interrupted'}


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(',', ':'))


def _read(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate key in trace data')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError('trace data contains a non-JSON number')
    return json.loads(text, object_pairs_hook=unique, parse_constant=invalid)


def _text(value, limit=128):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError('trace labels and provenance must be bounded nonempty text')
    return value


def _attributes(value):
    value = {} if value is None else value
    if not isinstance(value, dict) or len(value) > 16:
        raise ValueError('trace metadata needs at most 16 scalar attributes')
    for key, item in value.items():
        if (not isinstance(key, str) or not re.fullmatch(r'[a-z][a-z0-9_.]{0,63}', key)
                or not (item is None or type(item) in (bool, int)
                        or (type(item) is float and math.isfinite(item))
                        or (isinstance(item, str) and len(item) <= 256))):
            raise ValueError('trace attributes need bounded names and finite scalar values')
    encoded = _json(value)
    if len(encoded.encode()) > 4096:
        raise ValueError('trace metadata exceeds its byte limit')
    return encoded


@dataclass(frozen=True)
class TraceContext:
    """A trace/span identity only; use parse for a carrier received from a file or another process."""
    trace_id: str
    span_id: str

    def carrier(self) -> str:
        """Return strict version-1 JSON, with no baggage, credentials, policy or sampling grant."""
        return _json({'v': 1, 'trace_id': self.trace_id, 'span_id': self.span_id})

    @classmethod
    def parse(cls, carrier: str | bytes):
        """Read at most 512 UTF-8 bytes; reject malformed, duplicate, unknown or zero identities."""
        if not isinstance(carrier, (str, bytes)) or len(carrier) > 512:
            raise ValueError('trace carrier exceeds its format or size limit')
        try:
            text = carrier.decode('utf-8') if isinstance(carrier, bytes) else carrier
            if len(text.encode('utf-8')) > 512:
                raise ValueError('trace carrier exceeds its byte limit')
            data = _read(text)
        except (UnicodeError, ValueError, RecursionError):
            raise ValueError('invalid trace carrier') from None
        if (not isinstance(data, dict) or set(data) != {'v', 'trace_id', 'span_id'}
                or type(data['v']) is not int or data['v'] != 1
                or any(not isinstance(data[key], str) or not re.fullmatch(f'[0-9a-f]{{{size}}}', data[key])
                       or int(data[key], 16) == 0 for key, size in (('trace_id', 32), ('span_id', 16)))):
            raise ValueError('invalid trace carrier identity or version')
        return cls(data['trace_id'], data['span_id'])


def current_trace() -> TraceContext | None:
    """Current execution context; threads/processes require explicit context copying or a saved carrier."""
    return _CURRENT.get()


class TraceJournal:
    """One durable trace namespace, with short-lived WAL connections usable across threads/processes.

    Span/event metadata is bounded. max_events limits custom events per span, with explicit truncation;
    terminal records are always retained. A tracing write failure propagates without authorizing replay.
    clock supplies finite epoch seconds for observation, not cross-host elapsed-time or ordering guarantees.
    """

    def __init__(self, path, *, scope: str, max_events=32, clock=time.time):
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.scope, self.clock = _text(scope), clock
        if type(max_events) is not int or max_events < 1:
            raise ValueError('trace event limit must be a positive integer')
        self.max_events = max_events
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported trace database version')
            for statement in (
                'CREATE TABLE IF NOT EXISTS trace_owner (scope TEXT PRIMARY KEY)',
                'CREATE TABLE IF NOT EXISTS trace_parents (key TEXT PRIMARY KEY, carrier TEXT)',
                '''CREATE TABLE IF NOT EXISTS trace_spans (
                    id TEXT PRIMARY KEY, trace TEXT NOT NULL, parent TEXT, name TEXT NOT NULL,
                    attributes TEXT NOT NULL, links TEXT NOT NULL, state TEXT NOT NULL,
                    revision INTEGER NOT NULL, started REAL NOT NULL, ended REAL, terminal TEXT,
                    event_count INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0)''',
                '''CREATE TABLE IF NOT EXISTS trace_events (
                    span TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL, at REAL NOT NULL,
                    attributes TEXT NOT NULL, PRIMARY KEY(span, revision))''',
            ):
                db.execute(statement)
            row = db.execute('SELECT scope FROM trace_owner').fetchone()
            if row is None:
                db.execute('INSERT INTO trace_owner VALUES (?)', (self.scope,))
            elif row[0] != self.scope:
                raise ValueError('trace journal belongs to another scope')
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

    def _now(self):
        now = self.clock()
        if not math.isfinite(now):
            raise ValueError('trace clock must return finite epoch seconds')
        return now

    def remember(self, key: str, parent=_INHERIT) -> TraceContext | None:
        """Freeze a namespaced parent before separate work admission; duplicates retain the first binding."""
        _text(key, 256)
        parent = current_trace() if parent is _INHERIT else parent
        carrier = parent.carrier() if parent is not None else None
        with self._connection(True) as db:
            db.execute('INSERT OR IGNORE INTO trace_parents VALUES (?, ?)', (key, carrier))
            stored = db.execute('SELECT carrier FROM trace_parents WHERE key = ?', (key,)).fetchone()[0]
        return TraceContext.parse(stored) if stored is not None else None

    def parent(self, key: str) -> TraceContext | None:
        """Read a saved parent, including an explicitly saved root; an unknown binding raises KeyError."""
        with self._connection() as db:
            row = db.execute('SELECT carrier FROM trace_parents WHERE key = ?', (key,)).fetchone()
            if row is None:
                raise KeyError(key)
            return TraceContext.parse(row[0]) if row[0] is not None else None

    def start(self, name: str, *, parent=_INHERIT, links=(), attributes=None):
        """Commit an active span; inherit the current parent by default, or use parent=None for a root."""
        _text(name, 96)
        encoded = _attributes(attributes)
        parent = current_trace() if parent is _INHERIT else parent
        links = tuple(links)
        if len(links) > 8:
            raise ValueError('a trace span supports at most eight links')
        carriers = [link.carrier() for link in dict.fromkeys(links)]
        context = TraceContext(parent.trace_id if parent is not None else uuid4().hex, uuid4().hex[:16])
        now = self._now()
        with self._connection(True) as db:
            db.execute('''INSERT INTO trace_spans
                (id, trace, parent, name, attributes, links, state, revision, started)
                VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?)''',
                (context.span_id, context.trace_id, parent.span_id if parent is not None else None,
                 name, encoded, _json(carriers), now))
            db.execute('INSERT INTO trace_events VALUES (?, 0, ?, ?, ?)',
                       (context.span_id, 'started', now, encoded))
        return Span(self, context)

    @contextmanager
    def span(self, name: str, **options):
        """Set a committed span as current; reset context on every exit and preserve a work failure."""
        span = self.start(name, **options)
        token = _CURRENT.set(span.context)
        try:
            try:
                yield span
            except BaseException as error:
                if not span.done:
                    state = 'cancelled' if isinstance(error, (Cancelled, KeyboardInterrupt)) else (
                        'paused' if isinstance(error, Paused) else 'error')
                    try:
                        span.finish(state, {'error_type': type(error).__name__[:128]})
                    except BaseException:
                        pass  # The work failure remains primary; an unfinished span stays visible.
                raise
            else:
                if not span.done:
                    span.finish('ok')
        finally:
            _CURRENT.reset(token)

    @staticmethod
    def _row(db, id):
        row = db.execute('SELECT * FROM trace_spans WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        if (row['state'] not in _STATES | {'active'} or type(row['revision']) is not int or row['revision'] < 0
                or type(row['event_count']) is not int or row['event_count'] < 0
                or row['truncated'] not in (0, 1) or not math.isfinite(row['started'])
                or (row['ended'] is not None and not math.isfinite(row['ended']))):
            raise ValueError('invalid stored trace span')
        TraceContext.parse(_json({'v': 1, 'trace_id': row['trace'], 'span_id': row['id']}))
        if row['parent'] is not None:
            TraceContext.parse(_json({'v': 1, 'trace_id': row['trace'], 'span_id': row['parent']}))
        return row

    def get(self, id) -> dict:
        """Passive fresh span snapshot; validate identities and bounded metadata from storage."""
        with self._connection() as db:
            item = dict(self._row(db, id))
            for key in ('attributes', 'terminal'):
                item[key] = _read(item[key]) if item[key] is not None else None
                _attributes(item[key])
            links = _read(item['links'])
            if not isinstance(links, list) or len(links) > 8:
                raise ValueError('invalid stored trace links')
            item['links'] = [json.loads(TraceContext.parse(link).carrier()) for link in links]
            item['truncated'] = bool(item['truncated'])
            return item

    def spans(self, trace_id=None) -> list[dict]:
        """Passive admission-ordered records; an optional trace identity filters one tree, not its links."""
        with self._connection() as db:
            rows = db.execute('SELECT id FROM trace_spans ORDER BY rowid' if trace_id is None else
                              'SELECT id FROM trace_spans WHERE trace = ? ORDER BY rowid',
                              () if trace_id is None else (trace_id,)).fetchall()
        return [self.get(row[0]) for row in rows]

    def events(self, id) -> list[dict]:
        """Passive bounded events, plus start and terminal records even after custom-event truncation."""
        with self._connection() as db:
            self._row(db, id)
            rows = db.execute('SELECT revision, kind, at, attributes FROM trace_events WHERE span = ? '
                              'ORDER BY revision', (id,)).fetchall()
        result = []
        for row in rows:
            attributes = _read(row['attributes'])
            _attributes(attributes)
            result.append({**dict(row), 'attributes': attributes})
        return result

    def recover(self, id, revision, *, actor, reason):
        """After stopping old work, mark a current active span interrupted; do not recover its operation."""
        _text(actor)
        _text(reason, 256)
        self._finish(id, revision, 'interrupted', {'actor': actor, 'reason': reason})
        return self.get(id)

    def _finish(self, id, revision, state, attributes):
        if state not in _STATES:
            raise ValueError('unknown terminal trace state')
        encoded, now = _attributes(attributes), self._now()
        with self._connection(True) as db:
            row = self._row(db, id)
            if row['state'] != 'active' or row['revision'] != revision:
                raise ValueError('stale or already finished trace span')
            db.execute('UPDATE trace_spans SET state = ?, ended = ?, terminal = ?, revision = revision + 1 '
                       'WHERE id = ?', (state, now, encoded, id))
            db.execute('INSERT INTO trace_events VALUES (?, ?, ?, ?, ?)',
                       (id, revision + 1, state, now, encoded))

    @staticmethod
    def _child_key(children, request, child=None):
        digest = sha256(request.encode()).hexdigest()
        return f'child:{children.journal_id}:{child or "admit"}:{digest}'

    def admit_child(self, children, request_id, name, task):
        """Persist the original caller before public child admission; an orphan binding starts no work."""
        return children.admit(request_id, name, task,
                              before_admit=lambda: self.remember(self._child_key(children, request_id)))

    def send_child(self, children, child, request_id, task):
        """Persist a follow-up's own caller before public admission, independently of earlier inputs."""
        return children.send(child, request_id, task,
                             before_admit=lambda: self.remember(self._child_key(children, request_id, child)))

    def activate_child(self, children, child, **options):
        """Restore the saved parent and trace one exact input activation; no scheduling or recovery grant."""
        member = children.get(child)
        expected = options.get('expected_input')
        if expected is None:
            expected = member['input']['id']
        items = [item for item in children.inputs(child) if item['id'] == expected]
        if not items:
            raise ValueError('unknown traced child input')
        item = items[0]
        key = self._child_key(children, item['request'], None if item['request'] == member['request'] else child)
        missing = False
        try:
            parent = self.parent(key)
        except KeyError:
            parent, missing = None, True
        with self.span('child.activation', parent=parent,
                       attributes={'child_id': child, 'input_id': expected, 'missing_parent': missing}) as span:
            record = children.activate(child, **dict(options, expected_input=expected))
            status = record['status']
            state = {'completed': 'ok', 'interrupted': 'cancelled', 'cancel_requested': 'cancelled',
                     'failed': 'error', 'active': 'blocked'}.get(status, status)
            span.finish(state, {'child_status': status, 'child_attempt': record.get('attempt')})
            return record

    def observer(self, label: str, *, admit=None, parent=_INHERIT):
        """Wrap the attempt protocol; bind call-time parent and nested series without modifying the client."""
        return TraceObserver(self, _text(label, 96), admit, parent)


@dataclass
class Span:
    """A revision-bound local handle; context is transferable, while this live write handle is not."""
    journal: TraceJournal
    context: TraceContext
    revision: int = 0
    done: bool = False

    def event(self, kind: str, attributes=None):
        """Append bounded metadata or flag truncation; always fence a recovered or finished span."""
        kind, encoded, now = _text(kind, 64), _attributes(attributes), self.journal._now()
        with self.journal._connection(True) as db:
            row = self.journal._row(db, self.context.span_id)
            if row['state'] != 'active' or row['revision'] != self.revision:
                raise ValueError('stale or already finished trace span')
            retained = row['event_count'] < self.journal.max_events
            if retained:
                db.execute('INSERT INTO trace_events VALUES (?, ?, ?, ?, ?)',
                           (self.context.span_id, self.revision + 1, kind, now, encoded))
            db.execute('UPDATE trace_spans SET revision = revision + 1, event_count = event_count + 1, '
                       'truncated = ? WHERE id = ?', (int(not retained or row['truncated']), self.context.span_id))
        self.revision += 1
        return retained

    def finish(self, state='ok', attributes=None):
        """Commit one terminal outcome; stale or repeated completion raises ValueError."""
        self.journal._finish(self.context.span_id, self.revision, state, attributes)
        self.revision += 1
        self.done = True


@dataclass(frozen=True)
class TraceObserver:
    journal: TraceJournal
    label: str
    admit: object = None
    parent: object = _INHERIT
    series: str | None = None
    counter: object = field(default_factory=lambda: count(1), repr=False, compare=False)

    def new_series(self):
        delegate = observer_series(self.admit)
        return replace(self, admit=delegate, parent=current_trace() if self.parent is _INHERIT else self.parent,
                       series=getattr(delegate, 'series', None) or uuid4().hex, counter=count(1))

    def __call__(self, body):
        if self.series is None:
            return self.new_series()(body)
        span = self.journal.start(self.label, parent=self.parent,
                                  attributes={'series': self.series, 'attempt': next(self.counter)})
        try:
            delegate = self.admit(body) if self.admit is not None else None
        except BaseException as error:
            try:
                span.finish('denied', {'error_type': type(error).__name__[:128]})
            except BaseException:
                pass
            raise
        receipt = TraceReceipt(span, delegate)
        try:
            span.event('admitted', {'request_id': receipt.id})
        except BaseException as error:
            for callback in (lambda: receipt.record(None, complete=False),
                             lambda: receipt.outcome('error', error_type=type(error).__name__[:128])):
                try:
                    callback()
                except BaseException:
                    pass
            raise
        return receipt


@dataclass
class TraceReceipt:
    """An attempt span with independent nested accounting and outcome notifications."""
    span: Span
    delegate: object = None

    @property
    def id(self):
        """Preserve the nested request/accounting receipt identity for existing durable consumers."""
        return getattr(self.delegate, 'id', None)

    def _notify(self, method, *args, local=None, **kwargs):
        first = None
        callback = getattr(self.delegate, method, None)
        for call in (lambda: callback(*args, **kwargs) if callback is not None else None, local):
            if call is not None:
                try:
                    call()
                except BaseException as error:
                    if first is None:
                        first = error
        if first is not None:
            raise first

    def observe(self, usage):
        self._notify('observe', usage)

    def record(self, usage, *, complete=True):
        self._notify('record', usage, complete=complete,
                     local=lambda: self.span.event('observation', {'complete': complete}))

    def finish(self, *, complete=True):
        self._notify('finish', complete=complete,
                     local=lambda: self.span.event('observation', {'complete': complete}))

    def outcome(self, kind, *, error_type=None, http_status=None, error_status=None):
        state = 'response' if kind in ('response', 'stream_complete') else (
            'uncertain' if kind == 'stream_incomplete' else (
                'cancelled' if error_type in ('Cancelled', 'KeyboardInterrupt', 'GeneratorExit') else 'error'))
        self._notify('outcome', kind, error_type=error_type, http_status=http_status, error_status=error_status,
                     local=lambda: self.span.finish(state, {'outcome': kind, 'error_type': error_type,
                                                           'http_status': http_status, 'error_status': error_status}))


class TraceHook(Hook):
    """Record the current host span in Run.audit; no model context, headers or new spans are created."""

    def before_request(self, request):
        context = current_trace()
        if context is not None and not request.recovery:
            request.run.audit.append({'kind': 'trace_context', 'trace_id': context.trace_id, 'span_id': context.span_id})
        return request
