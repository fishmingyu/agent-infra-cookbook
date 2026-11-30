"""Worker-bound coordination: isolated draft directories, durable mail, task claims and revision-safe publication.

The host binds worker identity when creating tools; no tool accepts a sender/owner identity from the model.
Canonical artifacts live in SQLite. Completing a task and publishing its artifact share one transaction;
compare-and-swap revisions reject stale writes. Draft directories are ordinary filesystem paths, not OS
sandboxes. Execute untrusted processes only through the existing sandbox tools. Mail reads are repeatable
until explicitly acknowledged. Optional leases fence expired attempts; uncertain effects need host reconciliation.
The board persists scheduling state, not running processes or model histories.
"""

import math
from pathlib import Path
import re
import sqlite3
import threading
import time
from typing import Callable
import uuid

from agent.errors import Cancelled
from agent.tools.registry import Tool, cancel_requested


class Board:
    """One shared board with a trusted worker set; SQLite serializes independent writers and local calls use a lock."""

    def __init__(self, database, directory, workers, *, lease_seconds: float | None = None,
                 clock: Callable[[], float] = time.time, verify=None):
        """Open the board; leases are optional and clock values must be finite and comparable across processes.

        `verify(task, candidate)` must return exactly True before publication when configured. It runs without
        the write lock; ownership, deadline and artifact revision are rechecked afterwards. Exceptions or a
        cancellation publish nothing. The verifier must not perform the external action it is checking.
        """
        workers = list(workers)
        if not workers or len(set(workers)) != len(workers) or any(not re.fullmatch(r'[a-z][a-z0-9-]{0,31}', w)
                                                                  for w in workers):
            raise ValueError('workers need distinct public names')
        if lease_seconds is not None and (not math.isfinite(lease_seconds) or lease_seconds <= 0):
            raise ValueError('lease_seconds must be positive and finite, or None')
        self.workers = frozenset(workers)
        self.lease_seconds, self.clock, self.verify = lease_seconds, clock, verify
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._db = sqlite3.connect(database, check_same_thread=False)
        self._db.executescript('''
            CREATE TABLE IF NOT EXISTS board_tasks (
                id TEXT PRIMARY KEY, description TEXT NOT NULL, owner TEXT, revision INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending');
            CREATE TABLE IF NOT EXISTS board_artifacts (name TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT);
            CREATE TABLE IF NOT EXISTS board_mail (
                id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT, recipient TEXT, text TEXT, acked INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS board_dependencies (
                task TEXT, required TEXT, PRIMARY KEY (task, required));
            CREATE TABLE IF NOT EXISTS board_policy (
                task TEXT PRIMARY KEY, replay_safe INTEGER NOT NULL, verification_required INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS board_attempts (
                task TEXT, revision INTEGER, worker TEXT, deadline REAL, status TEXT, detail TEXT,
                PRIMARY KEY (task, revision));
            CREATE TABLE IF NOT EXISTS board_resolutions (
                task TEXT, revision INTEGER, actor TEXT, retry INTEGER, PRIMARY KEY (task, revision));
            CREATE TABLE IF NOT EXISTS board_identity (id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS board_claim_receipts (
                request TEXT PRIMARY KEY, task TEXT, worker TEXT, revision INTEGER);
            CREATE TABLE IF NOT EXISTS board_publications (
                task TEXT, claim_revision INTEGER, name TEXT, base_revision INTEGER, revision INTEGER, content TEXT,
                PRIMARY KEY (task, claim_revision));
        ''')
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            row = self._db.execute('SELECT id FROM board_identity').fetchone()
            self.journal_id = row[0] if row else uuid.uuid4().hex
            if row is None:
                self._db.execute('INSERT INTO board_identity VALUES (?)', (self.journal_id,))
        for worker in workers:
            self.workspace(worker).mkdir(parents=True, exist_ok=True)

    def workspace(self, worker):
        """The draft directory of a known worker; an unknown worker, or an aliased directory, raises ValueError."""
        if worker not in self.workers:
            raise ValueError('unknown worker')
        direct = self.directory / worker
        path = direct.resolve()
        if direct.is_symlink() or path != direct:
            raise ValueError('worker workspace must be its own direct directory, not an alias')
        return path

    def add(self, id: str, description: str, *, needs=(), replay_safe: bool = False):
        """Add a pending task at revision 0 with immutable dependencies and host-owned replay policy.

        Dependencies must already exist, so adding a task cannot introduce a cycle. Unknown dependencies
        raise ValueError; a repeated task id raises sqlite3.IntegrityError. All writes are one transaction.
        """
        if not id or not description:
            raise ValueError('task id and description must be nonempty')
        needs = tuple(dict.fromkeys(needs))
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            if any(not self._db.execute('SELECT 1 FROM board_tasks WHERE id = ?', (n,)).fetchone() for n in needs):
                raise ValueError('dependencies must name existing tasks')
            self._db.execute('INSERT INTO board_tasks (id, description) VALUES (?, ?)', (id, description))
            self._db.execute('INSERT INTO board_policy VALUES (?, ?, ?)',
                             (id, int(replay_safe), int(self.verify is not None)))
            self._db.executemany('INSERT INTO board_dependencies VALUES (?, ?)', [(id, n) for n in needs])

    def tasks(self):
        """Every task as {id, description, owner, revision, status}, by id.

        Status is pending, running, completed, failed, cancelled or uncertain. Only completed releases dependencies.
        """
        with self._lock:
            rows = self._db.execute('SELECT id, description, owner, revision, status FROM board_tasks ORDER BY id')
            return [dict(zip(('id', 'description', 'owner', 'revision', 'status'), row)) for row in rows]

    def schedule(self):
        """Read diagnostics: task fields, needs, ready, replay_safe, verification_required, deadline and attempts.

        `ready` is advisory; claim rechecks dependencies and revision atomically. Expired claims remain running
        until an explicit recover, and cannot publish or renew. Reading never reclaims or starts work.
        """
        with self._lock:
            rows = self._db.execute('''SELECT t.id, t.description, t.owner, t.revision, t.status,
                COALESCE(p.replay_safe, 0), a.deadline,
                (SELECT COUNT(*) FROM board_attempts WHERE task = t.id),
                NOT EXISTS (SELECT 1 FROM board_dependencies d JOIN board_tasks r ON r.id = d.required
                            WHERE d.task = t.id AND r.status != 'completed'), COALESCE(p.verification_required, 0)
                FROM board_tasks t LEFT JOIN board_policy p ON p.task = t.id
                LEFT JOIN board_attempts a ON a.task = t.id AND a.revision = t.revision ORDER BY t.id''').fetchall()
            dependencies = list(self._db.execute('SELECT task, required FROM board_dependencies ORDER BY required'))
        return [{**dict(zip(('id', 'description', 'owner', 'revision', 'status'), row[:5])),
                 'needs': [required for task, required in dependencies if task == row[0]],
                 'replay_safe': bool(row[5]), 'deadline': row[6], 'attempts': row[7],
                 'verification_required': bool(row[9]),
                 'ready': row[4] == 'pending' and bool(row[8])} for row in rows]

    def attempts(self, id):
        """The task's admitted attempts in revision order, including expiry, failure and cancellation requests."""
        with self._lock:
            rows = self._db.execute('SELECT revision, worker, deadline, status, detail FROM board_attempts '
                                    'WHERE task = ? ORDER BY revision', (id,))
            return [dict(zip(('revision', 'worker', 'deadline', 'status', 'detail'), row)) for row in rows]

    def artifact(self, name):
        """The published {name, revision, content}; revision 0 and content None before the first publication."""
        with self._lock:
            row = self._db.execute('SELECT revision, content FROM board_artifacts WHERE name = ?', (name,)).fetchone()
        return {'name': name, 'revision': row[0], 'content': row[1]} if row else {
            'name': name, 'revision': 0, 'content': None}

    def claim(self, worker, id, revision, *, request_id=None):
        """Take a pending task at the revision the worker last read; returns {id, owner, revision} with the new
        revision, which publish() and release() need. A task that changed since, or is not pending, raises
        ValueError, so of concurrent claims one wins. Dependencies must be completed. A claim and its attempt
        record commit before this method returns; the host may then dispatch work using the returned revision.
        An optional request_id stores a receipt atomically; repeating the same request returns the original
        claim, even after it expires. Use check_claim before dispatch; a receipt is historical evidence.
        """
        self.workspace(worker)
        if type(revision) is not int or revision < 0:
            raise ValueError('revision must be a nonnegative integer')
        if request_id is not None and (not isinstance(request_id, str) or not request_id.strip()):
            raise ValueError('claim request id must be nonempty text')
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            if request_id is not None:
                previous = self._db.execute('SELECT task, worker, revision FROM board_claim_receipts '
                                            'WHERE request = ?', (request_id,)).fetchone()
                if previous is not None:
                    if previous != (id, worker, revision + 1):
                        raise ValueError('claim request id already names different work')
                    return {'id': id, 'owner': worker, 'revision': revision + 1}
            if self._db.execute('''SELECT 1 FROM board_dependencies d JOIN board_tasks r ON r.id = d.required
                                  WHERE d.task = ? AND r.status != 'completed' ''', (id,)).fetchone():
                raise ValueError('dependencies are not completed')
            changed = self._db.execute("UPDATE board_tasks SET owner = ?, status = 'running', revision = revision + 1 "
                "WHERE id = ? AND status = 'pending' AND revision = ?", (worker, id, revision)).rowcount
            if not changed:
                raise ValueError('claim conflict: reload task revision')
            deadline = self._deadline()
            self._db.execute('INSERT INTO board_attempts VALUES (?, ?, ?, ?, ?, NULL)',
                             (id, revision + 1, worker, deadline, 'running'))
            if request_id is not None:
                self._db.execute('INSERT INTO board_claim_receipts VALUES (?, ?, ?, ?)',
                                 (request_id, id, worker, revision + 1))
        return {'id': id, 'owner': worker, 'revision': revision + 1}

    def claim_receipt(self, request_id):
        """The original {id, owner, revision} for a named claim, or None; does not renew or authorize it."""
        with self._lock:
            row = self._db.execute('SELECT task, worker, revision FROM board_claim_receipts WHERE request = ?',
                                   (request_id,)).fetchone()
        return dict(zip(('id', 'owner', 'revision'), row)) if row else None

    def check_claim(self, worker, id, revision):
        """Read a current unexpired ownership claim; stale ownership or expiry raises ValueError."""
        self.workspace(worker)
        with self._lock:
            return self._owned(worker, id, revision)

    def publication(self, id, claim_revision):
        """The immutable publication receipt for a claim, or None, even after later artifact updates."""
        with self._lock:
            row = self._db.execute('SELECT name, base_revision, revision, content FROM board_publications '
                                   'WHERE task = ? AND claim_revision = ?', (id, claim_revision)).fetchone()
        return dict(zip(('name', 'base_revision', 'revision', 'content'), row)) if row else None

    def _now(self):
        value = self.clock()
        if not math.isfinite(value):
            raise ValueError('the board clock must return finite values')
        return value

    def _deadline(self):
        if self.lease_seconds is None:
            return None
        value = self._now() + self.lease_seconds
        if not math.isfinite(value):
            raise ValueError('claim deadline must be finite')
        return value

    def _owned(self, worker, id, revision):
        row = self._db.execute('''SELECT t.id, t.description, t.owner, t.revision, t.status, a.deadline,
            COALESCE(p.verification_required, 0), COALESCE(p.replay_safe, 0)
            FROM board_tasks t LEFT JOIN board_attempts a ON a.task = t.id AND a.revision = t.revision
            LEFT JOIN board_policy p ON p.task = t.id
            WHERE t.id = ?''', (id,)).fetchone()
        if row is None or row[2:5] != (worker, revision, 'running'):
            raise ValueError('only the current task owner and revision can change it')
        if row[5] is not None and self._now() >= row[5]:
            raise ValueError('claim expired; the host must recover it')
        return {**dict(zip(('id', 'description', 'owner', 'revision', 'status'), row[:5])),
                'deadline': row[5], 'verification_required': bool(row[6]), 'replay_safe': bool(row[7])}

    def renew(self, worker, id, revision):
        """Extend a current, unexpired lease using the host's configured duration. Return the new deadline.

        Another owner, a stale revision, expiry or disabled leases raise ValueError. Revision stays the same.
        """
        self.workspace(worker)
        if type(revision) is not int or revision < 1:
            raise ValueError('revision must be a positive integer')
        if self.lease_seconds is None:
            raise ValueError('leases are disabled')
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            self._owned(worker, id, revision)
            deadline = self._deadline()
            changed = self._db.execute('UPDATE board_attempts SET deadline = ? WHERE task = ? AND revision = ?',
                                      (deadline, id, revision)).rowcount
            if not changed:
                raise ValueError('this claim has no renewable lease')
        return {'id': id, 'revision': revision, 'deadline': deadline}

    def draft(self, worker, path, content):
        """Write text (100,000 characters at most) to a relative path in the worker's own directory, which no
        other worker reads; returns {path, worker}. A path leaving the directory raises ValueError."""
        root = self.workspace(worker)
        if not isinstance(path, str) or not path or not isinstance(content, str) or len(content) > 100000:
            raise ValueError('draft needs a relative path and bounded text')
        if Path(path).is_absolute():
            raise ValueError('draft path must be relative')
        target = (root / path).resolve()
        if not target.is_relative_to(root):
            raise ValueError('draft must stay in this worker workspace')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding='utf-8')
        return {'path': path, 'worker': worker}

    def publish(self, worker, id, revision, name, base_revision, content):
        """Complete the worker's running task and publish `content` as artifact `name`, in one transaction.

        `revision` is the task's from claim(); `base_revision` the artifact's the worker read. Returns {id,
        artifact, revision}. Another owner, a stale task revision, or an artifact published since
        `base_revision` raises ValueError and changes neither: a slower worker cannot overwrite a newer result.
        """
        self.workspace(worker)
        if (type(revision) is not int or revision < 1 or type(base_revision) is not int or base_revision < 0
                or not isinstance(name, str) or not name or not isinstance(content, str) or len(content) > 100000):
            raise ValueError('publication needs valid revisions and bounded named content')
        with self._lock:
            task = self._owned(worker, id, revision)
        if task['verification_required'] and self.verify is None:
            raise ValueError('this task requires a configured publication verifier')
        if self.verify is not None and self.verify(task, {
                'name': name, 'base_revision': base_revision, 'content': content}) is not True:
            raise ValueError('publication failed independent verification')
        with self._lock, self._db:
            # Acquire the write transaction before reading the artifact revision.
            self._db.execute('BEGIN IMMEDIATE')
            self._owned(worker, id, revision)
            if cancel_requested():
                raise Cancelled('cancelled before board publication')
            current = self._db.execute('SELECT revision FROM board_artifacts WHERE name = ?', (name,)).fetchone()
            if (current[0] if current else 0) != base_revision:
                raise ValueError('artifact conflict: read the newer revision with read_artifact and merge it')
            self._db.execute('INSERT INTO board_artifacts VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE '
                'SET revision = excluded.revision, content = excluded.content', (name, base_revision + 1, content))
            self._db.execute("UPDATE board_tasks SET status = 'completed', revision = revision + 1 WHERE id = ?", (id,))
            self._db.execute("UPDATE board_attempts SET status = 'completed' WHERE task = ? AND revision = ?",
                             (id, revision))
            self._db.execute('INSERT INTO board_publications VALUES (?, ?, ?, ?, ?, ?)',
                             (id, revision, name, base_revision, base_revision + 1, content))
        return {'id': id, 'artifact': name, 'revision': base_revision + 1}

    def release(self, worker, id, revision):
        """Return the worker's running task to pending, with no owner, so another can claim it; returns {id,
        revision}. Another owner or a stale revision raises ValueError. A leased task must also be replay-safe:
        an unsafe owner cannot bypass host reconciliation by releasing work that may already have had effects.
        """
        self.workspace(worker)
        if type(revision) is not int or revision < 1:
            raise ValueError('revision must be a positive integer')
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self._owned(worker, id, revision)
            if task['deadline'] is not None and not task['replay_safe']:
                raise ValueError('a leased unsafe task needs host reconciliation before retry')
            changed = self._db.execute("UPDATE board_tasks SET owner = NULL, status = 'pending', "
                "revision = revision + 1 "
                "WHERE id = ? AND owner = ? AND revision = ? AND status = 'running'", (id, worker, revision)).rowcount
            if not changed:
                raise ValueError('only the current task owner and revision can release')
            self._db.execute("UPDATE board_attempts SET status = 'released' WHERE task = ? AND revision = ?",
                             (id, revision))
        return {'id': id, 'revision': revision + 1}

    def recover(self, id: str, revision: int):
        """Host-only expiry recovery: pending for replay-safe tasks, uncertain for others; return the new state.

        Requires the current running revision and an expired lease. It fences the old attempt by incrementing
        revision; it does not stop its process or undo external effects. No worker tool exposes this operation.
        """
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            row = self._db.execute('''SELECT t.status, t.revision, a.deadline, COALESCE(p.replay_safe, 0)
                FROM board_tasks t LEFT JOIN board_attempts a ON a.task = t.id AND a.revision = t.revision
                LEFT JOIN board_policy p ON p.task = t.id WHERE t.id = ?''', (id,)).fetchone()
            if row is None or row[:2] != ('running', revision) or row[2] is None or self._now() < row[2]:
                raise ValueError('recovery needs the current running revision and an expired lease')
            status = 'pending' if row[3] else 'uncertain'
            self._db.execute('UPDATE board_tasks SET status = ?, owner = NULL, revision = revision + 1 WHERE id = ?',
                             (status, id))
            self._db.execute("UPDATE board_attempts SET status = 'expired' WHERE task = ? AND revision = ?",
                             (id, revision))
        return {'id': id, 'revision': revision + 1, 'status': status}

    def resolve(self, id: str, revision: int, *, retry: bool, actor: str):
        """Host-only reconciliation of an uncertain task: retry to pending, or stop as failed.

        The host supplies a nonempty actor and records the decision atomically with the new revision. This
        records a trusted decision, not proof of exactly-once effects. Workers cannot resolve via tools().
        """
        if not actor.strip():
            raise ValueError('reconciliation needs an actor')
        status = 'pending' if retry else 'failed'
        with self._lock, self._db:
            changed = self._db.execute('UPDATE board_tasks SET status = ?, revision = revision + 1 '
                "WHERE id = ? AND revision = ? AND status = 'uncertain'", (status, id, revision)).rowcount
            if not changed:
                raise ValueError('reconciliation needs the current uncertain task revision')
            self._db.execute('INSERT INTO board_resolutions VALUES (?, ?, ?, ?)', (id, revision, actor, int(retry)))
        return {'id': id, 'revision': revision + 1, 'status': status, 'actor': actor}

    def resolutions(self, id):
        """The trusted reconciliation decisions for this task, in revision order."""
        with self._lock:
            rows = self._db.execute('SELECT revision, actor, retry FROM board_resolutions WHERE task = ? '
                                    'ORDER BY revision', (id,))
            return [{'revision': r, 'actor': actor, 'retry': bool(retry)} for r, actor, retry in rows]

    def fail(self, worker, id, revision, reason):
        """Stop this owner's current attempt as failed, recording bounded feedback; dependents stay blocked."""
        self.workspace(worker)
        if type(revision) is not int or revision < 1:
            raise ValueError('revision must be a positive integer')
        if not isinstance(reason, str) or not reason.strip() or len(reason) > 4000:
            raise ValueError('failure reason must be 1–4000 characters')
        with self._lock, self._db:
            self._db.execute('BEGIN IMMEDIATE')
            self._owned(worker, id, revision)
            self._db.execute("UPDATE board_tasks SET status = 'failed', revision = revision + 1 WHERE id = ?", (id,))
            self._db.execute("UPDATE board_attempts SET status = 'failed', detail = ? WHERE task = ? AND revision = ?",
                             (reason, id, revision))
        return {'id': id, 'revision': revision + 1, 'status': 'failed'}

    def cancel(self, id: str, revision: int):
        """Host-only cancellation of pending/running task admission; fence publication, not its external process.

        A running attempt records cancel_requested. The caller must separately stop or reconcile the worker.
        A completed, failed, cancelled or uncertain task cannot be cancelled through this operation.
        """
        with self._lock, self._db:
            changed = self._db.execute("UPDATE board_tasks SET status = 'cancelled', revision = revision + 1 "
                "WHERE id = ? AND revision = ? AND status IN ('pending', 'running')", (id, revision)).rowcount
            if not changed:
                raise ValueError('cancellation needs the current pending or running revision')
            self._db.execute("UPDATE board_attempts SET status = 'cancel_requested' WHERE task = ? AND revision = ?",
                             (id, revision))
        return {'id': id, 'revision': revision + 1, 'status': 'cancelled'}

    def send(self, worker, to, text):
        """Send 1–4000 characters from `worker` to another known worker; returns {id, to}."""
        self.workspace(worker); self.workspace(to)
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            raise ValueError('mail needs 1–4000 characters')
        with self._lock, self._db:
            id = self._db.execute('INSERT INTO board_mail (sender, recipient, text) VALUES (?, ?, ?)',
                                 (worker, to, text)).lastrowid
        return {'id': id, 'to': to}

    def mail(self, worker):
        """The worker's unacknowledged mail, oldest first, as {id, sender, text}; reading does not acknowledge it."""
        self.workspace(worker)
        with self._lock:
            rows = self._db.execute('SELECT id, sender, text FROM board_mail WHERE recipient = ? AND acked = 0 '
                                   'ORDER BY id', (worker,))
            return [dict(zip(('id', 'sender', 'text'), row)) for row in rows]

    def ack(self, worker, id):
        """Acknowledge one of the worker's messages so mail() stops returning it; another's id raises ValueError."""
        self.workspace(worker)
        if type(id) is not int:
            raise ValueError('mail id must be an integer')
        with self._lock, self._db:
            changed = self._db.execute('UPDATE board_mail SET acked = 1 WHERE id = ? AND recipient = ?',
                                      (id, worker)).rowcount
            if not changed:
                raise ValueError('unknown mail for this worker')
        return {'acked': id}

    def tools(self, worker):
        """The board's tools for one worker, with the identity bound here: no tool takes a worker argument, and
        a call with an extra argument fails, as feedback to the model. `read_artifact` gives a refused publisher
        the newer revision and its content to merge."""
        self.workspace(worker)
        def claim_task(id, revision):
            return self.claim(worker, id, revision)
        def read_artifact(name):
            if not isinstance(name, str) or not name:
                raise ValueError('read_artifact needs an artifact name')
            return self.artifact(name)
        def write_draft(path, content):
            return self.draft(worker, path, content)
        def publish_task(id, revision, name, base_revision, content):
            return self.publish(worker, id, revision, name, base_revision, content)
        def send_mail(to, text):
            return self.send(worker, to, text)
        def read_mail():
            return self.mail(worker)
        def ack_mail(id):
            return self.ack(worker, id)
        def release_task(id, revision):
            return self.release(worker, id, revision)
        def renew_claim(id, revision):
            return self.renew(worker, id, revision)
        def fail_task(id, revision, reason):
            return self.fail(worker, id, revision, reason)
        string, integer = {'type': 'string'}, {'type': 'integer'}
        specs = [('board_tasks', self.tasks, {}), ('claim_task', claim_task, {'id': string, 'revision': integer}),
            ('board_schedule', self.schedule, {}), ('read_artifact', read_artifact, {'name': string}),
            ('write_draft', write_draft, {'path': string, 'content': string}),
            ('publish_task', publish_task, {'id': string, 'revision': integer, 'name': string,
                                          'base_revision': integer, 'content': string}),
            ('release_task', release_task, {'id': string, 'revision': integer}),
            ('renew_claim', renew_claim, {'id': string, 'revision': integer}),
            ('fail_task', fail_task, {'id': string, 'revision': integer, 'reason': string}),
            ('send_mail', send_mail, {'to': string, 'text': string}), ('read_mail', read_mail, {}),
            ('ack_mail', ack_mail, {'id': integer})]
        return [Tool(name, f'{name}: identity is bound to worker {worker}.',
            {'type': 'object', 'properties': props, 'required': list(props), 'additionalProperties': False}, handler)
            for name, handler, props in specs]

    def close(self):
        self._db.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
