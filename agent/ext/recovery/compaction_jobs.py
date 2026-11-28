"""Frozen background summary jobs, model evidence and source-bound coordinator publication.

Workers own summary children, never the source Session. Publication uses a task cancellation fence and
the source's atomic marker/receipt transaction; a later task checkpoint is independently recoverable.
Opening and inspection do not dispatch, recover or authorize another paid model attempt. Stop and join
an old owner before explicit recovery. Clients, current policy and credentials are supplied again.
"""

from copy import deepcopy
from dataclasses import asdict, replace
from hashlib import sha256
from pathlib import Path
from threading import Event
from uuid import uuid4
import json
import sqlite3

from agent.context.configuration import latest
from agent.context.compaction import (CompactionPlan, capped_plan, estimate_tokens, marker_from_summary,
                                      plan_compaction, summary_output_limit)
from agent.context.session import RATIO_LIMITS, validate_history
from agent.errors import APIError, ConfigError
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal, ModelRecoveryRequired
from agent.ext.recovery.responses import ResponseJournal
from agent.ext.scheduling.scheduler import PhaseScheduler
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow
from agent.loop import Hook
from agent.model.client import chat_body
from agent.model.extract import extract_response
from agent.runtime import Agent


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)


def _digest(value):
    return sha256(_json(value).encode()).hexdigest()


def _read(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate summary response key')
            result[key] = value
        return result
    def invalid(value):
        raise ValueError('non-finite summary response value')
    return json.loads(text, object_pairs_hook=unique, parse_constant=invalid)


def _configured_summary(spec, stage, marker):
    if marker is None:
        return None
    # Old jobs remain byte-for-byte compatible; new jobs carry configuration provenance.
    if 'context' not in spec['options']:
        return marker
    return {**marker, 'context': spec['options']['context'], 'summary_model': spec['bodies'][stage]['model']}


class _FrozenRequest(Hook):
    def __init__(self, jobs, spec, stage, prompt):
        self.jobs, self.spec, self.stage, self.prompt = jobs, spec, stage, prompt

    def before_request(self, request):
        if request.messages != [{'role': 'user', 'content': self.prompt}]:
            raise ConfigError('a summary child must own its exact frozen input')
        body = self.spec['bodies'][self.stage]
        self.jobs._guard('request', self.spec, body)
        params = {key: deepcopy(value) for key, value in body.items()
                  if key not in ('model', 'messages', 'stream')}
        return replace(request, system='', system_message=None, messages=deepcopy(body['messages']),
                       model=body['model'], params=params)


def _valid_ratio(ratio) -> bool:
    return type(ratio) in (int, float) and RATIO_LIMITS[0] <= ratio <= RATIO_LIMITS[1]


def _valid_output_limit(limit) -> bool:
    return type(limit) is int and limit > 0


class CompactionJobs:
    """Local durable summary service with explicit coordinator-thread apply and bounded physical attempts.

    prepare freezes complete source history and prepared requests. prefix_body, when supplied, is an already
    prepared summary request, including its instruction and output cap; its caller owns prefix eligibility.
    model selects the transcript; an eligible prefix keeps its own body's model. client_factory(spec, stage)
    supplies that stage's current ModelClient with the public with_observer seam. guard
    receives an independent event and may return a refusal; modifying that event also refuses the action.
    Use dedicated metadata databases and one coordinating host. JSONSession has no durable publication.
    """

    def __init__(self, directory, client_factory, *, scope, target, policy_version, workers=2,
                 max_job_bytes=2_000_000, max_attempts=3, guard=None):
        if any(not isinstance(value, str) or not value.strip() for value in (scope, target, policy_version)):
            raise ValueError('summary jobs need a scope, target and policy version')
        if type(max_job_bytes) is not int or max_job_bytes < 1:
            raise ValueError('max_job_bytes must be positive')
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.client_factory, self.guard = client_factory, guard
        self.scope, self.target, self.policy_version = scope, target, policy_version
        self.max_job_bytes, self.max_attempts = max_job_bytes, max_attempts
        self.children = ChildJournal(self.directory / 'children.sqlite', [], parent=scope,
                                     max_turns=1, max_attempts=max_attempts)
        # The wrapper input escapes the frozen body. Bound its storage too, before any paid dispatch.
        body_limit = max_job_bytes * 8
        self.responses = ResponseJournal(self.directory / 'responses.sqlite', scope=scope,
                                         max_body_bytes=body_limit)
        self.models = ModelJournal(self.directory / 'models.sqlite', self.responses, scope=scope,
                                   max_attempts=max_attempts, max_body_bytes=body_limit,
                                   runtime_control=True, max_control_bytes=body_limit * 4)
        self.scheduler = PhaseScheduler(self.directory / 'scheduler.sqlite', self._tasks,
                                        scope=scope, workers=workers,
                                        eligible=lambda task: task['phase'] != 'publish')
        self.journal_id = self.scheduler.journal_id
        # This extension owns only this table, alongside the task journal in the same archive.
        with sqlite3.connect(self.directory / 'jobs.sqlite') as db:
            db.execute('''CREATE TABLE IF NOT EXISTS summary_children (
                job TEXT NOT NULL, stage TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
                PRIMARY KEY(job,stage))''')

    def _tasks(self, cancel=None, publish=None):
        def coordinator(task):
            raise ConfigError('publish a summary on its source Session coordinating thread')
        phases = {stage: lambda task, stage=stage: self._stage(task, stage, cancel or Event())
                  for stage in ('prefix', 'transcript')}
        phases['publish'] = publish or coordinator
        return DurableTasks(self.directory / 'jobs.sqlite', [Workflow(
            'compaction', 1, phases, replay_safe=frozenset(phases))], max_attempts=self.max_attempts)

    def _guard(self, operation, spec, body=None):
        if (spec['scope'], spec['target'], spec['policy_version']) != (
                self.scope, self.target, self.policy_version):
            raise ConfigError('reinstall the frozen summary scope, target and policy before continuation')
        if self.guard is not None:
            event = deepcopy({'operation': operation, 'job': spec['job'], 'spec': spec, 'body': body})
            before = _json(event)
            reason = self.guard(event)
            if _json(event) != before:
                raise ConfigError('the summary guard cannot rewrite a frozen request or source')
            if reason is not None:
                raise ConfigError(str(reason))

    def _source(self, source):
        if not all(callable(getattr(source, name, None)) for name in (
                'compaction_identity', 'compaction_receipt', 'publish_compaction')):
            raise ConfigError('durable summary publication needs a persistent compaction target')
        identity = source.compaction_identity()
        metadata = {str(self.directory / name) for name in (
            'jobs.sqlite', 'scheduler.sqlite', 'children.sqlite', 'models.sqlite', 'responses.sqlite')}
        if identity['path'] in metadata:
            raise ConfigError('the source Session needs a database separate from summary metadata')
        return identity

    def _check(self, task):
        state = task['state']
        spec = state.get('spec') if isinstance(state, dict) else None
        required = {'version', 'job', 'scope', 'target', 'policy_version', 'source', 'snapshot', 'plan',
                    'model', 'window', 'options', 'bodies', 'journals', 'attempt_limit', 'digest'}
        if (not isinstance(spec, dict) or set(spec) != required or type(spec['version']) is not int
                or spec['version'] not in (1, 2) or spec['job'] != task['id']
                or not isinstance(spec['model'], str) or not spec['model'].strip()
                or type(spec['attempt_limit']) is not int or spec['attempt_limit'] < 1
                or spec['digest'] != _digest({key: value for key, value in spec.items() if key != 'digest'})
                or not isinstance(state.get('reports'), list)
                or task['workflow'] != 'compaction' or task['version'] != 1
                or task['phase'] not in ('prefix', 'transcript', 'publish')
                or not isinstance(spec['bodies'], dict) or 'transcript' not in spec['bodies']
                or not set(spec['bodies']) <= {'prefix', 'transcript'}):
            raise ValueError('invalid frozen summary job')
        if spec['journals'] != self._journals():
            raise ConfigError('the summary job belongs to different child, model or response journals')
        if len(_json(spec).encode()) > self.max_job_bytes:
            raise ValueError('frozen summary job exceeds the current storage bound')
        validate_history(spec['snapshot'])
        ratio = spec['options'].get('ratio', 1.0)
        if not _valid_ratio(ratio):
            raise ValueError('invalid frozen summary job')
        summary_window = spec['options'].get('summary_window')
        if summary_window is not None and (type(summary_window) is not int or summary_window < 1):
            raise ValueError('invalid frozen summary job')
        allowed = spec['options'].get('output_limit')
        if allowed is not None and not _valid_output_limit(allowed):
            raise ValueError('invalid frozen summary job')
        plan = capped_plan(plan_compaction(spec['snapshot'], spec['window'],
                                           max_tokens=summary_output_limit(spec['options']['params']),
                                           reserve_tokens=spec['options']['reserve_tokens'], ratio=ratio,
                                           summary_window=summary_window), allowed)
        if plan is None or asdict(plan) != spec['plan']:
            raise ValueError('frozen summary plan does not match its complete source history')
        for stage, body in spec['bodies'].items():
            expected = spec['model'] if spec['version'] == 1 or stage == 'transcript' else None
            self._body(body, expected)
        if state.get('artifact') is not None:
            artifact = state['artifact']
            stage = artifact.get('stage')
            child = self._find_child(spec, stage)
            steps = [] if child is None else self.models.steps(self.children, child['id'])
            if len(steps) != 1:
                raise ValueError('summary artifact has no unique owned model step')
            response = self.models.known_response(steps[0]['id'])
            if (response is None or response['id'] != artifact.get('response_id')
                    or response['request'] != spec['bodies'].get(stage)
                    or _digest(response['payload']) != artifact.get('raw_digest')):
                raise ValueError('summary artifact does not match its known frozen response')
            _read(response['payload'])
            reply = extract_response(response['payload'])
            marker, _ = marker_from_summary(spec['snapshot'], CompactionPlan(**spec['plan']),
                                            response['payload'], spec['window'])
            marker = _configured_summary(spec, stage, marker)
            if reply['tool_calls'] or marker is None or marker != artifact.get('marker'):
                raise ValueError('summary artifact is not a usable owned summary')
        if task['phase'] == 'publish' and state.get('artifact') is None:
            raise ValueError('a publication phase needs its known summary artifact')
        return task

    def _journals(self):
        return {'children': self.children.journal_id, 'models': self.models.journal_id,
                'responses': self.responses.journal_id}

    @staticmethod
    def _body(body, model=None):
        if (not isinstance(body, dict) or not isinstance(body.get('model'), str) or not body['model'].strip()
                or model is not None and body['model'] != model or body.get('stream') is not False
                or not isinstance(body.get('messages'), list) or not body['messages']):
            raise ValueError('a frozen summary request needs its model, messages and stream=False')
        summary_output_limit(body)
        _json(body)

    def get(self, job):
        """Read a checked task and its owned artifact; perform no client, source or recovery action."""
        with self._tasks() as tasks:
            return self._check(tasks.get(job))

    def jobs(self) -> list[dict]:
        """Discover checked jobs in admission order, including terminal work; never dispatch or recover.

        Each result is independent JSON data. The host selects its actual source identity before deciding
        what to continue; neither a matching prompt nor a completed result grants publication authority.
        No current client or guard is invoked by this read. Corrupt ownership evidence still fails closed.
        """
        with self._tasks() as tasks:
            return [self._check(task) for task in tasks.tasks()]

    def prepare(self, job, source, *, model, window=None, prefix_body=None, reserve_tokens=0, ratio=1.0,
                summary_window=None, **params):
        """Freeze a job once, or return None when no summary fits; duplicate ids retain the original snapshot.

        A complete source history is required. Reusing an id with changed options or source raises ValueError.
        model names the transcript fallback; a supplied prefix body retains its own model and parameters.
        No summary model or client factory is invoked here, and no marker is appended.
        ratio is the caller's reported tokens per estimated token, which judges whether the request fits and
        is frozen with the job, since checking the plan again needs it.
        """
        return self._prepare(job, source, model=model, window=window, prefix_body=prefix_body,
                             reserve_tokens=reserve_tokens, ratio=ratio, params=params, summary_window=summary_window)

    def prepare_frozen(self, job, source, *, snapshot, plan: CompactionPlan, model, window,
                       prefix_body=None, reserve_tokens=0, owner=None, ratio=1.0, output_limit=None,
                       summary_window=None, **params):
        """Admit the caller's exact frozen snapshot/plan; later complete source entries remain outside it.

        The current source must extend that snapshot without a newer compaction, and the plan must match its
        frozen window/options. Reusing the id with a different freeze raises ValueError. No model is called.
        A prefix body stays as given: the caller judged its cap from reported tokens, which an estimate here lacks.
        output_limit is the most the summary model accepts, which capped the plan's output; it is frozen with
        the job, since checking the plan again needs it.
        """
        frozen = _read(_json({'snapshot': snapshot, 'plan': asdict(plan), 'owner': owner}))
        return self._prepare(job, source, model=model, window=window, prefix_body=prefix_body,
                             reserve_tokens=reserve_tokens, ratio=ratio, params=params, frozen=frozen,
                             output_limit=output_limit, summary_window=summary_window)

    def _prepare(self, job, source, *, model, window, prefix_body, reserve_tokens, ratio, params, frozen=None,
                 output_limit=None, summary_window=None):
        if not isinstance(job, str) or not job.strip() or len(job) > 256:
            raise ValueError('summary job id must be nonempty text of at most 256 characters')
        if not isinstance(model, str) or not model.strip():
            raise ValueError('summary model must be nonempty text')
        if window is not None and (type(window) is not int or window < 1):
            raise ValueError('summary window must be positive')
        if type(reserve_tokens) is not int or reserve_tokens < 0:
            raise ValueError('reserved tokens must be nonnegative')
        if not _valid_ratio(ratio):
            raise ValueError(f'summary ratio must be a number from {RATIO_LIMITS[0]} to {RATIO_LIMITS[1]}')
        if output_limit is not None and not _valid_output_limit(output_limit):
            raise ValueError('summary output limit must be a positive integer')
        if summary_window is not None and (type(summary_window) is not int or summary_window < 1):
            raise ValueError('summary window must be positive')
        identity = self._source(source)
        options = _read(_json({'params': params, 'prefix_body': prefix_body, 'reserve_tokens': reserve_tokens,
                               **({'ratio': ratio} if ratio != 1.0 else {}),
                               **({'output_limit': output_limit} if output_limit is not None else {})}))
        if summary_window is not None:
            options['summary_window'] = summary_window
        if frozen is not None:
            options['freeze_digest'] = _digest(frozen)
            options['runtime_owner'] = deepcopy(frozen['owner'])
        summary_output_limit(params)
        if hasattr(source, 'get_log'):
            options['context'] = latest(source.get_log(), 'context')
        with self._tasks() as tasks:
            try:
                existing = self._check(tasks.get(job))
            except KeyError:
                existing = None
            if existing is not None:
                spec = existing['state']['spec']
                if (spec['source'], spec['model'], spec['window'], spec['options']) != (
                        identity, model, window, options):
                    raise ValueError('summary job id already owns different source or options')
                self._guard('prepare', spec)
                return existing
            current = source.get_items()
            validate_history(current)
            snapshot = current if frozen is None else frozen['snapshot']
            validate_history(snapshot)
            if frozen is not None and (current[:len(snapshot)] != snapshot or
                    any(item['role'] == 'compaction' for item in current[len(snapshot):])):
                raise ConfigError('the source changed or compacted after this summary snapshot was frozen')
            plan = capped_plan(plan_compaction(snapshot, window, max_tokens=summary_output_limit(params),
                                               reserve_tokens=reserve_tokens, ratio=ratio,
                                               summary_window=summary_window), output_limit)
            if frozen is not None and (plan is None or asdict(plan) != frozen['plan']):
                raise ValueError('the frozen summary plan does not match its snapshot and options')
            if plan is None:
                return None
            limits = {'max_tokens': plan.max_tokens} if plan.max_tokens is not None else {}
            bodies = {'transcript': chat_body(plan.prompt, model, False, {**params, **limits})}
            if prefix_body is not None:
                self._body(prefix_body)
                output = summary_output_limit(prefix_body)
                if output is None:
                    raise ValueError('a prepared prefix summary needs its explicit output cap')
                if frozen is not None or window is None or round((estimate_tokens(prefix_body['messages'])
                        + estimate_tokens(prefix_body.get('tools', []))) * ratio) + output <= window:
                    bodies['prefix'] = deepcopy(prefix_body)
            spec = {'version': 2, 'job': job, 'scope': self.scope, 'target': self.target,
                    'policy_version': self.policy_version, 'source': identity, 'snapshot': snapshot,
                    'plan': asdict(plan), 'model': model, 'window': window, 'options': options, 'bodies': bodies,
                    'journals': self._journals(), 'attempt_limit': self.max_attempts}
            spec['digest'] = _digest(spec)
            if len(_json(spec).encode()) > self.max_job_bytes:
                raise ValueError('frozen summary job exceeds max_job_bytes')
            self._guard('prepare', spec)
            phase = 'prefix' if 'prefix' in bodies else 'transcript'
            return tasks.submit(job, 'compaction', phase,
                                {'spec': spec, 'reports': [], 'artifact': None})

    def _find_child(self, spec, stage):
        request = _json([spec['job'], stage])
        with sqlite3.connect(self.directory / 'jobs.sqlite') as db:
            row = db.execute('SELECT body,digest FROM summary_children WHERE job=? AND stage=?',
                             (spec['job'], stage)).fetchone()
        if row is not None:
            binding = _read(row[0])
            if (_digest(binding) != row[1] or binding.get('spec_digest') != spec['digest']
                    or binding.get('request') != request):
                raise ValueError('invalid summary child binding')
            try:
                child = self.children.get(binding['child'])
            except (KeyError, ValueError) as error:
                raise ConfigError('the committed summary child is missing; reconcile component archives') from error
            inputs = self.children.inputs(child['id'])
            if (child['request'] != request or len(inputs) != 1 or inputs[0]['id'] != binding['input']
                    or inputs[0]['prompt'] != child['task'] or child['task'] != _json(
                        {'job': spec['job'], 'stage': stage, 'body': spec['bodies'][stage]})):
                raise ConfigError('the committed summary child input changed; reconcile component archives')
            return child
        child = next((child for child in self.children.children() if child['request'] == request), None)
        if child is not None and self.models.steps(self.children, child['id']):
            raise ConfigError('summary model evidence has no committed job/child binding')
        return child

    def _bind_child(self, spec, stage, child):
        existing = self._find_child(spec, stage)
        if existing is None or existing['id'] != child['id']:
            raise ValueError('the summary child was not admitted for its frozen stage')
        binding = {'spec_digest': spec['digest'], 'request': child['request'], 'child': child['id'],
                   'input': child['input']['id']}
        with sqlite3.connect(self.directory / 'jobs.sqlite') as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT body,digest FROM summary_children WHERE job=? AND stage=?',
                             (spec['job'], stage)).fetchone()
            if row is None:
                db.execute('INSERT INTO summary_children VALUES (?,?,?,?)',
                           (spec['job'], stage, _json(binding), _digest(binding)))
            elif row != (_json(binding), _digest(binding)):
                raise ValueError('the summary phase already owns another child input')

    def _child(self, spec, stage):
        body = spec['bodies'][stage]
        prompt = _json({'job': spec['job'], 'stage': stage, 'body': body})
        self._guard('client', spec, body)
        client = self.client_factory(deepcopy(spec), stage)
        agent = Agent(client=client, model=body['model'], system_prompt='', tools=[], compact_at=None,
                      hooks=[_FrozenRequest(self, spec, stage, prompt)])
        children = ChildJournal(self.children.path, [ChildDefinition(
            'summary', 'One frozen summary request without executable tools', agent, replay_safe=True)],
            parent=self.scope, max_turns=1, max_attempts=min(self.max_attempts, spec['attempt_limit']))
        return children, prompt

    def _models(self, spec):
        return ModelJournal(self.models.path, self.responses, scope=self.scope,
                            max_attempts=min(self.max_attempts, spec['attempt_limit']),
                            max_body_bytes=self.max_job_bytes * 8, runtime_control=True,
                            max_control_bytes=self.max_job_bytes * 32)

    def _stage(self, task, stage, cancel):
        self._check(task)
        state, spec = deepcopy(task['state']), task['state']['spec']
        if task['attempts'] > min(self.max_attempts, spec['attempt_limit']):
            raise ModelRecoveryRequired('the frozen summary phase attempt limit is exhausted')
        self._guard('stage', spec, spec['bodies'][stage])
        self._find_child(spec, stage)
        children, prompt = self._child(spec, stage)
        models = self._models(spec)
        child = children.admit(_json([spec['job'], stage]), 'summary', prompt)
        self._bind_child(spec, stage, child)
        if child['status'] == 'queued':
            models.activate_child(children, child['id'], target=self.target,
                                  policy_version=self.policy_version, cancel=cancel)
            child = children.get(child['id'])
        if child['status'] in ('active', 'uncertain'):
            raise ModelRecoveryRequired('stop and reconcile the previous summary child before continuation')
        steps = models.steps(children, child['id'])
        response = models.known_response(steps[0]['id']) if len(steps) == 1 else None
        if response is None:
            raise ModelRecoveryRequired('the summary stage has no known physical output; reconcile its model step')
        if response['request'] != spec['bodies'][stage]:
            raise ValueError('the summary response belongs to another frozen request')
        report = {'stage': stage, 'response_id': response['id'], 'reported_usage': None,
                  'reported_model': None, 'error': None}
        marker, usable = None, False
        try:
            body = spec['bodies'][stage]
            raw = self.responses.replay_client([response['id']]).chat(
                body['messages'], body['model'], **{key: value for key, value in body.items()
                                                   if key not in ('model', 'messages', 'stream')})
            data = _read(raw)
            if isinstance(data, dict):
                report.update(reported_usage=data.get('usage'), reported_model=data.get('model'))
            reply = extract_response(raw)
            report.update(reported_usage=reply['usage'], reported_model=reply['model'])
            usable = (not reply['tool_calls'] and reply['finish_reason'] == 'stop'
                      and not reply['refusal'] and bool((reply['content'] or '').strip()))
            if usable:
                marker, _ = marker_from_summary(spec['snapshot'], CompactionPlan(**spec['plan']), raw, spec['window'])
        except (APIError, ValueError) as error:
            partial = getattr(error, 'partial', None)
            if partial is not None and partial.get('usage') is not None:
                report['reported_usage'] = partial['usage']
            report['error'] = {'type': type(error).__name__, 'message': str(error)}
        marker = _configured_summary(spec, stage, marker)
        state['reports'].append(report)
        if marker is not None:
            state['artifact'] = {'stage': stage, 'response_id': response['id'], 'marker': marker,
                                 'raw_digest': _digest(response['payload'])}
            return Continue('publish', state)
        if stage == 'prefix' and not usable:
            return Continue('transcript', state)
        return Complete({'status': 'unhelpful' if usable else 'failed', 'reports': state['reports']})

    def poll(self):
        """Reserve capacity for summary phases only; publication always needs an explicit apply."""
        return self.scheduler.poll()

    def wait(self, timeout=None):
        """Join current local phases only; no publication or recovery is performed."""
        return self.scheduler.wait(timeout)

    def apply(self, job, source):
        """Publish on the source's coordinating thread, preserving cancellation and immutable source receipts."""
        task = self.get(job)
        spec = task['state']['spec']
        if self._source(source) != spec['source']:
            raise ValueError('the summary belongs to another source Session')
        self._guard('publish', spec)
        if task['status'] == 'completed':
            if task['result']['status'] in ('published', 'stale', 'superseded'):
                if source.compaction_receipt(self.journal_id, job) != task['result']['publication']:
                    raise ValueError('the completed summary lost its publication receipt')
            return task
        if task['status'] == 'uncertain' and task['phase'] == 'publish':
            receipt = source.compaction_receipt(self.journal_id, job)
            if receipt is not None:
                expected = {'journal_id': self.journal_id, 'job_id': job,
                            'source_digest': _digest(spec['snapshot'])}
                if (receipt['receipt'] != expected or receipt['identity'] != spec['source']
                        or receipt['length'] != len(spec['snapshot'])
                        or receipt['base_marker'] != task['state']['artifact']['marker']):
                    raise ValueError('the source receipt does not match the frozen summary intent')
                result = {'status': receipt['status'], 'publication': receipt, 'reports': task['state']['reports']}
                with self._tasks() as tasks:
                    return tasks.resolve(job, task['revision'], Complete(result), actor='source receipt',
                                         reason='collect the committed source disposition without invoking a phase')
        if task['status'] != 'ready' or task['phase'] != 'publish':
            return task
        token = uuid4().hex
        def publish(running):
            with self._tasks() as fence:
                with fence.guard_running(job, running['revision'], invocation_id=token):
                    self._guard('publish', spec)
                    receipt = source.publish_compaction(
                        self.journal_id, job, spec['snapshot'], running['state']['artifact']['marker'],
                        source_identity=spec['source'])
            return Complete({'status': receipt['status'], 'publication': receipt,
                             'reports': running['state']['reports']})
        with self._tasks(publish=publish) as tasks:
            return tasks.advance(job, expected_revision=task['revision'], invocation_id=token)

    def cancel(self, job, revision, *, actor, reason, source=None):
        """Commit cancellation before signalling; a committed source disposition cannot be cancelled later.

        A publish phase requires its source even after a lost task checkpoint. The task write fence and
        source receipt check serialize cancellation against apply without equating their two commits.
        """
        def before_commit(task):
            self._check(task)
            spec = task['state']['spec']
            self._guard('cancel', spec)
            if task['phase'] == 'publish':
                if source is None or self._source(source) != spec['source']:
                    raise ValueError('cancelling publication requires its exact source Session')
                if source.compaction_receipt(self.journal_id, job) is not None:
                    raise ValueError('the source already committed this summary disposition')
        return self.scheduler.cancel(job, revision, actor=actor, reason=reason, before_commit=before_commit)

    def recover(self, job, revision, *, actor, reason):
        """After stopping/joining the old owner, reconcile model/child evidence before allowing task replay.

        This never grants a new paid model attempt. Held steps need their own explicit bounded host grant;
        an enclosing task retry alone cannot authorize them. Source publication remains an explicit apply.
        """
        task = self.get(job)
        if task['revision'] != revision or task['status'] not in ('running', 'uncertain'):
            raise ValueError('recover the exact stopped running or uncertain summary revision')
        spec, ready = task['state']['spec'], True
        self._guard('recover', spec)
        attempts = [item for item in self.scheduler.attempts() if item['task'] == job
                    and item['status'] != 'reconciled']
        if any(not item['done'] for item in self.scheduler.local() if item['id'] in {a['id'] for a in attempts}):
            raise ValueError('stop and join the summary worker before recovery')
        if task['phase'] != 'publish':
            child = self._find_child(spec, task['phase'])
            if child is not None:
                children, _ = self._child(spec, task['phase'])
                models = self._models(spec)
                if child['status'] in ('active', 'uncertain'):
                    models.recover_child(children, child['id'], child['input']['revision'],
                                         actor=actor, reason=reason)
                else:
                    for step in models.steps(children, child['id']):
                        if step['state'] in ('active', 'held') or (step['state'] == 'retry'
                                                                 and step['retry_kind'] == 'not_started'):
                            models.recover(step['id'], step['revision'], actor=actor, reason=reason)
                steps = models.steps(children, child['id'])
                ready = all(step['state'] in ('known', 'retry') for step in steps)
                known = bool(steps) and all(step['state'] == 'known' for step in steps)
                child = children.get(child['id'])
                if ready and not known and child['status'] in ('failed', 'paused', 'interrupted', 'uncertain'):
                    children.retry(child['id'], child['input']['revision'], actor=actor, reason=reason)
                ready = ready and (known or children.get(child['id'])['status'] in ('queued', 'completed'))
        ready = ready and task['attempts'] < min(self.max_attempts, spec['attempt_limit'])
        for attempt in attempts:
            self.scheduler.reconcile(attempt['id'], attempt['revision'], actor=actor, reason=reason,
                                     allow_replay=ready)
        with self._tasks() as tasks:
            current = tasks.get(job)
            if current['status'] == 'running':
                return tasks.recover(job, current['revision'], actor=actor, reason=reason, allow_replay=ready)
            if (current['status'] == 'uncertain' and ready and task['status'] == 'uncertain'
                    and current['attempts'] < min(self.max_attempts, spec['attempt_limit'])):
                return tasks.retry(job, current['revision'], actor=actor, reason=reason)
            return current

    def close(self):
        """Signal and join local workers; do not cancel durable jobs or publish on an unowned Session."""
        self.scheduler.close()

    def __enter__(self):
        return self

    def __exit__(self, *error):
        self.close()
