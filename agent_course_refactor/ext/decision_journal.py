"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Durable native decision admission, immutable response capture and explicit bounded recovery.

Jobs retain their original taxonomy and native request; each physical attempt has its own response and
observer links. Raw capture precedes accounting, parsing and post-I/O cancellation. Reads never dispatch.
One coordinating host must stop an old invocation before recovery. Late responses remain evidence for
their original attempt and cannot publish a newer result or reopen cancellation. No method executes tools.
"""

from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import threading
from uuid import uuid4

from agent.errors import Cancelled
from agent.model.attempts import observer_series
from agent.model.decisions import DecisionClient, Question, decision_request, parse_decision


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False)


def _read(text):
    def unique(pairs):
        result = {}
        for name, value in pairs:
            if name in result:
                raise ValueError('duplicate stored decision declaration key')
            result[name] = value
        return result
    def invalid(value):
        raise ValueError(f'non-finite stored decision declaration: {value}')
    value = json.loads(text, object_pairs_hook=unique, parse_constant=invalid)
    _json(value)
    return value


def _digest(text):
    return sha256(text.encode('utf-8')).hexdigest()


def _intent_digest(job):
    keys = ('id', 'request', 'definition', 'version', 'declaration', 'input', 'body',
            'replay_safe', 'attempt_limit', 'result_limit')
    return _digest(_json([job[key] for key in keys]))


@dataclass(frozen=True)
class DecisionDefinition:
    """Host-installed native client and question taxonomy; change version when the task's meaning changes.

    replay_safe covers the whole decision invocation, not request cost or downstream actions. The journal
    intersects original/current consent and bounds attempts. Client credentials and observers are not stored.
    """
    name: str
    client: DecisionClient
    questions: tuple[Question, ...]
    version: int = 1
    replay_safe: bool = False


def _declaration(definition):
    questions = [{'name': q.name, 'kind': q.kind, 'instructions': q.instructions,
                  'choices': q.choices, 'levels': list(q.levels)} for q in definition.questions]
    decision_request(definition.client.provider, definition.client.model, '', definition.questions)
    return {'provider': definition.client.provider, 'model': definition.client.model,
            'route_digest': _digest(definition.client.endpoint), 'questions': questions}


def _questions(declaration):
    return [Question(q['name'], q['kind'], q['instructions'], choices=q['choices'], levels=tuple(q['levels']))
            for q in declaration['questions']]


class _Cancellation:
    def __init__(self, local, external):
        self.local, self.external = local, external

    def is_set(self):
        return self.local.is_set() or (self.external is not None and self.external.is_set())


class DecisionJournal:
    """One scope's native decision jobs; reinstall definitions on every reopen and protect the database.

    max_attempts is also frozen per job; lowering the current limit applies immediately. Body/result limits
    bound stored data. A raw response can be known while validation, accounting or cancellation remain
    unresolved. SQLite writes use independent short-lived connections; recovery belongs to one host.
    """

    def __init__(self, path, definitions, *, scope: str, max_attempts=3,
                 max_body_bytes=2_000_000, max_result_bytes=1_000_000, max_usage_bytes=16_000):
        self._text(scope)
        if any(type(n) is not int or n < 1 for n in
               (max_attempts, max_body_bytes, max_result_bytes, max_usage_bytes)):
            raise ValueError('decision attempt and storage limits must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.scope, self.max_attempts = scope, max_attempts
        self.max_body_bytes, self.max_result_bytes, self.max_usage_bytes = (
            max_body_bytes, max_result_bytes, max_usage_bytes)
        self.definitions = {}
        self._lock, self._active = threading.RLock(), {}
        for definition in definitions:
            self._text(definition.name)
            if (definition.name in self.definitions or type(definition.version) is not int
                    or definition.version < 1 or type(definition.replay_safe) is not bool):
                raise ValueError('decision definitions need distinct names, positive versions and replay policy')
            _json(_declaration(definition))
            self.definitions[definition.name] = definition
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported decision journal version')
            db.execute('CREATE TABLE IF NOT EXISTS decision_owner (scope TEXT NOT NULL, id TEXT NOT NULL)')
            db.execute('''CREATE TABLE IF NOT EXISTS decision_jobs (
                id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, definition TEXT NOT NULL, version INTEGER NOT NULL,
                declaration TEXT NOT NULL, input TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
                intent_digest TEXT NOT NULL,
                replay_safe INTEGER NOT NULL, attempt_limit INTEGER NOT NULL, result_limit INTEGER NOT NULL,
                state TEXT NOT NULL, revision INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                result_attempt TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
                approved_retry INTEGER NOT NULL DEFAULT 0)''')
            db.execute('''CREATE TABLE IF NOT EXISTS decision_attempts (
                id TEXT PRIMARY KEY, job TEXT NOT NULL, number INTEGER NOT NULL, claim_revision INTEGER NOT NULL,
                state TEXT NOT NULL, raw TEXT, raw_digest TEXT, raw_bytes INTEGER,
                admission_id TEXT, series_id TEXT, usage TEXT, usage_state TEXT NOT NULL DEFAULT 'unobserved',
                observation_complete INTEGER, outcome TEXT, error_type TEXT, http_status INTEGER, error_status INTEGER,
                validation TEXT NOT NULL DEFAULT 'pending', UNIQUE(job, number))''')
            db.execute('''CREATE TABLE IF NOT EXISTS decision_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, attempt TEXT, revision INTEGER NOT NULL,
                action TEXT NOT NULL, actor TEXT, reason TEXT)''')
            row = db.execute('SELECT scope, id FROM decision_owner').fetchone()
            if row is None:
                self.journal_id = uuid4().hex
                db.execute('INSERT INTO decision_owner VALUES (?, ?)', (scope, self.journal_id))
            elif row['scope'] != scope:
                raise ValueError('decision journal belongs to another scope')
            else:
                self.journal_id = row['id']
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
            raise ValueError('decision scope, request, definition and host provenance need nonempty text')

    @staticmethod
    def _job(db, id):
        row = db.execute('SELECT * FROM decision_jobs WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        if (row['state'] not in ('queued', 'active', 'completed', 'failed', 'uncertain', 'cancelled')
                or any(type(row[k]) is not int or row[k] < 0 for k in ('revision', 'attempts'))
                or any(type(row[k]) is not int or row[k] < 1 for k in ('attempt_limit', 'result_limit', 'version'))
                or any(row[k] not in (0, 1) for k in ('cancelled', 'approved_retry', 'replay_safe'))):
            raise ValueError('invalid stored decision job')
        if _digest(row['body']) != row['digest'] or _intent_digest(row) != row['intent_digest']:
            raise ValueError('stored decision admission does not match its digest')
        return dict(row)

    @staticmethod
    def _attempt(db, id):
        row = db.execute('SELECT * FROM decision_attempts WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        if (row['state'] not in ('started', 'admitting', 'admitted', 'received', 'failed',
                                 'not_dispatched', 'response_without_capture', 'oversize')
                or row['validation'] not in ('pending', 'valid', 'invalid')
                or row['usage_state'] not in ('unobserved', 'absent', 'stored', 'invalid', 'oversize')
                or row['number'] < 1 or row['claim_revision'] < 1):
            raise ValueError('invalid stored decision attempt')
        return dict(row)

    @staticmethod
    def _event(db, job, action, attempt=None, actor=None, reason=None):
        db.execute('INSERT INTO decision_events(job, attempt, revision, action, actor, reason) '
                   'VALUES (?, ?, ?, ?, ?, ?)', (job['id'], attempt, job['revision'], action, actor, reason))

    def _compatible(self, job):
        definition = self.definitions.get(job['definition'])
        try:
            return (definition is not None and definition.version == job['version']
                    and _json(_declaration(definition)) == job['declaration'])
        except (ValueError, TypeError):
            return False

    def _require(self, job):
        if not self._compatible(job):
            raise ValueError('install the matching decision definition before running this job')
        definition = self.definitions[job['definition']]
        encoded = _json(decision_request(definition.client.provider, definition.client.model,
                                         job['input'], _questions(_read(job['declaration']))))
        if encoded != job['body']:
            raise ValueError('current native encoding differs from the admitted request')
        return definition

    def submit(self, request_id, definition, state: str):
        """Admit immutable text and taxonomy once; repeated identical work returns the original job, without I/O."""
        self._text(request_id, definition)
        if not isinstance(state, str):
            raise ValueError('the decision journal accepts text state')
        with self._connection(True) as db:
            row = db.execute('SELECT * FROM decision_jobs WHERE request = ?', (request_id,)).fetchone()
            if row is not None:
                if (row['definition'], row['input']) != (definition, state):
                    raise ValueError('request id already names different decision work')
                if definition in self.definitions and not self._compatible(row):
                    raise ValueError('request id already names a different decision declaration')
                id = row['id']
            else:
                spec = self.definitions[definition]
                declaration = _json(_declaration(spec))
                body = _json(decision_request(spec.client.provider, spec.client.model, state,
                                               _questions(_read(declaration))))
                if len(body.encode()) > self.max_body_bytes:
                    raise ValueError('decision request exceeds its storage limit')
                id = uuid4().hex
                immutable = {'id': id, 'request': request_id, 'definition': definition, 'version': spec.version,
                             'declaration': declaration, 'input': state, 'body': body,
                             'replay_safe': int(spec.replay_safe),
                             'attempt_limit': self.max_attempts, 'result_limit': self.max_result_bytes}
                db.execute('''INSERT INTO decision_jobs(id, request, definition, version, declaration, input,
                    body, digest, intent_digest, replay_safe, attempt_limit, result_limit, state, revision)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0)''',
                    (id, request_id, definition, spec.version, declaration, state, body, _digest(body),
                     _intent_digest(immutable), int(spec.replay_safe), self.max_attempts, self.max_result_bytes))
                self._event(db, self._job(db, id), 'admitted')
        return self.get(id)

    def get(self, id):
        """Read frozen request metadata and availability; neither validate a response nor start work."""
        with self._connection() as db:
            job = self._job(db, id)
            _questions(_read(job['declaration']))
            return {**job, 'declaration': _read(job['declaration']), 'body': _read(job['body']),
                    'available': self._compatible(job), 'result_available': job['result_attempt'] is not None}

    def jobs(self):
        """Every admitted job in order, including unavailable and cancelled work; do not resume it."""
        with self._connection() as db:
            ids = [row[0] for row in db.execute('SELECT id FROM decision_jobs ORDER BY rowid')]
        return [self.get(id) for id in ids]

    def attempts(self, id):
        """Read immutable raw responses and independent accounting/transport facts in attempt order."""
        with self._connection() as db:
            self._job(db, id)
            rows = [self._attempt(db, row[0]) for row in
                    db.execute('SELECT id FROM decision_attempts WHERE job = ? ORDER BY number', (id,))]
        for row in rows:
            if row['raw'] is not None and _digest(row['raw']) != row['raw_digest']:
                raise ValueError('stored decision response does not match its digest')
            row['usage'] = _read(row['usage']) if row['usage'] is not None else None
        return rows

    def events(self, id):
        """Admission, response capture and host decisions, including late-attempt evidence."""
        with self._connection() as db:
            self._job(db, id)
            return [dict(row) for row in db.execute('SELECT * FROM decision_events WHERE job = ? ORDER BY id', (id,))]

    def evidence(self, id, attempt):
        """Passively parse an attempt under its original stored taxonomy, including cancelled historical work.

        This never marks it runnable, resolves accounting or grants action authority. Invalid or absent raw
        responses raise ValueError/ExtractionError. Every call returns a fresh Decision with typed label keys.
        """
        job = self.get(id)
        row = next((row for row in self.attempts(id) if row['id'] == attempt), None)
        if row is None or row['raw'] is None:
            raise ValueError('this attempt has no complete saved response')
        return parse_decision(row['raw'], job['declaration']['provider'], _questions(job['declaration']))

    def result(self, id):
        """Passively read the published decision artifact; cancellation does not erase historical evidence."""
        job = self.get(id)
        if job['result_attempt'] is None:
            raise ValueError('this job has no published decision result')
        return self.evidence(id, job['result_attempt'])

    @staticmethod
    def _owned(db, job, attempt):
        current = DecisionJournal._job(db, job['id'])
        if current['cancelled']:
            raise Cancelled('decision admission is cancelled')
        if (current['state'], current['revision'], current['attempts']) != (
                'active', attempt['claim_revision'], attempt['number']):
            raise ValueError('stale decision attempt no longer owns result publication')
        return current

    def _capture(self, job, attempt, raw):
        size, digest = len(raw.encode()), _digest(raw)
        oversize = size > min(job['result_limit'], self.max_result_bytes)
        with self._connection(True) as db:
            row = self._attempt(db, attempt['id'])
            if row['raw_digest'] is not None:
                if (row['raw_digest'], row['raw_bytes']) != (digest, size):
                    raise ValueError('an attempt cannot replace its captured decision response')
                if oversize:
                    raise ValueError('decision response exceeds its admitted capture limit')
                return
            db.execute('UPDATE decision_attempts SET raw = ?, raw_digest = ?, raw_bytes = ?, state = ? WHERE id = ?',
                       (None if oversize else raw, digest, size, 'oversize' if oversize else 'received', attempt['id']))
            action = 'response_oversize' if oversize else 'response_saved'
            self._event(db, self._job(db, job['id']), action, attempt['id'])
        if oversize:
            raise ValueError('decision response exceeds its admitted capture limit')

    def _observe(self, attempt, **fields):
        with self._connection(True) as db:
            row = self._attempt(db, attempt['id'])
            if 'outcome' in fields and row['raw'] is None and row['state'] != 'oversize':
                fields['state'] = 'failed' if fields['outcome'] == 'error' else 'response_without_capture'
            assignments = ', '.join(f'{key} = ?' for key in fields)
            db.execute('UPDATE decision_attempts SET ' + assignments + ' WHERE id = ?',
                       (*fields.values(), attempt['id']))
            self._event(db, self._job(db, row['job']), 'attempt_observed', row['id'])

    def _admit(self, job, attempt, body, delegate):
        if _json(body) != job['body']:
            raise ValueError('native request changed after durable admission')
        with self._connection(True) as db:
            self._owned(db, job, attempt)
        self._observe(attempt, state='admitting', series_id=getattr(delegate, 'series', None))
        try:
            receipt = delegate(body) if delegate is not None else None
        except BaseException as failure:
            try:
                self._observe(attempt, state='not_dispatched', error_type=type(failure).__name__)
            except BaseException:
                pass
            raise
        wrapper = _Receipt(self, attempt, receipt)
        try:
            self._observe(attempt, state='admitted', admission_id=getattr(receipt, 'id', None))
            with self._connection() as db:
                self._owned(db, job, attempt)
        except BaseException as failure:
            for callback in (lambda: wrapper.record(None, complete=False),
                             lambda: wrapper.outcome('error', error_type=type(failure).__name__),
                             lambda: self._observe(attempt, state='not_dispatched')):
                try:
                    callback()
                except BaseException:
                    pass
            raise
        return wrapper

    def _finish(self, job, attempt, state, *, validation=None, error_type=None, cancel=None):
        with self._connection(True) as db:
            current = self._job(db, job['id'])
            owned = (not current['cancelled'] and
                     (current['state'], current['revision'], current['attempts']) ==
                     ('active', attempt['claim_revision'], attempt['number']))
            if not owned:
                if state == 'completed':
                    self._owned(db, job, attempt)
                if error_type is not None:
                    self._observe_in(db, attempt, validation, error_type)
                self._event(db, current, 'late_attempt_failed', attempt['id'])
                return
            captured = self._attempt(db, attempt['id'])
            if state == 'completed' and (captured['raw'] is None or _digest(captured['raw']) != captured['raw_digest']):
                raise ValueError('a completed decision needs its unchanged captured response')
            if state == 'completed' and cancel is not None and cancel.is_set():
                state = 'cancelled'
            db.execute('UPDATE decision_jobs SET state = ?, revision = revision + 1, result_attempt = ?, '
                       'cancelled = ? WHERE id = ?',
                       (state, attempt['id'] if state == 'completed' else None, int(state == 'cancelled'), job['id']))
            if validation is not None or error_type is not None:
                self._observe_in(db, attempt, validation, error_type)
            self._event(db, self._job(db, job['id']), state, attempt['id'])
        return state

    @staticmethod
    def _observe_in(db, attempt, validation, error_type):
        db.execute('UPDATE decision_attempts SET validation = COALESCE(?, validation), '
                   'error_type = COALESCE(?, error_type) WHERE id = ?', (validation, error_type, attempt['id']))

    def _claim(self, id):
        """Claim one queued compatible job, or return its completed state without starting another attempt."""
        with self._connection(True) as db:
            job = self._job(db, id)
            definition = self._require(job)
            if job['cancelled']:
                raise Cancelled('decision admission is cancelled')
            if job['state'] == 'completed':
                attempt = None
            else:
                if job['state'] != 'queued':
                    raise ValueError('decision job is not queued; recover or reconcile it explicitly')
                if job['attempts'] >= min(job['attempt_limit'], self.max_attempts):
                    raise ValueError('decision job reached its attempt limit')
                if job['attempts'] and not job['approved_retry'] and not (
                        job['replay_safe'] and definition.replay_safe):
                    raise ValueError('original and current decision replay consent is required')
                db.execute("UPDATE decision_jobs SET state = 'active', revision = revision + 1, "
                           'attempts = attempts + 1, approved_retry = 0 WHERE id = ?', (id,))
                job = self._job(db, id)
                attempt_id = uuid4().hex
                db.execute('INSERT INTO decision_attempts(id, job, number, claim_revision, state) '
                           "VALUES (?, ?, ?, ?, 'started')",
                           (attempt_id, id, job['attempts'], job['revision']))
                attempt = self._attempt(db, attempt_id)
                self._event(db, job, 'started', attempt_id)
        return job, definition, attempt

    def _return_current(self, id, attempt, result, cancel, *, close_on_cancel=False):
        with self._connection() as db:
            current = self._job(db, id)
            if current['cancelled']:
                raise Cancelled('decision admission is cancelled')
            if current['state'] != 'completed' or current['result_attempt'] != attempt:
                raise ValueError('decision result changed before activation returned')
        if cancel.is_set():
            if close_on_cancel:
                self.cancel(id, actor='invocation', reason='cancelled before returning the new decision')
            raise Cancelled('cancelled before returning the durable decision')
        return result

    def run(self, id, *, cancel=None):
        """Return a compatible saved result or run one queued native attempt; never silently retry blocked work.

        Completed response capture survives parsing/observer failures and cancellation. Storage errors propagate
        with ownership held for inspection. Ctrl+C fences the invocation; process death needs explicit recovery.
        """
        with self._lock:
            if id in self._active:
                raise ValueError('decision job is already running in this host')
            local = threading.Event()
            self._active[id] = local
        combined = _Cancellation(local, cancel)
        try:
            if combined.is_set():
                raise Cancelled('cancelled before durable decision activation')
            job, definition, attempt = self._claim(id)
            if attempt is None:
                result = self.result(id)
                return self._return_current(id, job['result_attempt'], result, combined)
            try:
                delegate = observer_series(definition.client.on_attempt)
                result = definition.client.decide(job['input'], _questions(_read(job['declaration'])), cancel=combined,
                    on_attempt=lambda body: self._admit(job, attempt, body, delegate),
                    on_response=lambda raw: self._capture(job, attempt, raw))
            except sqlite3.Error:
                raise
            except (Exception, KeyboardInterrupt) as failure:
                state = 'cancelled' if isinstance(failure, (Cancelled, KeyboardInterrupt)) else 'failed'
                try:
                    self._finish(job, attempt, state, error_type=type(failure).__name__)
                except BaseException:
                    pass  # Keep the first failure; failed persistence leaves ownership visible for recovery.
                raise
            state = self._finish(job, attempt, 'completed', validation='valid', cancel=combined)
            if state != 'completed':
                raise Cancelled('cancelled before durable decision publication')
            return self._return_current(id, attempt['id'], result, combined, close_on_cancel=True)
        finally:
            with self._lock:
                self._active.pop(id, None)

    def recover(self, id, revision, *, actor, reason):
        """After stopping the owner, validate a saved response or allow only bounded original/current safe replay.

        No request is sent and no accounting receipt is resolved. Cancellation stays closed; saved responses
        remain readable as evidence. Missing/incompatible definitions veto replay, not historical reads.
        """
        self._text(actor, reason)
        with self._lock:
            if id in self._active:
                raise ValueError('stop and join the old decision invocation before recovery')
            with self._connection(True) as db:
                job = self._job(db, id)
                if job['revision'] != revision or job['state'] not in ('active', 'failed', 'uncertain', 'cancelled'):
                    raise ValueError('recovery requires the current unfinished decision revision')
                attempt = db.execute('SELECT id FROM decision_attempts WHERE job = ? ORDER BY number DESC LIMIT 1',
                                     (id,)).fetchone()
                attempt = self._attempt(db, attempt[0]) if attempt else None
                state, result_attempt = 'uncertain', None
                if attempt and attempt['raw'] is not None:
                    if _digest(attempt['raw']) != attempt['raw_digest']:
                        raise ValueError('stored decision response does not match its digest')
                    declaration = _read(job['declaration'])
                    try:
                        parse_decision(attempt['raw'], declaration['provider'], _questions(declaration))
                    except Exception as failure:
                        self._observe_in(db, attempt, 'invalid', type(failure).__name__)
                        state = 'failed'
                    else:
                        self._observe_in(db, attempt, 'valid', None)
                        state, result_attempt = 'completed', attempt['id']
                elif attempt and job['state'] == 'active' and self._compatible(job):
                    definition = self.definitions[job['definition']]
                    if (job['replay_safe'] and definition.replay_safe
                            and job['attempts'] < min(job['attempt_limit'], self.max_attempts)):
                        state = 'queued'
                if job['cancelled']:
                    state = 'cancelled'
                db.execute('UPDATE decision_jobs SET state = ?, revision = revision + 1, result_attempt = ? '
                           'WHERE id = ?', (state, result_attempt, id))
                self._event(db, self._job(db, id), 'host_recovered_' + state,
                            attempt['id'] if attempt else None, actor, reason)
        return self.get(id)

    def retry(self, id, revision, *, actor, reason):
        """Authorize one reconciled retry without changing the immutable request or resetting its attempt limit."""
        self._text(actor, reason)
        with self._lock:
            if id in self._active:
                raise ValueError('stop and join the old decision invocation before retry')
            with self._connection(True) as db:
                job = self._job(db, id)
                self._require(job)
                if (job['revision'] != revision or job['cancelled'] or job['state'] not in ('failed', 'uncertain')
                        or job['attempts'] >= min(job['attempt_limit'], self.max_attempts)):
                    raise ValueError('retry needs a current reconciled decision below its attempt limit')
                db.execute("UPDATE decision_jobs SET state = 'queued', revision = revision + 1, "
                           'approved_retry = 1 WHERE id = ?', (id,))
                self._event(db, self._job(db, id), 'host_retry', actor=actor, reason=reason)
        return self.get(id)

    def cancel(self, id, *, actor, reason):
        """Close admission and fence publication; local socket cancellation remains cooperative, with no replay."""
        self._text(actor, reason)
        with self._lock:
            with self._connection(True) as db:
                job = self._job(db, id)
                if not job['cancelled']:
                    db.execute("UPDATE decision_jobs SET state = 'cancelled', cancelled = 1, "
                               'revision = revision + 1 WHERE id = ?', (id,))
                    self._event(db, self._job(db, id), 'cancel_requested', actor=actor, reason=reason)
            if id in self._active:
                self._active[id].set()
        return self.get(id)


class _Receipt:
    def __init__(self, journal, attempt, delegate):
        self.journal, self.attempt, self.delegate = journal, attempt, delegate

    def _notify(self, local, method, *args, **kwargs):
        first = None
        for callback in (local, getattr(self.delegate, method, None)):
            if callback is not None:
                try:
                    callback(*args, **kwargs)
                except BaseException as failure:
                    if first is None:
                        first = failure
        if first is not None:
            raise first

    def record(self, usage, *, complete=True):
        def local(usage, *, complete):
            state, encoded = 'absent', None
            if usage is not None:
                try:
                    encoded = _json(usage)
                    state = 'stored'
                except (TypeError, ValueError, RecursionError):
                    state = 'invalid'
                if encoded is not None and len(encoded.encode()) > self.journal.max_usage_bytes:
                    encoded, state = None, 'oversize'
            self.journal._observe(self.attempt, usage=encoded, usage_state=state,
                                  observation_complete=int(complete))
        self._notify(local, 'record', usage, complete=complete)

    def outcome(self, kind, *, error_type=None, http_status=None, error_status=None):
        def local(kind, **fields):
            self.journal._observe(self.attempt, outcome=kind, **fields)
        self._notify(local, 'outcome', kind, error_type=error_type,
                     http_status=http_status, error_status=error_status)
