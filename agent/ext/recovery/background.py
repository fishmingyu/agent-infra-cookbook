"""A persistent summary driver over CompactionJobs, with passive discovery and explicit coordinator collection.

Admission binds the actual source, frozen plan and original control owner before any model dispatch. Current
clients and guards belong to the installed job service. A cold claim or unresolved model stays held until
the host stops/joins its old owner and reconciles that independent journal. Source receipts are verified
against the exact known artifact; text similarity never establishes a publication or model binding.
"""

from copy import deepcopy
from dataclasses import asdict
from hashlib import sha256
import json
import sqlite3

from agent.errors import AgentError, Cancelled, ConfigError
from agent.model.client import chat_body


def _digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False).encode()).hexdigest()


class SummaryRecoveryRequired(AgentError):
    """The summary or its capacity has a stopped/unknown owner; explicitly reconcile before continuation."""


class DurableSummaries:
    """Implement the context-layer SummaryDriver using an independently owned CompactionJobs service.

    The host owns jobs.close(). Discovery neither constructs clients nor runs guards. start admits only;
    collect explicitly polls workers and publishes on the actual source's coordinating thread. A cancelled
    wait leaves the job available. Explicit job cancellation is a separate host action. One coordinator
    owns a source; ambiguous pending jobs require reconciliation rather than a guessed selection.
    """

    def __init__(self, jobs):
        self.jobs = jobs
        self.collections = jobs.directory / 'collections.sqlite'

    def _collections(self):
        if not self.collections.exists():
            return {}
        with sqlite3.connect(self.collections) as db:
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not tables:
                return {}
            if not {'summary_collection_owner', 'summary_collections'} <= tables:
                raise ValueError('incomplete background collection storage')
            owner = db.execute('SELECT version,journal FROM summary_collection_owner').fetchall()
            if owner != [(1, self.jobs.journal_id)]:
                raise ValueError('background collection storage belongs to another job journal')
            return {row[0]: tuple(row[1:]) for row in db.execute(
                'SELECT job,handle,outcome FROM summary_collections')}

    def _collection(self, task):
        return _digest(self._handle(task)), _digest({'status': task['status'], 'result': task['result']})

    def _collected(self, task, collections):
        if task['id'] not in collections:
            return False
        if collections[task['id']] != self._collection(task):
            raise ValueError('the collected background outcome or its frozen handle changed')
        return True

    def _acknowledge(self, task):
        self._collections()
        with sqlite3.connect(self.collections) as db:
            db.execute('PRAGMA synchronous=FULL')
            with db:
                db.execute('BEGIN IMMEDIATE')
                db.execute('CREATE TABLE IF NOT EXISTS summary_collection_owner (version INTEGER, journal TEXT)')
                if not db.execute('SELECT 1 FROM summary_collection_owner').fetchone():
                    db.execute('INSERT INTO summary_collection_owner VALUES (1,?)', (self.jobs.journal_id,))
                db.execute('CREATE TABLE IF NOT EXISTS summary_collections '
                           '(job TEXT PRIMARY KEY, handle TEXT NOT NULL, outcome TEXT NOT NULL)')
                db.execute('INSERT OR IGNORE INTO summary_collections VALUES (?,?,?)',
                           (task['id'], *self._collection(task)))
        self._collected(task, self._collections())

    def configuration(self):
        """Describe immutable routing/storage ownership; include no callable, credential or current run context."""
        jobs = self.jobs
        return {'kind': 'durable_summary_jobs', 'version': 1, 'path': str(jobs.directory),
                'journal': jobs.journal_id, 'scope': jobs.scope, 'target': jobs.target,
                'policy_version': jobs.policy_version, 'children': jobs.children.journal_id,
                'models': jobs.models.journal_id, 'responses': jobs.responses.journal_id}

    @staticmethod
    def _identity(source):
        identity = getattr(source, 'compaction_identity', None)
        if identity is None:
            raise ConfigError('durable automatic summaries require a persistent compaction source')
        return identity()

    def _handle(self, task):
        spec = task['state']['spec']
        return {'version': 1, 'journal': self.jobs.journal_id, 'job': task['id'], 'spec': spec['digest'],
                'source': deepcopy(spec['source']), 'source_digest': _digest(spec['snapshot']),
                'length': len(spec['snapshot']), 'owner': deepcopy(spec['options'].get('runtime_owner'))}

    def _task(self, handle):
        if (not isinstance(handle, dict) or handle.get('journal') != self.jobs.journal_id
                or not isinstance(handle.get('job'), str)):
            raise ConfigError('the background summary handle belongs to another job store')
        task = self.jobs.get(handle['job'])
        if handle != self._handle(task):
            raise ConfigError('the background summary handle changed its frozen ownership')
        owner = handle['owner']
        if (not isinstance(owner, dict) or owner.get('kind') != 'automatic_summary'
                or owner.get('driver') != _digest(self.configuration())):
            raise ConfigError('restore the background summary driver configuration before continuing')
        return task

    def pending(self, source):
        """Discover the actual source's unfinished automatic job, without dispatch, recovery or new authority."""
        identity = self._identity(source)
        candidates = []
        collections = self._collections()
        tasks = self.jobs.jobs()
        if not collections.keys() <= {task['id'] for task in tasks}:
            raise ValueError('a collected background job disappeared from the job journal')
        for task in tasks:
            spec = task['state']['spec']
            owner = spec['options'].get('runtime_owner')
            if (spec['source'] == identity and isinstance(owner, dict)
                    and owner.get('kind') == 'automatic_summary'
                    and not self._collected(task, collections)):
                candidates.append(task)
        if len(candidates) > 1:
            raise SummaryRecoveryRequired('multiple pending summaries own this source; reconcile their actual jobs')
        return self._handle(candidates[0]) if candidates else None

    def control_owner(self, handle):
        """Return the original foreground binding after checking the immutable job descriptor."""
        self._task(handle)
        return deepcopy(handle['owner']['control'])

    def start(self, source, *, snapshot, plan, model, window, prefix, reserve_tokens, owner=None, ratio=1.0,
              output_limit=None, summary_window=None):
        """Admit one exact runtime freeze, returning its durable descriptor; schedule no worker here."""
        identity = self._identity(source)
        pending = self.pending(source)
        if pending is not None:
            self._task(pending)
            return pending
        prefix_body = None if prefix is None else chat_body(
            prefix['messages'], prefix['model'], False,
            {key: value for key, value in prefix.items() if key not in ('messages', 'model', 'stream')})
        origin = {'kind': 'automatic_summary', 'driver': _digest(self.configuration()), 'control': owner}
        job = 'automatic-' + _digest({'source': identity, 'snapshot': snapshot, 'plan': asdict(plan),
                                     'model': model, 'window': window, 'prefix': prefix_body,
                                     'reserve_tokens': reserve_tokens, 'owner': origin,
                                     **({'ratio': ratio} if ratio != 1.0 else {}),
                                     **({'output_limit': output_limit} if output_limit is not None else {}),
                                     **({'summary_window': summary_window} if summary_window is not None else {})})
        task = self.jobs.prepare_frozen(job, source, snapshot=snapshot, plan=plan, model=model,
                                        window=window, prefix_body=prefix_body, reserve_tokens=reserve_tokens,
                                        owner=origin, ratio=ratio, output_limit=output_limit,
                                        summary_window=summary_window)
        return self._handle(task) if task is not None else None

    def receipt(self, source, handle):
        """Verify a source disposition against this exact known job artifact; perform no action or retry."""
        task = self._task(handle)
        if self._identity(source) != handle['source']:
            raise ConfigError('the background summary belongs to another source Session')
        receipt = source.compaction_receipt(handle['journal'], handle['job'])
        if receipt is None:
            return None
        artifact = task['state']['artifact']
        expected = {'journal_id': handle['journal'], 'job_id': handle['job'],
                    'source_digest': handle['source_digest']}
        if (artifact is None or receipt['receipt'] != expected or receipt['identity'] != handle['source']
                or receipt['length'] != handle['length'] or receipt['base_marker'] != artifact['marker']):
            raise ConfigError('the source disposition does not match its owned background summary artifact')
        return receipt

    def status(self, source, handle):
        """Read checked progress and blocking ownership; no scheduler, client, current guard or recovery runs.
        A blocked reason describes the task as it was read: a worker that moved it meanwhile, such as on to
        publication, gets it read again."""
        while True:
            progress, revision = self._progress(source, handle)
            if progress['blocked'] is None or self._task(handle)['revision'] == revision:
                return progress

    def _progress(self, source, handle):
        local = {item['id'] for item in self.jobs.scheduler.local() if not item['done']}
        task = self._task(handle)
        if self._identity(source) != handle['source']:
            raise ConfigError('the background summary belongs to another source Session')
        ready = task['status'] in ('completed', 'cancelled') or (
            task['phase'] == 'publish' and (task['status'] == 'ready' or
                                           task['status'] == 'uncertain' and self.receipt(source, handle) is not None))
        attempts = self.jobs.scheduler.attempts()
        live = any(item['task'] == task['id'] and item['id'] in local for item in attempts)
        blocked = None
        if not ready:
            if task['status'] == 'uncertain' or task['status'] == 'running' and not live:
                blocked = 'stopped_or_unknown_owner'
            elif task['status'] == 'sleeping':
                blocked = 'external_wakeup'
            elif (sum(item['status'] == 'active' for item in attempts) >= self.jobs.scheduler.workers
                  and not any(item['status'] == 'active' and item['id'] in local for item in attempts)):
                blocked = 'cold_capacity'
            else:
                blocked = next((item['reason'] for item in self.jobs.scheduler.wake()['blocked']
                                if item['task'] == task['id']), None)
        reports = (task['result'] or task['state']).get('reports', [])
        return ({'ready': ready, 'blocked': blocked, 'phase': task['phase'], 'status': task['status'],
                 'reports': deepcopy(reports)}, task['revision'])

    def schedule(self, source, handle):
        """Explicitly advance runnable worker phases, without publishing or reconciling a stopped owner."""
        progress = self.status(source, handle)
        if not progress['ready'] and not progress['blocked']:
            self.jobs.poll()

    def collect(self, source, handle, *, wait=False, cancel=None, before_publish=None):
        """Explicitly drive and publish; cancelling a wait retains the job and every physical usage fact."""
        while True:
            if cancel is not None and cancel.is_set():
                raise Cancelled('cancelled while waiting for durable background compaction')
            progress = self.status(source, handle)
            if progress['blocked']:
                raise SummaryRecoveryRequired(
                    'background summary needs explicit reconciliation: ' + progress['blocked'])
            if progress['ready']:
                if before_publish is not None:
                    before_publish(deepcopy(progress['reports']))
                if cancel is not None and cancel.is_set():
                    raise Cancelled('cancelled before durable background compaction publication')
                before = source.get_items()
                task = self.jobs.apply(handle['job'], source)
                if task['status'] not in ('completed', 'cancelled'):
                    raise SummaryRecoveryRequired('background publication did not reach a terminal outcome: '
                                                  + task['status'])
                receipt = self.receipt(source, handle)
                status = task['status'] if task['result'] is None else task['result']['status']
                self._acknowledge(task)
                return {'applied': status == 'published', 'stored': source.get_items() != before,
                        'unkept': status in ('failed', 'unhelpful', 'cancelled'),
                        'added': (receipt['marker'].get('added', 0) if receipt is not None
                                  and receipt['marker'] is not None else 0),
                        'reports': progress['reports'], 'receipt': receipt, 'status': status}
            self.jobs.poll()
            if not wait:
                return None
            self.jobs.wait(0.05)
