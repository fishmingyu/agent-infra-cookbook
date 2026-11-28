"""Cold reconciliation after actual process death at reservation, effect and phase/receipt boundaries."""

import json
import sqlite3
import subprocess
import sys

import pytest


WORKER = r'''
import json,os,sqlite3,sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from agent.ext.scheduling.tasks import DurableTasks,Workflow,Complete,Continue
from agent.ext.scheduling.scheduler import PhaseScheduler
path=Path(sys.argv[1]);point=sys.argv[2];safe=sys.argv[3]=='safe';now=float(sys.argv[4])
backend=path/'backend.sqlite'
with sqlite3.connect(backend) as db:db.execute('CREATE TABLE IF NOT EXISTS calls (phase TEXT)')
def run(task,cancel):
    if point=='running':os._exit(23)
    with sqlite3.connect(backend) as db:db.execute('INSERT INTO calls VALUES (?)',(task['phase'],))
    if point=='effect':os._exit(23)
    return Continue('finish',task['state'],until=110)
def finish(task):
    with sqlite3.connect(backend) as db:db.execute('INSERT INTO calls VALUES (?)',(task['phase'],))
    return Complete(42)
def open_tasks(cancel):
    return DurableTasks(path/'tasks.sqlite',[Workflow('demo',1,{'run':lambda task:run(task,cancel),'finish':finish},
        frozenset({'run','finish'} if safe else ()))],clock=lambda:now)
with open_tasks(Event()) as tasks:tasks.submit('a','demo','run',{})

advance=DurableTasks.advance
def advancing(self,*args,**options):
    result=advance(self,*args,**options)
    if point=='sleep' and result['status']=='sleeping':os._exit(23)
    if point=='complete' and result['status']=='completed':os._exit(23)
    return result
DurableTasks.advance=advancing
submit=ThreadPoolExecutor.submit
def submitting(self,*args,**options):
    if point=='reservation':os._exit(23)
    return submit(self,*args,**options)
ThreadPoolExecutor.submit=submitting
with PhaseScheduler(path/'scheduler.sqlite',open_tasks,scope='demo',workers=1) as scheduler:
    if point=='resume':
        before=scheduler.wake()
        for row in scheduler.attempts():
            if row['status']=='active' or row['status']=='finished' and row['checkpoint']['status']=='running':
                scheduler.reconcile(row['id'],row['revision'],actor='host',reason='previous process joined')
    else:before=None
    scheduler.poll();scheduler.wait(10)
    with open_tasks(Event()) as tasks:task=tasks.get('a')
    with sqlite3.connect(backend) as db:calls=[row[0] for row in db.execute('SELECT phase FROM calls')]
    print(json.dumps({'task':task,'calls':calls,'wake':scheduler.wake(),'before':before,
        'slots':[{'status':row['status'],'checkpoint':row['checkpoint']} for row in scheduler.attempts()]}))
'''


def worker(path, point, *, safe=True, now=100, status=0):
    run = subprocess.run([sys.executable, '-c', WORKER, str(path), point, 'safe' if safe else 'unsafe', str(now)],
                         capture_output=True, text=True, timeout=30)
    assert run.returncode == status, run.stderr
    return json.loads(run.stdout) if status == 0 else None


@pytest.mark.parametrize('point,calls', [('reservation', []), ('running', []), ('sleep', ['run'])])
def test_real_process_death_reconciles_reservation_and_phase_commit_gaps(tmp_path, point, calls):
    worker(tmp_path, point, status=23)
    with sqlite3.connect(tmp_path / 'backend.sqlite') as db:
        assert [row[0] for row in db.execute('SELECT phase FROM calls')] == calls
    result = worker(tmp_path, 'resume')
    assert not result['before']['active'] and len(result['before']['recovery']) == 1
    assert result['task']['status'] == 'sleeping' and result['calls'] == ['run']
    assert result['wake']['at'] == 110 and all(row['status'] != 'active' for row in result['slots'])
    done = worker(tmp_path, 'resume', now=110)
    assert done['task']['status'] == 'completed' and done['task']['result'] == 42
    assert done['calls'] == ['run', 'finish'] and done['wake']['at'] is None


@pytest.mark.parametrize('original,current', [(False, False), (False, True), (True, False)])
def test_lost_effect_requires_original_and_current_consent_after_real_process_exit(tmp_path, original, current):
    worker(tmp_path, 'effect', safe=original, status=23)
    result = worker(tmp_path, 'resume', safe=current)
    assert result['calls'] == ['run'] and result['task']['status'] == 'uncertain'
    assert result['task']['attempts'] == 1 and not result['wake']['active']
    assert result['wake']['blocked'] == [{'task': 'a', 'reason': 'uncertain'}]


def test_terminal_phase_survives_process_death_before_its_scheduler_receipt(tmp_path):
    sleeping = worker(tmp_path, 'normal')
    assert sleeping['task']['status'] == 'sleeping'
    worker(tmp_path, 'complete', now=110, status=23)
    done = worker(tmp_path, 'resume', now=110)
    assert done['task']['status'] == 'completed' and done['calls'] == ['run', 'finish']
    assert not done['wake']['active'] and done['wake']['recovery'] == []
    assert done['slots'][-1]['status'] == 'reconciled'
