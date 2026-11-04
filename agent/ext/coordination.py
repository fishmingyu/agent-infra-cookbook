"""Worker-bound coordination: isolated draft directories, durable mail, task claims and revision-safe publication.

The host binds worker identity when creating tools; no tool accepts a sender/owner identity from the model.
Canonical artifacts live in SQLite. Completing a task and publishing its artifact share one transaction;
compare-and-swap revisions reject stale writes. Draft directories are ordinary filesystem paths, not OS
sandboxes. Execute untrusted processes only through the existing sandbox tools. Mail reads are repeatable
until explicitly acknowledged. Claims have no automatic expiry or durable child-process scheduler.
"""

from pathlib import Path
import re
import sqlite3
import threading

from agent.tools.registry import Tool


class Board:
    """One shared board with a trusted worker set; SQLite serializes independent writers and local calls use a lock."""

    def __init__(self, database, directory, workers):
        workers = list(workers)
        if not workers or len(set(workers)) != len(workers) or any(not re.fullmatch(r'[a-z][a-z0-9-]{0,31}', w)
                                                                  for w in workers):
            raise ValueError('workers need distinct public names')
        self.workers = frozenset(workers)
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
        ''')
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

    def add(self, id: str, description: str):
        """Add a pending task at revision 0; a repeated id raises sqlite3.IntegrityError."""
        if not id or not description:
            raise ValueError('task id and description must be nonempty')
        with self._lock, self._db:
            self._db.execute('INSERT INTO board_tasks (id, description) VALUES (?, ?)', (id, description))

    def tasks(self):
        """Every task as {id, description, owner, revision, status}, by id; status is pending, running or completed."""
        with self._lock:
            rows = self._db.execute('SELECT id, description, owner, revision, status FROM board_tasks ORDER BY id')
            return [dict(zip(('id', 'description', 'owner', 'revision', 'status'), row)) for row in rows]

    def artifact(self, name):
        """The published {name, revision, content}; revision 0 and content None before the first publication."""
        with self._lock:
            row = self._db.execute('SELECT revision, content FROM board_artifacts WHERE name = ?', (name,)).fetchone()
        return {'name': name, 'revision': row[0], 'content': row[1]} if row else {
            'name': name, 'revision': 0, 'content': None}

    def claim(self, worker, id, revision):
        """Take a pending task at the revision the worker last read; returns {id, owner, revision} with the new
        revision, which publish() and release() need. A task that changed since, or is not pending, raises
        ValueError, so of concurrent claims one wins."""
        self.workspace(worker)
        if type(revision) is not int or revision < 0:
            raise ValueError('revision must be a nonnegative integer')
        with self._lock, self._db:
            changed = self._db.execute("UPDATE board_tasks SET owner = ?, status = 'running', revision = revision + 1 "
                "WHERE id = ? AND status = 'pending' AND revision = ?", (worker, id, revision)).rowcount
            if not changed:
                raise ValueError('claim conflict: reload task revision')
        return {'id': id, 'owner': worker, 'revision': revision + 1}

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
        with self._lock, self._db:
            # Acquire the write transaction before reading the artifact revision.
            self._db.execute('BEGIN IMMEDIATE')
            task = self._db.execute('SELECT owner, revision, status FROM board_tasks WHERE id = ?', (id,)).fetchone()
            if task != (worker, revision, 'running'):
                raise ValueError('only the current task owner and revision can publish')
            current = self._db.execute('SELECT revision FROM board_artifacts WHERE name = ?', (name,)).fetchone()
            if (current[0] if current else 0) != base_revision:
                raise ValueError('artifact conflict: inspect and merge the newer revision')
            self._db.execute('INSERT INTO board_artifacts VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE '
                'SET revision = excluded.revision, content = excluded.content', (name, base_revision + 1, content))
            self._db.execute("UPDATE board_tasks SET status = 'completed', revision = revision + 1 WHERE id = ?", (id,))
        return {'id': id, 'artifact': name, 'revision': base_revision + 1}

    def release(self, worker, id, revision):
        """Return the worker's running task to pending, with no owner, so another can claim it; returns {id,
        revision}. Another owner or a stale revision raises ValueError."""
        self.workspace(worker)
        if type(revision) is not int or revision < 1:
            raise ValueError('revision must be a positive integer')
        with self._lock, self._db:
            changed = self._db.execute("UPDATE board_tasks SET owner = NULL, status = 'pending', "
                "revision = revision + 1 "
                "WHERE id = ? AND owner = ? AND revision = ? AND status = 'running'", (id, worker, revision)).rowcount
            if not changed:
                raise ValueError('only the current task owner and revision can release')
        return {'id': id, 'revision': revision + 1}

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
        a call with an extra argument fails, as feedback to the model."""
        self.workspace(worker)
        def claim_task(id, revision):
            return self.claim(worker, id, revision)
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
        string, integer = {'type': 'string'}, {'type': 'integer'}
        specs = [('board_tasks', self.tasks, {}), ('claim_task', claim_task, {'id': string, 'revision': integer}),
            ('write_draft', write_draft, {'path': string, 'content': string}),
            ('publish_task', publish_task, {'id': string, 'revision': integer, 'name': string,
                                          'base_revision': integer, 'content': string}),
            ('release_task', release_task, {'id': string, 'revision': integer}),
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
