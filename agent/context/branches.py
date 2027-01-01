"""Immutable conversation ancestry and revision-bound branch sessions.

Forks share complete stored prefixes; appends commit whole batches on one branch. Cursor moves never erase
nodes. Reads verify bounded JSON, hashes and ancestry, and never call a model or execute a tool. Each handle
pins its head/revision; stale writes raise ValueError until the caller explicitly refreshes. pop_item can
temporarily expose a partial batch as Session specifies; finish the undo before appending or forking.
Protect the dedicated database like conversation storage: full prompts, tool results and summaries are text.
"""

from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
import re
import sqlite3
from uuid import uuid4

from agent.context.branch_summary import branch_summary_plan, branch_summary_result
from agent.context.session import Session, check_snapshots, load_context_report, store_context_report, validate_history
from agent.context.configuration import SnapshotStore
from agent.errors import APIStatusError, Cancelled, ExtractionError
from agent.messages import CONFIGURATION_ROLES, conversation_items


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(',', ':'))


def _read(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate key in branch data')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError('non-JSON number in branch data')
    value = json.loads(text, object_pairs_hook=unique, parse_constant=invalid)
    _json(value)
    return value


def _id(value, *, optional=False):
    if optional and value is None:
        return value
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{32}', value):
        raise ValueError('invalid branch or node identity')
    return value


def _label(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 128:
        raise ValueError('branch names and scope must be bounded nonempty text')
    return value


def _digest(node):
    return sha256(_json({key: node[key] for key in ('id', 'parent', 'branch', 'batch', 'position', 'size', 'item')})
                  .encode()).hexdigest()


class BranchJournal:
    """One SQLite branch namespace; definitions/credentials and environment state remain outside it.

    Limits bound a stored batch and each ancestry walk. WAL/FULL transactions commit complete batches and
    cursor changes. Separate handles can run on separate branches; one handle has one synchronous caller.
    """

    def __init__(self, path, *, scope: str, max_nodes=10_000, max_batch_bytes=2_000_000,
                 max_summary_bytes=1_000_000):
        if any(type(value) is not int or value < 1 for value in (max_nodes, max_batch_bytes, max_summary_bytes)):
            raise ValueError('branch node and batch limits must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.scope = _label(scope)
        self.max_nodes, self.max_batch_bytes = max_nodes, max_batch_bytes
        self.max_summary_bytes = max_summary_bytes
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported branch database version')
            for statement in (
                'CREATE TABLE IF NOT EXISTS branch_owner (scope TEXT PRIMARY KEY, id TEXT NOT NULL)',
                '''CREATE TABLE IF NOT EXISTS branch_heads (
                    id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, base TEXT, head TEXT, revision INTEGER NOT NULL)''',
                '''CREATE TABLE IF NOT EXISTS branch_nodes (
                    id TEXT PRIMARY KEY, parent TEXT, branch TEXT NOT NULL, batch TEXT NOT NULL,
                    position INTEGER NOT NULL, size INTEGER NOT NULL, item TEXT NOT NULL, digest TEXT NOT NULL)''',
                '''CREATE TABLE IF NOT EXISTS branch_events (
                    branch TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL,
                    before_node TEXT, after_node TEXT, detail TEXT NOT NULL,
                    PRIMARY KEY(branch, revision))''',
                '''CREATE TABLE IF NOT EXISTS branch_summaries (
                    id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, intent TEXT NOT NULL, digest TEXT NOT NULL,
                    state TEXT NOT NULL, revision INTEGER NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0,
                    raw TEXT, raw_hash TEXT, error_type TEXT, published_node TEXT)''',
                '''CREATE TABLE IF NOT EXISTS branch_summary_events (
                    summary TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT, reason TEXT,
                    PRIMARY KEY(summary, revision))''',
            ):
                db.execute(statement)
            owner = db.execute('SELECT scope, id FROM branch_owner').fetchone()
            if owner is None:
                self.journal_id = uuid4().hex
                db.execute('INSERT INTO branch_owner VALUES (?, ?)', (self.scope, self.journal_id))
            elif owner['scope'] != self.scope:
                raise ValueError('branch journal belongs to another scope')
            else:
                self.journal_id = _id(owner['id'])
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

    def _node(self, db, id):
        row = db.execute('SELECT * FROM branch_nodes WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise ValueError('broken or unknown branch ancestry')
        node = dict(row)
        for key in ('id', 'branch', 'batch', 'parent'):
            _id(node[key], optional=key == 'parent')
        if (type(node['position']) is not int or type(node['size']) is not int or not isinstance(node['item'], str)
                or not 0 <= node['position'] < node['size'] <= self.max_nodes
                or len(node['item'].encode()) > self.max_batch_bytes or _digest(node) != node['digest']):
            raise ValueError('invalid or changed stored branch node')
        node['item'] = _read(node['item'])
        return node

    def _lineage(self, db, head, *, complete=False):
        _id(head, optional=True)
        nodes, seen = [], set()
        while head is not None:
            if head in seen or len(nodes) >= self.max_nodes:
                raise ValueError('branch ancestry contains a cycle or exceeds its node limit')
            seen.add(head)
            node = self._node(db, head)
            nodes.append(node)
            head = node['parent']
        nodes.reverse()
        previous = None
        for node in nodes:
            if node['position'] == 0:
                valid = previous is None or previous['position'] == previous['size'] - 1
            else:
                valid = (previous is not None and previous['batch'] == node['batch']
                         and previous['position'] + 1 == node['position'] and previous['size'] == node['size'])
            if not valid:
                raise ValueError('branch ancestry splits a committed batch')
            previous = node
        if complete and nodes and nodes[-1]['position'] != nodes[-1]['size'] - 1:
            raise ValueError('operation needs a complete batch boundary')
        if complete:
            validate_history([node['item'] for node in nodes])
        return nodes

    @staticmethod
    def _branch(db, id):
        row = db.execute('SELECT * FROM branch_heads WHERE id = ?', (id,)).fetchone()
        if row is None:
            raise KeyError(id)
        branch = dict(row)
        _id(branch['id'])
        _id(branch['base'], optional=True)
        _id(branch['head'], optional=True)
        _label(branch['name'])
        if type(branch['revision']) is not int or branch['revision'] < 0:
            raise ValueError('invalid branch revision')
        return branch

    def fork(self, name: str, at: str | None = None):
        """Create a named cursor at a complete immutable point; repeat the same name/base to reopen it."""
        _label(name)
        with self._connection(True) as db:
            self._lineage(db, at, complete=True)
            existing = db.execute('SELECT id FROM branch_heads WHERE name = ?', (name,)).fetchone()
            if existing is not None:
                branch = self._branch(db, existing[0])
                if branch['base'] != at:
                    raise ValueError('branch name already has another fork point')
                self._lineage(db, branch['head'], complete=True)
            else:
                id = uuid4().hex
                db.execute('INSERT INTO branch_heads VALUES (?, ?, ?, ?, 0)', (id, name, at, at))
                db.execute('INSERT INTO branch_events VALUES (?, 0, ?, NULL, ?, ?)', (id, 'forked', at, '{}'))
                branch = self._branch(db, id)
        return BranchSession(self, branch)

    def open(self, name: str):
        """Open a pinned handle for the current cursor, validating its complete stored history."""
        with self._connection() as db:
            row = db.execute('SELECT id FROM branch_heads WHERE name = ?', (name,)).fetchone()
            if row is None:
                raise KeyError(name)
            branch = self._branch(db, row[0])
            self._lineage(db, branch['head'], complete=True)
        return BranchSession(self, branch)

    def branches(self) -> list[dict]:
        """Passive cursor metadata in admission order, including the original fork point and revision."""
        with self._connection() as db:
            return [self._branch(db, row[0]) for row in db.execute('SELECT id FROM branch_heads ORDER BY rowid')]

    def history(self, head) -> list[dict]:
        """Read a complete immutable point, even after a cursor moved away; do not restore external state."""
        with self._connection() as db:
            return [node['item'] for node in self._lineage(db, head, complete=True)]

    def nodes(self, head) -> list[dict]:
        """Passive source nodes at a complete point, in ancestry order; includes batch boundaries and hashes."""
        with self._connection() as db:
            return self._lineage(db, head, complete=True)

    def events(self, branch_id) -> list[dict]:
        """Passive cursor transitions; old nodes and branch-summary source records are never erased."""
        with self._connection() as db:
            self._branch(db, branch_id)
            return [{**dict(row), 'detail': _read(row['detail'])} for row in db.execute(
                'SELECT * FROM branch_events WHERE branch = ? ORDER BY revision', (branch_id,))]

    def common_ancestor(self, first, second):
        """Deepest shared immutable node, or None for disjoint roots; both points must be complete."""
        with self._connection() as db:
            left = self._lineage(db, first, complete=True)
            right = self._lineage(db, second, complete=True)
            ancestor = None
            for a, b in zip(left, right):
                if a['id'] != b['id']:
                    break
                ancestor = a['id']
            return ancestor

    def _current(self, db, session):
        branch = self._branch(db, session.branch_id)
        if (branch['head'], branch['revision']) != (session.head, session.revision):
            raise ValueError('stale branch handle; refresh explicitly before writing')
        return branch

    def _move(self, db, branch, head, action, detail=None):
        db.execute('UPDATE branch_heads SET head = ?, revision = revision + 1 WHERE id = ?', (head, branch['id']))
        db.execute('INSERT INTO branch_events VALUES (?, ?, ?, ?, ?, ?)',
                   (branch['id'], branch['revision'] + 1, action, branch['head'], head, _json(detail or {})))
        return dict(branch, head=head, revision=branch['revision'] + 1)

    def _append(self, db, branch, items, *, action='appended', detail=None):
        encoded = _json(items)
        if len(encoded.encode()) > self.max_batch_bytes:
            raise ValueError('branch batch exceeds its byte limit')
        items = _read(encoded)
        if not isinstance(items, list):
            raise ValueError('branch batch must be a message list')
        nodes = self._lineage(db, branch['head'], complete=True)
        validate_history([*[node['item'] for node in nodes], *items])
        if len(nodes) + len(items) > self.max_nodes:
            raise ValueError('branch history exceeds its node limit')
        if not items:
            return branch
        parent, batch = branch['head'], uuid4().hex
        for position, item in enumerate(items):
            node = {'id': uuid4().hex, 'parent': parent, 'branch': branch['id'], 'batch': batch,
                    'position': position, 'size': len(items), 'item': _json(item)}
            db.execute('INSERT INTO branch_nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                       (*node.values(), _digest(node)))
            parent = node['id']
        return self._move(db, branch, parent, action, detail)

    def _summary(self, db, id):
        found = db.execute('SELECT * FROM branch_summaries WHERE id = ?', (id,)).fetchone()
        if found is None:
            raise KeyError(id)
        row = dict(found)
        if (row['state'] not in ('queued', 'active', 'captured', 'completed', 'published', 'failed',
                                'uncertain', 'cancelled')
                or type(row['revision']) is not int or row['revision'] < 0 or row['cancelled'] not in (0, 1)
                or not isinstance(row['intent'], str) or len(row['intent'].encode()) > self.max_batch_bytes
                or sha256(row['intent'].encode()).hexdigest() != row['digest']):
            raise ValueError('invalid or changed branch summary intent')
        intent = _read(row['intent'])
        keys = {'prompt', 'selected', 'omitted', 'journal_id', 'source', 'target', 'target_head', 'target_revision',
                'ancestor', 'model', 'input_tokens', 'params', 'result_limit'}
        if not isinstance(intent, dict) or set(intent) != keys:
            raise ValueError('invalid stored branch summary declaration')
        for key in ('journal_id', 'source', 'target', 'target_head', 'ancestor'):
            _id(intent[key], optional=key == 'ancestor')
        if (intent['journal_id'] != self.journal_id or type(intent['target_revision']) is not int
                or intent['target_revision'] < 0 or type(intent['result_limit']) is not int
                or intent['result_limit'] < 1):
            raise ValueError('invalid stored branch summary scope or limit')
        _label(intent['model'])
        params, prompt, selected = intent['params'], intent['prompt'], intent['selected']
        if (type(intent['input_tokens']) is not int or intent['input_tokens'] < 1
                or type(intent['omitted']) is not int or intent['omitted'] < 0
                or not isinstance(params, dict) or set(params) != {'max_tokens'}
                or type(params['max_tokens']) is not int or params['max_tokens'] < 1
                or not isinstance(prompt, list) or len(prompt) != 2
                or any(not isinstance(message, dict) or set(message) != {'role', 'content'}
                       or message['role'] != role or not isinstance(message['content'], str)
                       for message, role in zip(prompt, ('system', 'user')))
                or not isinstance(selected, list) or not 0 < len(selected) <= self.max_nodes):
            raise ValueError('invalid stored branch summary request or selection')
        for node_id in selected:
            _id(node_id)
        if len(set(selected)) != len(selected):
            raise ValueError('branch summary selection repeats a node')
        if row['raw'] is not None and (not isinstance(row['raw'], str)
                or len(row['raw'].encode()) > intent['result_limit']
                or sha256(row['raw'].encode()).hexdigest() != row['raw_hash']):
            raise ValueError('changed or oversized saved branch summary response')
        if (row['state'] in ('captured', 'completed', 'published') and row['raw'] is None
                or (row['raw'] is None) != (row['raw_hash'] is None)
                or (row['published_node'] is not None) != (row['state'] == 'published')
                or row['cancelled'] and row['state'] != 'cancelled'):
            raise ValueError('branch summary state does not match its evidence')
        _id(row['published_node'], optional=True)
        row['intent'] = intent
        return row

    @staticmethod
    def _summary_change(db, row, state, action, *, actor=None, reason=None, **fields):
        fields = dict(fields, state=state, revision=row['revision'] + 1)
        names = ', '.join(f'{key} = ?' for key in fields)
        changed = db.execute(f'UPDATE branch_summaries SET {names} WHERE id = ? AND revision = ?',
                             (*fields.values(), row['id'], row['revision'])).rowcount
        if not changed:
            raise ValueError('stale branch summary revision')
        db.execute('INSERT INTO branch_summary_events VALUES (?, ?, ?, ?, ?)',
                   (row['id'], row['revision'] + 1, action, actor, reason))
        return row['revision'] + 1

    def prepare_summary(self, request_id: str, source_head: str, target, *, model: str,
                        input_tokens=4000, max_tokens=1000) -> dict:
        """Freeze one source delta and target snapshot; duplicates retain the original prepared point.

        Input tokens are estimated JSON bytes, not exact provider tokens. The configured client's defaults,
        attempt observers and credentials remain host-owned. The target must already have a user history.
        """
        _label(request_id)
        _label(model)
        if any(type(value) is not int or value < 1 for value in (input_tokens, max_tokens)):
            raise ValueError('branch summary input/output budgets must be positive integers')
        self._same_journal(target)
        with self._connection(True) as db:
            existing = db.execute('SELECT id FROM branch_summaries WHERE request = ?', (request_id,)).fetchone()
            if existing is not None:
                row = self._summary(db, existing[0])
                old = row['intent']
                if (old['source'], old['target'], old['model'], old['input_tokens'], old['params']) != (
                        source_head, target.branch_id, model, input_tokens, {'max_tokens': max_tokens}):
                    raise ValueError('summary request id already admitted different work')
                id = row['id']
            else:
                branch = self._current(db, target)
                source = self._lineage(db, source_head, complete=True)
                destination = self._lineage(db, branch['head'], complete=True)
                if not source or not destination:
                    raise ValueError('branch summary needs nonempty source and target histories')
                ancestor = None
                for a, b in zip(source, destination):
                    if a['id'] != b['id']:
                        break
                    ancestor = a['id']
                plan = branch_summary_plan(source, ancestor, branch['head'], input_tokens)
                intent = dict(plan, journal_id=self.journal_id, source=source_head, target=branch['id'],
                              target_head=branch['head'], target_revision=branch['revision'], ancestor=ancestor,
                              model=model, input_tokens=input_tokens, params={'max_tokens': max_tokens},
                              result_limit=self.max_summary_bytes)
                encoded = _json(intent)
                if len(encoded.encode()) > self.max_batch_bytes:
                    raise ValueError('branch summary intent exceeds its byte limit')
                id = uuid4().hex
                db.execute('''INSERT INTO branch_summaries
                    (id, request, intent, digest, state, revision) VALUES (?, ?, ?, ?, 'queued', 0)''',
                    (id, request_id, encoded, sha256(encoded.encode()).hexdigest()))
                db.execute("INSERT INTO branch_summary_events VALUES (?, 0, 'prepared', NULL, NULL)", (id,))
        return self.get_summary(id)

    def _same_journal(self, session):
        if session.journal.path != self.path or session.journal.journal_id != self.journal_id:
            raise ValueError('branch handle belongs to another journal')

    def get_summary(self, id) -> dict:
        """Passive immutable intent/raw evidence and a parsed result when valid; never dispatch or publish."""
        with self._connection() as db:
            row = self._summary(db, id)
        result = None
        if row['raw'] is not None:
            try:
                result = branch_summary_result(row['raw'])
            except (ValueError, RecursionError, ExtractionError, APIStatusError):
                pass
        return dict(row, result=result)

    def summaries(self) -> list[dict]:
        """Passive summary jobs in admission order, including unfinished and unpublished paid artifacts."""
        with self._connection() as db:
            ids = [row[0] for row in db.execute('SELECT id FROM branch_summaries ORDER BY rowid')]
        return [self.get_summary(id) for id in ids]

    def summary_events(self, id) -> list[dict]:
        """Passive committed lifecycle and trusted recovery/adoption provenance, ordered by revision."""
        with self._connection() as db:
            self._summary(db, id)
            return [dict(row) for row in db.execute('SELECT * FROM branch_summary_events WHERE summary = ? '
                                                   'ORDER BY revision', (id,))]

    def _capture_summary(self, id, revision, raw):
        digest = sha256(raw.encode()).hexdigest()
        with self._connection(True) as db:
            row = self._summary(db, id)
            if len(raw.encode()) > min(self.max_summary_bytes, row['intent']['result_limit']):
                raise ValueError('branch summary response exceeds its byte limit')
            if row['raw'] is not None and row['raw_hash'] != digest:
                raise ValueError('a captured branch summary response cannot change')
            owned = row['revision'] == revision and row['state'] == 'active' and not row['cancelled']
            state = 'captured' if owned else row['state']
            changed = self._summary_change(db, row, state, 'captured' if owned else 'late_capture',
                                          raw=raw, raw_hash=digest)
        return changed, owned

    def run_summary(self, id, client, *, cancel=None) -> dict:
        """Run one queued job, or read an already completed artifact; never replay unfinished work.

        A complete client-returned response is captured before parsing. Client-internal observations happen
        before that return and retain their own evidence/accounting. This call does not publish model context.
        """
        if cancel is not None and cancel.is_set():
            raise Cancelled('cancelled before branch summary admission')
        cached = False
        with self._connection(True) as db:
            row = self._summary(db, id)
            if row['cancelled']:
                raise Cancelled('branch summary admission is cancelled')
            if row['state'] in ('completed', 'published'):
                cached = True
            elif row['state'] != 'queued':
                raise ValueError('branch summary is not queued; inspect and recover explicitly')
            else:
                if cancel is not None and cancel.is_set():
                    raise Cancelled('cancelled before branch summary dispatch')
                revision = self._summary_change(db, row, 'active', 'started')
                intent = row['intent']
        if cached:
            return self._return_summary(id, cancel)
        try:
            with self._connection() as db:
                current = self._summary(db, id)
                if current['state'] != 'active' or current['revision'] != revision or current['cancelled']:
                    raise Cancelled('branch summary closed before dispatch')
            if cancel is not None and cancel.is_set():
                self.cancel_summary(id, actor='caller', reason='cancelled before summary dispatch')
                raise Cancelled('cancelled before branch summary dispatch')
            raw = client.chat(messages=intent['prompt'], model=intent['model'], **intent['params'])
            revision, owned = self._capture_summary(id, revision, raw)
            if not owned:
                if self.get_summary(id)['cancelled']:
                    raise Cancelled('branch summary response belongs to a cancelled attempt')
                raise ValueError('stale branch summary attempt')
            branch_summary_result(raw)
            cancelled = False
            with self._connection(True) as db:
                current = self._summary(db, id)
                if current['cancelled']:
                    raise Cancelled('branch summary was cancelled after its response')
                if current['state'] != 'captured' or current['revision'] != revision:
                    raise ValueError('stale branch summary completion')
                cancelled = cancel is not None and cancel.is_set()
                self._summary_change(db, current, 'cancelled' if cancelled else 'completed',
                                     'cancelled' if cancelled else 'completed', cancelled=int(cancelled))
            if cancelled:
                raise Cancelled('cancelled after branch summary capture')
        except sqlite3.Error:
            raise
        except (Exception, KeyboardInterrupt) as error:
            try:
                with self._connection(True) as db:
                    current = self._summary(db, id)
                    if current['revision'] == revision and current['state'] in ('active', 'captured'):
                        state = 'cancelled' if isinstance(error, (Cancelled, KeyboardInterrupt)) else (
                            'failed' if current['raw'] is not None else 'uncertain')
                        self._summary_change(db, current, state, state, cancelled=int(state == 'cancelled'),
                                             error_type=type(error).__name__[:128])
            except BaseException:
                pass
            raise
        return self._return_summary(id, cancel)

    def _return_summary(self, id, cancel):
        record = self.get_summary(id)
        cancelled = False
        with self._connection(True) as db:
            current = self._summary(db, id)
            if current['cancelled']:
                raise Cancelled('branch summary closed before activation returned')
            if current['state'] not in ('completed', 'published') or current['raw_hash'] != record['raw_hash']:
                raise ValueError('stale branch summary activation result')
            cancelled = cancel is not None and cancel.is_set()
            if cancelled and current['state'] != 'published':
                self._summary_change(db, current, 'cancelled', 'cancelled', actor='caller',
                                     reason='cancelled before summary activation returned', cancelled=1)
            record.update(state=current['state'], revision=current['revision'],
                          published_node=current['published_node'])
        if cancelled:
            raise Cancelled('cancelled before branch summary activation returned')
        return record

    def recover_summary(self, id, revision, *, actor, reason) -> dict:
        """After stopping its owner, validate saved evidence or keep a missing response uncertain; no I/O."""
        _label(actor)
        _label(reason)
        with self._connection(True) as db:
            row = self._summary(db, id)
            if row['revision'] != revision or row['state'] in ('queued', 'completed', 'published'):
                raise ValueError('recovery needs the current unfinished summary revision')
            state, error_type = 'uncertain', row['error_type']
            if row['raw'] is not None:
                try:
                    branch_summary_result(row['raw'])
                    state = 'completed'
                except (ValueError, RecursionError, ExtractionError, APIStatusError) as error:
                    state, error_type = 'failed', type(error).__name__[:128]
            if row['cancelled']:
                state = 'cancelled'
            self._summary_change(db, row, state, 'recovered', actor=actor, reason=reason, error_type=error_type)
        return self.get_summary(id)

    def cancel_summary(self, id, *, actor, reason) -> dict:
        """Close unpublished output permanently; a published history marker cannot be revoked this way."""
        _label(actor)
        _label(reason)
        with self._connection(True) as db:
            row = self._summary(db, id)
            if row['state'] == 'published':
                raise ValueError('a published branch summary is immutable history')
            if not row['cancelled']:
                self._summary_change(db, row, 'cancelled', 'cancelled', actor=actor, reason=reason, cancelled=1)
        return self.get_summary(id)

    def publish_summary(self, id, target, *, allow_advanced: bool = False, actor=None, reason=None) -> dict:
        """Atomically append one validated artifact at its frozen target, or explicitly adopt a descendant.

        allow_advanced requires trusted actor/reason and a later point descending from the original target.
        Changed targets retain the paid artifact when default publication fails. Repeating a successful call
        reads the original marker without appending or moving the current cursor.
        """
        self._same_journal(target)
        if allow_advanced:
            _label(actor)
            _label(reason)
        changed = None
        with self._connection(True) as db:
            row = self._summary(db, id)
            intent = row['intent']
            if intent['target'] != target.branch_id:
                raise ValueError('summary belongs to another target branch')
            if row['cancelled']:
                raise Cancelled('branch summary publication is cancelled')
            if row['state'] == 'published':
                return self._node(db, row['published_node'])['item']
            if row['state'] != 'completed' or row['raw'] is None:
                raise ValueError('only a validated completed summary can be published')
            result = branch_summary_result(row['raw'])
            branch = self._current(db, target)
            self._lineage(db, intent['source'], complete=True)
            if (branch['head'], branch['revision']) != (intent['target_head'], intent['target_revision']):
                if not allow_advanced:
                    raise ValueError('target changed; retain the summary and explicitly adopt it if appropriate')
                current = self._lineage(db, branch['head'], complete=True)
                if intent['target_head'] not in {node['id'] for node in current}:
                    raise ValueError('summary adoption needs a descendant of its original target')
            entry = {'role': 'branch_summary', 'content': result['text'], 'journal_id': self.journal_id,
                     'summary_id': id, 'source_head': intent['source'], 'ancestor': intent['ancestor'],
                     'prepared_target': intent['target_head'], 'published_target': branch['head'],
                     'omitted_batches': intent['omitted']}
            changed = self._append(db, branch, [entry], action='summary_published', detail={'summary_id': id})
            self._summary_change(db, row, 'published', 'published', actor=actor, reason=reason,
                                 published_node=changed['head'])
        target._adopt(changed)
        return entry


class BranchSession(Session):
    """A pinned Session handle from BranchJournal.fork/open; cursor writes are immediately durable.

    Popping a single item may expose an incomplete batch temporarily. Complete that undo before a new append,
    fork, history snapshot or reopen. refresh explicitly adopts a concurrently changed complete cursor.
    """

    def __init__(self, journal: BranchJournal, branch: dict):
        self.journal = journal
        self._adopt(branch)

    def _adopt(self, branch):
        self.branch_id, self.name = branch['id'], branch['name']
        self.head, self.revision = branch['head'], branch['revision']
        check_snapshots(self, self.get_log())

    def get_items(self):
        """Read the pinned immutable view; a local partial undo remains visible until completed."""
        return conversation_items(self.get_log())

    def get_log(self):
        with self.journal._connection() as db:
            return [node['item'] for node in self.journal._lineage(db, self.head)]

    def put_snapshot(self, value) -> str:
        with self.journal._connection(True) as db:
            return SnapshotStore(db, "branches").put(value)

    def get_snapshot(self, digest: str):
        with self.journal._connection() as db:
            return SnapshotStore(db, "branches").get(digest)

    def add_items(self, items):
        """Validate and append a whole batch, or leave cursor/history unchanged on any failure."""
        check_snapshots(self, items)
        with self.journal._connection(True) as db:
            branch = self.journal._current(db, self)
            changed = self.journal._append(db, branch, items)
        self._adopt(changed)

    def get_context_report(self) -> dict | None:
        report = super().get_context_report()
        if report is not None:
            return report
        try:
            with self.journal._connection() as db:
                return load_context_report(db, self.branch_id)
        except sqlite3.Error:
            return None

    def set_context_report(self, report: dict) -> None:
        """Keep the report for this branch; its digest ignores it once the cursor moves to other history."""
        super().set_context_report(report)
        try:
            with self.journal._connection(True) as db:
                store_context_report(db, self.branch_id, report)
        except sqlite3.Error:
            pass

    def compaction_identity(self) -> dict:
        """Read/allocate a stable source identity for this branch; its pinned head is not retargeted."""
        from agent.context.publication import CompactionPublications
        with self.journal._connection(True) as db:
            return CompactionPublications(db, 'branch', self.branch_id, create=True).identity

    def compaction_receipt(self, journal_id: str, job_id: str) -> dict | None:
        """Read a receipt in this pinned source view; refresh a stale handle explicitly before publication."""
        from agent.context.publication import CompactionPublications
        with self.journal._connection() as db:
            return CompactionPublications(db, 'branch', self.branch_id).get(journal_id, job_id,
                lambda: conversation_items([node['item'] for node in self.journal._lineage(db, self.head)]))

    def publish_compaction(self, journal_id: str, job_id: str, snapshot: list[dict], marker: dict,
                           *, source_identity: dict) -> dict:
        """Append one marker and receipt with the branch cursor atomically; stale pinned writers fail.

        Later complete batches remain in the marker. A result cannot move to another branch with identical
        messages. A changed/removed published marker requires source reconciliation instead of republishing.
        """
        from agent.context.publication import CompactionPublications
        changed = None
        with self.journal._connection(True) as db:
            branch = self.journal._current(db, self)
            def append(items):
                nonlocal changed
                changed = self.journal._append(db, branch, items)
            result = CompactionPublications(db, 'branch', self.branch_id, create=True).publish(
                journal_id, job_id, snapshot, marker, source_identity=source_identity,
                history=lambda: conversation_items([node['item'] for node in self.journal._lineage(db, self.head)]),
                append=append, validate=validate_history)
        if changed is not None:
            self._adopt(changed)
        return result

    def pop_item(self):
        """Move back one message without deleting it; a temporary partial batch cannot be forked."""
        with self.journal._connection(True) as db:
            branch = self.journal._current(db, self)
            if self.head is None:
                return None
            head, item = self.head, None
            while head is not None:
                node = self.journal._node(db, head)
                head = node['parent']
                if node['item']['role'] not in CONFIGURATION_ROLES:
                    item = node['item']
                    break
            changed = self.journal._move(db, branch, head, 'popped')
        self._adopt(changed)
        return item

    def clear(self):
        """Move this cursor to an empty history; retain every old immutable node and transition."""
        with self.journal._connection(True) as db:
            changed = self.journal._move(db, self.journal._current(db, self), None, 'cleared')
        self._adopt(changed)

    def rewind(self, head):
        """Move to a complete recorded point in this journal, retaining the old cursor's source history."""
        with self.journal._connection(True) as db:
            branch = self.journal._current(db, self)
            self.journal._lineage(db, head, complete=True)
            changed = self.journal._move(db, branch, head, 'rewound')
        self._adopt(changed)

    def refresh(self):
        """Explicitly load the current complete cursor; no model call, environment reset or replay."""
        with self.journal._connection() as db:
            branch = self.journal._branch(db, self.branch_id)
            self.journal._lineage(db, branch['head'], complete=True)
        self._adopt(branch)
        return self
