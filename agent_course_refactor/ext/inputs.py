"""No lesson: provided as it is, and kept only in the reference (agent_ref).

Durable steering and follow-up admission, with explicit host activation and delivery receipts.

One journal owns one append-only DurableSession conversation. Selection commits before history delivery;
the stored input identity acknowledges it on a later boundary. Recovery reuses a missing selection only
against its exact original history prefix. Stop the old owner before recovering an interrupted epoch.
Epochs fence queue transitions, not external effects or conversation writes. A run cancellation retains
queued work. Neither opening nor recovery dispatches it; run/stream are explicit, bounded activations.
"""

from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import sqlite3
import uuid

from agent.errors import Cancelled
from agent.ext.durable import DurableSession
from agent.loop.base import finish, with_done


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':'))


def _digest(history):
    return hashlib.sha256(_json(history).encode('utf-8')).hexdigest()


def _prefix_digests(history):
    """Hash each canonical JSON prefix in one pass, retaining the same digest as serializing each list."""
    state = hashlib.sha256(b'[')
    digests = [_digest([])]
    for index, entry in enumerate(history):
        if index:
            state.update(b',')
        state.update(_json(entry).encode('utf-8'))
        prefix = state.copy()
        prefix.update(b']')
        digests.append(prefix.hexdigest())
    return digests


def _text(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('input ids, text and host reasons must be nonempty text')


class InputJournal:
    """A dedicated SQLite admission file and its owned durable conversation.

    Reinstall current replay_safe tools and max_attempts on reopen; they are independent of input mode.
    run returns the actual AgentResult, or None if idle. stream yields ordinary Agent events plus input
    events and one done event. Each activation shares one max_turns budget across queued user inputs.
    Use one coordinating host and join old work before recover. Do not edit or replace its history.
    """

    def __init__(self, path, *, scope, replay_safe=(), max_attempts=3, max_inputs=10000, max_text_bytes=1000000):
        _text(scope)
        if any(type(n) is not int or n < 1 for n in (max_attempts, max_inputs, max_text_bytes)):
            raise ValueError('input and attempt limits must be positive integers')
        if Path(path).is_symlink():
            raise ValueError('input journal cannot be an alias')
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.scope, self.replay_safe, self.max_attempts = scope, frozenset(replay_safe), max_attempts
        self.max_inputs, self.max_text_bytes = max_inputs, max_text_bytes
        with self._connection(True) as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1):
                raise ValueError('unsupported input journal version')
            for statement in (
                '''CREATE TABLE IF NOT EXISTS input_owner (
                    scope TEXT NOT NULL, journal TEXT NOT NULL, epoch INTEGER NOT NULL, active INTEGER)''',
                '''CREATE TABLE IF NOT EXISTS admitted_inputs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, request TEXT UNIQUE NOT NULL, mode TEXT NOT NULL,
                    prompt TEXT NOT NULL, state TEXT NOT NULL, before_count INTEGER, before_hash TEXT)''',
                '''CREATE UNIQUE INDEX IF NOT EXISTS one_selected_input
                    ON admitted_inputs((1)) WHERE state = 'selected' ''',
                '''CREATE TABLE IF NOT EXISTS input_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT, input INTEGER, epoch INTEGER,
                    action TEXT NOT NULL, actor TEXT, reason TEXT)''',
            ):
                db.execute(statement)
            if db.execute('SELECT 1 FROM input_owner').fetchone() is None:
                db.execute('INSERT INTO input_owner VALUES (?, ?, 0, NULL)', (scope, uuid.uuid4().hex))
            owner = self._owner(db)
            self.journal_id = owner['journal']
            db.execute('PRAGMA user_version = 1')
        self.conversation_path = self.path.with_name(self.path.name + '.' + self.journal_id + '.conversation.sqlite')
        if self.conversation_path.is_symlink():
            raise ValueError('input conversation cannot be an alias')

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

    def _owner(self, db, epoch=None):
        rows = db.execute('SELECT * FROM input_owner').fetchall()
        if len(rows) != 1:
            raise ValueError('input journal needs one conversation owner')
        owner = dict(rows[0])
        if (owner['scope'] != self.scope or not isinstance(owner['journal'], str)
                or len(owner['journal']) != 32 or any(c not in '0123456789abcdef' for c in owner['journal'])
                or type(owner['epoch']) is not int or owner['epoch'] < 0
                or (owner['active'] is not None and (type(owner['active']) is not int
                    or owner['active'] != owner['epoch'] or owner['active'] < 1))):
            raise ValueError('invalid input journal ownership or scope')
        if epoch is not None and owner['active'] != epoch:
            raise ValueError('stale input activation; stop the old owner before recovery')
        return owner

    @staticmethod
    def _item(row):
        item = dict(row)
        if (type(item['id']) is not int or item['id'] < 1
                or item['mode'] not in ('steering', 'follow_up')
                or item['state'] not in ('queued', 'selected', 'delivered', 'cancelled')
                or any(not isinstance(item[k], str) or not item[k].strip() for k in ('request', 'prompt'))):
            raise ValueError('invalid stored input admission')
        selected = item['state'] in ('selected', 'delivered')
        if selected:
            digest = item['before_hash']
            if (type(item['before_count']) is not int or item['before_count'] < 0
                    or not isinstance(digest, str) or len(digest) != 64
                    or any(c not in '0123456789abcdef' for c in digest)):
                raise ValueError('invalid input selection prefix')
        elif item['before_count'] is not None or item['before_hash'] is not None:
            raise ValueError('an unselected input cannot have delivery evidence')
        return item

    def _entry(self, item):
        return {'role': 'input', 'content': item['prompt'], 'mode': item['mode'],
                'journal_id': self.journal_id, 'input_id': item['id'], 'request_id': item['request']}

    @staticmethod
    def _event(db, action, *, item=None, epoch=None, actor=None, reason=None):
        db.execute('INSERT INTO input_events(input, epoch, action, actor, reason) VALUES (?, ?, ?, ?, ?)',
                   (item, epoch, action, actor, reason))

    def enqueue(self, request_id, text, *, mode='follow_up') -> dict:
        """Persist text/mode once before execution; conflicting reuse or a full journal raises ValueError."""
        _text(request_id)
        _text(text)
        if mode not in ('steering', 'follow_up') or len(text.encode('utf-8')) > self.max_text_bytes:
            raise ValueError('invalid input mode or text limit exceeded')
        with self._connection(True) as db:
            self._owner(db)
            row = db.execute('SELECT * FROM admitted_inputs WHERE request = ?', (request_id,)).fetchone()
            if row is not None:
                item = self._item(row)
                if (item['mode'], item['prompt']) != (mode, text):
                    raise ValueError('input id already admitted different work')
                return item
            if db.execute('SELECT COUNT(*) FROM admitted_inputs').fetchone()[0] >= self.max_inputs:
                raise ValueError('input journal admission limit reached')
            cursor = db.execute('INSERT INTO admitted_inputs(request, mode, prompt, state) '
                                "VALUES (?, ?, ?, 'queued')", (request_id, mode, text))
            self._event(db, 'admitted', item=cursor.lastrowid)
            return self._item(db.execute('SELECT * FROM admitted_inputs WHERE id = ?',
                                        (cursor.lastrowid,)).fetchone())

    def get(self, request_id) -> dict | None:
        """Read an admission without selecting it or starting work."""
        with self._connection() as db:
            self._owner(db)
            row = db.execute('SELECT * FROM admitted_inputs WHERE request = ?', (request_id,)).fetchone()
            return self._item(row) if row is not None else None

    def entries(self) -> list[dict]:
        """Read all admissions in original order; priority is selected only at an eligible boundary."""
        with self._connection() as db:
            self._owner(db)
            return [self._item(row) for row in db.execute('SELECT * FROM admitted_inputs ORDER BY id')]

    def activation(self) -> dict:
        """Read the latest epoch and active owner; a running epoch is not proof a process is still alive."""
        with self._connection() as db:
            return self._owner(db)

    def events(self) -> list[dict]:
        with self._connection() as db:
            self._owner(db)
            return [dict(row) for row in db.execute('SELECT * FROM input_events ORDER BY seq')]

    def cancel(self, request_id, *, actor, reason) -> dict:
        """Close queued admission. Selected/delivered input is immutable; use new steering to change direction."""
        _text(actor)
        _text(reason)
        with self._connection(True) as db:
            self._owner(db)
            row = db.execute('SELECT * FROM admitted_inputs WHERE request = ?', (request_id,)).fetchone()
            if row is None:
                raise ValueError('unknown input id')
            item = self._item(row)
            if item['state'] in ('selected', 'delivered'):
                raise ValueError('input has already been selected; admission cannot be revoked')
            if item['state'] == 'queued':
                db.execute("UPDATE admitted_inputs SET state = 'cancelled' WHERE id = ?", (item['id'],))
                self._event(db, 'cancelled', item=item['id'], actor=actor, reason=reason)
            return self._item(db.execute('SELECT * FROM admitted_inputs WHERE id = ?', (item['id'],)).fetchone())

    def recover(self, epoch, *, actor, reason) -> dict:
        """After stopping the old owner, release exactly that interrupted epoch without dispatching anything."""
        _text(actor)
        _text(reason)
        if type(epoch) is not int or epoch < 1:
            raise ValueError('recovery requires the explicit positive activation epoch')
        with self._connection(True) as db:
            self._owner(db, epoch)
            db.execute('UPDATE input_owner SET active = NULL')
            self._event(db, 'recovered', epoch=epoch, actor=actor, reason=reason)
        return self.activation()

    def history(self) -> list[dict]:
        """Read the full durable conversation; opening it never dispatches or recovers a pending tool."""
        with DurableSession(self.conversation_path) as session:
            return session.get_items()

    def _reconcile(self, db, history, epoch):
        positions = {}
        prefixes = _prefix_digests(history)
        for index, entry in enumerate(history):
            if entry['role'] == 'input':
                if entry['journal_id'] != self.journal_id or entry['input_id'] in positions:
                    raise ValueError('foreign or duplicate input receipt in conversation')
                positions[entry['input_id']] = index
        pending = None
        for row in db.execute('SELECT * FROM admitted_inputs ORDER BY id'):
            item = self._item(row)
            position = positions.pop(item['id'], None)
            if position is not None:
                if (item['state'] not in ('selected', 'delivered') or history[position] != self._entry(item)
                        or position != item['before_count'] or prefixes[position] != item['before_hash']):
                    raise ValueError('input receipt does not match its selected history')
                if item['state'] == 'selected':
                    db.execute("UPDATE admitted_inputs SET state = 'delivered' WHERE id = ?", (item['id'],))
                    self._event(db, 'delivered', item=item['id'], epoch=epoch)
            elif item['state'] == 'delivered':
                raise ValueError('delivered input receipt is missing; history must remain append-only')
            elif item['state'] == 'selected':
                if len(history) != item['before_count'] or prefixes[-1] != item['before_hash']:
                    raise ValueError('unpublished input selection has a conflicting history prefix')
                pending = item
        if positions:
            raise ValueError('conversation contains an unknown input receipt')
        return pending

    def _select(self, phase, session, epoch):
        history = session.get_items()
        with self._connection(True) as db:
            self._owner(db, epoch)
            if item := self._reconcile(db, history, epoch):
                return [self._entry(item)]
            row = db.execute("SELECT * FROM admitted_inputs WHERE state = 'queued' "
                             "AND (? = 'idle' OR mode = 'steering') "
                             "ORDER BY CASE mode WHEN 'steering' THEN 0 ELSE 1 END, id LIMIT 1", (phase,)).fetchone()
            if row is None:
                return []
            item = self._item(row)
            db.execute("UPDATE admitted_inputs SET state = 'selected', before_count = ?, before_hash = ? "
                       'WHERE id = ?', (len(history), _digest(history), item['id']))
            self._event(db, 'selected', item=item['id'], epoch=epoch)
            return [self._entry(item)]

    def _claim(self):
        with self._connection(True) as db:
            owner = self._owner(db)
            if owner['active'] is not None:
                raise ValueError('input activation is already active; stop its owner and recover explicitly')
            epoch = owner['epoch'] + 1
            db.execute('UPDATE input_owner SET epoch = ?, active = ?', (epoch, epoch))
            self._event(db, 'started', epoch=epoch)
            return epoch

    def _finish(self, epoch, session, outcome):
        with self._connection(True) as db:
            self._owner(db, epoch)
            self._reconcile(db, session.get_items(), epoch)
            db.execute('UPDATE input_owner SET active = NULL')
            self._event(db, outcome, epoch=epoch)

    def run(self, agent, **options):
        """Explicitly continue unfinished work or select idle input; return its AgentResult, or None if idle."""
        return finish(self._drive(agent, False, options))

    def stream(self, agent, **options):
        """Like run, lazily activated; closing the iterator retains committed history and queued inputs."""
        return with_done(self._drive(agent, True, options))

    def _drive(self, agent, stream, options):
        if {'session', 'checkpoint', 'inputs'} & options.keys():
            raise ValueError('input journal owns the conversation, checkpoint and input callback')
        cancel = options.get('cancel')
        if cancel is not None and cancel.is_set():
            raise Cancelled('cancelled before input activation')
        with DurableSession(self.conversation_path, replay_safe=self.replay_safe,
                            max_attempts=self.max_attempts) as session:
            epoch = self._claim()
            result = None
            try:
                history = [m for m in session.get_items() if m['role'] not in ('compaction', 'branch_summary')]
                latest = next((m for m in reversed(history) if m['role'] in ('input', 'assistant')), None)
                skip_first = latest is not None and latest['role'] == 'input' and session.pending() is None
                if not history or (history[-1]['role'] == 'assistant' and not history[-1].get('tool_calls')):
                    if cancel is not None and cancel.is_set():
                        raise Cancelled('cancelled before input selection')
                    entries = self._select('idle', session, epoch)
                    if not entries:
                        self._finish(epoch, session, 'idle')
                        return None
                    if cancel is not None and cancel.is_set():
                        raise Cancelled('cancelled before input delivery')
                    session.add_items(entries)
                    skip_first = True
                    if stream:
                        yield {'type': 'input', 'message': entries[0]}

                def inputs(phase):
                    nonlocal skip_first
                    if skip_first and phase == 'request':
                        skip_first = False
                        return []
                    return self._select(phase, session, epoch)

                if stream:
                    events = agent.resume_stream(session, inputs=inputs, **options)
                    try:
                        for event in events:
                            if event['type'] == 'done':
                                result = event['result']
                            else:
                                yield event
                    finally:
                        events.close()
                else:
                    result = agent.resume(session, inputs=inputs, **options)
            except BaseException as error:
                try:
                    self._finish(epoch, session, 'stopped')
                except (Exception, KeyboardInterrupt) as cleanup_error:
                    if isinstance(error, GeneratorExit):
                        raise
                    raise error from cleanup_error
                raise
            try:
                self._finish(epoch, session, 'finished')
            except (Exception, KeyboardInterrupt) as error:
                if result is not None:
                    error.run = result
                raise
            return result
