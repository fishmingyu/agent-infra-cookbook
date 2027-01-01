"""Real worker death between model capture, tool checkpoints, batch publication and activation settlement."""

import sqlite3
import subprocess
import sys

import pytest

from agent import Agent, ScriptedClient, Tool
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import model_step_chat


WORKER = r'''
import os,sqlite3,sys
from pathlib import Path
from agent import Agent,ScriptedClient,Tool
from agent.ext.scheduling.children import ChildDefinition,ChildJournal
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import model_step_chat

path=Path(sys.argv[1]);point=sys.argv[2]
backend=path/'backend.sqlite'
with sqlite3.connect(backend) as db:
    db.execute('CREATE TABLE IF NOT EXISTS requests (body TEXT)')
    db.execute('CREATE TABLE IF NOT EXISTS effects (result TEXT)')

def dispatch(messages,**options):
    with sqlite3.connect(backend) as db:
        db.execute('INSERT INTO requests VALUES (?)',(str(messages),))
    return model_step_chat(messages,**options)

def measure():
    with sqlite3.connect(backend) as db:
        db.execute('INSERT INTO effects VALUES (?)',('measured',))
    if point=='effect':os._exit(23)
    return {'samples':42}

def after(method,name):
    def call(self,*args,**options):
        result=method(self,*args,**options)
        stop=point==name
        if name=='history':
            items=self.get_items()
            stop=(point=='batch' and items[-1]['role']=='tool'
                  or point=='answer' and items[-1]['role']=='assistant' and not items[-1].get('tool_calls'))
        if stop:os._exit(23)
        return result
    return call

for name,point_name in [('begin','intent'),('claim','attempt'),('record','result'),('add_items','history')]:
    setattr(DurableSession,name,after(getattr(DurableSession,name),point_name))

agent=Agent(client=ScriptedClient(dispatch),model='fixture',compact_at=None,
            tools=[Tool('measure','Measure samples',{},measure)])
children=ChildJournal(path/'children.sqlite',[ChildDefinition('reader','Measure',agent,replay_safe=True)],parent='root')
responses=ResponseJournal(path/'responses.sqlite',scope='root')
models=ModelJournal(path/'models.sqlite',responses,scope='root')
child=children.admit('input','reader','Measure samples')['id']
models.activate_child(children,child,target='fixture',policy_version='v1')
'''


def count(path, table):
    with sqlite3.connect(path / 'backend.sqlite') as db:
        return db.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]


def reopen(path):
    def dispatch(messages, **options):
        with sqlite3.connect(path / 'backend.sqlite') as db:
            db.execute('INSERT INTO requests VALUES (?)', (str(messages),))
        return model_step_chat(messages, **options)

    def measure():
        with sqlite3.connect(path / 'backend.sqlite') as db:
            db.execute('INSERT INTO effects VALUES (?)', ('measured',))
        return {'samples': 42}

    agent = Agent(client=ScriptedClient(dispatch), model='fixture', compact_at=None,
                  tools=[Tool('measure', 'Measure samples', {}, measure)])
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Measure', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(path / 'responses.sqlite', scope='root')
    models = ModelJournal(path / 'models.sqlite', responses, scope='root')
    return children, responses, models


@pytest.mark.parametrize('point,effects,interrupted', [
    ('intent', 1, False), ('attempt', 0, True), ('effect', 1, True),
    ('result', 1, False), ('batch', 1, False), ('answer', 1, False),
])
def test_real_worker_loss_continues_from_actual_history_and_tool_checkpoint(tmp_path, point, effects, interrupted):
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), point],
                            capture_output=True, timeout=15)
    assert worker.returncode == 23, worker.stderr.decode()
    before = count(tmp_path, 'requests')
    assert before == (2 if point == 'answer' else 1)

    children, responses, models = reopen(tmp_path)
    [member] = children.children()
    child = member['id']
    [first, *rest] = models.steps(children, child)
    assert first['purpose'] == 'generation' and first['state'] == 'known'
    assert count(tmp_path, 'requests') == before  # opening and inspecting dispatch nothing
    recovered = models.recover_child(children, child, member['input']['revision'],
                                     actor='host', reason='worker exited and joined')
    if point == 'answer':
        assert recovered['status'] == 'completed'
        record = children.outcomes(child)[-1]
        assert record['source'] == 'conversation' and record['turns'] is None and record['usage'] is None
    else:
        assert recovered['status'] == 'queued'
        record = models.activate_child(children, child, target='fixture', policy_version='v1')
        assert record['status'] == 'completed'
    assert record['answer'] == ('Interrupted; inspect the backend.' if interrupted else 'Measured 42 samples.')
    assert count(tmp_path, 'requests') == 2 and count(tmp_path, 'effects') == effects
    assert [item['role'] for item in record['messages']] == ['user', 'assistant', 'tool', 'assistant']
    assert record['messages'][1]['tool_calls'][0]['id'] == record['messages'][2]['tool_call_id']
    assert ('Interrupted' in record['messages'][2]['content']) == interrupted
    steps = models.steps(children, child)
    assert len(steps) == len(responses.attempts()) == 2
    assert [item['role'] for item in steps[0]['history']] == ['user']
    assert [item['role'] for item in steps[1]['history']] == ['user', 'assistant', 'tool']
    assert steps[0]['point'] != steps[1]['point']


def test_saved_response_recovery_example_restores_the_last_history_point_without_chosen_response_ids(tmp_path):
    from importlib import import_module
    demo = import_module('examples.41_model_steps').demo
    result = demo(tmp_path)
    assert result['answer'] == 'Measured 42 samples.'
    assert result['requests'] == 2 and result['effects'] == 1 and result['spent'] == 14
    assert result['before'] == ['user', 'assistant', 'tool']
    assert result['after'] == ['user', 'assistant', 'tool', 'assistant']
    assert result['model_states'] == ['known', 'known']
