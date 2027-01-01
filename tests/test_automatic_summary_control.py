"""Automatic background compaction inside actual ModelJournal-owned durable child activations."""

from contextlib import contextmanager
import json
import sqlite3
import subprocess
import sys
from threading import Event
from unittest.mock import patch

import pytest

from agent import Agent, ScriptedClient, Tool
from agent.ext.recovery.background import DurableSummaries
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_control import ModelControlCheckpoint
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import control_recovery_chat
from test_background_compaction import SUMMARY_USAGE, reply


@contextmanager
def harness(path, calls, *, forbid_summary=False, hold_summary=True,
            summary_text='Short summary.', fourth_prompt=20_005):
    entered, release = Event(), Event()
    if not hold_summary:
        release.set()
    def summarize(**body):
        if forbid_summary:
            pytest.fail('a recovered published summary must not dispatch again')
        calls.append({'kind': 'summary', 'body': body})
        entered.set()
        assert release.wait(10)
        return reply(summary_text, usage=SUMMARY_USAGE)
    with CompactionJobs(path / 'summaries', lambda spec, stage: ScriptedClient(summarize),
                        scope='summaries', target='fixture', policy_version='v1', workers=1) as jobs:
        def generation(**body):
            index = sum(call['kind'] == 'generation' for call in calls)
            calls.append({'kind': 'generation', 'body': body})
            if index < 3:
                return control_recovery_chat(**body)
            if index == 3:
                assert entered.wait(10)
                release.set()
                assert all(item['error'] is None for item in jobs.wait(10))
                return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None,
                    'tool_calls': [{'id': 'finish', 'type': 'function', 'function': {
                        'name': 'finish', 'arguments': '{}'}}]}, 'finish_reason': 'tool_calls'}],
                    'usage': {'prompt_tokens': fourth_prompt, 'completion_tokens': 5,
                              'total_tokens': fourth_prompt + 5}})
            return reply('All pages checked.', usage={'prompt_tokens': 100, 'completion_tokens': 5})
        schema = {'type': 'object', 'properties': {'name': {'type': 'string'}}, 'required': ['name']}
        tools = [Tool('read_page', 'Read a page', schema, lambda name: name + ': ' + 'w' * 30_000),
                 Tool('finish', 'Finish measuring', {}, lambda: 'Measured')]
        agent = Agent(model='fixture', client=ScriptedClient(generation), tools=tools, context_window=50_000,
                      compact_at=.8, compact_while_running=True, summarize_with_prefix=True,
                      summary_driver=DurableSummaries(jobs))
        children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
            'reader', 'Read evidence', agent, replay_safe=True)], parent='root', max_turns=5)
        responses = ResponseJournal(path / 'responses.sqlite', scope='root')
        models = ModelJournal(path / 'models.sqlite', responses, scope='root', runtime_control=True)
        try:
            yield children, models, jobs
        finally:
            release.set()


def activate(models, children, child):
    return models.activate_child(children, child, target='fixture', policy_version='v1')


def test_owned_child_runs_background_work_even_though_its_after_run_flag_is_false(tmp_path):
    calls = []
    with harness(tmp_path, calls) as (children, models, jobs):
        child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
        outcome = activate(models, children, child)
        assert outcome['status'] == 'completed' and outcome['answer'] == 'All pages checked.'
        assert [call['kind'] for call in calls].count('generation') == 5
        assert [call['kind'] for call in calls].count('summary') == 1
        controls = models.controls(children, child)
        assert controls and all(frame['state']['version'] == 2 for frame in controls)
        bound = [frame for frame in controls if frame['state']['background_job'] is not None]
        assert bound and bound[0]['state']['background_job']['handle']['owner']['control']['kind'] == 'model_control'
        assert bound[0]['state']['background_job']['handle']['owner']['control']['owner'] == bound[0]['owner']
        assert all(step['purpose'] == 'generation' and step['state'] == 'known'
                   for step in models.steps(children, child))
        assert len(jobs.jobs()) == 1 and jobs.jobs()[0]['result']['status'] == 'published'
        assert 'Short summary.' in json.dumps(calls[-1]['body']['messages'])
        assert children.outcomes(child)[0]['compaction_usage'] == [SUMMARY_USAGE]


def test_checked_source_receipt_closes_the_source_to_foreground_control_commit_gap(tmp_path):
    calls = []
    original = ModelControlCheckpoint.save
    def lost(self, history, state):
        if state.get('background_job') is None and any(item['role'] == 'compaction' for item in history):
            raise sqlite3.OperationalError('foreground checkpoint lost after source commit')
        return original(self, history, state)
    with harness(tmp_path, calls) as (children, models, jobs):
        child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
        with patch.object(ModelControlCheckpoint, 'save', lost):
            with pytest.raises(sqlite3.OperationalError, match='after source commit') as caught:
                activate(models, children, child)
        assert caught.value.run.compaction_usage == [SUMMARY_USAGE] and caught.value.run.compacted
        assert len(calls) == 5 and jobs.jobs()[0]['status'] == 'completed'
        before = models.controls(children, child)[-1]
        assert before['state']['background_job']['reported'] and before['state']['turn_open']
        assert not any(item['role'] == 'compaction' for item in before['history'])
    with harness(tmp_path, calls, forbid_summary=True) as (children, models, jobs):
        revision = children.get(child)['input']['revision']
        recovered = models.recover_child(children, child, revision, actor='host', reason='old activation stopped')
        assert recovered['status'] == 'queued'
        outcome = activate(models, children, child)
        assert outcome['status'] == 'completed' and outcome['answer'] == 'All pages checked.'
        assert len(calls) == 6 and len(jobs.jobs()) == 1
        assert outcome['compaction_usage'] == []
        assert models.controls(children, child)[-1]['state']['logical_turn'] == 5
        assert models.controls(children, child)[-1]['state']['background_job'] is None
        assert len(models.steps(children, child)) == 5


def test_an_external_publication_cannot_move_a_prepared_foreground_request(tmp_path):
    calls = []
    original = ModelControlCheckpoint.save
    def stop(self, history, state):
        original(self, history, state)
        if state['phase'] == 'ready' and state.get('background_job') is not None:
            assert all(item['error'] is None for item in jobs.wait(10))
            raise sqlite3.OperationalError('prepared foreground request stopped')
    with harness(tmp_path, calls, hold_summary=False) as (children, models, jobs):
        child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
        with patch.object(ModelControlCheckpoint, 'save', stop):
            with pytest.raises(sqlite3.OperationalError, match='prepared foreground request'):
                activate(models, children, child)
    with harness(tmp_path, calls, forbid_summary=True) as (children, models, jobs):
        [task] = jobs.jobs()
        with DurableSession(task['state']['spec']['source']['path']) as source:
            jobs.apply(task['id'], source)
        models.recover_child(children, child, children.get(child)['input']['revision'],
                             actor='host', reason='old activation stopped')
        outcome = activate(models, children, child)
        assert outcome['status'] == 'failed' and 'prepared model history changed' in outcome['error']
        assert len(calls) == 4 and len(models.steps(children, child)) == 3


def test_the_unhelpful_decision_commits_with_descriptor_clear_and_survives_cold_recovery(tmp_path):
    calls, reported = [], False
    original = ModelControlCheckpoint.save
    def lost(self, history, state):
        nonlocal reported
        original(self, history, state)
        pending = state.get('background_job')
        reported = reported or pending is not None and pending['reported']
        if reported and pending is None:
            raise sqlite3.OperationalError('stopped after collection control committed')
    with harness(tmp_path, calls, summary_text='Unhelpful. ' * 10_000, fourth_prompt=45_005) as (
            children, models, jobs):
        child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
        with patch.object(ModelControlCheckpoint, 'save', lost):
            with pytest.raises(sqlite3.OperationalError, match='collection control committed'):
                activate(models, children, child)
        latest = models.controls(children, child)[-1]['state']
        assert latest['background_job'] is None and latest['gave_up'] == [50_000]
        assert jobs.jobs()[0]['result']['status'] == 'unhelpful'
    with harness(tmp_path, calls, forbid_summary=True, fourth_prompt=45_005) as (children, models, jobs):
        models.recover_child(children, child, children.get(child)['input']['revision'],
                             actor='host', reason='old activation stopped')
        result = activate(models, children, child)
        assert result['status'] == 'completed' and result['answer'] == 'All pages checked.'
        assert len(jobs.jobs()) == 1 and sum(call['kind'] == 'summary' for call in calls) == 1
        assert result['compaction_usage'] == [] and models.controls(children, child)[-1]['state']['gave_up'] == [50_000]


WORKER = r'''
import json, os, sqlite3, sys
from pathlib import Path
sys.path.insert(0, 'tests')
from test_automatic_summary_control import harness, activate
from agent.ext.recovery.background import DurableSummaries
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_control import ModelControlCheckpoint

path, point = Path(sys.argv[1]), sys.argv[2]
backend = path / 'physical.sqlite'
with sqlite3.connect(backend) as db:
    db.execute('CREATE TABLE IF NOT EXISTS calls (body TEXT)')
    previous = [json.loads(row[0]) for row in db.execute('SELECT body FROM calls ORDER BY rowid')]
class Calls(list):
    def append(self, item):
        with sqlite3.connect(backend) as db:
            db.execute('INSERT INTO calls VALUES (?)', (json.dumps(item),))
        super().append(item)
calls = Calls(previous)
start = DurableSummaries.start
def admission(self, *args, **options):
    value = start(self, *args, **options)
    if point == 'admission': os._exit(23)
    return value
DurableSummaries.start = admission
publish = DurableSession.publish_compaction
def source(self, *args, **options):
    value = publish(self, *args, **options)
    if point == 'source': os._exit(23)
    return value
DurableSession.publish_compaction = source
save = ModelControlCheckpoint.save
def control(self, history, state):
    collected = state.get('background_job') is None and any(item['role'] == 'compaction' for item in history)
    if point == 'job' and collected: os._exit(23)
    save(self, history, state)
    if point == 'control' and collected: os._exit(23)
ModelControlCheckpoint.save = control
with harness(path, calls, forbid_summary=point == 'none' and len(previous) > 3) as (children, models, jobs):
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    if point == 'none':
        for task in jobs.jobs():
            if task['status'] in ('running', 'uncertain'):
                jobs.recover(task['id'], task['revision'], actor='host', reason='old process exited and joined')
        for attempt in jobs.scheduler.attempts():
            if attempt['status'] == 'active':
                jobs.scheduler.reconcile(attempt['id'], attempt['revision'], actor='host', reason='old process joined')
        models.recover_child(children, child, children.get(child)['input']['revision'],
                             actor='host', reason='old process exited and joined')
    result = activate(models, children, child)
    frames = models.controls(children, child)
    print(json.dumps({'status': result['status'], 'answer': result['answer'],
        'kinds': [call['kind'] for call in calls], 'turn': frames[-1]['state']['logical_turn'],
        'markers': sum(item['role'] == 'compaction' for item in frames[-1]['history']),
        'jobs': len(jobs.jobs()), 'steps': len(models.steps(children, child))}))
'''


@pytest.mark.parametrize('point,physical', [('admission', 3), ('source', 5), ('job', 5), ('control', 5)])
def test_real_process_exit_preserves_the_same_job_and_foreground_turn_budget(tmp_path, point, physical):
    crashed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), point],
                             capture_output=True, text=True, timeout=45)
    assert crashed.returncode == 23, crashed.stderr
    with sqlite3.connect(tmp_path / 'physical.sqlite') as db:
        assert db.execute('SELECT COUNT(*) FROM calls').fetchone()[0] == physical
    resumed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'none'],
                             capture_output=True, text=True, timeout=45)
    assert resumed.returncode == 0, resumed.stderr
    result = json.loads(resumed.stdout)
    assert result['status'] == 'completed' and result['answer'] == 'All pages checked.'
    assert result['kinds'].count('generation') == 5 and result['kinds'].count('summary') == 1
    assert result['turn'] == result['steps'] == 5 and result['markers'] == result['jobs'] == 1
