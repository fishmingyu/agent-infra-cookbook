"""Lesson 25 · coordination: you write Board.claim, check_claim, draft and publish: a worker's identity is bound to
its tools, and a stale write
cannot replace a newer revision.

The rest is provided in coordination_base.py.
"""

from pathlib import Path

from agent.errors import Cancelled
from agent.tools.tool import cancel_requested
from agent.ext.coordination_base import BoardBase


class Board(BoardBase):
    """One shared board with a trusted worker set; SQLite serializes independent writers and local calls use a lock."""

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
            deadline = self.deadline_for()
            self._db.execute('INSERT INTO board_attempts VALUES (?, ?, ?, ?, ?, NULL)',
                             (id, revision + 1, worker, deadline, 'running'))
            if request_id is not None:
                self._db.execute('INSERT INTO board_claim_receipts VALUES (?, ?, ?, ?)',
                                 (request_id, id, worker, revision + 1))
        return {'id': id, 'owner': worker, 'revision': revision + 1}

    def check_claim(self, worker, id, revision):
        """Read a current unexpired ownership claim; stale ownership or expiry raises ValueError."""
        self.workspace(worker)
        with self._lock:
            return self.owned_claim(worker, id, revision)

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
            task = self.owned_claim(worker, id, revision)
        if task['verification_required'] and self.verify is None:
            raise ValueError('this task requires a configured publication verifier')
        if self.verify is not None and self.verify(task, {
                'name': name, 'base_revision': base_revision, 'content': content}) is not True:
            raise ValueError('publication failed independent verification')
        with self._lock, self._db:
            # Acquire the write transaction before reading the artifact revision.
            self._db.execute('BEGIN IMMEDIATE')
            self.owned_claim(worker, id, revision)
            if cancel_requested():
                raise Cancelled('cancelled before board publication')
            current = self._db.execute('SELECT revision FROM board_artifacts WHERE name = ?', (name,)).fetchone()
            if (current[0] if current else 0) != base_revision:
                raise ValueError('artifact conflict: inspect and merge the newer revision')
            self._db.execute('INSERT INTO board_artifacts VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE '
                'SET revision = excluded.revision, content = excluded.content', (name, base_revision + 1, content))
            self._db.execute("UPDATE board_tasks SET status = 'completed', revision = revision + 1 WHERE id = ?", (id,))
            self._db.execute("UPDATE board_attempts SET status = 'completed' WHERE task = ? AND revision = ?",
                             (id, revision))
            self._db.execute('INSERT INTO board_publications VALUES (?, ?, ?, ?, ?, ?)',
                             (id, revision, name, base_revision, base_revision + 1, content))
        return {'id': id, 'artifact': name, 'revision': base_revision + 1}
