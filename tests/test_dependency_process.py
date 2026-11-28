"""Actual process exits around owned model output, parked waits, selection and held-result publication."""

import json
import sqlite3
import subprocess
import sys

import pytest


WORKER = r'''
import json,os,sqlite3,sys
from pathlib import Path
from threading import Event
from agent import Agent,ScriptedClient
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition,ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.ext.scheduling.scheduler import PhaseScheduler
from agent.ext.scheduling.task_children import ChildTask
from agent.ext.scheduling.tasks import Complete,DurableTasks,Wait,Workflow
from examples._offline import response_record_chat

path=Path(sys.argv[1]);point=sys.argv[2];mode=sys.argv[3]
backend=path/'backend.sqlite'
with sqlite3.connect(backend) as db:db.execute('CREATE TABLE IF NOT EXISTS calls (kind TEXT)')
def called(kind):
    with sqlite3.connect(backend) as db:db.execute('INSERT INTO calls VALUES (?)',(kind,))
ledger=TokenLedger(path/'tokens.sqlite','lesson',100_000)
def answer(**body):
    called('model')
    return response_record_chat(**body)
agent=Agent(model='fixture',compact_at=None,client=ScriptedClient(
    answer,on_attempt=ledger.observer('child',estimate=lambda body:1)))
children=ChildJournal(path/'children.sqlite',[ChildDefinition(
    'counter','Count the samples',agent,replay_safe=True)],parent='phase-root',max_turns=1)
responses=ResponseJournal(path/'responses.sqlite',scope='phase-root')
models=ModelJournal(path/'models.sqlite',responses,scope='phase-root',runtime_control=True)
bridge=ChildTask(children,models,target='offline fixture',policy_version='v1')

def plan(task):
    called('plan')
    with open_tasks(Event()) as tasks:
        for name in ('left','right'):
            bridge.admit(tasks,name,'child',owner=task['id'],request_id=name,
                         agent='counter',prompt='Count the '+name+' samples')
    if point=='before_wait':os._exit(23)
    return Complete('the original held answer') if mode=='held' else Wait('collect',{},('left','right'))
def collect(task):
    called('collect')
    with open_tasks(Event()) as tasks:
        outcomes=tasks.wait_record(task['id'])['receipt']['outcomes']
    return Complete([row['result']['answer'] for row in outcomes])
def open_tasks(cancel):
    def child(task):
        with open_tasks(cancel) as tasks:result=bridge.run(tasks,task,cancel=cancel)
        if point=='child_output' and task['id']=='left':os._exit(23)
        return result
    definitions=[Workflow('child',1,{'run':child},frozenset({'run'}))]
    if point!='resume_held':
        definitions.append(Workflow('parent',1,{'plan':plan,'collect':collect},frozenset({'plan','collect'})))
    return DurableTasks(path/'tasks.sqlite',definitions,max_attempts=3)
with open_tasks(Event()) as tasks:
    try:tasks.get('parent')
    except KeyError:tasks.submit('parent','parent','plan',{})

advance=DurableTasks.advance
def advancing(self,identity,**options):
    result=advance(self,identity,**options)
    if point=='waiting' and identity=='parent' and result['status']=='waiting':os._exit(23)
    if point=='child_settled' and identity=='left' and result['status']=='completed':os._exit(23)
    if point=='parent_final' and identity=='parent' and result['status']=='completed':os._exit(23)
    if point=='held' and identity=='parent' and result['status']=='completing':os._exit(23)
    return result
DurableTasks.advance=advancing
reconcile=DurableTasks.reconcile_dependencies
def reconciling(self):
    changed=reconcile(self)
    if 'parent' in changed:
        status=self.get('parent')['status']
        if point=='parent_ready' and status=='ready':os._exit(23)
        if point=='held_final' and status=='completed':os._exit(23)
    return changed
DurableTasks.reconcile_dependencies=reconciling

with PhaseScheduler(path/'scheduler.sqlite',open_tasks,scope='lesson',workers=1) as scheduler:
    before=scheduler.wake()
    with open_tasks(Event()) as tasks:initial=tasks.tasks()
    if point in ('resume','resume_held'):
        for identity in before['recovery']:
            item=scheduler.get(identity)
            scheduler.reconcile(identity,item['revision'],actor='host',reason='the exited process was joined')
    for _ in range(8):
        scheduler.poll()
        observations=scheduler.wait(10)
        if any(not row['done'] or row['error'] is not None for row in observations):
            raise RuntimeError(str(observations))
        with open_tasks(Event()) as tasks:
            if tasks.get('parent')['status']=='completed':break
    with open_tasks(Event()) as tasks:
        final=tasks.tasks()
        wait=tasks.wait_record('parent')
    with sqlite3.connect(backend) as db:calls=[row[0] for row in db.execute('SELECT kind FROM calls')]
    print(json.dumps({'initial':initial,'final':final,'wait':wait,'before':before,'after':scheduler.wake(),
        'calls':calls,'spent':ledger.snapshot()['spent'],
        'inputs':[[row['id'] for row in children.inputs(child['id'])] for child in children.children()],
        'attempts':scheduler.attempts()}))
'''


def worker(path, point, *, mode='wait', status=0):
    run = subprocess.run([sys.executable, '-c', WORKER, str(path), point, mode],
                         capture_output=True, text=True, timeout=30)
    assert run.returncode == status, run.stderr
    return json.loads(run.stdout) if status == 0 else None


@pytest.mark.parametrize('point,parent,child,calls', [
    ('before_wait', 'running', 'ready', 0),
    ('waiting', 'waiting', 'ready', 0),
    ('child_output', 'waiting', 'running', 1),
    ('child_settled', 'waiting', 'completed', 1),
    ('parent_ready', 'ready', 'completed', 2),
    ('parent_final', 'completed', 'completed', 2),
])
def test_process_death_preserves_exact_child_work_and_dependency_selection(tmp_path, point, parent, child, calls):
    worker(tmp_path, point, status=23)
    with sqlite3.connect(tmp_path / 'backend.sqlite') as db:
        assert db.execute("SELECT COUNT(*) FROM calls WHERE kind='model'").fetchone()[0] == calls
    resumed = worker(tmp_path, 'resume')
    initial = {row['id']: row for row in resumed['initial']}
    assert initial['parent']['status'] == parent and initial['left']['status'] == child
    assert len(resumed['before']['recovery']) == (0 if point == 'parent_ready' else 1)
    final = {row['id']: row for row in resumed['final']}
    assert final['parent']['status'] == 'completed' and final['parent']['result'] == ['42 samples', '42 samples']
    assert resumed['calls'].count('model') == 2 and resumed['spent'] == 14
    assert resumed['calls'].count('plan') == (2 if point == 'before_wait' else 1)
    assert resumed['calls'].count('collect') == 1 and all(len(inputs) == 1 for inputs in resumed['inputs'])
    assert all(row['status'] != 'active' for row in resumed['attempts'])
    assert resumed['after'] == {'active': False, 'at': None, 'blocked': [], 'recovery': []}
    outcomes = resumed['wait']['receipt']['outcomes']
    assert [row['id'] for row in outcomes] == ['left', 'right']
    assert all(row['status'] == 'completed' for row in outcomes)
    selected = [row['result']['input_id'] for row in outcomes]
    assert sorted(selected) == sorted(inputs[0] for inputs in resumed['inputs'])
    # A second cold process consumes the same receipts without calling a handler or paying again.
    again = worker(tmp_path, 'resume')
    assert again['calls'] == resumed['calls'] and again['spent'] == resumed['spent']
    assert again['wait'] == resumed['wait'] and again['final'] == resumed['final']


@pytest.mark.parametrize('point,status', [('held', 'completing'), ('held_final', 'completed')])
def test_a_held_parent_can_finalize_after_process_death_without_its_definition(tmp_path, point, status):
    worker(tmp_path, point, mode='held', status=23)
    resumed = worker(tmp_path, 'resume_held', mode='held')
    initial = {row['id']: row for row in resumed['initial']}
    final = {row['id']: row for row in resumed['final']}
    assert initial['parent']['status'] == status
    assert final['parent']['status'] == 'completed' and final['parent']['result'] == 'the original held answer'
    assert resumed['calls'].count('plan') == 1 and resumed['calls'].count('collect') == 0
    assert resumed['calls'].count('model') == 2 and resumed['spent'] == 14 and resumed['wait'] is None
    assert all(row['status'] != 'active' for row in resumed['attempts'])
    assert resumed['after'] == {'active': False, 'at': None, 'blocked': [], 'recovery': []}
