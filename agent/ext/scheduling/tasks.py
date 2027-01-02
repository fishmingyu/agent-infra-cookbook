"""Durable phase checkpoints and sleeping tasks, driven explicitly by a trusted host.

Each advance commits a running attempt before calling one phase, then atomically saves its next checkpoint
or result. A sleep stores a wall-clock deadline and returns without a waiting thread. Opening and reading
never run or recover work. After an owner stops, recover fences its receipt and retries only phases that
were replay-safe at entry and remain so now, within max_attempts. Other interrupted phases become uncertain;
only a host resolution can advance them. Cancellation fences journal writes, not external effects.

Definitions and credentials are supplied again on reopen. Version mismatches block execution; migrations,
model-attempt accounting and automatic dispatch belong to separate mechanisms. Owned admissions and Wait
use a version-two journal; a parked parent releases its invocation, and decided outcomes wait for owned work.
Use one coordinating host per database; stop an old invocation before recovery. SQLite transactions fence stale
checkpoint writes but cannot roll back a handler's external action or restore its Python stack.
"""

from dataclasses import dataclass, field
from contextlib import contextmanager
import json
import math
from pathlib import Path
import sqlite3
import time
import uuid
from typing import Callable, Iterable

from agent.ext.scheduling.task_graph import TaskGraph


@dataclass(frozen=True)
class Continue:
    """Enter phase with JSON state; until parks it until that finite wall-clock time, in seconds."""
    phase: str
    state: object
    until: float | None = None


@dataclass(frozen=True)
class Complete:
    """Decide a JSON success result; hold it until owned work settles, without invoking another phase."""
    result: object


@dataclass(frozen=True)
class Failed:
    """Finish with a known JSON failure result; this is distinct from an interrupted phase invocation."""
    result: object


@dataclass(frozen=True)
class Wait:
    """Park at a JSON checkpoint until the named tasks settle, without retaining an invocation.

    Dependencies belong to this task journal. failFast may cancel only actual owned children and still
    awaits their settlement. A wait receipt preserves their selected results for the resumed phase.
    """
    phase: str
    state: object
    on: tuple[str, ...]
    policy: str = 'allSettled'


@dataclass(frozen=True)
class Workflow:
    """Host-installed handlers receive a task snapshot and return Continue, Wait, Complete or Failed.

    Change version when checkpoint interpretation changes. replay_safe covers every effect in each named
    phase, including nested tools. A handler's exception leaves a running attempt for explicit recovery.
    """
    name: str
    version: int
    phases: dict[str, Callable]
    replay_safe: frozenset[str] = field(default_factory=frozenset)


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)


def _read(text):
    def invalid(value):
        raise ValueError(f"task checkpoint contains non-JSON number: {value}")
    return json.loads(text, parse_constant=invalid)


class DurableTasks:
    """SQLite phases with immutable admission, revisioned transitions and explicit host recovery.

    clock returns finite epoch seconds comparable across reopenings. max_attempts bounds started attempts
    at the current checkpoint; a changed Continue or Wait resets it. No method waits for a deadline. ready and
    next_wake are advisory reads; advance rechecks phase, installed version and deadline before invocation.
    Storage failures propagate; stop the owner and reopen before further work. No exception is augmented.
    """

    def __init__(self, path: str | Path, workflows: Iterable[Workflow], *, clock=time.time, max_attempts=3):
        if type(max_attempts) is not int or max_attempts < 1:
            raise ValueError('max_attempts must be a positive integer')
        self.workflows = {}
        for workflow in workflows:
            if (not workflow.name or workflow.name in self.workflows or type(workflow.version) is not int
                    or workflow.version < 1 or not workflow.phases
                    or any(not name or not callable(handler) for name, handler in workflow.phases.items())
                    or not set(workflow.replay_safe) <= workflow.phases.keys()):
                raise ValueError('workflows need distinct names, positive versions and known replay-safe phases')
            self.workflows[workflow.name] = workflow
        self.clock, self.max_attempts = clock, max_attempts
        self._db = sqlite3.connect(path)
        self._db.row_factory = sqlite3.Row
        try:
            self._db.execute('PRAGMA journal_mode = WAL')
            self._db.execute('PRAGMA synchronous = FULL')
            version = self._db.execute('PRAGMA user_version').fetchone()[0]
            if version not in (0, 1, 2):
                raise ValueError('unsupported task database version')
            tables = {row[0] for row in self._db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            owner = (self._db.execute('SELECT id FROM phase_identity WHERE singleton=1').fetchone()
                     if 'phase_identity' in tables else None)
            if version == 2 and (owner is None or not {
                    'phase_tasks', 'phase_events', 'phase_identity', 'phase_invocations'} <= tables):
                raise ValueError('incomplete version-two task archive')
            if (version == 0 or owner is None
                    or not {'phase_tasks', 'phase_events', 'phase_identity', 'phase_invocations'} <= tables):
                schema = '''
                CREATE TABLE IF NOT EXISTS phase_tasks (
                    id TEXT PRIMARY KEY, admission TEXT NOT NULL, workflow TEXT NOT NULL, version INTEGER NOT NULL,
                    phase TEXT NOT NULL, state TEXT NOT NULL, status TEXT NOT NULL,
                    revision INTEGER NOT NULL, attempts INTEGER NOT NULL, replay_safe INTEGER NOT NULL,
                    until REAL, result TEXT);
                CREATE TABLE IF NOT EXISTS phase_events (
                    task TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, at REAL NOT NULL,
                    actor TEXT, reason TEXT, PRIMARY KEY (task, revision));
                CREATE TABLE IF NOT EXISTS phase_identity (
                    singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS phase_invocations (
                    task TEXT NOT NULL, revision INTEGER NOT NULL, invocation TEXT,
                    PRIMARY KEY(task,revision));
                '''
                with self._db:
                    self._db.execute('BEGIN IMMEDIATE')
                    for statement in schema.split(';'):
                        if statement.strip():
                            self._db.execute(statement)
                    self._db.execute('INSERT OR IGNORE INTO phase_identity VALUES (1,?)', (uuid.uuid4().hex,))
                    self._db.execute('PRAGMA user_version = 1')
            owner = self._db.execute('SELECT id FROM phase_identity WHERE singleton=1').fetchone()
            self.journal_id = owner[0] if owner is not None else None
            if (not isinstance(self.journal_id, str) or len(self.journal_id) != 32
                    or any(c not in '0123456789abcdef' for c in self.journal_id)):
                raise ValueError('invalid task journal identity')
            self.graph = TaskGraph(self._db, self.journal_id, self.get, self.tasks, self._save)
        except BaseException:
            self._db.close()
            raise

    def _now(self):
        now = self.clock()
        if not math.isfinite(now):
            raise ValueError('clock must return a finite time')
        return now

    def _definition(self, task):
        definition = self.workflows.get(task['workflow'])
        if definition is None or definition.version != task['version'] or task['phase'] not in definition.phases:
            raise ValueError('install the matching workflow version and phase before advancing')
        return definition

    def _replay_safe(self, task):
        definition = self.workflows.get(task['workflow'])
        return (task['replay_safe'] and definition is not None and definition.version == task['version']
                and task['phase'] in definition.replay_safe)

    def _event(self, task, action, actor=None, reason=None):
        self._db.execute('INSERT INTO phase_events VALUES (?, ?, ?, ?, ?, ?)',
                         (task['id'], task['revision'], action, self._now(), actor, reason))

    def get(self, task_id):
        """Return an independent JSON task snapshot, or raise KeyError for an unknown id."""
        row = self._db.execute('SELECT * FROM phase_tasks WHERE id = ?', (task_id,)).fetchone()
        if row is None:
            raise KeyError(task_id)
        task = dict(row)
        del task['admission']
        for key in ('state', 'result'):
            task[key] = _read(task[key]) if task[key] is not None else None
        if (task['status'] not in ('ready', 'running', 'sleeping', 'completed', 'uncertain', 'cancelled',
                                   'waiting', 'completing', 'failed')
                or task['replay_safe'] not in (0, 1)
                or any(type(task[key]) is not int or task[key] < 0 for key in ('revision', 'attempts'))
                or type(task['version']) is not int or task['version'] < 1
                or not isinstance(task['phase'], str) or not task['phase']
                or (task['until'] is not None and not math.isfinite(task['until']))
                or (task['status'] == 'sleeping') != (task['until'] is not None)):
            raise ValueError('invalid stored task checkpoint')
        task['replay_safe'] = bool(task['replay_safe'])
        return self.graph.project(task)

    def submit(self, task_id: str, workflow: str, phase: str, state, *, owner: str | None = None) -> dict:
        """Admit once by id and normalized JSON input; conflicting reuse raises ValueError without mutation.

        The installed definition supplies the immutable version and initial replay consent. This is input
        deduplication, not a backend idempotency key. A repeat returns current progress without executing it.
        owner binds new work to an existing live parent in this journal; a repeat cannot change that edge.
        """
        if not isinstance(task_id, str) or not task_id.strip():
            raise ValueError('task id must be nonempty text')
        definition = self.workflows[workflow]
        if phase not in definition.phases:
            raise ValueError('unknown initial phase')
        admission = _json([workflow, definition.version, phase, state,
                           *([{'owner': owner}] if owner is not None else [])])
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            row = self._db.execute('SELECT admission FROM phase_tasks WHERE id = ?', (task_id,)).fetchone()
            if row is not None:
                if row[0] != admission:
                    raise ValueError('task id already admitted different input or version')
            else:
                self._db.execute('INSERT INTO phase_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                                 (task_id, admission, workflow, definition.version, phase, _json(state),
                                  'ready', 0, 0, int(phase in definition.replay_safe), None, None))
                if owner is not None:
                    self.graph.admit(task_id, owner)
                self._event(self.get(task_id), 'admitted')
        return self.get(task_id)

    def ready(self) -> list[str]:
        """Candidate ids in admission order; missing or mismatched definitions still block advance."""
        return [row[0] for row in self._db.execute("SELECT id FROM phase_tasks WHERE status = 'ready' "
                "OR (status = 'sleeping' AND until <= ?) ORDER BY rowid", (self._now(),))]

    def tasks(self) -> list[dict]:
        """Read all task snapshots in admission order; never advance, migrate or recover them."""
        return [self.get(row[0]) for row in self._db.execute('SELECT id FROM phase_tasks ORDER BY rowid')]

    def next_wake(self) -> float | None:
        """Earliest stored sleep deadline, including due sleeps; None when no task sleeps."""
        return self._db.execute("SELECT MIN(until) FROM phase_tasks WHERE status = 'sleeping'").fetchone()[0]

    def _save(self, before, after, action, actor=None, reason=None):
        after['revision'] = before['revision'] + 1
        changed = self._db.execute('''UPDATE phase_tasks SET phase = ?, state = ?, status = ?, revision = ?,
            attempts = ?, replay_safe = ?, until = ?, result = ? WHERE id = ? AND revision = ? AND status = ?''',
            (after['phase'], _json(after['state']), after['status'], after['revision'], after['attempts'],
             int(after['replay_safe']), after['until'], _json(after['result']), before['id'], before['revision'],
             before['status'])).rowcount
        if not changed:
            raise ValueError('stale task revision')
        self._event(after, action, actor, reason)

    def _transition(self, task, outcome):
        after = dict(task)
        if isinstance(outcome, (Complete, Failed)):
            if isinstance(outcome, Failed):
                self.graph.enable()
            status = 'failed' if isinstance(outcome, Failed) else 'completed'
            after.update(status=status, result=outcome.result, until=None)
            after = self.graph.terminal(task, after, status)
        elif isinstance(outcome, (Continue, Wait)):
            definition = self._definition(task)
            if outcome.phase not in definition.phases:
                raise ValueError('unknown next phase')
            until = outcome.until if isinstance(outcome, Continue) else None
            if until is not None and not math.isfinite(until):
                raise ValueError('sleep deadline must be finite')
            if (isinstance(outcome, Continue) and outcome.phase == task['phase']
                    and _json(outcome.state) == _json(task['state'])):
                raise ValueError('a continuation must change the phase or state')
            after.update(phase=outcome.phase, state=outcome.state, attempts=0,
                         replay_safe=outcome.phase in definition.replay_safe, until=until,
                         status='ready' if until is None else 'sleeping')
            if isinstance(outcome, Wait):
                after = self.graph.park(task, after, outcome.on, outcome.policy)
        else:
            raise ValueError('phase must return Continue, Wait, Complete or Failed')
        return after

    def invocation(self, task_id, revision) -> str | None:
        """Read a running claim's host identity; None also describes legacy or unlabeled invocations.

        The claim is committed atomically with its started event, before the callback. This is identity
        evidence, not authentication or proof that the invocation stopped. No task is run or recovered.
        """
        row = self._db.execute('SELECT invocation FROM phase_invocations WHERE task=? AND revision=?',
                               (task_id, revision)).fetchone()
        value = row[0] if row is not None else None
        if value is not None and (not isinstance(value, str) or not value):
            raise ValueError('invalid stored phase invocation identity')
        return value

    def invocation_end(self, task_id, claim) -> dict | None:
        """Read checked return/raise/join evidence for this claim; absence never acknowledges an owner."""
        self.get(task_id)
        return self.graph.end_receipt(task_id, claim)

    def advance(self, task_id, *, expected_revision=None, invocation_id: str | None = None) -> dict:
        """Run at most one eligible phase and return its committed snapshot; other states return unchanged.

        The callback runs outside the transaction. Exceptions, Ctrl+C and result-save failure retain the
        running attempt. A stale completion raises ValueError and cannot overwrite recovery or cancellation.
        Handlers must not close this store or mutate its installed definitions while an invocation is active.
        expected_revision, when supplied, pins dispatch to that exact checkpoint; a mismatch raises before work.
        invocation_id labels that running claim in the same transaction, for a scheduler's ownership receipt.
        """
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if expected_revision is not None and task['revision'] != expected_revision:
                raise ValueError('task dispatch requires the reserved revision')
            if task['status'] != 'ready' and not (task['status'] == 'sleeping' and task['until'] <= self._now()):
                return task
            definition = self._definition(task)
            if task['attempts'] and not self._replay_safe(task):
                after = dict(task, status='uncertain', until=None)
                self._save(task, after, 'replay_revoked')
                return self.get(task_id)
            if task['attempts'] >= self.max_attempts:
                after = dict(task, status='uncertain', until=None)
                self._save(task, after, 'attempt_limit')
                return self.get(task_id)
            running = dict(task, status='running', attempts=task['attempts'] + 1, until=None)
            self._save(task, running, 'started')
            self._db.execute('INSERT INTO phase_invocations VALUES (?,?,?)',
                             (task_id, running['revision'], invocation_id))
        try:
            outcome = definition.phases[running['phase']](_read(_json(running)))
            with self._db:
                self._db.execute('BEGIN IMMEDIATE')
                after = self._transition(running, outcome)
                self._save(running, after, after['status'])
        except BaseException as error:
            try:
                self._ended(running, 'raised')
            except BaseException as ending:
                raise error from ending
            raise
        self._ended(running, 'returned')
        return self.get(task_id)

    def _ended(self, running, kind):
        if self.graph.enabled:
            with self._db:
                self._db.execute('BEGIN IMMEDIATE')
                self.graph.ended(running['id'], running['revision'], kind=kind)

    def owned_children(self, task_id) -> list[str]:
        """Read the actual immutable child edges; no task, cancellation or recovery runs."""
        self.get(task_id)
        return self.graph.children(task_id)

    @property
    def task_graph_enabled(self) -> bool:
        """Whether this journal uses version-two task ownership and dependency records."""
        return self.graph.enabled

    def unfinished(self, task_id) -> list[int]:
        """The started claims that no end receipt and no later checkpoint or recovery shows to have ended."""
        self.get(task_id)
        return self.graph.unfinished(task_id)

    def settled(self, task_id) -> bool:
        """Whether a terminal outcome is known and any cancelled invocation/owned work has joined."""
        return self.graph.settled(task_id)

    def wait_record(self, task_id, revision=None) -> dict | None:
        """Read the checked dependency specification and immutable outcome selection, if present."""
        self.get(task_id)
        return self.graph.wait(task_id, revision)

    def dependency_advice(self) -> dict:
        """Passive ready-wait/finalization advice and dependency blockers; write and dispatch nothing."""
        return self.graph.advice()

    def reconcile_dependencies(self) -> list[str]:
        """Explicitly publish dependency selections and drained owner results; run no handler or recovery."""
        if not self.graph.enabled:
            return []
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            return self.graph.reconcile()

    def joined(self, task_id, revision, *, claim, invocation_id, actor: str, reason: str) -> dict:
        """After stopping/joining the old owner, acknowledge this exact claim; grant no model/tool retry."""
        self._actor(actor, reason)
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if task['revision'] != revision or self.invocation(task_id, claim) != invocation_id:
                raise ValueError('join requires the exact current task and invocation claim')
            self.graph.enable()
            return self.graph.ended(task_id, claim, kind='joined', actor=actor, reason=reason)

    def recover(self, task_id, revision, *, actor: str, reason: str, allow_replay=True) -> dict:
        """After stopping the old owner, fence a running attempt and either retry or retain uncertainty.

        Both original and currently installed replay consent are required, as is an attempt below the limit.
        A mismatched/missing definition retains uncertainty. An old invocation cannot commit afterwards.
        """
        self._actor(actor, reason)
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if task['status'] != 'running' or task['revision'] != revision:
                raise ValueError('recovery requires the current running revision')
            safe = allow_replay and self._replay_safe(task) and task['attempts'] < self.max_attempts
            if self.graph.enabled:
                self.graph.ended(task_id, task['revision'], kind='joined', actor=actor, reason=reason)
            after = dict(task, status='ready' if safe else 'uncertain')
            self._save(task, after, 'recovered' if safe else 'uncertain', actor, reason)
        return self.get(task_id)

    def resolve(self, task_id, revision, outcome, *, actor: str, reason: str) -> dict:
        """Record a host's reconciled outcome for an uncertain revision; never invoke the phase."""
        self._actor(actor, reason)
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if task['status'] != 'uncertain' or task['revision'] != revision:
                raise ValueError('resolution requires the current uncertain revision')
            self._save(task, self._transition(task, outcome), 'resolved', actor, reason)
        return self.get(task_id)

    def retry(self, task_id, revision, *, actor: str, reason: str) -> dict:
        """Requeue an uncertain replay-safe phase without resetting its started-attempt count.

        The stopped owner and underlying effects must already be reconciled. Original/current phase consent
        and the current attempt limit still apply. This grant invokes no handler or external retry itself.
        """
        self._actor(actor, reason)
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if (task['status'] != 'uncertain' or task['revision'] != revision
                    or not self._replay_safe(task) or task['attempts'] >= self.max_attempts):
                raise ValueError('retry requires a current uncertain replay-safe phase below its attempt limit')
            self._save(task, dict(task, status='ready'), 'host_retry', actor, reason)
        return self.get(task_id)

    @contextmanager
    def guard_running(self, task_id, revision, *, invocation_id):
        """Hold the task's write fence during a short external publication; write no task checkpoint.

        The exact running revision/token must still own it. Cancellation cannot commit until the guard
        exits. The callback must not advance/cancel this task or dispatch model/tools while holding it.
        Its external commit and the task's later checkpoint remain separate transactions.
        """
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if (task['status'] != 'running' or task['revision'] != revision
                    or self.invocation(task_id, revision) != invocation_id):
                raise ValueError('the publication no longer owns its running task invocation')
            yield task

    def cancel(self, task_id, revision, *, actor: str, reason: str, before_commit=None) -> dict:
        """Fence further progress; the host must separately stop and reconcile any active external work."""
        self._actor(actor, reason)
        with self._db:
            self._db.execute('BEGIN IMMEDIATE')
            task = self.get(task_id)
            if task['revision'] != revision or task['status'] in ('completed', 'failed', 'cancelled'):
                raise ValueError('cancellation requires a current nonterminal revision')
            if before_commit is not None:
                before_commit(_read(_json(task)))
            if self.graph.enabled:
                self.graph.cancel(task, actor, reason)
            else:
                self._save(task, dict(task, status='cancelled', until=None), 'cancel_requested', actor, reason)
        return self.get(task_id)

    @staticmethod
    def _actor(actor, reason):
        if not isinstance(actor, str) or not actor.strip() or not isinstance(reason, str) or not reason.strip():
            raise ValueError('host actor and reason must be nonempty text')

    def events(self, task_id) -> list[dict]:
        """Read committed transition evidence in revision order; actor names are trusted host assertions."""
        return [dict(row) for row in self._db.execute('SELECT revision, action, at, actor, reason FROM phase_events '
                'WHERE task = ? ORDER BY revision', (task_id,))]

    def close(self):
        """Close storage without executing, cancelling or recovering any task."""
        self._db.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
