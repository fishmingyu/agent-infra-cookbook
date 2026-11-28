"""Actual process death at control/model atomic admission, known summary output and complete tool history."""

import json
import sqlite3
import subprocess
import sys

import pytest


WORKER = r'''
import json,os,sqlite3,sys
from pathlib import Path
from agent import Agent,ScriptedClient,Tool
from agent.ext.scheduling.children import ChildDefinition,ChildJournal
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_control import ModelControls,ModelControlCheckpoint
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal,ResponseReceipt
from examples._offline import control_recovery_chat

path=Path(sys.argv[1]);point=sys.argv[2];backend=path/'backend.sqlite'
with sqlite3.connect(backend) as db:
    db.execute('CREATE TABLE IF NOT EXISTS requests (kind TEXT)')
    db.execute('CREATE TABLE IF NOT EXISTS reads (name TEXT)')
def dispatch(messages,**options):
    raw=control_recovery_chat(messages,**options)
    with sqlite3.connect(backend) as db:
        db.execute('INSERT INTO requests VALUES (?)',(json.loads(raw)['fixture_kind'],))
    return raw
def read_page(name):
    with sqlite3.connect(backend) as db:db.execute('INSERT INTO reads VALUES (?)',(name,))
    if point=='effect':os._exit(23)
    return name+': '+'w'*30000

capture=ResponseReceipt.response
def response(self,raw,**options):
    capture(self,raw,**options)
    if point==json.loads(raw)['fixture_kind']+'-capture':os._exit(23)
ResponseReceipt.response=response
save=ModelControlCheckpoint.save
load=ModelControlCheckpoint.load
def loading(self,history):
    if point=='before-bind':os._exit(23)
    return load(self,history)
ModelControlCheckpoint.load=loading
def control(self,history,state):
    save(self,history,state)
    if point=='response-control' and state['phase']=='received':os._exit(23)
ModelControlCheckpoint.save=control
admit=ModelControls.capture
def atomic(self,db,owner,state,step):
    admit(self,db,owner,state,step)
    if point=='dispatch-control':os._exit(23)
ModelControls.capture=atomic
publish=DurableSession.add_items
def history(self,items):
    publish(self,items)
    latest=self.get_items()[-1]
    if point=='history' and latest['role']=='tool' and latest['tool_call_id']=='c':os._exit(23)
DurableSession.add_items=history
for name,stop in [('begin','intent'),('claim','attempt'),('record','result')]:
    method=getattr(DurableSession,name)
    def hooked(self,*args,method=method,stop=stop,**options):
        value=method(self,*args,**options)
        if point==stop:os._exit(23)
        return value
    setattr(DurableSession,name,hooked)

schema={'type':'object','properties':{'name':{'type':'string'}},'required':['name']}
tool=Tool('read_page','Read a page',schema,read_page)
agent=Agent(client=ScriptedClient(dispatch),model='fixture',tools=[tool],context_window=55000,
            compact_at=.8,summarize_with_prefix=True)
children=ChildJournal(path/'children.sqlite',[ChildDefinition('reader','Read',agent,replay_safe=True)],parent='root')
responses=ResponseJournal(path/'responses.sqlite',scope='root')
models=ModelJournal(path/'models.sqlite',responses,scope='root',runtime_control=True)
child=children.admit('one','reader','Read pages a, b and c')['id']
if point=='none':
    models.recover_child(children,child,children.get(child)['input']['revision'],actor='host',reason='process joined')
result=models.activate_child(children,child,target='offline fixture',policy_version='v1')
with sqlite3.connect(backend) as db:
    kinds=[row[0] for row in db.execute('SELECT kind FROM requests')]
    reads=[row[0] for row in db.execute('SELECT name FROM reads')]
print(json.dumps({'answer':result['answer'],'kinds':kinds,'reads':reads,
    'steps':[step['state'] for step in models.steps(children,child)]}))
'''


@pytest.mark.parametrize('point,requests,reads', [
    ('before-bind', 0, 0), ('dispatch-control', 0, 0), ('response-control', 1, 0),
    ('intent', 1, 0), ('result', 1, 1),
    ('history', 3, 3), ('prefix-capture', 4, 3), ('transcript-capture', 5, 3),
])
def test_cold_owner_continues_the_same_context_control_path_after_real_process_death(tmp_path, point, requests, reads):
    crashed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), point],
                             capture_output=True, text=True, timeout=45)
    assert crashed.returncode == 23, crashed.stderr
    with sqlite3.connect(tmp_path / 'backend.sqlite') as db:
        assert db.execute('SELECT COUNT(*) FROM requests').fetchone()[0] == requests
        assert db.execute('SELECT COUNT(*) FROM reads').fetchone()[0] == reads
    if point == 'dispatch-control':
        with sqlite3.connect(tmp_path / 'models.sqlite') as db:
            assert db.execute('SELECT COUNT(*) FROM model_steps').fetchone()[0] == 0
            assert db.execute('SELECT COUNT(*) FROM model_controls WHERE step IS NOT NULL').fetchone()[0] == 0
    resumed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'none'],
                             capture_output=True, text=True, timeout=45)
    assert resumed.returncode == 0, resumed.stderr
    result = json.loads(resumed.stdout)
    assert result['answer'] == 'All three pages checked.'
    assert result['kinds'] == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    assert result['reads'] == ['a', 'b', 'c'] and result['steps'] == ['known'] * 6


@pytest.mark.parametrize('point,reads', [('attempt', []), ('effect', ['a'])])
def test_control_recovery_preserves_unsafe_tool_uncertainty(tmp_path, point, reads):
    crashed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), point],
                             capture_output=True, text=True, timeout=45)
    assert crashed.returncode == 23, crashed.stderr
    resumed = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'none'],
                             capture_output=True, text=True, timeout=45)
    assert resumed.returncode == 0, resumed.stderr
    result = json.loads(resumed.stdout)
    assert result['answer'] == 'A page read was interrupted; inspect the backend.'
    assert result['kinds'] == ['generation', 'generation'] and result['reads'] == reads
    assert result['steps'] == ['known', 'known']
