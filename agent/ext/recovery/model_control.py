"""Versioned context-control snapshots, atomically associated with model-step admission.

One coordinating host owns each input. Stop and join the old invocation before recovery. Conversation
publication and model-control writes are independent transactions; actual complete history resolves their
gap. Opening, records and passive reads never dispatch, settle usage or restore a Python execution stack.
"""

from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from typing import Callable

from agent.context.control import check_control_state
from agent.context.session import JSONSession
from agent.errors import ConfigError


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)


def _digest(value):
    return sha256(value.encode()).hexdigest()


def _read(value):
    def unique(pairs):
        result = {}
        for key, item in pairs:
            if key in result:
                raise ValueError('duplicate control record key')
            result[key] = item
        return result
    def invalid(value):
        raise ValueError('non-finite control record number')
    return json.loads(value, object_pairs_hook=unique, parse_constant=invalid)


@dataclass(frozen=True)
class ModelControlOwner:
    """Exact active input and Session, with fenced access to its model positions; credentials stay in the host."""

    id: str
    session: object
    epoch: int
    target: str
    policy: str
    check: Callable[[], None]
    steps: Callable[[], list[dict]]
    counters: Callable[[], list]
    restore: Callable[[list], None]


class ModelControls:
    """Control storage sharing the model journal's SQLite database and dispatch transaction.

    enabled starts capture only before the input's first model step. Configuration and route/policy are
    immutable per input; disabling capture later is refused. Enabling marks the model store as version two,
    so older model-journal readers refuse it instead of silently ignoring these checkpoints.
    """

    def __init__(self, path, *, scope, enabled=False, max_bytes=8_000_000):
        if type(enabled) is not bool or type(max_bytes) is not int or max_bytes < 1:
            raise ValueError('runtime control needs boolean consent and a positive storage limit')
        self.path, self.enabled, self.max_bytes = path, enabled, max_bytes
        with self._connection(True) as db:
            db.execute('CREATE TABLE IF NOT EXISTS model_control_meta (version INTEGER, scope TEXT)')
            row = db.execute('SELECT version,scope FROM model_control_meta').fetchone()
            if row is None:
                db.execute('INSERT INTO model_control_meta VALUES (1,?)', (scope,))
            elif tuple(row) != (1, scope):
                raise ValueError('unsupported runtime control version or scope')
            db.execute('''CREATE TABLE IF NOT EXISTS model_control_inputs (
                owner TEXT PRIMARY KEY, target TEXT NOT NULL, policy TEXT NOT NULL, config TEXT NOT NULL,
                config_digest TEXT NOT NULL, epoch INTEGER NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS model_control_intents (
                owner TEXT PRIMARY KEY, queued_revision INTEGER NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS model_controls (
                owner TEXT NOT NULL, sequence INTEGER NOT NULL, history TEXT NOT NULL, history_digest TEXT NOT NULL,
                state TEXT NOT NULL, state_digest TEXT NOT NULL, counters TEXT NOT NULL, counters_digest TEXT NOT NULL,
                step TEXT, epoch INTEGER NOT NULL, PRIMARY KEY(owner,sequence))''')
            db.execute('CREATE INDEX IF NOT EXISTS model_control_steps ON model_controls(owner,step,sequence)')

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

    def checkpoint(self, owner: ModelControlOwner, config: dict):
        """Bind a checkpoint to an actual runtime owner, or leave an uncaptured input unchanged."""
        owner.check()
        with self._connection() as db:
            present = db.execute('SELECT 1 FROM model_control_inputs WHERE owner=? '
                                 'UNION SELECT 1 FROM model_control_intents WHERE owner=?',
                                 (owner.id, owner.id)).fetchone()
        return ModelControlCheckpoint(self, owner, config) if self.enabled or present else None

    def admit_input(self, owner: str, item: dict) -> None:
        """Record controlled dispatch before its first activation; prior uncontrolled attempts cannot opt in late."""
        if not self.enabled:
            return
        with self._connection(True) as db:
            exists = db.execute('SELECT 1 FROM model_control_intents WHERE owner=?', (owner,)).fetchone()
            if exists is None and item['attempts'] == 0:
                db.execute('INSERT INTO model_control_intents VALUES (?,?)', (owner, item['revision']))
                db.execute('PRAGMA user_version=2')

    def records(self, owner: str) -> list[dict]:
        """Check envelope digests and shape; read without reconciling positions, epochs, history or links."""
        with self._connection() as db:
            return [self._record(row) for row in db.execute(
                'SELECT * FROM model_controls WHERE owner=? ORDER BY sequence', (owner,))]

    def _record(self, row):
        row = dict(row)
        for field in ('history', 'state', 'counters'):
            if _digest(row[field]) != row[field + '_digest']:
                raise ValueError('runtime control digest mismatch')
            row[field] = _read(row[field])
        if (type(row['sequence']) is not int or row['sequence'] < 1
                or type(row['epoch']) is not int or row['epoch'] < 0):
            raise ValueError('invalid runtime control position')
        JSONSession().add_items(row['history'])
        check_control_state(row['state'])
        if not isinstance(row['counters'], list) or any(
            not isinstance(item, list) or len(item) != 3 or not isinstance(item[0], str)
            or not isinstance(item[1], str) or len(item[1]) != 64
            or any(c not in '0123456789abcdef' for c in item[1])
            or type(item[2]) is not int or item[2] < 0 for item in row['counters']
        ):
            raise ValueError('invalid stored model occurrence cursor')
        if len({tuple(item[:2]) for item in row['counters']}) != len(row['counters']):
            raise ValueError('duplicate stored model occurrence cursor')
        return row

    def capture(self, db, owner: ModelControlOwner, state: dict | None, step: str):
        """Save a pre-dispatch state in the caller's model-step transaction; refuse bypassing enabled capture."""
        present = db.execute('SELECT epoch FROM model_control_inputs WHERE owner=?', (owner.id,)).fetchone()
        intent = db.execute('SELECT 1 FROM model_control_intents WHERE owner=?', (owner.id,)).fetchone()
        if present is None and intent is None and not self.enabled:
            return
        if not self.enabled or present is None or state is None:
            raise ConfigError('initialize runtime control capture before this model request; it cannot be disabled')
        self._save(db, owner, owner.session.get_items(), state, step=step)

    def _save(self, db, owner, history, state, *, step=None):
        owner.check()
        present = db.execute('SELECT epoch FROM model_control_inputs WHERE owner=?', (owner.id,)).fetchone()
        if present is None or present['epoch'] != owner.epoch:
            raise ConfigError('the runtime control invocation was fenced')
        values = [_json(item) for item in (history, state, owner.counters())]
        if sum(len(value.encode()) for value in values) > self.max_bytes:
            raise ValueError('runtime control snapshot exceeds its storage bound')
        sequence = db.execute('SELECT COALESCE(MAX(sequence),0)+1 FROM model_controls WHERE owner=?',
                              (owner.id,)).fetchone()[0]
        db.execute('INSERT INTO model_controls VALUES (?,?,?,?,?,?,?,?,?,?)',
                   (owner.id, sequence, values[0], _digest(values[0]), values[1], _digest(values[1]),
                    values[2], _digest(values[2]), step, owner.epoch))


class ModelControlCheckpoint:
    """Invocation-owned control load/save; actual history and immutable configuration decide where to resume."""

    def __init__(self, store, owner, config):
        self.store, self.owner, self.config = store, owner, config

    def identity(self):
        """Stable actual input binding, excluding the activation epoch and current credentials."""
        self.owner.check()
        return {'kind': 'model_control', 'path': str(Path(self.store.path).resolve()),
                'owner': self.owner.id, 'target': self.owner.target, 'policy': self.owner.policy}

    def load(self, history, *, validate_background=None):
        """The saved control point to resume from, or None for a fresh input; `summary_step` says whether a
        model step already fixed the body of the pending summary's next request."""
        store, owner = self.store, self.owner
        owner.check()
        if not store.enabled:
            raise ConfigError('runtime control capture cannot be disabled for this input')
        durable = self.config.get('version') == 2 and self.config.get('summary_driver') is not None
        if (self.config.get('compact_after_run') or self.config.get('background')
                and not (durable and validate_background is not None)):
            raise ConfigError('durable context control currently owns foreground child activations')
        steps = owner.steps()
        config = _json(self.config)
        if len(config.encode()) > store.max_bytes:
            raise ValueError('runtime control configuration exceeds its storage bound')
        with store._connection(True) as db:
            row = db.execute('SELECT * FROM model_control_inputs WHERE owner=?', (owner.id,)).fetchone()
            if row is None:
                intent = db.execute('SELECT 1 FROM model_control_intents WHERE owner=?', (owner.id,)).fetchone()
                pending = getattr(owner.session, 'pending', None)
                last_input = max((i for i, item in enumerate(history) if item['role'] == 'user'), default=-1)
                published = any(item['role'] == 'assistant' for item in history[last_input + 1:])
                if steps or intent is None or pending is not None and pending() is not None or published:
                    raise ConfigError('runtime control capture must start before the first model request')
                db.execute('INSERT INTO model_control_inputs VALUES (?,?,?,?,?,?)',
                           (owner.id, owner.target, owner.policy, config, _digest(config), owner.epoch))
                db.execute('PRAGMA user_version=2')
                return None
            if _digest(row['config']) != row['config_digest']:
                raise ValueError('runtime control configuration digest mismatch')
            if (row['target'] != owner.target or row['policy'] != owner.policy
                    or row['config'] != config or row['epoch'] > owner.epoch):
                raise ConfigError('runtime control configuration, route or policy changed')
            stored = db.execute('SELECT * FROM model_controls WHERE owner=? ORDER BY sequence DESC LIMIT 1',
                                (owner.id,)).fetchone()
            if stored is None:
                if steps:
                    raise ValueError('model steps have no captured runtime control state')
                db.execute('UPDATE model_control_inputs SET epoch=? WHERE owner=?', (owner.epoch, owner.id))
                return None
            latest = store._record(stored)
            if latest['state']['version'] != self.config['version']:
                raise ValueError('runtime control state and configuration versions differ')
            initial = db.execute('SELECT * FROM model_controls WHERE owner=? ORDER BY sequence LIMIT 1',
                                 (owner.id,)).fetchone()
            base = store._record(initial)['history']
            if history[:len(latest['history'])] != latest['history']:
                raise ConfigError('runtime control history is no longer an ancestor of this input')
            pending = getattr(owner.session, 'pending', None)
            tool_pending = pending is not None and pending() is not None
            if tool_pending and any(item['role'] == 'compaction' for item in history[len(latest['history']):]):
                raise ConfigError('finish the pending tool batch before adopting a background compaction')
            selected, generation, rewind = latest, None, None
            summary = latest['state']['summary']
            if summary is not None:
                if tool_pending:
                    raise ValueError('a tool checkpoint conflicts with the pending runtime summary')
                if (latest['step'] is not None and not any(item['role'] == 'compaction'
                        for item in history[len(summary['items']):])):
                    rewind = next((step for step in steps if step['id'] == latest['step']), None)
                    if rewind is None or rewind['purpose'] != 'summary' or rewind['history'] != summary['items']:
                        raise ValueError('runtime summary does not match its model step')
            elif not tool_pending:
                matching = [step for step in steps if step['purpose'] == 'generation' and step['history'] == history]
                if matching:
                    rewind = matching[-1]
                    saved = db.execute('SELECT * FROM model_controls WHERE owner=? AND step=? '
                                       'ORDER BY sequence LIMIT 1', (owner.id, rewind['id'])).fetchone()
                    if saved is None:
                        raise ValueError('prepared generation has no atomic runtime control snapshot')
                    selected = store._record(saved)
                    if selected['state']['version'] != self.config['version']:
                        raise ValueError('prepared runtime control state and configuration versions differ')
                    if selected['history'] != history or selected['state']['phase'] != 'ready':
                        raise ValueError('prepared generation has an incompatible runtime control point')
                    if _json(selected['state']['ready_request']) != _json(rewind['request']):
                        raise ValueError('prepared control request does not match its model step')
                    generation = {'view': selected['state']['sent'], 'request': selected['state']['ready_request']}
                elif latest['state']['phase'] == 'ready':
                    if history != latest['history']:
                        raise ConfigError('prepared model history changed before publication')
                    generation = {'view': latest['state']['sent'], 'request': latest['state']['ready_request']}
            elif latest['state']['phase'] != 'received':
                raise ValueError('pending tools have no captured response control metadata')
            counters = {tuple(item[:2]): item[2] for item in selected['counters']}
            admitted = {}
            for step in steps:
                key = step['purpose'], step['point']
                admitted[key] = max(admitted.get(key, 0), step['ordinal'])
            for frame in (latest, selected):
                completed = sum(item['role'] == 'assistant' for item in frame['history'][len(base):])
                if (frame['history'][:len(base)] != base
                        or frame['state']['logical_turn'] != completed + int(frame['state']['turn_open'])):
                    raise ValueError('runtime logical turn does not match complete response publication')
                if frame['state']['logical_turn'] > self.config['max_turns']:
                    raise ValueError('runtime logical turn exceeds the original input budget')
                for purpose, point, n in frame['counters']:
                    if n > admitted.get((purpose, point), 0):
                        raise ValueError('runtime occurrence cursor exceeds admitted model positions')
            if rewind is not None:
                key = rewind['purpose'], rewind['point']
                if counters.get(key) != rewind['ordinal']:
                    raise ValueError('runtime model occurrence does not match its saved step')
                counters[key] -= 1
            # The pending summary's next request goes to the ordinal after its cursor; a step admitted there
            # fixed its body. A summary saved before its step was admitted has none.
            summary_step = summary is not None and any(
                step['purpose'] == 'summary' and step['history'] == summary['items']
                and step['ordinal'] == counters.get(('summary', step['point']), 0) + 1 for step in steps)
            restored = [[*key, n] for key, n in sorted(counters.items())]
            if summary is None and not tool_pending and generation is None and selected['state']['turn_open']:
                added = history[len(selected['history']):]
                if any(item['role'] == 'assistant' for item in added):
                    selected['state']['turn_open'] = False
                    selected['state']['phase'] = 'idle'
                elif added and not (durable and validate_background is not None and
                                    validate_background(selected['state'], selected['history'], history)):
                    raise ConfigError('an unfinished model history changed before publication')
            db.execute('UPDATE model_control_inputs SET epoch=? WHERE owner=?', (owner.epoch, owner.id))
        owner.restore(restored)
        return {'state': selected['state'], 'pending_generation': generation, 'sequence': selected['sequence'],
                'pending_tool': tool_pending, 'summary_step': summary_step}

    def save(self, history, state):
        """Commit an internal control transition after its history publication or before model I/O."""
        with self.store._connection(True) as db:
            self.store._save(db, self.owner, history, state)
