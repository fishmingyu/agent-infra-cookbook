"""Persistent child membership, ordered input admission, activation outcomes and an acknowledged parent outbox.

Admission commits before dispatch. activate runs one queued input with a dedicated DurableSession, after a
revisioned running claim; the host supplies its bounded executor, current credentials, context and cancellation.
Only one input of a child can run at once. Follow-ups are persisted while it runs and remain ordered after a
restart. Opening, enumeration and ready never dispatch or recover work. A failed/paused/uncertain head blocks
later inputs. After stopping the old owner, recover reuses a committed conversation answer or permits only
bounded originally-and-currently safe replay. Other interrupted effects require host reconciliation.

Outcome and outbox insertion are one transaction. inbox(parent_session) acknowledges only notices already in
that session; a failed parent save cannot lose a result. Stable metadata deduplicates a save-before-ack crash.
Use one coordinating host per journal. Revisions fence outcome writes, not external effects or session writes;
stop old work before recovery. Threads, Python stacks and failed model attempts are not persisted. Run options
and credentials remain process-local; stored prompts and results can still contain sensitive text.
"""

from contextlib import contextmanager, nullcontext
from dataclasses import dataclass, field
import json
from pathlib import Path
import sqlite3
import uuid

from agent.errors import Cancelled, Paused
from agent.ext.long_running.durable import DurableSession
from agent.messages import notice, truncate_middle
from agent.tools.registry import Tool


@dataclass(frozen=True)
class ChildDefinition:
    """Current host configuration; bump version when the meaning of a child's stored work changes.

    replay_safe covers the entire activation, not just a tool. replay_safe_tools is independently intersected
    with each tool's original consent by DurableSession. Neither grant makes a remote effect exactly-once.
    """
    name: str
    description: str
    agent: object
    version: int = 1
    replay_safe: bool = False
    replay_safe_tools: frozenset[str] = field(default_factory=frozenset)


def _json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True)


def _read(value):
    def invalid(text):
        raise ValueError(f'child journal contains non-JSON number: {text}')
    return json.loads(value, parse_constant=invalid)


def saved_outcome(value):
    """Read historical summary-usage keys without rewriting immutable stored evidence."""
    if value is not None and "compactions" in value:
        value = {**value, "compaction_usage": value.get("compaction_usage", value["compactions"])}
        value.pop("compactions")
    return value


class ChildJournal:
    """One parent's persistent children; use a dedicated file and reinstall definitions on every reopen.

    max_attempts bounds started activations per admitted input, including crashes. A host retry authorizes one
    reconciled replay, but does not reset the counter or bypass the limit. activate accepts Agent.resume options
    such as context/client/cancel; session, checkpoint, max_turns, approve and compact_after_run are owned here.
    Connections are short-lived and may be used from independent worker threads. Storage errors propagate;
    stop that invocation and reopen before recovery rather than blindly retrying a handler.
    """

    def __init__(self, path, definitions, *, parent: str, max_turns=10, max_attempts=3):
        if not isinstance(parent, str) or not parent.strip():
            raise ValueError('parent must be nonempty text')
        if any(type(n) is not int or n < 1 for n in (max_turns, max_attempts)):
            raise ValueError('max_turns and max_attempts must be positive integers')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.directory = self.path.with_name(self.path.name + '.children')
        if self.directory.is_symlink():
            raise ValueError('child directory cannot be an alias')
        self.directory.mkdir(exist_ok=True)
        self.parent, self.max_turns, self.max_attempts = parent, max_turns, max_attempts
        self.definitions = {}
        for definition in definitions:
            if (not definition.name or definition.name in self.definitions or type(definition.version) is not int
                    or definition.version < 1 or type(definition.replay_safe) is not bool):
                raise ValueError('child definitions need distinct names, positive versions and a replay policy')
            if {'spawn_agent', 'send_agent'} & {tool.name for tool in getattr(definition.agent, 'tools', ())}:
                raise ValueError('a durable child cannot delegate to more children')
            self.definitions[definition.name] = definition
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported child journal version')
            for statement in (
                'CREATE TABLE IF NOT EXISTS child_owner (parent TEXT PRIMARY KEY, journal TEXT NOT NULL)',
                '''CREATE TABLE IF NOT EXISTS child_members (
                    id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
                    task TEXT NOT NULL, cancel_requested INTEGER NOT NULL DEFAULT 0)''',
                '''CREATE TABLE IF NOT EXISTS child_inputs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, child TEXT NOT NULL, request TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
                    replay_safe INTEGER NOT NULL, approved_retry INTEGER NOT NULL DEFAULT 0, record TEXT,
                    UNIQUE(child, request))''',
                '''CREATE UNIQUE INDEX IF NOT EXISTS one_active_child_input
                    ON child_inputs(child) WHERE status = 'active' ''',
                '''CREATE TABLE IF NOT EXISTS child_events (
                    input INTEGER NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT, reason TEXT,
                    PRIMARY KEY(input, revision))''',
                '''CREATE TABLE IF NOT EXISTS child_outbox (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, child TEXT NOT NULL, record TEXT NOT NULL,
                    acked INTEGER NOT NULL DEFAULT 0)''',
            ):
                db.execute(statement)
            row = db.execute('SELECT parent, journal FROM child_owner').fetchone()
            if row is None:
                self.journal_id = uuid.uuid4().hex
                db.execute('INSERT INTO child_owner VALUES (?, ?)', (parent, self.journal_id))
            elif row['parent'] != parent:
                raise ValueError('child journal belongs to another parent')
            else:
                self.journal_id = row['journal']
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

    def _member(self, db, child):
        row = db.execute('SELECT * FROM child_members WHERE id = ?', (child,)).fetchone()
        if row is None:
            raise ValueError('unknown child id')
        if (not isinstance(row['id'], str) or len(row['id']) != 32
                or any(c not in '0123456789abcdef' for c in row['id'])
                or type(row['version']) is not int or row['version'] < 1 or row['cancel_requested'] not in (0, 1)):
            raise ValueError('invalid stored child membership')
        return dict(row)

    def _definition(self, member):
        definition = self.definitions.get(member['name'])
        if definition is None or definition.version != member['version']:
            raise ValueError('install the matching child definition before activation')
        return definition

    def _head(self, db, child):
        row = db.execute("SELECT * FROM child_inputs WHERE child = ? AND status NOT IN ('completed', 'cancelled') "
                         'ORDER BY id LIMIT 1', (child,)).fetchone()
        return self._input(row) if row is not None else None

    @staticmethod
    def _input(row):
        item = dict(row)
        if (item['status'] not in ('queued', 'active', 'completed', 'failed', 'paused', 'uncertain',
                                  'interrupted', 'cancelled')
                or any(type(item[k]) is not int or item[k] < 0 for k in ('id', 'revision', 'attempts'))
                or item['replay_safe'] not in (0, 1) or item['approved_retry'] not in (0, 1)):
            raise ValueError('invalid stored child input')
        item['record'] = saved_outcome(_read(item['record'])) if item['record'] is not None else None
        return item

    def _path(self, child):
        path = self.directory / (child + '.sqlite')
        if path.is_symlink() or path.resolve() != path:
            raise ValueError('child session cannot be an alias')
        return path

    def _change(self, db, item, status, action, *, actor=None, reason=None, record=None, approved=0):
        changed = db.execute('''UPDATE child_inputs SET status = ?, revision = revision + 1,
            attempts = attempts + ?, record = ?, approved_retry = ? WHERE id = ? AND revision = ? AND status = ?''',
            (status, int(status == 'active'), _json(record) if record is not None else None, approved,
             item['id'], item['revision'], item['status'])).rowcount
        if not changed:
            raise ValueError('stale child activation revision')
        db.execute('INSERT INTO child_events VALUES (?, ?, ?, ?, ?)',
                   (item['id'], item['revision'] + 1, action, actor, reason))
        if record is not None:
            db.execute('INSERT INTO child_outbox(child, record) VALUES (?, ?)', (item['child'], _json(record)))

    @staticmethod
    def _text(value):
        if not isinstance(value, str) or not value.strip():
            raise ValueError('request ids and prompts must be nonempty text')

    def admit(self, request_id, agent, task, *, before_admit=None, child_id=None) -> dict:
        """Commit a stable child identity/input once; before_admit persists metadata only for a new admission.

        The optional host callback runs under the admission lock before insertion. It must not dispatch work;
        failure prevents admission. Its separate storage may retain an orphan intent if this transaction fails.
        A host may reserve child_id before this separate commit; duplicate admission must match that identity.
        """
        self._text(request_id)
        self._text(task)
        if child_id is not None and (not isinstance(child_id, str) or len(child_id) != 32
                or any(c not in '0123456789abcdef' for c in child_id)):
            raise ValueError('a reserved child id must be a lowercase UUID hex identity')
        with self._connection(True) as db:
            existing = db.execute('SELECT * FROM child_members WHERE request = ?', (request_id,)).fetchone()
            if existing is not None:
                if ((existing['name'], existing['task']) != (agent, task)
                        or (child_id is not None and existing['id'] != child_id)):
                    raise ValueError('request id already admitted different child work')
                child = existing['id']
            else:
                definition = self.definitions[agent]
                if before_admit is not None:
                    before_admit()
                child = child_id if child_id is not None else uuid.uuid4().hex
                db.execute('INSERT INTO child_members(id, request, name, version, task) VALUES (?, ?, ?, ?, ?)',
                           (child, request_id, agent, definition.version, task))
                self._enqueue(db, child, request_id, task, definition)
        return self.get(child)

    def _enqueue(self, db, child, request, prompt, definition):
        cursor = db.execute('INSERT INTO child_inputs(child, request, prompt, status, replay_safe) '
                            "VALUES (?, ?, ?, 'queued', ?)", (child, request, prompt, int(definition.replay_safe)))
        db.execute("INSERT INTO child_events VALUES (?, 0, 'admitted', NULL, NULL)", (cursor.lastrowid,))

    def send(self, child, request_id, task, *, before_admit=None) -> dict:
        """Persist a follow-up once; before_admit has the same new-input-only contract as admit."""
        self._text(request_id)
        self._text(task)
        with self._connection(True) as db:
            member = self._member(db, child)
            previous = db.execute('SELECT prompt FROM child_inputs WHERE child = ? AND request = ?',
                                  (child, request_id)).fetchone()
            if previous is not None:
                if previous['prompt'] != task:
                    raise ValueError('request id already admitted different input')
            else:
                if member['cancel_requested']:
                    raise ValueError('child admission is closed after cancellation')
                definition = self._definition(member)
                if before_admit is not None:
                    before_admit()
                self._enqueue(db, child, request_id, task, definition)
        return self.get(child)

    def get(self, child) -> dict:
        """Discover membership and current input; unavailable definitions do not hide historical children."""
        with self._connection() as db:
            member = self._member(db, child)
            head = self._head(db, child)
            if head is None:
                row = db.execute('SELECT * FROM child_inputs WHERE child = ? ORDER BY id DESC LIMIT 1',
                                 (child,)).fetchone()
                head = self._input(row)
            definition = self.definitions.get(member['name'])
            return {**member, 'status': 'cancel_requested' if member['cancel_requested'] else head['status'],
                    'available': definition is not None and definition.version == member['version'], 'input': head}

    def children(self) -> list[dict]:
        """All admitted children, including failed, completed and unavailable ones; never resume them."""
        with self._connection() as db:
            ids = [row[0] for row in db.execute('SELECT id FROM child_members ORDER BY rowid')]
        return [self.get(child) for child in ids]

    def inputs(self, child) -> list[dict]:
        """Every accepted input and latest outcome, in admission order."""
        with self._connection() as db:
            self._member(db, child)
            return [self._input(row) for row in db.execute('SELECT * FROM child_inputs WHERE child = ? ORDER BY id',
                                                          (child,))]

    def ready(self) -> list[str]:
        """Queued candidates with no blocked earlier input; activation rechecks ownership and definitions."""
        return [child['id'] for child in self.children() if child['status'] == 'queued']

    def activate(self, child, *, expected_input=None, inbox_factory=None, client_scope=None, **options) -> dict:
        """Run at most one queued input in this caller's thread and persist its outcome before returning.

        Supply the bounded executor and cancel event in the host. Failures with a Run preserve its record;
        an already committed conversation answer is reused with unknown metrics, never fabricated zero usage.
        Storage errors and stale completion propagate. No result is announced before its outcome commit.
        expected_input, when supplied, must name the queued head; a mismatch returns blocked without running
        a later follow-up. It lets an external dispatcher bind activation to the input it admitted.
        inbox_factory(session) binds a per-run inbox to this exact durable recipient. It cannot be combined
        with an explicit inbox option. The Agent's configured inbox is replaced for this activation.

        client_scope(session, configured_client) may return a context manager binding model recovery to the
        actual owned Session. Its scope ends immediately when Agent.resume returns or fails, before outcome
        storage. It is entered only for an unanswered input, preserving any configured client override.
        inputs, when supplied, selects request-time steering only. New questions after a final answer use
        send() and their own accepted input; the idle selector is left unconsumed.
        """
        if set(options) & {'session', 'checkpoint', 'max_turns', 'approve', 'compact_after_run'}:
            raise ValueError('the child journal owns session, checkpoint, turns, approval and compaction options')
        if inbox_factory is not None and 'inbox' in options:
            raise ValueError('pass inbox_factory or inbox, not both')
        if (inputs := options.get('inputs')) is not None:
            options = dict(options, inputs=lambda phase: inputs(phase) if phase == 'request' else [])
        with self._connection(True) as db:
            member = self._member(db, child)
            item = self._head(db, child)
            if member['cancel_requested']:
                return {'id': child, 'status': 'cancel_requested'}
            if item is None or item['status'] != 'queued':
                return {'id': child, 'status': 'blocked' if item else 'completed'}
            if expected_input is not None and item['id'] != expected_input:
                return {'id': child, 'status': 'blocked'}
            definition = self._definition(member)
            if item['attempts'] >= self.max_attempts or (item['attempts'] and not item['approved_retry']
                    and not (item['replay_safe'] and definition.replay_safe)):
                self._change(db, item, 'uncertain', 'replay_blocked')
                return {'id': child, 'status': 'uncertain'}
            self._change(db, item, 'active', 'started')
            item = dict(item, status='active', revision=item['revision'] + 1, attempts=item['attempts'] + 1)
        ran, error, answer, status = None, None, None, 'failed'
        with DurableSession(self._path(child), replay_safe=definition.replay_safe_tools) as session:
            try:
                admitted = session.submit(str(item['id']), item['prompt'])
                if admitted['status'] == 'completed':
                    answer = admitted['answer']
                else:
                    if inbox_factory is not None:
                        options = dict(options, inbox=inbox_factory(session))
                    configured = options.get('client')
                    if configured is None:
                        configured = definition.agent.client
                    scope = nullcontext(configured) if client_scope is None else client_scope(session, configured)
                    with scope as selected:
                        ran = session.resume(definition.agent, compact_after_run=False, max_turns=self.max_turns,
                                             approve=session.approve, **dict(options, client=selected))
                    answer = ran.content
                status = 'completed'
            except sqlite3.Error as failure:
                if ran is not None:
                    failure.run = ran
                raise
            except (Exception, KeyboardInterrupt) as failure:
                status = 'paused' if isinstance(failure, Paused) else (
                    'interrupted' if isinstance(failure, Cancelled) else 'failed')
                error = f'{type(failure).__name__}: {failure}'
                failed_run = getattr(failure, 'run', None)
                if failed_run is not None:
                    ran = failed_run
            record = self._record(child, item, status, answer, error, ran, session.get_items())
        try:
            with self._connection(True) as db:
                self._change(db, item, status, status, record=record)
        except BaseException as failure:
            if ran is not None:
                failure.run = ran
            raise
        return record

    @staticmethod
    def _record(child, item, status, answer, error, ran, messages):
        return {'id': child, 'input_id': item['id'], 'request_id': item['request'], 'status': status,
                'activation_revision': item['revision'], 'attempt': item['attempts'],
                'answer': answer, 'error': error,
                'source': 'run' if ran is not None else ('conversation' if status == 'completed' else 'activation'),
                'turns': ran.turns if ran is not None else None,
                'usage': list(ran.usage) if ran is not None else None,
                'models': list(ran.models) if ran is not None else None,
                'compaction_usage': list(ran.compaction_usage) if ran is not None else None, 'messages': messages}

    def recover(self, child, revision, *, actor, reason, allow_replay=True) -> dict:
        """After joining the old owner, reuse its saved answer or fence a bounded safe retry; otherwise hold.

        The conversation and activation journal are separate transactions. An uncertain revision, including
        cancellation, may also collect a late committed answer but cannot automatically requeue. Missing usage
        stays unknown. No call here starts work, reopens cancellation or resolves a shared budget receipt.
        An enclosing task policy may set allow_replay=False: saved answers are still collected, while a lost
        activation stays uncertain even when the child definition itself permits replay.
        """
        self._actor(actor, reason)
        with self._connection() as db:
            member, item = self._member(db, child), self._head(db, child)
            if item is None or item['status'] not in ('active', 'uncertain') or item['revision'] != revision:
                raise ValueError('recovery requires the current active or uncertain revision')
            claim_revision = db.execute("SELECT MAX(revision) FROM child_events WHERE input = ? "
                                        "AND action = 'started'", (item['id'],)).fetchone()[0]
            if claim_revision is None:
                raise ValueError('interrupted input has no committed activation')
        record = None
        path = self._path(child)
        if path.exists():
            with DurableSession(path) as session:
                admitted = session.submission(str(item['id']))
                if admitted is not None and admitted['prompt'] != item['prompt']:
                    raise ValueError('child conversation does not match the admitted input')
                if admitted is not None and admitted['status'] == 'completed':
                    claim = dict(item, revision=claim_revision)
                    record = self._record(child, claim, 'completed', admitted['answer'], None, None, session.get_items())
                    record['reconciliation_revision'] = item['revision']
        definition = self.definitions.get(member['name'])
        safe = (allow_replay and item['status'] == 'active' and definition is not None
                and definition.version == member['version'] and definition.replay_safe
                and item['replay_safe'] and item['attempts'] < self.max_attempts and not member['cancel_requested'])
        status = 'completed' if record else ('queued' if safe else 'uncertain')
        with self._connection(True) as db:
            self._change(db, item, status, 'recovered_answer' if record else 'recovered_' + status,
                         actor=actor, reason=reason, record=record)
        return self.get(child)

    @staticmethod
    def _actor(actor, reason):
        if not isinstance(actor, str) or not actor.strip() or not isinstance(reason, str) or not reason.strip():
            raise ValueError('host actor and reconciliation reason must be nonempty text')

    def retry(self, child, revision, *, actor, reason) -> dict:
        """After reconciliation, authorize one replay of a failed/paused/uncertain input; never reset its limit.

        This host grant can override the activation's conservative replay policy. It cannot authorize an unsafe
        tool replay: DurableSession independently retains original/current tool consent and checked results.
        """
        self._actor(actor, reason)
        with self._connection(True) as db:
            member, item = self._member(db, child), self._head(db, child)
            if (member['cancel_requested'] or item is None or item['revision'] != revision
                    or item['status'] not in ('failed', 'paused', 'uncertain', 'interrupted')
                    or item['attempts'] >= self.max_attempts):
                raise ValueError('retry requires a current reconciled input below its attempt limit')
            self._definition(member)
            self._change(db, item, 'queued', 'host_retry', actor=actor, reason=reason, approved=1)
        return self.get(child)

    def cancel(self, child, *, actor, reason) -> dict:
        """Close admission and fence active outcomes; the host separately signals and joins its worker.

        A running input remains uncertain, not proof that its effect stopped. Queued inputs are explicitly
        cancelled. Already captured outcomes and parent outbox entries remain available after cancellation.
        """
        self._actor(actor, reason)
        with self._connection(True) as db:
            self._member(db, child)
            db.execute('UPDATE child_members SET cancel_requested = 1 WHERE id = ?', (child,))
            for row in db.execute("SELECT * FROM child_inputs WHERE child = ? AND status IN ('active', 'queued')",
                                  (child,)).fetchall():
                item = self._input(row)
                self._change(db, item, 'uncertain' if item['status'] == 'active' else 'cancelled',
                             'cancel_requested', actor=actor, reason=reason)
        return self.get(child)

    def history(self, child) -> list[dict] | None:
        """Read complete conversation history, or None if no conversation file exists; never create it."""
        self.get(child)
        path = self._path(child)
        if not path.exists():
            return None
        with DurableSession(path) as session:
            return session.get_items()

    def approvals(self, child) -> list[dict]:
        """Read durable pending approvals; opening a child conversation executes nothing."""
        self.get(child)
        path = self._path(child)
        if not path.exists():
            return []
        with DurableSession(path) as session:
            return session.pending_approvals

    def resolve_approval(self, child, approval, approved, *, actor):
        """Resolve a stored exact-call approval as the host; retry the paused activation separately."""
        self.get(child)
        with DurableSession(self._path(child)) as session:
            return session.resolve(approval, approved, actor)

    def inbox(self, parent_session):
        """Return an Agent.inbox callback bound to the same durable Session used by that parent.

        Each notice has structured child_event metadata. Acknowledgment follows evidence in the parent's
        stored history, never a read of the outbox or a model response. The session must commit add_items;
        an unsaved JSONSession is not a durable delivery target. One owner must serialize parent runs.
        """
        def drain():
            seen = {entry['child_event']['id'] for entry in parent_session.get_items()
                    if entry.get('role') == 'notice' and isinstance(entry.get('child_event'), dict)
                    and entry['child_event'].get('journal') == self.journal_id}
            result = []
            with self._connection(True) as db:
                for row in db.execute('SELECT * FROM child_outbox WHERE acked = 0 ORDER BY id').fetchall():
                    if row['id'] in seen:
                        db.execute('UPDATE child_outbox SET acked = 1 WHERE id = ?', (row['id'],))
                    else:
                        record = _read(row['record'])
                        report = {key: record[key] for key in ('id', 'input_id', 'status', 'answer', 'error')}
                        entry = notice('[Durable child outcome] ' + truncate_middle(_json(report), 8_000))
                        entry['child_event'] = {'journal': self.journal_id, 'id': row['id']}
                        result.append(entry)
            return result
        return drain

    def events(self, child) -> list[dict]:
        """Committed activation transitions in input/revision order; no prompt or result is inferred from text."""
        with self._connection() as db:
            self._member(db, child)
            return [dict(row) for row in db.execute('SELECT e.* FROM child_events e JOIN child_inputs i '
                    'ON e.input = i.id WHERE i.child = ? ORDER BY e.input, e.revision', (child,))]

    def outcomes(self, child) -> list[dict]:
        """Every captured activation outcome, including failures before a retry, with immutable outbox ids."""
        with self._connection() as db:
            self._member(db, child)
            return [{'event_id': row['id'], **saved_outcome(_read(row['record']))} for row in db.execute(
                'SELECT id, record FROM child_outbox WHERE child = ? ORDER BY id', (child,))]

    def tools(self, dispatch, *, stop=None) -> list[Tool]:
        """Parent-bound tools; dispatch(id) queues a bounded host activation only after durable admission.

        Dispatch failure leaves work admitted for retry by the same request id. stop(id) requests physical
        cancellation after the journal fence. Recovery, retry and approval resolution remain host operations.
        """
        def spawn_agent(agent, task, request_id):
            child = self.admit(request_id, agent, task)
            dispatch(child['id'])
            return {'id': child['id'], 'status': self.get(child['id'])['status']}

        def send_agent(id, task, request_id):
            self.send(id, request_id, task)
            dispatch(id)
            return {'id': id, 'status': self.get(id)['status']}

        def check_agent(id):
            child = self.get(id)
            record = child['input']['record'] or {}
            return {'id': id, 'status': child['status'], 'answer': record.get('answer'), 'error': record.get('error')}

        def cancel_agent(id):
            self.cancel(id, actor=self.parent, reason='parent requested cancellation')
            if stop is not None:
                stop(id)
            return {'id': id, 'status': 'cancel_requested'}

        def schema(properties):
            return {'type': 'object', 'properties': properties, 'required': list(properties),
                    'additionalProperties': False}

        text = {'type': 'string'}
        return [
            Tool('spawn_agent', 'Admit child work once using a stable request_id, then request host dispatch.',
                 schema({'agent': {'type': 'string', 'enum': list(self.definitions)}, 'task': text,
                         'request_id': text}), spawn_agent),
            Tool('send_agent', 'Persist a follow-up once; it waits behind unfinished earlier inputs.',
                 schema({'id': text, 'task': text, 'request_id': text}), send_agent),
            Tool('check_agent', 'Read child status and its current stored outcome; this does not wait or start work.',
                 schema({'id': text}), check_agent),
            Tool('cancel_agent', 'Fence child outcomes and close admission; ask the host to stop its worker.',
                 schema({'id': text}), cancel_agent),
        ]
