"""Real background summary workers, frozen fallback stages and independently recoverable publication."""

from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
import subprocess
import sys
from threading import Event, current_thread, main_thread

import pytest

from agent import JSONSession, SQLiteSession, ScriptedClient
from agent.context.compaction import plan_compaction
from agent.errors import APIConnectionError, ConfigError
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.tasks import Complete, DurableTasks, Workflow
from agent.messages import notice


HISTORY = [{'role': 'user', 'content': 'Inspect the old experiment'},
           {'role': 'assistant', 'content': 'Measured evidence. ' * 200},
           {'role': 'user', 'content': 'Now explain the result'}]


def reply(text='The old experiment measured the samples.', *, finish='stop', calls=None, refusal=None):
    message = {'role': 'assistant', 'content': text}
    if calls is not None:
        message['tool_calls'] = calls
    if refusal is not None:
        message['refusal'] = refusal
    return json.dumps({'model': 'summary-fixture', 'choices': [{'message': message, 'finish_reason': finish}],
                       'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}})


def open_jobs(path, responder=None, **options):
    if responder is None:
        responder = lambda **kwargs: reply()
    return CompactionJobs(path / 'jobs', lambda spec, stage: ScriptedClient(responder),
                          scope='experiment', target='fixture', policy_version='v1', **options)


def source(path):
    session = SQLiteSession(path / 'source.sqlite')
    if not session.get_items():
        session.add_items(deepcopy(HISTORY))
    return session


def run_stage(jobs, job='one'):
    admitted = jobs.poll()
    assert len(admitted) == 1 and admitted[0]['task'] == job
    observations = jobs.wait(10)
    assert all(item['done'] for item in observations)
    assert all(item['error'] is None for item in observations), observations
    return jobs.get(job)


def prefix(**extra):
    return {'model': 'fixture', 'stream': False, 'max_tokens': 200,
            'messages': [{'role': 'user', 'content': 'Summarize the frozen prefix.'}], **extra}


def test_background_worker_owns_no_source_and_keeps_later_whole_batches(tmp_path):
    started, release = Event(), Event()
    calls = []
    def answer(messages, **options):
        assert current_thread() is not main_thread()
        calls.append(deepcopy({'messages': messages, **options}))
        started.set()
        assert release.wait(10)
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        task = jobs.prepare('one', session, model='fixture', window=4000, temperature=0)
        assert task['phase'] == 'transcript'
        snapshot = deepcopy(task['state']['spec']['snapshot'])
        assert jobs.poll() and started.wait(10)
        session.add_items([notice('Fresh evidence arrived while the summary was running')])
        call = {'id': 'read', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}
        session.add_items([{'role': 'assistant', 'content': None, 'tool_calls': [call]},
                           {'role': 'tool', 'tool_call_id': 'read', 'content': 'A fresh result'}])
        release.set()
        assert jobs.wait(10)[0]['error'] is None
        ready = jobs.get('one')
        assert ready['phase'] == 'publish' and ready['state']['spec']['snapshot'] == snapshot
        assert jobs.poll() == []
        assert jobs.scheduler.wake()['blocked'] == [{'task': 'one', 'reason': 'host_policy'}]
        published = jobs.apply('one', session)
        marker = published['result']['publication']['marker']
        assert marker['added'] == 3 and marker['keep'] == 4
        assert session.get_items()[-1] == marker
        assert session.get_items()[:6] == [*snapshot, notice('Fresh evidence arrived while the summary was running'),
                                         {'role': 'assistant', 'content': None, 'tool_calls': [call]},
                                         {'role': 'tool', 'tool_call_id': 'read', 'content': 'A fresh result'}]
        assert jobs.apply('one', session) == published and len(calls) == 1
        assert published['result']['reports'][0]['reported_usage']['total_tokens'] == 7
        child = jobs.children.children()[0]
        assert jobs.children.outcomes(child['id'])[0]['usage'][0]['total_tokens'] == 7


def test_duplicate_id_uses_original_snapshot_but_rejects_changed_intent(tmp_path):
    with source(tmp_path) as session, open_jobs(tmp_path) as jobs:
        first = jobs.prepare('one', session, model='fixture', window=4000, temperature=0.2)
        session.add_items([notice('Later')])
        assert jobs.prepare('one', session, model='fixture', window=4000, temperature=0.2) == first
        with pytest.raises(ValueError, match='different source or options'):
            jobs.prepare('one', session, model='fixture', window=4000, temperature=0.3)
        with SQLiteSession(tmp_path / 'source.sqlite', 'other') as other:
            other.add_items(HISTORY)
            with pytest.raises(ValueError, match='different source or options'):
                jobs.prepare('one', other, model='fixture', window=4000, temperature=0.2)


def test_cold_discovery_keeps_owned_progress_and_does_not_dispatch_another_ready_job(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer, workers=1) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        jobs.prepare('two', session, model='fixture', window=4000)
        first = run_stage(jobs)
        listed = jobs.jobs()
        assert [task['id'] for task in listed] == ['one', 'two']
        assert listed[0] == first and listed[1]['phase'] == 'transcript' and listed[1]['status'] == 'ready'
        assert calls == ['model'] and session.get_items() == HISTORY
        listed[0]['state']['spec']['snapshot'][1]['content'] = 'caller changed its returned copy'
        assert jobs.get('one') == first
        jobs.apply('one', session)
        expected = jobs.jobs()
        assert expected[0]['status'] == 'completed' and expected[1]['status'] == 'ready'
    def forbidden_factory(spec, stage):
        pytest.fail('discovery must not configure a model client')
    def forbidden_guard(event):
        pytest.fail('discovery must not request new action authority')
    with CompactionJobs(tmp_path / 'jobs', forbidden_factory, scope='experiment', target='changed route',
                        policy_version='changed policy', workers=1, guard=forbidden_guard) as reopened:
        assert reopened.jobs() == expected
        assert calls == ['model']


def test_frozen_admission_preserves_entries_that_arrived_after_the_runtime_planned_its_prefix(tmp_path):
    sent = []
    def answer(**body):
        sent.append(deepcopy(body))
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        frozen = session.get_items()
        plan = plan_compaction(frozen, 4000)
        session.add_items([notice('Arrived after the runtime prepared its summary')])
        admitted = jobs.prepare_frozen('one', session, snapshot=frozen, plan=plan,
                                       model='fixture', window=4000)
        assert admitted['state']['spec']['snapshot'] == frozen
        frozen[1]['content'] = 'caller changed its copy'
        assert run_stage(jobs)['phase'] == 'publish'
        published = jobs.apply('one', session)['result']['publication']
        assert published['marker']['added'] == 1 and published['marker']['keep'] == 2
        assert sent[0]['messages'] == plan.prompt
        assert 'Arrived after' not in sent[0]['messages'][-1]['content']


@pytest.mark.parametrize('changed', ['history', 'marker', 'plan'])
def test_invalid_frozen_admission_does_not_configure_or_dispatch_a_model(tmp_path, changed):
    def forbidden(spec, stage):
        pytest.fail('an invalid frozen input must fail before client construction')
    with source(tmp_path) as session, CompactionJobs(tmp_path / 'jobs', forbidden, scope='lesson',
                                                    target='fixture', policy_version='v1') as jobs:
        frozen = session.get_items()
        plan = plan_compaction(frozen, 4000)
        if changed == 'history':
            session.clear()
            session.add_items([HISTORY[0], {'role': 'assistant', 'content': 'Changed evidence'}, HISTORY[2]])
        elif changed == 'marker':
            session.add_items([{'role': 'compaction', 'summary': 'A newer summary', 'keep': 1}])
        else:
            plan.prompt[-1]['content'] = 'A different plan'
        with pytest.raises((ValueError, ConfigError), match='(source changed|frozen summary plan)'):
            jobs.prepare_frozen('one', session, snapshot=frozen, plan=plan, model='fixture', window=4000)
        assert jobs.jobs() == [] and jobs.responses.attempts() == []


def test_prefix_routing_and_transcript_model_are_frozen_independently_across_reopen(tmp_path):
    calls = []
    def answer(messages, model, **params):
        calls.append({'messages': deepcopy(messages), 'model': model, **deepcopy(params)})
        return reply('No', refusal='Use the transcript') if model == 'routed-prefix' else reply()
    prepared = prefix(model='routed-prefix', vendor={'opaque': ['preserve', 17]})
    with source(tmp_path) as session:
        with open_jobs(tmp_path, answer) as jobs:
            frozen = jobs.prepare('one', session, model='fixture', window=4000, prefix_body=prepared)
            assert frozen['state']['spec']['version'] == 2
            expected = deepcopy(prepared)
            prepared['model'] = 'later-caller-change'
            prepared['vendor']['opaque'].append('later')
            assert run_stage(jobs)['phase'] == 'transcript'
            assert calls == [{key: value for key, value in expected.items() if key != 'stream'}]
        with open_jobs(tmp_path, answer) as reopened:
            assert reopened.get('one')['phase'] == 'transcript'
            assert run_stage(reopened)['phase'] == 'publish'
            assert [call['model'] for call in calls] == ['routed-prefix', 'fixture']
            assert reopened.apply('one', session)['result']['status'] == 'published'
            assert len(reopened.responses.attempts()) == 2


@pytest.mark.parametrize('prefix_model', ['fixture', 'routed-prefix'])
def test_version_one_single_model_admission_keeps_its_original_meaning(tmp_path, prefix_model):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer, workers=1) as jobs:
        prepared = prefix(model=prefix_model)
        template = jobs.prepare('template', session, model='fixture', window=4000, prefix_body=prepared)
        jobs.cancel('template', template['revision'], actor='host', reason='only used to construct a legacy fixture')
        state = deepcopy(template['state'])
        spec = state['spec']
        spec.update(version=1, job='legacy')
        spec['digest'] = sha256(json.dumps({key: value for key, value in spec.items() if key != 'digest'},
                                          sort_keys=True, ensure_ascii=True, allow_nan=False).encode()).hexdigest()
        # A public task admission writes the original version-one JSON shape without a migration or model call.
        phases = {name: lambda task: Complete(None) for name in ('prefix', 'transcript', 'publish')}
        with DurableTasks(tmp_path / 'jobs' / 'jobs.sqlite', [Workflow(
                'compaction', 1, phases, frozenset(phases))]) as legacy:
            legacy.submit('legacy', 'compaction', 'prefix', state)
        if prefix_model != 'fixture':
            with pytest.raises(ValueError, match='model'):
                jobs.get('legacy')
            assert calls == [] and jobs.responses.attempts() == []
            return
        assert jobs.get('legacy')['state']['spec']['version'] == 1
        assert run_stage(jobs, 'legacy')['phase'] == 'publish'
        completed = jobs.apply('legacy', session)
        assert completed['result']['status'] == 'published'
        assert jobs.prepare('legacy', session, model='fixture', window=4000, prefix_body=prepared) == completed
        assert jobs.get('legacy')['state']['spec']['version'] == 1


@pytest.mark.parametrize('kind', ['refused', 'unfinished', 'empty', 'tool', 'invalid-json'])
def test_unusable_prefix_advances_to_frozen_transcript_without_tools(tmp_path, kind):
    sent = []
    def answer(messages, **options):
        sent.append(deepcopy({'messages': messages, **options}))
        if len(sent) > 1:
            return reply()
        if kind == 'invalid-json':
            return '{"choices":[],"choices":[]}'
        return reply('' if kind == 'empty' else 'Incomplete', finish='length' if kind == 'unfinished' else 'stop',
                     refusal='no' if kind == 'refused' else None,
                     calls=[{'id': 'x', 'type': 'function', 'function': {'name': 'write', 'arguments': '{}'}}]
                     if kind == 'tool' else None)
    original = prefix(tools=[{'type': 'function', 'function': {'name': 'write', 'parameters': {'type': 'object'}}}],
                      vendor={'opaque': ['keep', 17]}, temperature=0.1)
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        admitted = jobs.prepare('one', session, model='fixture', window=4000, prefix_body=original)
        original['vendor']['opaque'].append('changed after freeze')
        assert run_stage(jobs)['phase'] == 'transcript'
        assert sent[0]['vendor'] == {'opaque': ['keep', 17]} and len(jobs.responses.attempts()) == 1
        frozen = admitted['state']['spec']['bodies']['transcript']
        assert run_stage(jobs)['phase'] == 'publish'
        assert sent[1] == {key: value for key, value in frozen.items() if key != 'stream'}
        assert jobs.apply('one', session)['result']['status'] == 'published'
        assert len(jobs.children.children()) == 2
        assert len(jobs.responses.attempts()) == 2


def test_valid_but_unhelpful_prefix_ends_without_fallback(tmp_path):
    with source(tmp_path) as session, open_jobs(tmp_path, lambda **kwargs: reply('large ' * 5000)) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000, prefix_body=prefix())
        result = run_stage(jobs)
        assert result['status'] == 'completed' and result['result']['status'] == 'unhelpful'
        assert len(jobs.responses.attempts()) == 1 and jobs.poll() == []
        assert session.get_items() == HISTORY


def test_source_commit_before_task_checkpoint_recovers_receipt_without_new_model(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        run_stage(jobs)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                       "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'checkpoint lost'); END")
        with pytest.raises(sqlite3.IntegrityError, match='checkpoint lost'):
            jobs.apply('one', session)
        running = jobs.get('one')
        assert running['status'] == 'running'
        assert session.compaction_receipt(jobs.journal_id, 'one')['status'] == 'published'
        with pytest.raises(ValueError, match='already committed'):
            jobs.cancel('one', running['revision'], actor='host', reason='late cancellation', source=session)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute('DROP TRIGGER fail')
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as reopened:
        recovered = reopened.recover('one', running['revision'], actor='host', reason='old owner joined')
        assert recovered['status'] == 'ready'
        result = reopened.apply('one', session)
        assert result['status'] == 'completed' and calls == ['model']
        assert len([item for item in session.get_items() if item['role'] == 'compaction']) == 1


def test_committed_source_receipt_can_complete_after_phase_attempt_limit(tmp_path):
    with source(tmp_path) as session, open_jobs(tmp_path, max_attempts=1) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        run_stage(jobs)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                       "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'checkpoint lost'); END")
        with pytest.raises(sqlite3.IntegrityError):
            jobs.apply('one', session)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute('DROP TRIGGER fail')
        task = jobs.get('one')
        assert jobs.recover('one', task['revision'], actor='host', reason='old owner joined')['status'] == 'uncertain'
        assert jobs.apply('one', session)['status'] == 'completed'
        assert len(jobs.responses.attempts()) == 1


@pytest.mark.parametrize('name', ['children', 'models', 'responses'])
def test_replaced_component_journal_is_not_an_unstarted_summary_stage(tmp_path, name):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF phase ON phase_tasks "
                       "WHEN NEW.phase='publish' BEGIN SELECT RAISE(ABORT, 'checkpoint lost'); END")
        jobs.poll()
        assert jobs.wait(10)[0]['error'] is not None
        running = jobs.get('one')
    original = tmp_path / 'jobs' / (name + '.sqlite')
    original.rename(original.with_suffix('.archive'))
    with open_jobs(tmp_path, answer) as jobs:
        with pytest.raises(ConfigError, match='different child, model or response journals'):
            jobs.recover('one', running['revision'], actor='host', reason='old owner stopped')
        assert calls == ['model']
        jobs.poll()
        assert jobs.wait(10) == [] and calls == ['model']


def test_same_identity_old_child_archive_cannot_hide_a_previously_dispatched_summary(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        with closing(sqlite3.connect(jobs.children.path)) as original, closing(
                sqlite3.connect(tmp_path / 'old.sqlite')) as old:
            original.backup(old)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF phase ON phase_tasks "
                       "WHEN NEW.phase='publish' BEGIN SELECT RAISE(ABORT, 'checkpoint lost'); END")
        jobs.poll()
        assert jobs.wait(10)[0]['error'] is not None
        running = jobs.get('one')
    with closing(sqlite3.connect(tmp_path / 'old.sqlite')) as old, closing(
            sqlite3.connect(tmp_path / 'jobs' / 'children.sqlite')) as db:
        old.backup(db)
    with open_jobs(tmp_path, answer) as jobs:
        with pytest.raises(ConfigError, match='committed summary child is missing'):
            jobs.recover('one', running['revision'], actor='host', reason='old process stopped')
        assert calls == ['model'] and len(jobs.responses.attempts()) == 1


def test_explicit_model_grant_is_separate_from_job_retry_and_keeps_phase_attempt_count(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        if len(calls) == 1:
            raise APIConnectionError('output lost')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        jobs.poll()
        jobs.wait(10)
        task = jobs.get('one')
        held = jobs.recover('one', task['revision'], actor='host', reason='old worker joined')
        assert held['status'] == 'uncertain' and held['attempts'] == 1
        [child] = jobs.children.children()
        [step] = jobs.models.steps(jobs.children, child['id'])
        jobs.models.retry(step['id'], step['revision'], actor='host', reason='explicitly accept another paid call')
        ready = jobs.recover('one', held['revision'], actor='host', reason='model grant separately committed')
        assert ready['status'] == 'ready' and ready['attempts'] == 1
        assert run_stage(jobs)['phase'] == 'publish' and calls == ['model', 'model']


def test_current_guard_can_passively_inspect_job_under_publication_and_cancellation_fences(tmp_path):
    observations = []
    def guard(event):
        if event['operation'] in ('publish', 'cancel'):
            observations.append((event['operation'], jobs.get(event['job'])['status']))
    with source(tmp_path) as session, open_jobs(tmp_path, guard=guard) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        run_stage(jobs)
        assert jobs.apply('one', session)['status'] == 'completed'
        jobs.prepare('two', session, model='fixture', window=4000)
        # The later snapshot may already be short; a separate source guarantees a fresh cancellable job.
        with SQLiteSession(tmp_path / 'other.sqlite') as other:
            other.add_items(HISTORY)
            task = jobs.prepare('three', other, model='fixture', window=4000)
            assert jobs.cancel('three', task['revision'], actor='host', reason='obsolete')['status'] == 'cancelled'
        assert ('publish', 'running') in observations and ('cancel', 'ready') in observations


def test_known_prefix_fallback_survives_lost_phase_checkpoint_without_repeating_paid_prefix(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply('no', refusal='refused') if len(calls) == 1 else reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000, prefix_body=prefix())
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF phase ON phase_tasks "
                       "WHEN NEW.phase='transcript' BEGIN SELECT RAISE(ABORT, 'fallback checkpoint lost'); END")
        jobs.poll()
        assert jobs.wait(10)[0]['error']['message'] == 'fallback checkpoint lost'
        running = jobs.get('one')
        assert running['phase'] == 'prefix' and running['status'] == 'running' and calls == ['model']
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute('DROP TRIGGER fail')
    with open_jobs(tmp_path, answer) as jobs:
        assert jobs.recover('one', running['revision'], actor='host', reason='old worker joined')['status'] == 'ready'
        assert run_stage(jobs)['phase'] == 'transcript' and calls == ['model']
        assert run_stage(jobs)['phase'] == 'publish' and calls == ['model', 'model']


def test_raw_response_before_logical_model_checkpoint_recovers_without_new_dispatch(tmp_path):
    calls = []
    def answer(**kwargs):
        calls.append('model')
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        with sqlite3.connect(jobs.models.path) as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF state ON model_steps "
                       "WHEN NEW.state='known' BEGIN SELECT RAISE(ABORT, 'model checkpoint lost'); END")
        jobs.poll()
        assert jobs.wait(10)[0]['error'] is not None
        running = jobs.get('one')
        assert jobs.responses.attempts()[0]['complete'] and calls == ['model']
        with sqlite3.connect(jobs.models.path) as db:
            db.execute('DROP TRIGGER fail')
    with open_jobs(tmp_path, answer) as jobs:
        assert jobs.recover('one', running['revision'], actor='host', reason='old worker joined')['status'] == 'ready'
        assert run_stage(jobs)['phase'] == 'publish' and calls == ['model']


def test_cancelled_summary_keeps_known_response_but_cannot_publish(tmp_path):
    started, release = Event(), Event()
    def answer(**kwargs):
        started.set()
        assert release.wait(10)
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        jobs.poll()
        assert started.wait(10)
        running = jobs.get('one')
        jobs.cancel('one', running['revision'], actor='host', reason='obsolete question')
        release.set()
        assert jobs.wait(10)[0]['done']
        assert jobs.get('one')['status'] == 'cancelled'
        assert jobs.responses.attempts()[0]['complete']
        assert jobs.apply('one', session)['status'] == 'cancelled'
        assert session.get_items() == HISTORY


def test_publish_phase_cancellation_requires_source_and_prevents_later_apply(tmp_path):
    with source(tmp_path) as session, open_jobs(tmp_path) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        ready = run_stage(jobs)
        with pytest.raises(ValueError, match='exact source'):
            jobs.cancel('one', ready['revision'], actor='host', reason='obsolete')
        cancelled = jobs.cancel('one', ready['revision'], actor='host', reason='obsolete', source=session)
        assert cancelled['status'] == 'cancelled'
        assert jobs.apply('one', session)['status'] == 'cancelled' and session.get_items() == HISTORY


def test_lost_model_output_is_held_without_paid_retry_or_budget_settlement(tmp_path):
    calls = []
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'experiment', 10000)
    def lost(**kwargs):
        calls.append('model')
        raise APIConnectionError('connection lost')
    def factory(spec, stage):
        return ScriptedClient(lost, on_attempt=ledger.observer('summary', estimate=lambda body: 10))
    with source(tmp_path) as session, CompactionJobs(tmp_path / 'jobs', factory, scope='experiment',
                                                    target='fixture', policy_version='v1') as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        jobs.poll()
        assert jobs.wait(10)[0]['error']['type'] == 'ModelRecoveryRequired'
        task = jobs.get('one')
        assert jobs.recover('one', task['revision'], actor='host', reason='worker joined')['status'] == 'uncertain'
        assert jobs.poll() == [] and calls == ['model']
        again = jobs.recover('one', jobs.get('one')['revision'], actor='host', reason='inspect again')
        assert again['status'] == 'uncertain'
        assert calls == ['model'] and ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] >= 10


def test_noop_and_transient_sources_do_not_dispatch(tmp_path):
    def no_client(*args):
        pytest.fail('no model should be configured')
    with SQLiteSession(tmp_path / 'source.sqlite') as session, CompactionJobs(
            tmp_path / 'jobs', no_client, scope='root', target='fixture', policy_version='v1') as jobs:
        session.add_items([{'role': 'user', 'content': 'Hello'}])
        assert jobs.prepare('one', session, model='fixture', window=4000) is None and jobs.poll() == []
        with pytest.raises(ConfigError, match='persistent'):
            jobs.prepare('two', JSONSession(), model='fixture', window=4000)


def test_partial_tool_batch_rejected_before_model_and_snapshot_limits(tmp_path):
    with source(tmp_path) as session, open_jobs(tmp_path, max_job_bytes=100) as jobs:
        with pytest.raises(ValueError, match='max_job_bytes'):
            jobs.prepare('one', session, model='fixture', window=4000)
        call = {'id': 'read', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}
        session.add_items([{'role': 'assistant', 'content': None, 'tool_calls': [call]},
                           {'role': 'tool', 'tool_call_id': 'read', 'content': 'Done'}])
        session.pop_item()
        with pytest.raises(ValueError, match='unfinished tool'):
            jobs.prepare('two', session, model='fixture', window=4000)
        assert jobs.responses.attempts() == []


@pytest.mark.parametrize('mutation', [False, True])
def test_current_guard_refuses_frozen_request_without_silent_rewrite(tmp_path, mutation):
    allowed = [True]
    calls = []
    def guard(event):
        if event['operation'] == 'request' and not allowed[0]:
            if mutation:
                event['body']['messages'] = []
            else:
                return 'current policy denied'
    with source(tmp_path) as session, open_jobs(tmp_path, lambda **kwargs: calls.append('model') or reply(),
                                             guard=guard) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        allowed[0] = False
        jobs.poll()
        assert jobs.wait(10)[0]['error']['type'] == 'ModelRecoveryRequired'
        assert not calls and not jobs.responses.attempts()
        task = jobs.get('one')
        allowed[0] = True
        assert jobs.recover('one', task['revision'], actor='host', reason='policy reinstated')['status'] == 'ready'
        assert run_stage(jobs)['phase'] == 'publish' and calls == ['model']


def test_publication_write_fence_blocks_cancellation_until_source_commit_is_visible(tmp_path):
    entered, release, cancelling = Event(), Event(), Event()
    class GatedSource(SQLiteSession):
        def publish_compaction(self, *args, **options):
            entered.set()
            assert release.wait(10)
            return super().publish_compaction(*args, **options)
    with source(tmp_path) as session, open_jobs(tmp_path) as jobs:
        jobs.prepare('one', session, model='fixture', window=4000)
        ready = run_stage(jobs)
        def publish():
            with GatedSource(tmp_path / 'source.sqlite') as owned:
                return jobs.apply('one', owned)
        def cancel():
            with SQLiteSession(tmp_path / 'source.sqlite') as owned:
                cancelling.set()
                return jobs.cancel('one', ready['revision'] + 1, actor='host', reason='racing cancellation',
                                   source=owned)
        with ThreadPoolExecutor(max_workers=2) as pool:
            publishing = pool.submit(publish)
            try:
                assert entered.wait(10)
                cancellation = pool.submit(cancel)
                assert cancelling.wait(10)
                assert not cancellation.done()
            finally:
                release.set()
            assert publishing.result(10)['result']['status'] == 'published'
            with pytest.raises(ValueError, match='already committed|current nonterminal'):
                cancellation.result(10)
        assert jobs.get('one')['status'] == 'completed'
        assert session.compaction_receipt(jobs.journal_id, 'one')['status'] == 'published'


CRASH = r'''
import json, os, sqlite3, sys
from pathlib import Path
from agent import SQLiteSession, ScriptedClient
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.ext.recovery.responses import ResponseObserver, ResponseReceipt
path, point = Path(sys.argv[1]), sys.argv[2]
history = [{'role':'user','content':'Inspect the old experiment'},
           {'role':'assistant','content':'Measured evidence. '*200},
           {'role':'user','content':'Now explain the result'}]
with sqlite3.connect(path/'physical.sqlite') as db:
    db.execute('CREATE TABLE IF NOT EXISTS calls (body TEXT NOT NULL)')
def answer(**body):
    with sqlite3.connect(path/'physical.sqlite') as db:
        db.execute('INSERT INTO calls VALUES (?)', (json.dumps(body),))
    refused = point == 'prefix_fallback' and body['messages'][0]['content'] == 'Summarize the frozen prefix.'
    return json.dumps({'model':'fixture','choices':[{'message':{'role':'assistant',
        'content':'No' if refused else 'The old experiment measured the samples.',
        **({'refusal':'refused'} if refused else {})},'finish_reason':'stop'}], 'usage':{'total_tokens':7}})
original_response = ResponseReceipt.response
def capture(self, raw, **options):
    if point == 'before_capture': os._exit(23)
    original_response(self, raw, **options)
    if point == 'after_capture': os._exit(23)
ResponseReceipt.response = capture
original_admit = ResponseObserver.__call__
def admit(self, body):
    receipt = original_admit(self, body)
    if point == 'admission': os._exit(23)
    return receipt
ResponseObserver.__call__ = admit
class Source(SQLiteSession):
    def publish_compaction(self, *args, **options):
        result = super().publish_compaction(*args, **options)
        if point == 'source_commit': os._exit(23)
        return result
with Source(path/'source.sqlite') as source, CompactionJobs(path/'jobs',
        lambda spec,stage: ScriptedClient(answer), scope='experiment',target='fixture',policy_version='v1') as jobs:
    if not source.get_items(): source.add_items(history)
    prefix = {'model':'fixture','stream':False,'max_tokens':200,
              'messages':[{'role':'user','content':'Summarize the frozen prefix.'}]}
    jobs.prepare('one',source,model='fixture',window=4000,
                 prefix_body=prefix if point=='prefix_fallback' else None)
    if point == 'freeze': os._exit(23)
    jobs.poll(); observed = jobs.wait(10)
    if not observed or observed[0]['error']: raise RuntimeError(str(observed))
    if point in ('stage_complete','prefix_fallback'): os._exit(23)
    jobs.apply('one',source)
    os._exit(23)
'''


@pytest.mark.parametrize('point,initial_calls', [('freeze', 0), ('admission', 0), ('before_capture', 1),
                                               ('after_capture', 1), ('stage_complete', 1),
                                               ('prefix_fallback', 1), ('source_commit', 1), ('task_complete', 1)])
def test_real_process_exit_preserves_paid_output_fallback_stage_and_source_receipt(tmp_path, point, initial_calls):
    process = subprocess.run([sys.executable, '-c', CRASH, str(tmp_path), point],
                             capture_output=True, text=True, timeout=15)
    assert process.returncode == 23, process.stderr
    def count():
        with sqlite3.connect(tmp_path / 'physical.sqlite') as db:
            return db.execute('SELECT COUNT(*) FROM calls').fetchone()[0]
    assert count() == initial_calls
    def answer(**body):
        with sqlite3.connect(tmp_path / 'physical.sqlite') as db:
            db.execute('INSERT INTO calls VALUES (?)', (json.dumps(body),))
        return reply()
    with source(tmp_path) as session, open_jobs(tmp_path, answer) as jobs:
        task = jobs.get('one')
        assert count() == initial_calls
        if task['status'] == 'running':
            task = jobs.recover('one', task['revision'], actor='host', reason='old process exited and joined')
        if point == 'before_capture':
            assert task['status'] == 'uncertain' and jobs.poll() == [] and count() == 1
            assert session.get_items() == HISTORY
            return
        if task['phase'] != 'publish':
            task = run_stage(jobs)
        assert task['phase'] == 'publish'
        result = jobs.apply('one', session)
        assert result['status'] == 'completed' and result['result']['status'] == 'published'
        assert count() == (2 if point == 'prefix_fallback' else 1)
        assert len([item for item in session.get_items() if item['role'] == 'compaction']) == 1
