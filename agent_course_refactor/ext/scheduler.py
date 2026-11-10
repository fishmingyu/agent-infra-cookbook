"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Persistent local phase reservations, exact-checkpoint dispatch and explicit stopped-owner reconciliation.

Opening, wake and inspection never dispatch or recover work. poll reserves durable capacity before starting
an off-thread phase on a fresh task connection. A worker's actual end releases capacity; a cold active slot
retains it until the host stops and joins the old owner and explicitly reconciles. Task and scheduler stores
are separate transactions. Cancellation commits intent before signalling; close signals local invocations.
One coordinating host owns a scope. No lease, Python stack, credential or external-effect guarantee is stored.
"""

from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path
import sqlite3
from threading import Event, RLock
import uuid


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)


def _digest(value):
    return sha256(_json(value).encode()).hexdigest()


def _read(value):
    def invalid(value):
        raise ValueError('non-finite scheduler record')
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate scheduler record key')
            result[key] = value
        return result
    return json.loads(value, object_pairs_hook=unique, parse_constant=invalid)


def _point(task, invocation=None):
    return {**{key: task[key] for key in ('id', 'workflow', 'version', 'phase', 'revision', 'status',
                                         'attempts', 'replay_safe', 'until')},
            'invocation': invocation,
            **{key: task[key] for key in ('owner', 'cancel_requested', 'outcome_status') if key in task},
            **({'wait_digest': _digest(task['wait'])} if 'wait' in task else {}),
            **{key + '_digest': _digest(task[key]) for key in ('state', 'result')}}


def _checkpoint(tasks, task):
    invocation = tasks.invocation(task['id'], task['revision']) if task['status'] == 'running' else None
    return _point(task, invocation)


class PhaseScheduler:
    """Bounded background phase dispatch with persisted reservations and observable local invocations.

    open_tasks(cancel) supplies a new DurableTasks connection for the same stored journal identity; handlers
    may use that Event for cooperative cancellation. Install current definitions and clients each time.
    workers is immutable per scope. A changed scope, source journal or capacity refuses reopen. Reservations
    freeze a task revision; worker dispatch cannot move to a newer phase. Error records preserve uncertainty,
    not fabricated handler results. Scheduler errors do not augment exceptions with state.
    """

    def __init__(self, path, open_tasks, *, scope, workers=2, eligible=None):
        if not isinstance(scope, str) or not scope.strip() or type(workers) is not int or workers < 1:
            raise ValueError('scheduler needs a nonempty scope and a positive worker capacity')
        self.path, self.open_tasks, self.scope, self.workers = Path(path), open_tasks, scope, workers
        self.eligible = eligible
        self.lock, self.pending, self.closed, self.pool = RLock(), {}, False, None
        with open_tasks(Event()) as tasks:
            self.journal_id = tasks.journal_id
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported scheduler store version')
            db.execute('CREATE TABLE IF NOT EXISTS scheduler_meta (scope TEXT, source TEXT, workers INTEGER)')
            meta = db.execute('SELECT scope,source,workers FROM scheduler_meta').fetchone()
            expected = (scope, self.journal_id, workers)
            if meta is None:
                db.execute('INSERT INTO scheduler_meta VALUES (?,?,?)', expected)
            elif tuple(meta) != expected:
                raise ValueError('scheduler scope, task journal or worker capacity changed')
            db.execute('''CREATE TABLE IF NOT EXISTS scheduler_attempts (
                id TEXT PRIMARY KEY, task TEXT NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL,
                before TEXT NOT NULL, before_digest TEXT NOT NULL, checkpoint TEXT, checkpoint_digest TEXT,
                error TEXT, actor TEXT, reason TEXT)''')
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS scheduler_active_task "
                       "ON scheduler_attempts(task) WHERE status='active'")
            db.execute('''CREATE TABLE IF NOT EXISTS scheduler_events (
                attempt TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL,
                actor TEXT, reason TEXT, PRIMARY KEY(attempt,revision))''')
            db.execute('PRAGMA user_version=1')

    @contextmanager
    def _connection(self, write=False):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=FULL')
            with db:
                db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
                yield db
        finally:
            db.close()

    @contextmanager
    def _tasks(self, cancel=None):
        with self.open_tasks(cancel if cancel is not None else Event()) as tasks:
            if tasks.journal_id != self.journal_id:
                raise ValueError('the task factory opened another journal')
            yield tasks

    def _row(self, row):
        if row is None:
            raise KeyError('unknown scheduler attempt')
        item = dict(row)
        if (item['status'] not in ('active', 'finished', 'reconciled')
                or type(item['revision']) is not int or item['revision'] < 0
                or not isinstance(item['id'], str) or len(item['id']) != 32
                or any(c not in '0123456789abcdef' for c in item['id'])):
            raise ValueError('invalid scheduler attempt position')
        for key in ('before', 'checkpoint'):
            value = _read(item[key]) if item[key] is not None else None
            if (value is None) != (item[key + '_digest'] is None):
                raise ValueError('scheduler checkpoint digest is missing')
            if value is not None:
                if _digest(value) != item[key + '_digest']:
                    raise ValueError('scheduler checkpoint digest mismatch')
                required = {'id', 'workflow', 'version', 'phase', 'revision', 'status', 'attempts',
                            'replay_safe', 'until', 'state_digest', 'result_digest', 'invocation'}
                if (not isinstance(value, dict) or not required <= value.keys() or value['id'] != item['task']
                        or type(value.get('revision')) is not int or value['revision'] < 0
                        or type(value['attempts']) is not int or value['attempts'] < 0
                        or type(value['replay_safe']) is not bool
                        or value['invocation'] is not None and (not isinstance(value['invocation'], str)
                                                                or not value['invocation'])
                        or value['status'] not in ('ready', 'sleeping', 'running', 'completed',
                                                   'cancelled', 'uncertain', 'waiting', 'completing', 'failed')
                        or not isinstance(value.get('phase'), str) or not value['phase']
                        or not isinstance(value.get('workflow'), str) or not value['workflow']
                        or type(value.get('version')) is not int or value['version'] < 1
                        or value['until'] is not None and (type(value['until']) not in (int, float)
                                                           or not math.isfinite(value['until']))
                        or any(not isinstance(value[key], str) or len(value[key]) != 64
                               or any(c not in '0123456789abcdef' for c in value[key])
                               for key in ('state_digest', 'result_digest'))):
                    raise ValueError('invalid stored scheduler checkpoint')
                if (('wait_digest' in value) != (value['status'] == 'waiting')
                        or 'wait_digest' in value and (not isinstance(value['wait_digest'], str)
                            or len(value['wait_digest']) != 64
                            or any(c not in '0123456789abcdef' for c in value['wait_digest']))
                        or 'owner' in value and (not isinstance(value['owner'], str) or not value['owner'])
                        or 'cancel_requested' in value and type(value['cancel_requested']) is not bool
                        or ('outcome_status' in value) != (value['status'] == 'completing')
                        or 'outcome_status' in value and value['outcome_status'] not in ('completed', 'failed')):
                    raise ValueError('invalid stored dependency/ownership checkpoint')
            item[key] = value
        if item['before'] is None:
            raise ValueError('scheduler attempt has no reserved checkpoint')
        item['error'] = _read(item['error']) if item['error'] is not None else None
        if item['error'] is not None and (not isinstance(item['error'], dict)
                or not isinstance(item['error'].get('type'), str)
                or not isinstance(item['error'].get('message'), str)):
            raise ValueError('invalid stored scheduler error')
        return item

    def get(self, attempt):
        """Read digest-checked reservation/receipt projections; never dispatch or recover a phase."""
        with self._connection() as db:
            return self._row(db.execute('SELECT * FROM scheduler_attempts WHERE id=?', (attempt,)).fetchone())

    def attempts(self):
        """Read all reservations in admission order; active cold slots remain reserved."""
        with self._connection() as db:
            return [self._row(row) for row in db.execute('SELECT * FROM scheduler_attempts ORDER BY rowid')]

    def events(self, attempt):
        """Read committed reservation and completion/reconciliation events without changing them."""
        self.get(attempt)
        with self._connection() as db:
            return [dict(row) for row in db.execute('SELECT * FROM scheduler_events WHERE attempt=? '
                                                    'ORDER BY revision', (attempt,))]

    @staticmethod
    def _blocked(tasks, task):
        definition = tasks.workflows.get(task['workflow'])
        if definition is None:
            return 'missing_workflow'
        if definition.version != task['version']:
            return 'workflow_version'
        if task['phase'] not in definition.phases:
            return 'missing_phase'
        return None

    def _allowed(self, task):
        return self.eligible is None or self.eligible(deepcopy(task))

    def poll(self):
        """Reserve available slots and start exact eligible phases; return their admitted snapshots."""
        with self.lock:
            if self.closed:
                raise ValueError('the local scheduler is closed')
            for id, (future, _) in list(self.pending.items()):
                if future.done() and self.get(id)['status'] != 'active':
                    del self.pending[id]
            previous = self.attempts()
            setup_failures = {item['task'] for item in previous if item['status'] == 'finished'
                              and item['checkpoint'] is None and item['error'] is not None}
            with self._tasks() as tasks:
                tasks.reconcile_dependencies()
                for identity, (_, signal) in self.pending.items():
                    current = tasks.get(self.get(identity)['task'])
                    if current['status'] == 'cancelled' or current.get('cancel_requested'):
                        signal.set()
                candidates = [tasks.get(id) for id in tasks.ready()]
                candidates = [task for task in candidates if self._blocked(tasks, task) is None
                              and task['id'] not in setup_failures and self._allowed(task)]
            admitted = []
            for task in candidates:
                before, id = _point(task), uuid.uuid4().hex
                with self._connection(True) as db:
                    active = db.execute("SELECT task FROM scheduler_attempts WHERE status='active'").fetchall()
                    if len(active) >= self.workers:
                        break
                    if any(row['task'] == task['id'] for row in active):
                        continue
                    db.execute('INSERT INTO scheduler_attempts VALUES (?,?,0,?,?,?,?,NULL,NULL,NULL,NULL)',
                               (id, task['id'], 'active', _json(before), _digest(before), None))
                    db.execute("INSERT INTO scheduler_events VALUES (?,0,'reserved',NULL,NULL)", (id,))
                item = self.get(id)
                admitted.append(item)
                if self.pool is None:
                    self.pool = ThreadPoolExecutor(max_workers=self.workers, thread_name_prefix='agent-phase')
                cancel = Event()
                future = self.pool.submit(self._run, item, cancel)
                self.pending[id] = future, cancel
            return admitted

    def _finish(self, before, status, checkpoint, error=None, *, actor=None, reason=None):
        with self._connection(True) as db:
            encoded = _json(checkpoint) if checkpoint is not None else None
            changed = db.execute('''UPDATE scheduler_attempts SET revision=revision+1,status=?,checkpoint=?,
                checkpoint_digest=?,error=?,actor=?,reason=? WHERE id=? AND revision=? AND status=?''',
                (status, encoded, _digest(checkpoint) if checkpoint is not None else None,
                 _json(error) if error is not None else None, actor, reason,
                 before['id'], before['revision'], before['status'])).rowcount
            if not changed:
                raise ValueError('stale scheduler reservation revision')
            db.execute('INSERT INTO scheduler_events VALUES (?,?,?,?,?)',
                       (before['id'], before['revision'] + 1, status, actor, reason))

    def _run(self, item, cancel):
        checkpoint = None
        try:
            with self._tasks(cancel) as tasks:
                try:
                    if not cancel.is_set() and self._allowed(tasks.get(item['task'])):
                        tasks.advance(item['task'], expected_revision=item['before']['revision'],
                                      invocation_id=item['id'])
                finally:
                    checkpoint = _checkpoint(tasks, tasks.get(item['task']))
        except BaseException as error:
            failure = {'type': type(error).__name__, 'message': str(error)}
            try:
                self._finish(item, 'finished', checkpoint, failure)
            except BaseException as storage:
                raise storage from error
            raise
        self._finish(item, 'finished', checkpoint)

    def local(self):
        """Observe active/recent local Futures; a later poll retires settled observations, not durable receipts."""
        with self.lock:
            return [self._observation(id, future) for id, (future, _) in self.pending.items()]

    @staticmethod
    def _observation(id, future):
        done, cancelled = future.done(), future.cancelled()
        error = future.exception() if done and not cancelled else None
        return {'id': id, 'done': done, 'cancelled': cancelled, 'error': None if error is None else
                {'type': type(error).__name__, 'message': str(error)}}

    def wait(self, timeout=None):
        """Wait for local invocations only, then return their observations; never recover a cold owner."""
        with self.lock:
            pending = dict(self.pending)
        wait([item[0] for item in pending.values()], timeout=timeout)
        return [self._observation(id, future) for id, (future, _) in pending.items()]

    def wake(self):
        """Passive host wakeup advice; no timer, handler, migration or recovery is invoked."""
        with self.lock:
            attempts, local = self.attempts(), {item['id']: item for item in self.local()}
            active_tasks = {item['task'] for item in attempts if item['status'] == 'active'}
            setup_failures = {item['task'] for item in attempts if item['status'] == 'finished'
                              and item['checkpoint'] is None and item['error'] is not None}
            free = self.workers - len(active_tasks)
            live = any(not item['done'] for item in local.values())
            recovery = [item['id'] for item in attempts if item['status'] == 'active'
                        and (item['id'] not in local or local[item['id']]['done'])
                        or item['status'] == 'finished' and (item['checkpoint'] is None
                        or item['checkpoint']['status'] == 'running'
                        and item['checkpoint']['invocation'] == item['id'])]
            with self._tasks() as tasks:
                if tasks.task_graph_enabled:
                    for item in attempts:
                        if item['status'] != 'finished' or item['id'] in recovery:
                            continue
                        claim = item['before']['revision'] + 1
                        if (tasks.get(item['task'])['status'] == 'cancelled'
                                and tasks.invocation(item['task'], claim) == item['id']
                                and tasks.invocation_end(item['task'], claim) is None):
                            recovery.append(item['id'])
                ready, blocked, deadlines, runnable = set(tasks.ready()), [], [], False
                dependencies = tasks.dependency_advice()
                waiting = {item['task']: item['on'] for item in dependencies['blocked']}
                for task in tasks.tasks():
                    if task['status'] == 'running':
                        invocation = tasks.invocation(task['id'], task['revision'])
                        if not any(item['task'] == task['id'] and item['status'] != 'reconciled'
                                   and item['id'] == invocation for item in attempts):
                            blocked.append({'task': task['id'], 'reason': 'unowned_running'})
                    if task['status'] == 'completing':
                        if task['id'] not in dependencies['finalize']:
                            blocked.append({'task': task['id'], 'reason': 'owned_work'})
                        continue
                    if task['status'] not in ('ready', 'sleeping', 'uncertain', 'waiting'):
                        continue
                    reason = ('worker_setup' if task['id'] in setup_failures else
                              'uncertain' if task['status'] == 'uncertain' else self._blocked(tasks, task))
                    if reason is None and not self._allowed(task):
                        reason = 'host_policy'
                    if reason:
                        blocked.append({'task': task['id'], 'reason': reason})
                    elif task['id'] in waiting:
                        blocked.append({'task': task['id'], 'reason': 'dependencies', 'on': waiting[task['id']]})
                    elif task['id'] in active_tasks:
                        continue
                    elif task['id'] in ready or task['id'] in dependencies['ready']:
                        runnable = True
                    elif task['status'] == 'sleeping':
                        deadlines.append(task['until'])
            return {'active': live or bool(free > 0 and runnable)
                              or bool(dependencies['finalize'] or dependencies['cancel']),
                    'at': min(deadlines) if free > 0 and deadlines else None,
                    'blocked': blocked, 'recovery': recovery}

    def reconcile(self, attempt, revision, *, actor, reason, allow_replay=True):
        """After stopping/joining the owner, reconcile the exact phase without dispatch or budget settlement."""
        if not isinstance(actor, str) or not actor.strip() or not isinstance(reason, str) or not reason.strip():
            raise ValueError('reconciliation needs host actor and reason')
        with self.lock:
            item = self.get(attempt)
            if item['revision'] != revision or item['status'] == 'reconciled':
                raise ValueError('reconciliation requires the current reservation revision')
            local = self.pending.get(attempt)
            if local is not None and not local[0].done():
                raise ValueError('stop and join the local worker before reconciliation')
            with self._tasks() as tasks:
                task, before = tasks.get(item['task']), item['before']
                current = _checkpoint(tasks, task)
                if task['revision'] < before['revision']:
                    raise ValueError('task checkpoint moved behind its reservation')
                if task['revision'] == before['revision'] and current != before:
                    raise ValueError('task checkpoint changed without its reserved revision')
                if task['status'] == 'running' and current['invocation'] == attempt:
                    if (task['revision'] != before['revision'] + 1
                            or any(current[key] != before[key] for key in
                                   ('workflow', 'version', 'phase', 'state_digest'))):
                        raise ValueError('another running phase does not belong to this reservation')
                    task = tasks.recover(item['task'], task['revision'], actor=actor, reason=reason,
                                         allow_replay=allow_replay)
                elif (tasks.task_graph_enabled and tasks.invocation(item['task'], before['revision'] + 1) == attempt):
                    tasks.joined(item['task'], task['revision'], claim=before['revision'] + 1,
                                 invocation_id=attempt, actor=actor, reason=reason)
                checkpoint = _checkpoint(tasks, task)
            self._finish(item, 'reconciled', checkpoint, item['error'], actor=actor, reason=reason)
            return self.get(attempt)

    def cancel(self, task, revision, *, actor, reason, before_commit=None):
        """Commit durable task cancellation before signalling its local invocation; retain live capacity."""
        with self.lock:
            with self._tasks() as tasks:
                result = tasks.cancel(task, revision, actor=actor, reason=reason, before_commit=before_commit)
                for identity, (_, event) in self.pending.items():
                    current = tasks.get(self.get(identity)['task'])
                    if current['status'] == 'cancelled' or current.get('cancel_requested'):
                        event.set()
            return result

    def close(self, *, wait=True):
        """Stop local admission, signal invocations and optionally join them; write no durable cancellation."""
        with self.lock:
            self.closed = True
            for _, event in self.pending.values():
                event.set()
            pool = self.pool
        if pool is not None:
            pool.shutdown(wait=wait)

    def __enter__(self):
        return self

    def __exit__(self, *error):
        self.close()
