"""Recover an off-thread phase after its agent answer survives a failed sleeping checkpoint."""

from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event, Lock

from agent import Agent, ScriptedClient
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.ext.scheduling.scheduler import PhaseScheduler
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow
from examples._offline import response_record_chat


def demo(path, on_stage=None):
    path = Path(path)
    now, calls, lock = [100.0], [], Lock()
    entered, release = {key: Event() for key in ('a', 'b')}, Event()
    ledger = TokenLedger(path / 'tokens.sqlite', 'reports', 1000)

    def dispatch(**options):
        with lock:
            calls.append('model')
        return response_record_chat(**options)

    def open_reports():
        client = ScriptedClient(dispatch, on_attempt=ledger.observer('reports', estimate=lambda body: 1))
        agent = Agent(client=client, model='fixture', compact_at=None)
        children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read a report', agent,
                                replay_safe=True)], parent='reports')
        responses = ResponseJournal(path / 'responses.sqlite', scope='reports')
        models = ModelJournal(path / 'models.sqlite', responses, scope='reports', runtime_control=True)
        return children, models

    open_reports()

    def open_tasks(cancel):
        def calculate(task):
            entered[task['id']].set()
            if not release.wait(10):
                raise TimeoutError('the teaching phase was not released')
            children, models = open_reports()
            child = children.admit('report-' + task['id'], 'reader', 'Count samples for ' + task['id'])['id']
            outcomes = children.outcomes(child)
            result = outcomes[-1] if outcomes and outcomes[-1]['status'] == 'completed' else (
                models.activate_child(children, child, target='offline fixture', policy_version='reports-v1',
                                      cancel=cancel))
            if result['status'] != 'completed':
                raise RuntimeError('the child input needs explicit model/tool recovery')
            return Continue('finish', {'answer': result['answer']}, until=task['state']['deadline'])
        definition = Workflow('report', 1, {'calculate': calculate,
                              'finish': lambda task: Complete(task['state']['answer'])},
                              frozenset({'calculate', 'finish'}))
        return DurableTasks(path / 'tasks.sqlite', [definition], clock=lambda: now[0])

    def stage(name):
        if on_stage is not None:
            with open_tasks(Event()) as tasks:
                on_stage(name, tasks, scheduler, ledger.snapshot(), {'requests': len(calls), 'clock': now[0]})

    with open_tasks(Event()) as tasks:
        for id in ('a', 'b'):
            tasks.submit(id, 'report', 'calculate', {'deadline': 110.0})
        with sqlite3.connect(path / 'tasks.sqlite') as db:
            db.execute("CREATE TRIGGER fail_sleep BEFORE UPDATE ON phase_tasks "
                       "WHEN NEW.id='a' AND NEW.status='sleeping' "
                       "BEGIN SELECT RAISE(ABORT,'sleep checkpoint failed'); END")
    scheduler = PhaseScheduler(path / 'scheduler.sqlite', open_tasks, scope='reports', workers=2)
    try:
        admitted = scheduler.poll()
        if len(admitted) != 2 or not all(event.wait(10) for event in entered.values()):
            raise RuntimeError('the teaching phases did not start')
        stage('running')
        release.set()
        observed = {item['id']: item for item in scheduler.wait(10)}
        expected = {'type': 'IntegrityError', 'message': 'sleep checkpoint failed'}
        if (not all(item['done'] for item in observed.values())
                or observed[admitted[0]['id']]['error'] != expected
                or observed[admitted[1]['id']]['error'] is not None or len(calls) != 2):
            raise RuntimeError('the teaching invocation failed outside its intended checkpoint boundary')
        stage('failed')
    finally:
        release.set()
        scheduler.close()
    with sqlite3.connect(path / 'tasks.sqlite') as db:
        db.execute('DROP TRIGGER fail_sleep')

    scheduler = PhaseScheduler(path / 'scheduler.sqlite', open_tasks, scope='reports', workers=2)
    try:
        stage('reopen')
        slot = next(item for item in scheduler.attempts() if item['task'] == 'a')
        recovered = scheduler.reconcile(slot['id'], slot['revision'], actor='host', reason='old worker joined')
        stage('recover')
        scheduler.poll()
        scheduler.wait(10)
        wake = scheduler.wake()
        sleeping_slots = sum(item['status'] == 'active' for item in scheduler.attempts())
        stage('sleep')
        now[0] = 110.0
        stage('due')
        scheduler.poll()
        scheduler.wait(10)
        stage('complete')
        with open_tasks(Event()) as tasks:
            answers = {task['id']: task['result'] for task in tasks.tasks()}
        return {'workers': len(admitted), 'recovered': recovered['checkpoint']['status'], 'wake': wake['at'],
                'sleeping_slots': sleeping_slots, 'requests': len(calls), 'spent': ledger.snapshot()['spent'],
                'answers': answers}
    finally:
        scheduler.close()


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('initial workers:', result['workers'])
    print('recovered phase:', result['recovered'])
    print('persisted wake:', result['wake'])
    print('sleeping worker slots:', result['sleeping_slots'])
    print('physical model dispatches:', result['requests'])
    print('shared spent:', result['spent'])
    print('answers:', ', '.join(f'{key}={value}' for key, value in result['answers'].items()))


if __name__ == '__main__':
    main()
