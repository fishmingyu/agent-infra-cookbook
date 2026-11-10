"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Associate durable child inputs and runtime origins with recoverable model calls.

The child journal owns inputs, conversations, tool checkpoints and activation outcomes. This journal owns
logical model steps and their physical response receipts. An exact Session and activation bind every proxy;
the runtime supplies generation versus summary origins, using complete history rather than prompt text.
Known output is reused without another dispatch. Stop the old owner before recovery; missing output remains
held unless original/current model retry consent, or an explicit bounded host retry, permits another attempt.
Accounting, tool effects, credentials and execution stacks remain independently owned.
"""

from contextlib import contextmanager
from dataclasses import dataclass, replace
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from threading import Event, Lock
from uuid import uuid4

from agent.errors import AgentError, APIStatusError, Cancelled, ConfigError
from agent.ext.model_control import ModelControls, ModelControlOwner
from agent.ext.responses import ResponseJournal
from agent.model.client import ModelOrigin, chat_body, client_limits


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True)


def _read(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate model-step key')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError(f'non-finite model-step value: {value}')
    result = json.loads(text, object_pairs_hook=unique, parse_constant=invalid)
    _json(result)
    return result


def _digest(text):
    return sha256(text.encode()).hexdigest()


class ModelRecoveryRequired(AgentError):
    """A model step lacks permission or evidence to continue; inspect the journal before retrying."""


class ModelJournal:
    """Persistent logical model steps joined to an owned ResponseJournal through explicit receipt identities.

    Use one coordinating host and stop/join old invocations before recovery. Paths and scope are frozen.
    max_attempts bounds physical admissions per logical step across restarts and intersects the original cap.
    Opening and reading never repair, replay, recover, run a model, or settle another journal's reservation.
    runtime_control opts new inputs into foreground context checkpoints before their first activation.
    """

    def __init__(self, path, responses: ResponseJournal, *, scope: str, max_attempts=3, max_body_bytes=2_000_000,
                 runtime_control=False, max_control_bytes=8_000_000):
        self._text(scope)
        if any(type(n) is not int or n < 1 for n in (max_attempts, max_body_bytes)):
            raise ValueError('model-step attempt and storage limits must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.responses, self.scope = responses, scope
        self.max_attempts, self.max_body_bytes = max_attempts, max_body_bytes
        with self._connection(True) as db:
            version = db.execute('PRAGMA user_version').fetchone()[0]
            if version not in (0, 1, 2):
                raise ValueError('unsupported model-step journal version')
            db.execute('''CREATE TABLE IF NOT EXISTS model_owner (
                scope TEXT NOT NULL, response_path TEXT NOT NULL, response_scope TEXT NOT NULL)''')
            owner = db.execute('SELECT * FROM model_owner').fetchone()
            expected = (scope, str(responses.path), responses.scope)
            if owner is None:
                db.execute('INSERT INTO model_owner VALUES (?, ?, ?)', expected)
            elif tuple(owner) != expected:
                raise ValueError('model steps belong to another scope or response store')
            db.execute('''CREATE TABLE IF NOT EXISTS model_identity (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL)''')
            db.execute('INSERT OR IGNORE INTO model_identity VALUES (1,?)', (uuid4().hex,))
            self.journal_id = db.execute('SELECT id FROM model_identity WHERE singleton=1').fetchone()[0]
            if (not isinstance(self.journal_id, str) or len(self.journal_id) != 32
                    or any(c not in '0123456789abcdef' for c in self.journal_id)):
                raise ValueError('invalid model journal identity')
            db.execute('''CREATE TABLE IF NOT EXISTS model_steps (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, purpose TEXT NOT NULL, point TEXT NOT NULL,
                history TEXT NOT NULL, ordinal INTEGER NOT NULL, request TEXT NOT NULL, request_digest TEXT NOT NULL,
                target TEXT NOT NULL, policy_version TEXT NOT NULL, replay_safe INTEGER NOT NULL,
                attempt_limit INTEGER NOT NULL, attempt_start INTEGER NOT NULL,
                state TEXT NOT NULL, revision INTEGER NOT NULL,
                child_revision INTEGER NOT NULL, response_id TEXT, retry_kind TEXT, error_type TEXT,
                UNIQUE(owner,purpose,point,ordinal))''')
            db.execute('''CREATE TABLE IF NOT EXISTS model_attempts (
                id TEXT PRIMARY KEY, step TEXT NOT NULL, ordinal INTEGER NOT NULL, state TEXT NOT NULL,
                response_id TEXT, error_type TEXT, UNIQUE(step,ordinal))''')
            db.execute('''CREATE TABLE IF NOT EXISTS model_events (
                step TEXT NOT NULL, revision INTEGER NOT NULL, event TEXT NOT NULL, actor TEXT, reason TEXT,
                PRIMARY KEY(step,revision))''')
            db.execute(f'PRAGMA user_version = {max(1, version)}')
        self.control_store = ModelControls(self.path, scope=scope, enabled=runtime_control, max_bytes=max_control_bytes)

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
            raise ValueError('model-step scope, labels and recovery provenance must be nonempty text')

    @staticmethod
    def _owner(children, child, item):
        return _json([children.journal_id, child, item['id']])

    def activate_child(self, children, child, *, target: str, policy_version: str,
                       replay_safe_models=False, **options):
        """Activate one exact child input with automatic model association and the current configured client.

        The child journal still owns version/retry consent, tools, approvals, session and outcome publication.
        Current observers are wrapped through the client's public with_observer factory, never replaced.
        replay_safe_models authorizes automatic repetition of an interrupted model call, not free usage.
        """
        self._text(target, policy_version)
        if type(replay_safe_models) is not bool:
            raise ValueError('model replay consent must be a boolean')
        if 'client_scope' in options:
            raise ValueError('the model journal owns the activation client scope')
        member = children.get(child)
        item = member['input']
        if item is None or item['status'] != 'queued':
            return children.activate(child, **options)
        expected = options.pop('expected_input', item['id'])
        if expected != item['id']:
            return children.activate(child, expected_input=expected, **options)
        self.control_store.admit_input(self._owner(children, child, item), item)
        running = Event()
        running.set()
        @contextmanager
        def factory(session, client):
            current = children.get(child)['input']
            if current is None or current['id'] != item['id'] or current['status'] != 'active':
                raise ValueError('the model binding needs the exact active child input')
            binding = _Binding(self, children, child, current, session, client, target, policy_version,
                               replay_safe_models, running)
            try:
                yield _ModelClient(binding)
            finally:
                running.clear()
        try:
            return children.activate(child, expected_input=item['id'], client_scope=factory, **options)
        finally:
            running.clear()

    def _row(self, db, id):
        row = db.execute('SELECT * FROM model_steps WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        row = dict(row)
        if (row['state'] not in ('active', 'known', 'held', 'retry')
                or row['replay_safe'] not in (0, 1)
                or any(type(row[k]) is not int or row[k] < 0 for k in ('revision', 'child_revision'))
                or any(type(row[k]) is not int or row[k] < 1 for k in ('ordinal', 'attempt_limit', 'attempt_start'))
                or row['retry_kind'] not in (None, 'not_started', 'safe', 'approved')
                or _digest(row['history']) != row['point'] or _digest(row['request']) != row['request_digest']):
            raise ValueError('invalid stored model step')
        row['history'], row['request'] = _read(row['history']), _read(row['request'])
        if not isinstance(row['history'], list) or not isinstance(row['request'], dict):
            raise ValueError('model step needs a history array and request object')
        if row['state'] == 'known' and row['response_id'] is None:
            raise ValueError('known model step has no response receipt')
        return row

    def get(self, id) -> dict:
        """Verify logical identity and return recorded physical bindings; do not repair response links."""
        with self._connection() as db:
            row = self._row(db, id)
            row['attempts'] = [dict(item) for item in db.execute(
                'SELECT * FROM model_attempts WHERE step = ? ORDER BY ordinal', (id,))]
        return row

    def steps(self, children, child, *, input_id=None) -> list[dict]:
        """Read this child's model steps in admission order, optionally selecting one accepted input."""
        children.get(child)
        with self._connection() as db:
            ids = []
            for id, owner in db.execute('SELECT id,owner FROM model_steps ORDER BY rowid'):
                identity = _read(owner)
                if identity[:2] == [children.journal_id, child] and (input_id is None or identity[2] == input_id):
                    ids.append(id)
        return [self.get(id) for id in ids]

    def known_response(self, id) -> dict | None:
        """Passively read a known step's checked physical binding; unknown work returns None.

        Validate its latest logical attempt, complete response, frozen body and declared route/policy.
        No client, recovery, replay, tool authority or accounting action is performed by this inspection.
        """
        step = self.get(id)
        if step['state'] != 'known':
            return None
        _, response = self._last(step)
        if (response is None or response['id'] != step['response_id'] or not response['complete']
                or response['state'] not in ('closed', 'recovered')):
            raise ValueError('known model output does not match its complete physical binding')
        return response

    def events(self, id) -> list[dict]:
        """Committed logical transitions and explicit host recovery provenance."""
        with self._connection() as db:
            self._row(db, id)
            return [dict(row) for row in db.execute(
                'SELECT * FROM model_events WHERE step = ? ORDER BY revision', (id,))]

    def controls(self, children, child, *, input_id=None) -> list[dict]:
        """Read versioned control snapshots for accepted inputs; do not restore, repair, dispatch or settle usage."""
        children.get(child)
        with self._connection() as db:
            owners = []
            for (owner,) in db.execute('SELECT owner FROM model_control_inputs ORDER BY rowid'):
                identity = _read(owner)
                if identity[:2] == [children.journal_id, child] and (input_id is None or identity[2] == input_id):
                    owners.append(owner)
        return [record for owner in owners for record in self.control_store.records(owner)]

    def _change(self, db, row, state, event, *, actor=None, reason=None, **fields):
        keys = {'state': state, **fields}
        changed = db.execute('UPDATE model_steps SET revision = revision + 1, ' +
                             ', '.join(k + ' = ?' for k in keys) + ' WHERE id = ? AND revision = ?',
                             (*keys.values(), row['id'], row['revision']))
        if changed.rowcount != 1:
            raise ValueError('stale model-step revision')
        db.execute('INSERT INTO model_events VALUES (?, ?, ?, ?, ?)',
                   (row['id'], row['revision'] + 1, event, actor, reason))

    def _claim(self, binding, origin, body, ordinal):
        binding.check()
        history, request = _json(origin.snapshot()), _json(body)
        if (not isinstance(_read(history), list) or len(history.encode()) > self.max_body_bytes
                or len(request.encode()) > self.max_body_bytes):
            raise ValueError('model history and request exceed their storage contract')
        point = _digest(history)
        with self._connection(True) as db:
            def capture(row, cached):
                state = origin.control() if origin.control is not None else None
                self.control_store.capture(db, binding.control_owner(), state, row['id'])
                return row, cached
            saved = db.execute('''SELECT id FROM model_steps
                WHERE owner = ? AND purpose = ? AND point = ? AND ordinal = ?''',
                (binding.owner, origin.purpose, point, ordinal)).fetchone()
            if saved is not None:
                row = self._row(db, saved[0])
                if (row['request_digest'] != _digest(request) or row['target'] != binding.target
                        or row['policy_version'] != binding.policy_version):
                    raise ModelRecoveryRequired('the model request or declared route/policy changed at a saved point')
                if row['state'] == 'known':
                    return capture(row, True)
                if row['state'] != 'retry' or (row['retry_kind'] == 'safe' and not binding.replay_safe):
                    raise ModelRecoveryRequired('stop and recover the unfinished model step before dispatch')
                count = db.execute('SELECT COUNT(*) FROM model_attempts WHERE step = ?', (row['id'],)).fetchone()[0]
                self._change(db, row, 'active', 'resumed', child_revision=binding.item['revision'],
                             retry_kind=None, attempt_start=count + 1)
                return capture(self._row(db, row['id']), False)
            blocked = db.execute("SELECT 1 FROM model_steps WHERE owner = ? AND state IN ('active','held') LIMIT 1",
                                 (binding.owner,)).fetchone()
            if blocked is not None:
                raise ModelRecoveryRequired('an earlier model step still needs recovery before another dispatch')
            id = uuid4().hex
            db.execute('''INSERT INTO model_steps VALUES
                (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', 0, ?, NULL, NULL, NULL)''',
                (id, binding.owner, origin.purpose, point, history, ordinal, request, _digest(request),
                 binding.target, binding.policy_version, int(binding.replay_safe), self.max_attempts,
                 binding.item['revision']))
            db.execute("INSERT INTO model_events VALUES (?, 0, 'prepared', NULL, NULL)", (id,))
            return capture(self._row(db, id), False)

    def _reserve(self, binding, step):
        binding.check()
        with self._connection(True) as db:
            row = self._row(db, step['id'])
            if row['revision'] != step['revision'] or row['state'] != 'active':
                raise ModelRecoveryRequired('the model invocation was fenced')
            count = db.execute('SELECT COUNT(*) FROM model_attempts WHERE step = ?', (step['id'],)).fetchone()[0]
            if count >= min(row['attempt_limit'], self.max_attempts):
                raise ModelRecoveryRequired('the physical model-attempt limit is exhausted')
            id = uuid4().hex
            db.execute("INSERT INTO model_attempts VALUES (?, ?, ?, 'prepared', NULL, NULL)",
                       (id, step['id'], count + 1))
        return id

    def _link(self, id, receipt):
        with self._connection(True) as db:
            changed = db.execute("UPDATE model_attempts SET state = 'linked', response_id = ? "
                                 "WHERE id = ? AND state = 'prepared'", (receipt.id, id))
            if changed.rowcount != 1:
                raise ValueError('stale physical model binding')

    def _denied(self, id, error):
        with self._connection(True) as db:
            db.execute("UPDATE model_attempts SET state = 'denied', error_type = ? WHERE id = ?",
                       (type(error).__name__, id))

    def _last(self, step, *, repair=False):
        row = self.get(step['id'])
        attempts = [item for item in row['attempts'] if item['ordinal'] >= row['attempt_start']]
        if not attempts:
            return None, None
        attempt = attempts[-1]
        response_id = attempt['response_id']
        if response_id is None and repair:
            matches = [r for r in self.responses.attempts() if r['label'] == attempt['id']]
            if len(matches) > 1:
                raise ValueError('ambiguous physical response binding')
            if matches:
                response_id = matches[0]['id']
                if _json(matches[0]['request']) != _json(step['request']):
                    raise ValueError('response binding belongs to another request')
                with self._connection(True) as db:
                    db.execute('UPDATE model_attempts SET response_id = ? WHERE id = ? AND response_id IS NULL',
                               (response_id, attempt['id']))
        response = self.responses.get(response_id) if response_id is not None else None
        if response is not None and (response['label'] != attempt['id']
                or _json(response['request']) != _json(step['request'])
                or response['target'] != step['target'] or response['policy_version'] != step['policy_version']):
            raise ValueError('physical response does not match its model-step binding')
        return attempt, response

    def _finish(self, binding, step, error=None):
        binding.check()
        attempt, response = self._last(step)
        known = response is not None and response['complete'] and (
            response['payload_kind'] in ('response', 'stream', 'stream_body') or
            isinstance(error, APIStatusError) and response['payload'] == error.body
            and response['error_status'] == error.status)
        if response is not None and response['state'] not in ('closed', 'recovered'):
            known = False
        not_started = attempt is None or attempt['state'] in ('prepared', 'denied')
        with self._connection(True) as db:
            row = self._row(db, step['id'])
            if row['revision'] != step['revision'] or row['state'] != 'active':
                raise ValueError('model completion belongs to an old activation')
            self._change(db, row, 'known' if known else ('retry' if not_started else 'held'),
                         'captured' if known else ('not_started' if not_started else 'held'),
                         response_id=response['id'] if known else None,
                         retry_kind='not_started' if not_started and not known else None,
                         error_type=(type(error).__name__ if error is not None
                                     and not isinstance(error, GeneratorExit) else None))

    def recover(self, id, revision: int, *, actor: str, reason: str, replay_safe_models=False) -> dict:
        """After stopping the owner, recover complete output or hold/requeue an interrupted logical request.

        A response-admission gap is repaired by the reserved physical id stored as its explicit host label.
        Only complete answer payloads are adopted from an unfinished call. Known HTTP errors are not assumed
        to be its final logical result. This method neither dispatches nor reconciles usage reservations.
        """
        self._text(actor, reason)
        if type(revision) is not int or revision < 0 or type(replay_safe_models) is not bool:
            raise ValueError('model recovery needs an exact revision and boolean replay consent')
        row = self.get(id)
        if row['revision'] != revision or (row['state'] not in ('active', 'held', 'retry')
                or row['state'] == 'retry' and row['retry_kind'] != 'not_started'):
            raise ValueError('recover the current unfinished model revision')
        attempt, response = self._last(row, repair=True)
        if response is not None and response['state'] in ('prepared', 'active'):
            response = self.responses.recover(response['id'], response['revision'], actor=actor, reason=reason)
        known = (response is not None and response['complete']
                 and response['payload_kind'] in ('response', 'stream', 'stream_body'))
        not_started = attempt is None or attempt['state'] in ('prepared', 'denied')
        safe = bool(row['replay_safe'] and replay_safe_models and
                    len(row['attempts']) < min(row['attempt_limit'], self.max_attempts))
        with self._connection(True) as db:
            current = self._row(db, id)
            if current['revision'] != revision or (current['state'] not in ('active', 'held', 'retry')
                    or current['state'] == 'retry' and current['retry_kind'] != 'not_started'):
                raise ValueError('stale model recovery revision')
            state = 'known' if known else ('retry' if not_started or safe else 'held')
            self._change(db, current, state, 'recovered_' + state, actor=actor, reason=reason,
                         response_id=response['id'] if known else None,
                         retry_kind=('not_started' if not_started else 'safe') if state == 'retry' else None)
        return self.get(id)

    def retry(self, id, revision: int, *, actor: str, reason: str) -> dict:
        """Grant one bounded logical retry as the trusted host; retain every old request/response and usage fact."""
        self._text(actor, reason)
        if type(revision) is not int or revision < 0:
            raise ValueError('model retry needs an exact revision')
        with self._connection(True) as db:
            row = self._row(db, id)
            count = db.execute('SELECT COUNT(*) FROM model_attempts WHERE step = ?', (id,)).fetchone()[0]
            if (row['revision'] != revision or row['state'] not in ('known', 'held')
                    or count >= min(row['attempt_limit'], self.max_attempts)):
                raise ValueError('retry needs a reconciled model step below its attempt limit')
            self._change(db, row, 'retry', 'host_retry', actor=actor, reason=reason,
                         retry_kind='approved', response_id=None)
        return self.get(id)

    def recover_child(self, children, child, revision: int, *, actor: str, reason: str,
                      replay_safe_models=False) -> dict:
        """After joining the owner, reconcile its model steps before the child journal considers a safe resume.

        Child replay still intersects original/current whole-activation consent. An unresolved model step
        holds that activation. Tool results recover through the existing durable checkpoint on activation.
        """
        self._text(actor, reason)
        member = children.get(child)
        item = member['input']
        if (type(revision) is not int or item is None or item['revision'] != revision
                or item['status'] not in ('active', 'uncertain')):
            raise ValueError('recover the current active or uncertain child revision')
        steps = self.steps(children, child, input_id=item['id'])
        for step in steps:
            if step['state'] in ('active', 'held') or step['state'] == 'retry' and step['retry_kind'] == 'not_started':
                self.recover(step['id'], step['revision'], actor=actor, reason=reason,
                             replay_safe_models=replay_safe_models)
        ready = all(step['state'] in ('known', 'retry')
                    for step in self.steps(children, child, input_id=item['id']))
        return children.recover(child, revision, actor=actor, reason=reason, allow_replay=ready)


@dataclass
class _Binding:
    journal: ModelJournal
    children: object
    child: str
    item: dict
    session: object
    client: object
    target: str
    policy_version: str
    replay_safe: bool
    running: Event

    def __post_init__(self):
        self.owner = self.journal._owner(self.children, self.child, self.item)
        self.counters, self.lock = {}, Lock()

    def check(self):
        if not self.running.is_set():
            raise Cancelled('the model activation has ended')
        member = self.children.get(self.child)
        item = member['input']
        if (member['cancel_requested'] or item is None or item['id'] != self.item['id']
                or item['revision'] != self.item['revision'] or item['status'] != 'active'):
            raise Cancelled('the model activation was cancelled or replaced')

    def ordinal(self, purpose, history):
        key = purpose, _digest(_json(history))
        with self.lock:
            value = self.counters.get(key, 0) + 1
            self.counters[key] = value
        return value

    def control_owner(self):
        return ModelControlOwner(self.owner, self.session, self.item['revision'], self.target,
                                 self.policy_version, self.check,
                                 lambda: self.journal.steps(self.children, self.child, input_id=self.item['id']),
                                 self.counter_snapshot, self.restore_counters)

    def counter_snapshot(self):
        with self.lock:
            return [[*key, value] for key, value in sorted(self.counters.items())]

    def restore_counters(self, values):
        with self.lock:
            self.counters = {tuple(item[:2]): item[2] for item in values}


@dataclass(frozen=True)
class _PhysicalObserver:
    binding: _Binding
    step: dict
    observer: object

    def new_series(self):
        return replace(self, observer=self.observer.new_series())

    def __call__(self, body):
        binding, journal = self.binding, self.binding.journal
        if _json(body) != _json(self.step['request']):
            raise ModelRecoveryRequired('the configured client changed the frozen model body')
        id = journal._reserve(binding, self.step)
        try:
            receipt = replace(self.observer, label=id)(body)
            journal._link(id, receipt)
            binding.check()
            return receipt
        except BaseException as error:
            try:
                journal._denied(id, error)
            except BaseException as storage:
                raise error from storage
            raise


class _ModelClient:
    def __init__(self, binding, origin: ModelOrigin | None = None):
        self.binding, self.origin = binding, origin

    def with_origin(self, origin):
        if origin.owner is not self.binding.session:
            raise ConfigError('a model binding cannot be used by another Session')
        return _ModelClient(self.binding, origin)

    def control_checkpoint(self, session, configuration):
        """Bind optional context control to this exact active Session and immutable runtime configuration."""
        if session is not self.binding.session:
            raise ConfigError('runtime control belongs to another Session')
        return self.binding.journal.control_store.checkpoint(self.binding.control_owner(), configuration)

    def _start(self, messages, model, stream, params):
        binding, origin = self.binding, self.origin
        binding.check()
        if origin is None or origin.owner is not binding.session:
            raise ConfigError('the runtime must bind the model request to its actual Session')
        history = origin.snapshot()
        # Freeze once: a background summary has a frozen snapshot; generation reads its owned session here.
        frozen = replace(origin, snapshot=lambda: history)
        ordinal = binding.ordinal(origin.purpose, history)
        row, cached = binding.journal._claim(binding, frozen, chat_body(messages, model, stream, params), ordinal)
        if origin.audit is not None:
            origin.audit({'type': 'model_replay' if cached else 'model_dispatch', 'step_id': row['id'],
                          'response_id': row['response_id'], 'purpose': origin.purpose})
        if cached:
            _, response = binding.journal._last(row)
            if response is None or response['id'] != row['response_id']:
                raise ValueError('known model output does not match its last physical receipt')
            return row, binding.journal.responses.replay_client([row['response_id']]), True
        bind = getattr(binding.client, 'with_observer', None)
        if bind is None:
            raise ConfigError('durable model steps need a client with the public with_observer seam')
        def observe(existing):
            return _PhysicalObserver(binding, row, binding.journal.responses.observer(
                row['id'], target=binding.target, policy_version=binding.policy_version, admit=existing))
        return row, bind(observe), False

    def chat(self, messages, model, **params):
        step, client, cached = self._start(messages, model, False, params)
        try:
            raw = client.chat(messages, model, **params)
        except BaseException as error:
            if not cached:
                try:
                    self.binding.journal._finish(self.binding, step, error)
                except BaseException as storage:
                    raise error from storage
            raise
        if not cached:
            self.binding.journal._finish(self.binding, step)
        return raw

    def chat_stream(self, messages, model, **params):
        step, client, cached = self._start(messages, model, True, params)
        lines, failure = None, None
        try:
            lines = client.chat_stream(messages, model, **params)
            yield from lines
        except BaseException as error:
            failure = error
            raise
        finally:
            close = getattr(lines, 'close', None)
            try:
                if close is not None:
                    try:
                        close()
                    except BaseException as error:
                        if failure is not None and not isinstance(failure, GeneratorExit):
                            raise failure from error
                        failure = error
                        raise
            finally:
                if not cached:
                    try:
                        self.binding.journal._finish(self.binding, step, failure)
                    except BaseException as storage:
                        if failure is not None and not isinstance(failure, GeneratorExit):
                            raise failure from storage
                        raise

    def context_window(self, model):
        return self.binding.client.context_window(model)

    def limits(self, model):
        return client_limits(self.binding.client, model)
