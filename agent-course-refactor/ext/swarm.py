"""No lesson: provided as it is, and kept only in the reference (agent_ref).

A persistent bridge from verified Board readiness to bounded ChildJournal activation.

One coordinating host owns recovery. Slot reservations and dispatch identities survive process loss;
Board claim/publication receipts and idempotent child admission bridge separate transactions. Reads never
dispatch. A started activation requires explicit recovery after its old owner stops. Expiry/cancellation
do not free a slot. Only verified Board publication releases dependencies; unknown effects remain blocked.
"""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import contextmanager
import contextvars
import json
from pathlib import Path
import sqlite3
import threading
import uuid


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)


def _read(text):
    def invalid(value):
        raise ValueError(f'invalid dispatch JSON number: {value}')
    return json.loads(text, parse_constant=invalid)


class _Cancellation:
    def __init__(self, local, external):
        self.local, self.external = local, external

    def is_set(self):
        return self.local.is_set() or (self.external is not None and self.external.is_set())


class Swarm:
    """Persist one Board/ChildJournal binding and a fixed mapping of worker names to child definitions.

    capacity bounds all unreconciled dispatches, including work lost with a process. Worker/task uniqueness
    is enforced by SQLite. Definitions, credentials and run options are reinstalled by the host. A definition
    version mismatch blocks activation. Reopening cannot silently change capacity, identities or child limits.
    Storage errors propagate; stop orchestration and inspect the persisted revision before recovering.
    """

    def __init__(self, path, board, children, workers, *, capacity=2):
        if type(capacity) is not int or capacity < 1 or capacity > len(workers):
            raise ValueError('capacity must be positive and no greater than the worker count')
        if not workers or not set(workers) <= board.workers or any(not name for name in workers.values()):
            raise ValueError('dispatch workers must name Board workers and child definitions')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.board, self.children, self.workers, self.capacity = board, children, dict(workers), capacity
        self._lock, self._active = threading.RLock(), {}
        configuration = _json({'board': board.journal_id, 'children': children.journal_id, 'workers': self.workers,
                               'capacity': capacity, 'max_attempts': children.max_attempts,
                               'max_turns': children.max_turns})
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported dispatch journal version')
            db.execute('CREATE TABLE IF NOT EXISTS swarm_owner (configuration TEXT NOT NULL)')
            db.execute('''CREATE TABLE IF NOT EXISTS swarm_tasks (
                task TEXT PRIMARY KEY, definition TEXT NOT NULL, version INTEGER NOT NULL,
                replay_safe INTEGER NOT NULL, artifact TEXT NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS swarm_dispatches (
                id TEXT PRIMARY KEY, task TEXT NOT NULL, worker TEXT NOT NULL, intent TEXT NOT NULL,
                revision INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'prepared',
                child TEXT, input_id INTEGER, result TEXT, error TEXT, cancelled INTEGER NOT NULL DEFAULT 0)''')
            for field in ('task', 'worker'):
                db.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS swarm_live_{field} "
                           f"ON swarm_dispatches({field}) WHERE status != 'released'")
            db.execute('''CREATE TABLE IF NOT EXISTS swarm_events (
                dispatch TEXT, revision INTEGER, action TEXT, actor TEXT, reason TEXT,
                PRIMARY KEY(dispatch, revision))''')
            row = db.execute('SELECT configuration FROM swarm_owner').fetchone()
            if row is None:
                db.execute('INSERT INTO swarm_owner VALUES (?)', (configuration,))
            elif row[0] != configuration:
                raise ValueError('dispatch journal configuration differs from its original owner or limits')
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

    def register(self, task, definition, *, artifact=None):
        """Bind an existing task and its already registered dependencies to one versioned child definition.

        Registration starts nothing and is idempotent only for identical configuration. An independent Board
        verifier is required. Dependency artifact snapshots enter the admitted prompt as data, not authority.
        """
        if self.board.verify is None:
            raise ValueError('swarm publication requires an independent Board verifier')
        row = next((row for row in self.board.schedule() if row['id'] == task), None)
        if row is None or definition not in self.workers.values():
            raise ValueError('register an existing task with a configured worker definition')
        spec = self.children.definitions[definition]
        artifact = task if artifact is None else artifact
        if not isinstance(artifact, str) or not artifact.strip():
            raise ValueError('artifact must be nonempty text')
        with self._connection(True) as db:
            if any(not db.execute('SELECT 1 FROM swarm_tasks WHERE task = ?', (need,)).fetchone()
                   for need in row['needs']):
                raise ValueError('register dependencies before their dependent task')
            values = (task, definition, spec.version, int(spec.replay_safe), artifact)
            previous = db.execute('SELECT * FROM swarm_tasks WHERE task = ?', (task,)).fetchone()
            if previous is not None and tuple(previous) != values:
                raise ValueError('task is already registered with different dispatch configuration')
            if previous is None:
                db.execute('INSERT INTO swarm_tasks VALUES (?, ?, ?, ?, ?)', values)

    @staticmethod
    def _row(row):
        item = dict(row)
        if (item['status'] not in ('prepared', 'claimed', 'admitted', 'active', 'returned', 'blocked', 'released')
                or type(item['revision']) is not int or item['revision'] < 0 or item['cancelled'] not in (0, 1)):
            raise ValueError('invalid stored dispatch state')
        item['intent'] = _read(item['intent'])
        item['result'] = _read(item['result']) if item['result'] is not None else None
        return item

    def get(self, dispatch):
        """Read one dispatch, including its immutable intent and retained outcome; never start it."""
        with self._connection() as db:
            row = db.execute('SELECT * FROM swarm_dispatches WHERE id = ?', (dispatch,)).fetchone()
            if row is None:
                raise ValueError('unknown dispatch')
            return self._row(row)

    def dispatches(self):
        """Every admitted dispatch in order, including released slots and blocked attempts."""
        with self._connection() as db:
            return [self._row(row) for row in db.execute('SELECT * FROM swarm_dispatches ORDER BY rowid')]

    def events(self, dispatch):
        """Committed transitions and explicit host recovery decisions in revision order."""
        with self._connection() as db:
            return [dict(row) for row in db.execute('SELECT * FROM swarm_events WHERE dispatch = ? '
                                                   'ORDER BY revision', (dispatch,))]

    def _change(self, item, status, action, *, actor=None, reason=None, **values):
        if 'result' in values:
            values['result'] = _json(values['result']) if values['result'] is not None else None
        with self._connection(True) as db:
            assignments = ', '.join(f'{key} = ?' for key in values)
            suffix = ', ' + assignments if assignments else ''
            changed = db.execute('UPDATE swarm_dispatches SET status = ?, revision = revision + 1' + suffix +
                                 ' WHERE id = ? AND revision = ?',
                                 (status, *values.values(), item['id'], item['revision'])).rowcount
            if not changed:
                raise ValueError('stale dispatch revision')
            db.execute('INSERT INTO swarm_events VALUES (?, ?, ?, ?, ?)',
                       (item['id'], item['revision'] + 1, action, actor, reason))
        return self.get(item['id'])

    def prepare(self):
        """Reserve free worker slots for ready registered tasks; claim/child/model execution happens later.

        Readiness is advisory here. The Board atomically rechecks it when the reserved dispatch claims work.
        Previously attempted tasks need both the original and current definition's activation replay consent.
        """
        tasks = self.board.schedule()
        by_id = {task['id']: task for task in tasks}
        admitted = []
        with self._connection(True) as db:
            registrations = {row['task']: dict(row) for row in db.execute('SELECT * FROM swarm_tasks')}
            held = list(db.execute("SELECT task, worker FROM swarm_dispatches WHERE status != 'released'"))
            used_tasks, used_workers = {row['task'] for row in held}, {row['worker'] for row in held}
            for task in tasks:
                if len(held) + len(admitted) >= self.capacity:
                    break
                spec = registrations.get(task['id'])
                current = self.children.definitions.get(spec['definition']) if spec else None
                if (not task['ready'] or task['id'] in used_tasks or spec is None or current is None
                        or current.version != spec['version'] or task['attempts'] >= self.children.max_attempts
                        or (task['attempts'] and not
                        (task['replay_safe'] and spec['replay_safe'] and current.replay_safe))):
                    continue
                worker = next((worker for worker, name in self.workers.items()
                               if worker not in used_workers and name == spec['definition']), None)
                if worker is None:
                    continue
                dependencies = []
                for need in task['needs']:
                    receipt = self.board.publication(need, by_id[need]['revision'] - 1)
                    if receipt is None or receipt['name'] != registrations[need]['artifact']:
                        raise ValueError('dependency needs the registered artifact publication receipt')
                    dependencies.append({'task': need,
                                         **{key: receipt[key] for key in ('name', 'revision', 'content')}})
                intent = {**spec, 'expected_revision': task['revision'],
                          'base_revision': self.board.artifact(spec['artifact'])['revision'],
                          'prompt': _json({'task': task['id'], 'description': task['description'],
                                           'dependencies': dependencies})}
                dispatch = uuid.uuid4().hex
                db.execute('INSERT INTO swarm_dispatches(id, task, worker, intent) VALUES (?, ?, ?, ?)',
                           (dispatch, task['id'], worker, _json(intent)))
                db.execute("INSERT INTO swarm_events VALUES (?, 0, 'reserved', NULL, NULL)", (dispatch,))
                admitted.append(dispatch)
                used_tasks.add(task['id'])
                used_workers.add(worker)
        return [self.get(dispatch) for dispatch in admitted]

    def _check(self, item):
        if item['cancelled']:
            raise ValueError('dispatch admission is cancelled')
        if self.board.verify is None:
            raise ValueError('install the independent Board verifier before dispatch')
        return self.board.check_claim(item['worker'], item['task'], item['intent']['expected_revision'] + 1)

    def _input(self, item):
        if item['child'] is None:
            return None
        return next(row for row in self.children.inputs(item['child']) if row['id'] == item['input_id'])

    def _admit(self, item):
        if item['cancelled']:
            return item
        intent = item['intent']
        if item['status'] == 'prepared':
            try:
                self.board.claim(item['worker'], item['task'], intent['expected_revision'], request_id=item['id'])
            except ValueError as error:
                if self.board.claim_receipt(item['id']) is not None:
                    raise
                current = next(row for row in self.board.tasks() if row['id'] == item['task'])
                if (current['status'], current['revision']) == ('pending', intent['expected_revision']):
                    raise
                return self._change(item, 'released', 'claim_conflict', error=str(error))
            item = self._change(item, 'claimed', 'claimed')
        if item['status'] == 'claimed':
            self._check(item)
            spec = self.children.definitions.get(intent['definition'])
            if spec is None or spec.version != intent['version']:
                raise ValueError('install the original child definition before dispatch')
            child = self.children.admit('swarm:' + item['id'], intent['definition'], intent['prompt'])
            original = next(row for row in self.children.inputs(child['id']) if row['request'] == 'swarm:' + item['id'])
            item = self._change(item, 'admitted', 'child_admitted', child=child['id'], input_id=original['id'])
        return item

    def activate(self, dispatch, **options):
        """Synchronously claim, admit and activate this exact child input once, retaining its outcome.

        Prepared/claimed/admitted intents may continue idempotently. Active work never auto-resumes. A saved
        completed original input is collected without running a queued follow-up. The caller joins this method
        before settling or retiring a slot. A stale write or storage error propagates with the slot held.
        """
        with self._lock:
            if dispatch in self._active:
                raise ValueError('dispatch is already running in this host')
            local = threading.Event()
            self._active[dispatch] = local
        try:
            item = self._admit(self.get(dispatch))
            if item['status'] != 'admitted' or item['cancelled']:
                return item
            self._check(item)
            item = self._change(item, 'active', 'started')
            original = self._input(item)
            if original['status'] == 'queued':
                self.children.activate(item['child'], expected_input=item['input_id'],
                                       cancel=_Cancellation(local, options.pop('cancel', None)), **options)
            original = self._input(item)
            return self._change(item, 'returned' if original['record'] is not None else 'blocked', 'returned',
                                result=original['record'], error=None if original['record'] else original['status'])
        except ValueError:
            current = self.get(dispatch)
            if current['cancelled']:
                return current
            raise
        finally:
            with self._lock:
                self._active.pop(dispatch, None)

    def settle(self, dispatch):
        """After activation returns, publish only its verified answer, or retain a blocked candidate.

        A Board publication receipt recovers a publish-before-return crash. It must exactly match the admitted
        artifact/base/content. Subsequent artifact updates do not erase that receipt. A rejected verifier,
        stale lease, approval pause or failed activation releases neither dependencies nor the worker slot.
        """
        with self._lock:
            if dispatch in self._active:
                raise ValueError('join the active dispatch before settling')
            item = self.get(dispatch)
            if item['status'] != 'returned' or item['cancelled']:
                return item
        result, intent = item['result'], item['intent']
        if result is None or result['status'] != 'completed' or not isinstance(result['answer'], str):
            return self._change(item, 'blocked', 'outcome_blocked')
        expected = {'name': intent['artifact'], 'base_revision': intent['base_revision'],
                    'revision': intent['base_revision'] + 1, 'content': result['answer']}
        receipt = self.board.publication(item['task'], intent['expected_revision'] + 1)
        if receipt is None:
            try:
                self.board.publish(item['worker'], item['task'], intent['expected_revision'] + 1,
                                   intent['artifact'], intent['base_revision'], result['answer'])
            except ValueError as error:
                receipt = self.board.publication(item['task'], intent['expected_revision'] + 1)
                if receipt != expected:
                    current = self.get(dispatch)
                    if current['cancelled']:
                        return current
                    return self._change(item, 'blocked', 'publication_blocked', error=str(error))
            receipt = self.board.publication(item['task'], intent['expected_revision'] + 1)
        if receipt != expected:
            return self._change(item, 'blocked', 'publication_mismatch', error='claim published another candidate')
        current = self.get(dispatch)
        if current['cancelled']:
            return current
        return self._change(item, 'released', 'published', error=None)

    def _quiescent(self, dispatch, revision, actor, reason):
        if not isinstance(actor, str) or not actor.strip() or not isinstance(reason, str) or not reason.strip():
            raise ValueError('host recovery needs an actor and reason')
        if dispatch in self._active:
            raise ValueError('stop and join the old dispatch before recovery')
        item = self.get(dispatch)
        if item['revision'] != revision or item['status'] == 'released':
            raise ValueError('recovery requires the current unreleased dispatch revision')
        return item

    def recover(self, dispatch, revision, *, actor, reason):
        """After stopping the old owner, recover a saved answer or the child's bounded safe replay state.

        Recovery never dispatches. Expired/stale Board ownership keeps the candidate blocked. It does not
        clear cancellation, reconcile shared-token receipts or claim that an external effect did not happen.
        """
        with self._lock:
            item = self._quiescent(dispatch, revision, actor, reason)
            if item['status'] not in ('active', 'blocked'):
                raise ValueError('recover a started or blocked dispatch')
            original = self._input(item)
            if original is not None and original['status'] in ('active', 'uncertain'):
                task = next(row for row in self.board.schedule() if row['id'] == item['task'])
                allow_replay = task['replay_safe'] and bool(item['intent']['replay_safe'])
                self.children.recover(item['child'], original['revision'], actor=actor, reason=reason,
                                      allow_replay=allow_replay)
                original = self._input(item)
            status = 'returned' if original and original['record'] is not None else (
                'admitted' if original and original['status'] == 'queued' else 'blocked')
            error = None
            try:
                self._check(item)
            except ValueError as failure:
                status, error = 'blocked', str(failure)
            return self._change(item, status, 'host_recovered', actor=actor, reason=reason,
                                result=original['record'] if original else item['result'], error=error)

    def retry(self, dispatch, revision, *, actor, reason):
        """After host reconciliation/approval, retry this input within its original attempt limit.

        A completed answer is only resubmitted to verification; the model is not rerun. Child tool replay
        still requires independent consent. Cancellation and stale Board ownership cannot be reopened here.
        """
        with self._lock:
            item = self._quiescent(dispatch, revision, actor, reason)
            if item['status'] != 'blocked':
                raise ValueError('retry requires a blocked dispatch')
            self._check(item)
            original = self._input(item)
            if original is None:
                raise ValueError('dispatch has no admitted child input')
            if original['status'] != 'completed':
                self.children.retry(item['child'], original['revision'], actor=actor, reason=reason)
            status = 'returned' if original['status'] == 'completed' else 'admitted'
            return self._change(item, status, 'host_retry', actor=actor, reason=reason, error=None)

    def cancel(self, dispatch, *, actor, reason):
        """Fence admission/publication and signal local cancellation; retain the slot until its owner stops."""
        with self._lock:
            item = self.get(dispatch)
            if item['status'] == 'released':
                return item
            if not isinstance(actor, str) or not actor.strip() or not isinstance(reason, str) or not reason.strip():
                raise ValueError('cancellation needs an actor and reason')
            if not item['cancelled']:
                item = self._change(item, 'blocked', 'cancel_requested', actor=actor, reason=reason, cancelled=1)
            local = self._active.get(dispatch)
            if local is not None:
                local.set()
            current = next(row for row in self.board.tasks() if row['id'] == item['task'])
            expected = item['intent']['expected_revision'] + 1
            if (current['status'], current['owner'], current['revision']) == ('running', item['worker'], expected):
                self.board.cancel(item['task'], expected)
            elif (current['status'], current['revision']) == ('pending', expected - 1):
                self.board.cancel(item['task'], expected - 1)
            child = next((child for child in self.children.children() if child['request'] == 'swarm:' + dispatch), None)
            if child is not None:
                self.children.cancel(child['id'], actor=actor, reason=reason)
            return self.get(dispatch)

    def retire(self, dispatch, revision, *, actor, reason):
        """After stopping/joining the old owner, close unfinished work and release its reserved slot.

        Cancellation is rechecked even after a crash midway through its separate journal writes. The caller
        supplies the host's reconciliation evidence; retirement is not proof of exactly-once external effects.
        """
        with self._lock:
            item = self._quiescent(dispatch, revision, actor, reason)
            item = self.cancel(dispatch, actor=actor, reason=reason)
            return self._change(item, 'released', 'host_retired', actor=actor, reason=reason)

    def run_ready(self, **options):
        """Explicitly pump ready tasks with bounded local threads, including newly verified dependents.

        Prepared admissions continue; active/blocked dispatches require explicit recovery. Completion is
        joined before publication/slot release. Exceptions stop new admissions and join outstanding workers;
        their slots remain visible. Cooperative cancellation never establishes remote-effect quiescence.
        """
        futures = {}
        external = options.get('cancel')
        with ThreadPoolExecutor(max_workers=self.capacity) as pool:
            try:
                while True:
                    cancelled = external is not None and external.is_set()
                    if not cancelled:
                        for item in self.dispatches():
                            if item['status'] == 'returned' and item['id'] not in futures.values():
                                self.settle(item['id'])
                        self.prepare()
                        for item in self.dispatches():
                            if item['status'] in ('prepared', 'claimed', 'admitted') and not item['cancelled']:
                                if item['id'] not in futures.values():
                                    future = pool.submit(contextvars.copy_context().run, self.activate,
                                                         item['id'], **options)
                                    futures[future] = item['id']
                    else:
                        for item in self.dispatches():
                            if item['status'] != 'released' and not item['cancelled']:
                                self.cancel(item['id'], actor='host', reason='run cancellation requested')
                    if not futures:
                        break
                    done, _ = wait(futures, timeout=0.05, return_when=FIRST_COMPLETED)
                    for future in done:
                        dispatch = futures.pop(future)
                        future.result()
                        self.settle(dispatch)
                    if self.board.lease_seconds is not None:
                        for dispatch in futures.values():
                            item = self.get(dispatch)
                            if item['status'] == 'active' and not item['cancelled']:
                                try:
                                    revision = item['intent']['expected_revision'] + 1
                                    self.board.renew(item['worker'], item['task'], revision)
                                except ValueError:
                                    with self._lock:
                                        if dispatch in self._active:
                                            self._active[dispatch].set()
            except BaseException:
                for dispatch in futures.values():
                    with self._lock:
                        if dispatch in self._active:
                            self._active[dispatch].set()
                raise
        return self.dispatches()
