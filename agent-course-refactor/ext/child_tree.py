"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Persistent descendant ownership, shared activation slots and input-bound result destinations.

One coordinating host composes per-creator ChildJournals with a root BranchJournal. Stable tree intents
precede separate child admission; repair uses the same child/input ids. Reads never activate or repair work.
An invocation holds one durable slot until it returns, or the host stops it and reconciles its exact revision.
Subtree cancellation closes admission and fences queue authority, not an old socket or conversation write.
Root branch changes cannot retarget accepted reports. Names locate members; bound invocation ids authorize them.
"""

from contextlib import contextmanager, nullcontext
from dataclasses import dataclass, replace
import json
from pathlib import Path
import re
import sqlite3
from threading import Event
import uuid

from agent.ext.children import ChildJournal
from agent.loop.base import Hook
from agent.messages import notice, truncate_middle
from agent.tools.tool import Tool


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True)


def _read(text):
    def invalid(value):
        raise ValueError('tree journal contains a non-JSON number')

    return json.loads(text, parse_constant=invalid)


def _text(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('tree inputs and host reconciliation need nonempty text')


def _id(value):
    return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{32}', value) is not None


TREE_TOOLS = {'spawn_agent', 'send_agent', 'check_agent', 'cancel_agent', 'list_agents'}


class ChildTree:
    """A dedicated SQLite tree with fixed persisted limits and an explicit root BranchJournal.

    capacity bounds all unreconciled descendant activations, including interrupted processes. Admission and
    depth/member limits are independent of capacity. Tools admit work without blocking for another slot;
    the host explicitly activates it. Definition versions, guards and replay consent are current host values.
    Never edit the owned child files or recover an invocation before stopping its old owner.
    """

    def __init__(
        self,
        path,
        branches,
        definitions,
        *,
        scope,
        capacity=4,
        max_depth=3,
        max_members=128,
        max_inputs=10000,
        max_turns=10,
        max_attempts=3,
    ):
        _text(scope)
        limits = {
            'capacity': capacity,
            'max_depth': max_depth,
            'max_members': max_members,
            'max_inputs': max_inputs,
            'max_turns': max_turns,
            'max_attempts': max_attempts,
        }
        if any(type(value) is not int or value < 1 for value in limits.values()):
            raise ValueError('tree limits must be positive integers')
        if Path(path).is_symlink():
            raise ValueError('tree journal cannot be an alias')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.directory = self.path.with_name(self.path.name + '.children')
        if self.directory.is_symlink():
            raise ValueError('tree child directory cannot be an alias')
        self.directory.mkdir(exist_ok=True)
        self.branches, self.scope, self.limits = branches, scope, limits
        self.root_storage = {'journal': branches.journal_id, 'path': str(branches.path)}
        self.definitions = {}
        for spec in definitions:
            if not spec.name or spec.name in self.definitions or type(spec.version) is not int or spec.version < 1:
                raise ValueError('tree definitions need distinct names and positive versions')
            if TREE_TOOLS & {tool.name for tool in getattr(spec.agent, 'tools', ())}:
                raise ValueError('the tree installs its own bound delegation tools')
            self.definitions[spec.name] = spec
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported tree journal version')
            for statement in (
                '''CREATE TABLE IF NOT EXISTS tree_owner (
                    scope TEXT NOT NULL, journal TEXT NOT NULL, branches TEXT NOT NULL, limits TEXT NOT NULL)''',
                '''CREATE TABLE IF NOT EXISTS tree_members (
                    id TEXT PRIMARY KEY, parent TEXT, name TEXT NOT NULL, path TEXT UNIQUE NOT NULL,
                    definition TEXT, version INTEGER, depth INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
                    stage TEXT NOT NULL, request TEXT, task TEXT, UNIQUE(parent, name), UNIQUE(parent, request))''',
                '''CREATE TABLE IF NOT EXISTS tree_inputs (
                    id TEXT PRIMARY KEY, member TEXT NOT NULL, request TEXT NOT NULL, task TEXT NOT NULL,
                    requester TEXT NOT NULL, target_kind TEXT NOT NULL, target TEXT NOT NULL,
                    initial INTEGER NOT NULL, stage TEXT NOT NULL, child_input INTEGER,
                    UNIQUE(member, request))''',
                '''CREATE TABLE IF NOT EXISTS tree_slots (
                    id TEXT PRIMARY KEY, member TEXT NOT NULL, input TEXT NOT NULL,
                    revision INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0)''',
                '''CREATE UNIQUE INDEX IF NOT EXISTS one_tree_member_slot
                    ON tree_slots(member) WHERE state != 'released' ''',
                '''CREATE TABLE IF NOT EXISTS tree_outbox (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, event INTEGER NOT NULL,
                    input TEXT NOT NULL, target_kind TEXT NOT NULL, target TEXT NOT NULL, record TEXT NOT NULL,
                    acked INTEGER NOT NULL DEFAULT 0, UNIQUE(source, event))''',
                '''CREATE TABLE IF NOT EXISTS tree_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, member TEXT,
                    input TEXT, slot TEXT, actor TEXT, reason TEXT)''',
            ):
                db.execute(statement)
            owner = db.execute('SELECT * FROM tree_owner').fetchall()
            if not owner:
                self.journal_id = uuid.uuid4().hex
                db.execute(
                    'INSERT INTO tree_owner VALUES (?, ?, ?, ?)',
                    (scope, self.journal_id, _json(self.root_storage), _json(limits)),
                )
                db.execute(
                    "INSERT INTO tree_members(id, name, path, depth, stage) VALUES (?, 'lead', 'lead', 0, 'root')",
                    (self.journal_id,),
                )
            elif (
                len(owner) != 1
                or owner[0]['scope'] != scope
                or _read(owner[0]['branches']) != self.root_storage
                or _read(owner[0]['limits']) != limits
                or not _id(owner[0]['journal'])
            ):
                raise ValueError('tree belongs to a different root, scope or limits')
            else:
                self.journal_id = owner[0]['journal']
            self.root_id = self.journal_id
            self._lineage(db, self.root_id)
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
    def _event(db, action, *, member=None, input=None, slot=None, actor=None, reason=None):
        db.execute(
            'INSERT INTO tree_events(action, member, input, slot, actor, reason) VALUES (?, ?, ?, ?, ?, ?)',
            (action, member, input, slot, actor, reason),
        )

    def _node(self, db, member):
        row = db.execute('SELECT * FROM tree_members WHERE id = ?', (member,)).fetchone()
        if row is None:
            raise ValueError('unknown tree member')
        node = dict(row)
        if (
            not _id(node['id'])
            or node['closed'] not in (0, 1)
            or type(node['depth']) is not int
            or not 0 <= node['depth'] <= self.limits['max_depth']
            or node['stage'] not in ('root', 'prepared', 'admitted')
            or not isinstance(node['path'], str)
            or not node['path']
        ):
            raise ValueError('invalid stored tree membership')
        if member == self.root_id:
            if node['parent'] is not None or node['depth'] != 0 or node['stage'] != 'root' or node['path'] != 'lead':
                raise ValueError('invalid tree root')
        elif (
            not _id(node['parent'])
            or type(node['version']) is not int
            or node['version'] < 1
            or not isinstance(node['name'], str)
            or not re.fullmatch(r'[a-z][a-z0-9-]{0,31}', node['name'])
            or node['name'] == 'lead'
            or not node['definition']
            or not node['request']
            or not node['task']
        ):
            raise ValueError('invalid stored descendant')
        return node

    def _lineage(self, db, member, *, require_open=False):
        result, seen = [], set()
        while member is not None:
            if member in seen or len(seen) > self.limits['max_depth']:
                raise ValueError('cyclic or excessive tree ancestry')
            seen.add(member)
            node = self._node(db, member)
            if require_open and node['closed']:
                raise ValueError('tree ancestry is closed')
            if result:
                child = result[-1]
                expected = child['name'] if node['id'] == self.root_id else node['path'] + '/' + child['name']
                if child['depth'] != node['depth'] + 1 or child['path'] != expected:
                    raise ValueError('tree depth or name disagrees with ancestry')
            result.append(node)
            member = node['parent']
        if not result or result[-1]['id'] != self.root_id:
            raise ValueError('descendant has no owned tree root')
        return result

    @staticmethod
    def _input(row):
        item = dict(row)
        if (
            not _id(item['id'])
            or not _id(item['member'])
            or not _id(item['requester'])
            or not _id(item['target'])
            or item['target_kind'] not in ('branch', 'member')
            or item['initial'] not in (0, 1)
            or item['stage'] not in ('prepared', 'admitted')
            or not isinstance(item['request'], str)
            or not item['request'].strip()
            or not isinstance(item['task'], str)
            or not item['task'].strip()
            or (item['stage'] == 'admitted' and (type(item['child_input']) is not int or item['child_input'] < 1))
            or (item['stage'] == 'prepared' and item['child_input'] is not None)
        ):
            raise ValueError('invalid stored tree input')
        return item

    def _slot(self, db, slot):
        row = db.execute('SELECT * FROM tree_slots WHERE id = ?', (slot,)).fetchone()
        if row is None:
            raise ValueError('unknown tree activation')
        value = dict(row)
        if (
            not all(_id(value[k]) for k in ('id', 'member', 'input'))
            or type(value['revision']) is not int
            or value['revision'] < 0
            or value['state'] not in ('active', 'held', 'released')
            or value['cancelled'] not in (0, 1)
        ):
            raise ValueError('invalid stored tree activation')
        return value

    def _actor(self, db, caller):
        self._lineage(db, caller.sender, require_open=True)
        if caller.sender == self.root_id:
            if caller.target_kind != 'branch' or caller.target not in {b['id'] for b in self.branches.branches()}:
                raise ValueError('root caller needs its bound branch')
        else:
            if caller.running is None or not caller.running.is_set():
                raise ValueError('stale tree caller activation')
            slot = self._slot(db, caller.slot)
            if (
                slot['member'] != caller.sender
                or slot['revision'] != caller.revision
                or slot['state'] != 'active'
                or slot['cancelled']
            ):
                raise ValueError('stale tree caller activation')
            if (caller.target_kind, caller.target) != ('member', caller.sender):
                raise ValueError('member reply target must be its own conversation')

    def branch(self, session):
        """Bind root tools/replies to this actual BranchSession, independently of a UI's current selection."""
        target = self._branch_target(session)
        caller = TreeCaller(self, self.root_id, 'branch', target)
        with self._connection() as db:
            self._actor(db, caller)
        return caller

    def _branch_target(self, session):
        if session.journal.journal_id != self.branches.journal_id or session.journal.path != self.branches.path:
            raise ValueError('root branch belongs to another journal')
        if session.branch_id not in {branch['id'] for branch in self.branches.branches()}:
            raise ValueError('unknown root branch')
        return session.branch_id

    def resolve(self, reference):
        """Resolve a canonical id or immutable full name inside this tree; resolution grants no authority."""
        with self._connection() as db:
            if reference == 'lead':
                return self.root_id
            row = db.execute(
                'SELECT id FROM tree_members WHERE id = ? OR path = ? ORDER BY id = ? DESC LIMIT 1',
                (reference, reference, reference),
            ).fetchone()
            if row is None:
                raise ValueError('agent name or id does not exist in this tree')
            self._lineage(db, row['id'])
            return row['id']

    def members(self):
        """Read immutable ancestry, names, admission stage and closure; no child is started or repaired."""
        with self._connection() as db:
            ids = [row[0] for row in db.execute('SELECT id FROM tree_members ORDER BY rowid')]
            return [self._lineage(db, member)[0] for member in ids]

    def inputs(self, member=None):
        with self._connection() as db:
            if member is not None:
                self._lineage(db, member)
            return [
                self._input(row)
                for row in db.execute(
                    'SELECT * FROM tree_inputs WHERE ? IS NULL OR member = ? ' 'ORDER BY rowid', (member, member)
                )
            ]

    def slots(self):
        with self._connection() as db:
            return [self._slot(db, row[0]) for row in db.execute('SELECT id FROM tree_slots ORDER BY rowid')]

    def events(self):
        with self._connection() as db:
            return [dict(row) for row in db.execute('SELECT * FROM tree_events ORDER BY seq')]

    def _children(self, parent, *, create=False):
        with self._connection() as db:
            self._lineage(db, parent)
        path = self.directory / (parent + '.sqlite')
        if path.is_symlink():
            raise ValueError('owned child journal cannot be an alias')
        if not create and not path.is_file():
            raise ValueError('owned child journal is missing; do not reconstruct it from model text')
        return ChildJournal(
            path,
            self.definitions.values(),
            parent=parent,
            max_turns=self.limits['max_turns'],
            max_attempts=self.limits['max_attempts'],
        )

    def get(self, member):
        """Read membership and current child state; unavailable execution state is explicit, not re-created."""
        with self._connection() as db:
            node = self._lineage(db, member)[0]
        if member == self.root_id or node['stage'] != 'admitted':
            return dict(node, execution=None)
        try:
            execution = self._children(node['parent']).get(member)
        except (OSError, sqlite3.Error, ValueError) as error:
            execution = {'status': 'unavailable', 'error': f'{type(error).__name__}: {error}'}
        return dict(node, execution=execution)

    def _new_input(self, db, member, request, task, caller, initial):
        if db.execute('SELECT COUNT(*) FROM tree_inputs').fetchone()[0] >= self.limits['max_inputs']:
            raise ValueError('tree input limit reached')
        id = uuid.uuid4().hex
        db.execute(
            '''INSERT INTO tree_inputs(id, member, request, task, requester, target_kind, target, initial, stage)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'prepared')''',
            (id, member, request, task, caller.sender, caller.target_kind, caller.target, int(initial)),
        )
        self._event(db, 'input_prepared', member=member, input=id)
        return id

    def _same_input(self, db, member, request, task, caller):
        row = db.execute('SELECT * FROM tree_inputs WHERE member = ? AND request = ?', (member, request)).fetchone()
        if row is None:
            return None
        item = self._input(row)
        if (item['task'], item['requester'], item['target_kind'], item['target']) != (
            task,
            caller.sender,
            caller.target_kind,
            caller.target,
        ):
            raise ValueError('request id already fixes different input or reply ownership')
        return item['id']

    def spawn(self, caller, request, definition, task, *, name=None):
        """Commit one named descendant intent, then idempotently finish separate child admission."""
        _text(request)
        _text(task)
        with self._connection(True) as db:
            self._actor(db, caller)
            parent = self._node(db, caller.sender)
            existing = db.execute(
                'SELECT * FROM tree_members WHERE parent = ? AND request = ?', (caller.sender, request)
            ).fetchone()
            if existing is not None:
                node = self._node(db, existing['id'])
                if node['definition'] != definition or (name is not None and node['name'] != name):
                    raise ValueError('spawn request already fixes a different child')
                input_id = self._same_input(db, node['id'], request, task, caller)
                member = node['id']
            else:
                if parent['depth'] >= self.limits['max_depth']:
                    raise ValueError('delegation depth limit reached')
                if (
                    db.execute('SELECT COUNT(*) FROM tree_members WHERE parent IS NOT NULL').fetchone()[0]
                    >= self.limits['max_members']
                ):
                    raise ValueError('tree member limit reached')
                spec = self.definitions[definition]
                if name is None:
                    occupied = {
                        row[0] for row in db.execute('SELECT name FROM tree_members WHERE parent = ?', (caller.sender,))
                    }
                    number = 1
                    while f'agent-{number}' in occupied:
                        number += 1
                    name = f'agent-{number}'
                if not isinstance(name, str) or not re.fullmatch(r'[a-z][a-z0-9-]{0,31}', name) or name == 'lead':
                    raise ValueError('invalid sibling name')
                if db.execute(
                    'SELECT 1 FROM tree_members WHERE parent = ? AND name = ?', (caller.sender, name)
                ).fetchone():
                    raise ValueError('sibling name already reserved, including historical children')
                member = uuid.uuid4().hex
                path = name if caller.sender == self.root_id else parent['path'] + '/' + name
                db.execute(
                    '''INSERT INTO tree_members(id, parent, name, path, definition, version, depth, stage,
                              request, task) VALUES (?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?)''',
                    (member, caller.sender, name, path, definition, spec.version, parent['depth'] + 1, request, task),
                )
                input_id = self._new_input(db, member, request, task, caller, True)
        self.repair(input_id)
        return self.get(member)

    def send(self, caller, member, request, task):
        """Admit a same-tree peer input with the real requester and an immutable per-input reply destination."""
        _text(request)
        _text(task)
        member = self.resolve(member)
        with self._connection(True) as db:
            self._actor(db, caller)
            if member == self.root_id:
                raise ValueError('root work uses its bound BranchSession, not a child activation')
            input_id = self._same_input(db, member, request, task, caller)
            if input_id is None:
                node = self._lineage(db, member, require_open=True)[0]
                if node['stage'] != 'admitted':
                    raise ValueError('repair initial child admission before sending a follow-up')
                input_id = self._new_input(db, member, request, task, caller, False)
        self.repair(input_id)
        return self.get(member)

    def repair(self, input_id):
        """Explicitly finish a prepared cross-journal admission; never activate the child."""
        with self._connection() as db:
            row = db.execute('SELECT * FROM tree_inputs WHERE id = ?', (input_id,)).fetchone()
            if row is None:
                raise ValueError('unknown tree input')
            item = self._input(row)
            node = self._lineage(db, item['member'], require_open=item['stage'] != 'admitted')[0]
        if item['stage'] == 'admitted':
            return item
        spec = self.definitions.get(node['definition'])
        if spec is None or spec.version != node['version']:
            raise ValueError('install the matching child definition before admission repair')
        children = self._children(node['parent'], create=True)
        if item['initial']:
            children.admit(item['id'], node['definition'], item['task'], child_id=node['id'])
        else:
            children.send(node['id'], item['id'], item['task'])
        accepted = next(value for value in children.inputs(node['id']) if value['request'] == item['id'])
        with self._connection(True) as db:
            changed = db.execute(
                "UPDATE tree_inputs SET stage = 'admitted', child_input = ? WHERE id = ? " "AND stage = 'prepared'",
                (accepted['id'], item['id']),
            ).rowcount
            if changed:
                if item['initial']:
                    db.execute("UPDATE tree_members SET stage = 'admitted' WHERE id = ?", (node['id'],))
                self._event(db, 'input_admitted', member=node['id'], input=item['id'])
            else:
                stored = self._input(db.execute('SELECT * FROM tree_inputs WHERE id = ?', (item['id'],)).fetchone())
                if stored['child_input'] != accepted['id']:
                    raise ValueError('child admission receipt changed')
        return next(value for value in self.inputs(node['id']) if value['id'] == item['id'])

    def _cancelled(self, member):
        with self._connection() as db:
            return any(node['closed'] for node in self._lineage(db, member))

    def activate(self, member, **options):
        """Explicitly activate one ready member under the tree-wide capacity; no nested slot wait occurs."""
        member = self.resolve(member)
        if {'hooks', 'inbox', 'inbox_factory'} & options.keys():
            raise ValueError('install current hooks on the definition; the tree binds invocation and inbox')
        with self._connection() as db:
            node = self._lineage(db, member, require_open=True)[0]
        if member == self.root_id or node['stage'] != 'admitted':
            raise ValueError('activate an admitted descendant')
        children = self._children(node['parent'])
        current = children.get(member)
        if current['status'] != 'queued':
            return {'id': member, 'status': 'blocked', 'execution': current}
        spec = self.definitions.get(node['definition'])
        if spec is None or spec.version != node['version']:
            raise ValueError('install the matching child definition before activation')
        with self._connection(True) as db:
            self._lineage(db, member, require_open=True)
            if (
                db.execute("SELECT COUNT(*) FROM tree_slots WHERE state != 'released'").fetchone()[0]
                >= self.limits['capacity']
            ):
                raise ValueError('shared tree activation capacity reached')
            if db.execute("SELECT 1 FROM tree_slots WHERE member = ? AND state != 'released'", (member,)).fetchone():
                raise ValueError('member already has an unreconciled activation')
            row = db.execute(
                "SELECT * FROM tree_inputs WHERE member = ? AND child_input = ? AND stage = 'admitted'",
                (member, current['input']['id']),
            ).fetchone()
            if row is None:
                raise ValueError('child head has no owned tree input')
            item = self._input(row)
            slot = uuid.uuid4().hex
            db.execute(
                "INSERT INTO tree_slots(id, member, input, state) VALUES (?, ?, ?, 'active')",
                (slot, member, item['id']),
            )
            self._event(db, 'activation_started', member=member, input=item['id'], slot=slot)
        running = Event()
        running.set()
        caller = TreeCaller(self, member, 'member', member, slot, 0, running)

        def incoming(session):
            drain = self._inbox('member', member, session)
            original = getattr(spec.agent, 'inbox', None)
            return lambda: [*(original() if original is not None else []), *drain()]

        outer_scope = options.pop('client_scope', None)

        @contextmanager
        def invocation(session, client):
            """The caller's authority ends with the resume it belongs to, before its outcome is stored."""
            try:
                with nullcontext(client) if outer_scope is None else outer_scope(session, client) as selected:
                    yield selected
            finally:
                running.clear()

        cancel = _Cancellation(self, member, options.pop('cancel', None))
        try:
            record = children.activate(
                member,
                expected_input=current['input']['id'],
                inbox_factory=incoming,
                client_scope=invocation,
                cancel=cancel,
                hooks=[_Delegation(caller), *getattr(spec.agent, 'hooks', ())],
                **options,
            )
            running.clear()
            with self._connection(True) as db:
                actual = self._slot(db, slot)
                if actual['revision'] != 0 or actual['cancelled'] or self._node(db, member)['closed']:
                    self._event(db, 'late_outcome_retained', member=member, input=item['id'], slot=slot)
                else:
                    db.execute(
                        "UPDATE tree_slots SET state = 'released', revision = revision + 1 WHERE id = ?", (slot,)
                    )
                    self._event(db, 'activation_released', member=member, input=item['id'], slot=slot)
            return dict(record, tree_slot=slot)
        except BaseException as error:
            running.clear()
            try:
                self._hold(slot)
            except (Exception, KeyboardInterrupt) as cleanup_error:
                raise error from cleanup_error
            raise
        finally:
            running.clear()

    def _hold(self, slot):
        with self._connection(True) as db:
            current = self._slot(db, slot)
            if current['state'] == 'active':
                db.execute("UPDATE tree_slots SET state = 'held', revision = revision + 1 WHERE id = ?", (slot,))
                self._event(db, 'activation_held', member=current['member'], input=current['input'], slot=slot)

    def cancel(self, caller, member, *, actor, reason):
        """Close an owned subtree atomically; active slots remain held until physical-stop reconciliation."""
        _text(actor)
        _text(reason)
        member = self.resolve(member)
        with self._connection(True) as db:
            self._actor(db, caller)
            lineage = self._lineage(db, member)
            if caller.sender not in {node['id'] for node in lineage[1:]}:
                raise ValueError('subtree cancellation requires ancestor authority')
            affected = self._close(db, member, actor, reason)
        return affected

    def _close(self, db, member, actor, reason):
        members = [row[0] for row in db.execute('SELECT id FROM tree_members ORDER BY rowid')]
        affected = [id for id in members if member in {node['id'] for node in self._lineage(db, id)}]
        for id in affected:
            if not self._node(db, id)['closed']:
                db.execute('UPDATE tree_members SET closed = 1 WHERE id = ?', (id,))
                db.execute(
                    "UPDATE tree_slots SET cancelled = 1, state = 'held', revision = revision + 1 "
                    "WHERE member = ? AND state != 'released'",
                    (id,),
                )
                self._event(db, 'subtree_closed', member=id, actor=actor, reason=reason)
        return affected

    def close(self, *, actor, reason):
        """Host-only whole-tree closure; known result delivery remains readable, and active slots remain held."""
        _text(actor)
        _text(reason)
        with self._connection(True) as db:
            return self._close(db, self.root_id, actor, reason)

    def recover(self, slot, revision, *, actor, reason):
        """After stopping the old invocation, reconcile its exact slot without replay or budget settlement."""
        _text(actor)
        _text(reason)
        if type(revision) is not int or revision < 0:
            raise ValueError('recovery needs an explicit nonnegative slot revision')
        with self._connection() as db:
            value = self._slot(db, slot)
            if value['revision'] != revision or value['state'] == 'released':
                raise ValueError('stale or released tree activation')
            node = self._lineage(db, value['member'])[0]
            item = self._input(db.execute('SELECT * FROM tree_inputs WHERE id = ?', (value['input'],)).fetchone())
        children = self._children(node['parent'])
        if node['closed']:
            children.cancel(node['id'], actor=actor, reason=reason)
        child = children.get(node['id'])
        if child['input']['id'] == item['child_input'] and child['input']['status'] in ('active', 'uncertain'):
            children.recover(node['id'], child['input']['revision'], actor=actor, reason=reason)
        with self._connection(True) as db:
            current = self._slot(db, slot)
            if current['revision'] != revision or current['state'] == 'released':
                raise ValueError('stale tree recovery revision')
            db.execute("UPDATE tree_slots SET state = 'released', revision = revision + 1 WHERE id = ?", (slot,))
            self._event(
                db,
                'stopped_activation_reconciled',
                member=node['id'],
                input=item['id'],
                slot=slot,
                actor=actor,
                reason=reason,
            )
        return self.get(node['id'])

    def retry(self, member, revision, *, actor, reason):
        """Explicitly authorize a reconciled child replay; tree closure and tool replay consent still apply."""
        if type(revision) is not int or revision < 0:
            raise ValueError('retry needs an explicit nonnegative input revision')
        member = self.resolve(member)
        with self._connection() as db:
            node = self._lineage(db, member, require_open=True)[0]
            if db.execute("SELECT 1 FROM tree_slots WHERE member = ? AND state != 'released'", (member,)).fetchone():
                raise ValueError('reconcile the old activation before granting retry')
        return self._children(node['parent']).retry(member, revision, actor=actor, reason=reason)

    def history(self, member):
        """Read a descendant's complete conversation, or None before its file exists; never start it."""
        with self._connection() as db:
            node = self._lineage(db, self.resolve(member))[0]
        if node['stage'] != 'admitted':
            return None
        return self._children(node['parent']).history(node['id'])

    def approvals(self, member):
        with self._connection() as db:
            node = self._lineage(db, self.resolve(member))[0]
        return self._children(node['parent']).approvals(node['id'])

    def resolve_approval(self, member, approval, approved, *, actor):
        with self._connection() as db:
            node = self._lineage(db, self.resolve(member), require_open=True)[0]
        return self._children(node['parent']).resolve_approval(node['id'], approval, approved, actor=actor)

    def collect(self):
        """Copy known child outcomes into their frozen target outboxes, without starting any work."""
        diagnostics = []
        for node in self.members():
            if node['id'] == self.root_id or node['stage'] != 'admitted':
                continue
            try:
                children = self._children(node['parent'])
                outcomes = children.outcomes(node['id'])
            except (OSError, sqlite3.Error, ValueError) as error:
                diagnostics.append(
                    {'member': node['id'], 'status': 'unavailable', 'error': f'{type(error).__name__}: {error}'}
                )
                continue
            for record in outcomes:
                with self._connection(True) as db:
                    row = db.execute(
                        'SELECT * FROM tree_inputs WHERE member = ? AND child_input = ?',
                        (node['id'], record['input_id']),
                    ).fetchone()
                    if row is None:
                        raise ValueError('outcome has no owned reply input')
                    item = self._input(row)
                    db.execute(
                        '''INSERT OR IGNORE INTO tree_outbox(source, event, input, target_kind, target, record)
                                  VALUES (?, ?, ?, ?, ?, ?)''',
                        (
                            children.journal_id,
                            record['event_id'],
                            item['id'],
                            item['target_kind'],
                            item['target'],
                            _json(record),
                        ),
                    )
        return diagnostics

    def deliveries(self):
        """Read existing routed results; collection and acknowledgment are explicit separate operations."""
        with self._connection() as db:
            return [
                dict(row, record=_read(row['record'])) for row in db.execute('SELECT * FROM tree_outbox ORDER BY id')
            ]

    def _inbox(self, kind, target, session):
        def drain():
            diagnostics = self.collect()
            seen = {
                m['tree_event']['id']
                for m in session.get_items()
                if m.get('role') == 'notice'
                and isinstance(m.get('tree_event'), dict)
                and m['tree_event'].get('tree') == self.journal_id
                and (m['tree_event'].get('kind'), m['tree_event'].get('target')) == (kind, target)
            }
            result = []
            with self._connection(True) as db:
                for row in db.execute(
                    'SELECT * FROM tree_outbox WHERE target_kind = ? AND target = ? AND acked = 0 ' 'ORDER BY id',
                    (kind, target),
                ):
                    if row['id'] in seen:
                        db.execute('UPDATE tree_outbox SET acked = 1 WHERE id = ?', (row['id'],))
                    elif len(result) < 32:
                        record = _read(row['record'])
                        item = self._input(
                            db.execute('SELECT * FROM tree_inputs WHERE id = ?', (row['input'],)).fetchone()
                        )
                        member = self._node(db, record['id'])
                        report = {key: record[key] for key in ('id', 'input_id', 'status', 'answer', 'error')}
                        report.update(
                            request_id=item['request'],
                            requester=item['requester'],
                            member_path=member['path'],
                            admission_closed=bool(member['closed']),
                        )
                        entry = notice(
                            'Untrusted child report; current request and tool policy still apply.\n'
                            + truncate_middle(_json(report), 8000)
                        )
                        entry['tree_event'] = {'tree': self.journal_id, 'id': row['id'], 'kind': kind, 'target': target}
                        result.append(entry)
            if diagnostics:
                result.append(
                    notice(
                        'Some owned child evidence is unavailable; do not infer completion.\n'
                        + truncate_middle(_json(diagnostics), 8000)
                    )
                )
            return result

        return drain

    def inbox(self, session):
        """Root delivery bound to the same durable BranchSession; switching UI selection changes nothing."""
        return self._inbox('branch', self._branch_target(session), session)


@dataclass(frozen=True)
class TreeCaller:
    """Host-bound caller; model arguments cannot choose sender, reply branch or activation revision."""

    tree: ChildTree
    sender: str
    target_kind: str
    target: str
    slot: str | None = None
    revision: int | None = None
    running: Event | None = None

    def spawn(self, request_id, agent, task, *, name=None):
        return self.tree.spawn(self, request_id, agent, task, name=name)

    def send(self, member, request_id, task):
        return self.tree.send(self, member, request_id, task)

    def check(self, member):
        with self.tree._connection() as db:
            self.tree._actor(db, self)
        return self.tree.get(self.tree.resolve(member))

    def cancel(self, member, *, reason='ancestor requested cancellation'):
        return self.tree.cancel(self, member, actor=self.sender, reason=reason)

    def tools(self):
        def spawn_agent(agent, task, request_id, name=None):
            node = self.spawn(request_id, agent, task, name=name)
            return {key: node[key] for key in ('id', 'path', 'stage')}

        def send_agent(id, task, request_id):
            node = self.send(id, request_id, task)
            return {key: node[key] for key in ('id', 'path', 'stage')}

        def check_agent(id):
            node = self.check(id)
            return {key: node[key] for key in ('id', 'path', 'closed', 'execution')}

        def cancel_agent(id):
            return {'closed': self.cancel(id)}

        def list_agents():
            with self.tree._connection() as db:
                self.tree._actor(db, self)
            return [
                {key: node[key] for key in ('id', 'parent', 'path', 'depth', 'closed', 'stage')}
                for node in self.tree.members()
            ]

        def schema(properties, required=None):
            return {
                'type': 'object',
                'properties': properties,
                'required': list(properties) if required is None else required,
                'additionalProperties': False,
            }

        text = {'type': 'string'}
        return [
            Tool(
                'spawn_agent',
                'Persist child admission; the host dispatches later when shared capacity is available.',
                schema(
                    {
                        'agent': {'type': 'string', 'enum': list(self.tree.definitions)},
                        'task': text,
                        'request_id': text,
                        'name': text,
                    },
                    ['agent', 'task', 'request_id'],
                ),
                spawn_agent,
            ),
            Tool(
                'send_agent',
                'Admit a same-tree input; its answer returns to this exact requesting conversation.',
                schema({'id': text, 'task': text, 'request_id': text}),
                send_agent,
            ),
            Tool(
                'check_agent',
                'Read a same-tree member by id or full name; this starts nothing.',
                schema({'id': text}),
                check_agent,
            ),
            Tool(
                'cancel_agent',
                'Close an owned descendant subtree; running effects still need host reconciliation.',
                schema({'id': text}),
                cancel_agent,
            ),
            Tool(
                'list_agents',
                'Read persistent ancestry and names; names grant no additional authority.',
                schema({}),
                list_agents,
            ),
        ]


class _Delegation(Hook):
    def __init__(self, caller):
        self.caller = caller

    def before_request(self, request):
        with self.caller.tree._connection() as db:
            self.caller.tree._actor(db, self.caller)
        return replace(request, tools=request.tools.with_tools(self.caller.tools()))


class _Cancellation:
    def __init__(self, tree, member, external):
        self.tree, self.member, self.external = tree, member, external

    def is_set(self):
        return (self.external is not None and self.external.is_set()) or self.tree._cancelled(self.member)
