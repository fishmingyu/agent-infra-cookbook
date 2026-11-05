"""Record actual owner edges, parked waits, physical capacity and exact child-input collection for the lab."""

import argparse
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event

from agent import Agent, ScriptedClient
from agent.ext.budget import TokenLedger
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.model_steps import ModelJournal
from agent.ext.responses import ResponseJournal
from agent.ext.scheduler import PhaseScheduler
from agent.ext.task_children import ChildTask
from agent.ext.tasks import Complete, Continue, DurableTasks, Failed, Wait, Workflow
from examples._offline import response_record_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book/learn/dependency-waits-fixture.json'


class Experiment:
    """Own disposable offline services; each frame is a projection of public journal reads."""

    def __init__(self, path, key):
        self.path, self.key, self.frames, self.calls = path, key, [], []
        self.entered, self.release, self.parent_installed = Event(), Event(), True
        self.ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 10000)
        def answer(**body):
            self.calls.append('model')
            return response_record_chat(**body)
        agent = Agent(model='fixture', compact_at=None, client=ScriptedClient(
            answer, on_attempt=self.ledger.observer('child', estimate=lambda body: 1)))
        self.children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
            'counter', 'Count the samples', agent, replay_safe=True)], parent='root', max_turns=1)
        responses = ResponseJournal(path / 'responses.sqlite', scope='root')
        models = ModelJournal(path / 'models.sqlite', responses, scope='root', runtime_control=True)
        self.bridge = ChildTask(self.children, models, target='offline fixture', policy_version='v1')
        with self.open_tasks(Event()) as tasks:
            tasks.submit('parent', 'parent', 'plan', {})
        self.scheduler = self.open_scheduler()

    def open_scheduler(self):
        return PhaseScheduler(self.path / 'scheduler.sqlite', self.open_tasks, scope='lesson', workers=1)

    def open_tasks(self, cancel):
        def plan(task):
            self.calls.append('plan')
            with self.open_tasks(cancel) as tasks:
                for name in (('right', 'left') if self.key == 'fail-fast' else ('left', 'right')):
                    if self.key == 'fail-fast':
                        tasks.submit(name, 'child', 'run', {}, owner=task['id'])
                    else:
                        self.bridge.admit(tasks, name, 'child', owner=task['id'], request_id=name,
                                          agent='counter', prompt='Count the ' + name + ' samples')
            return Complete('The original parent answer') if self.key == 'held' else Wait(
                'collect', {}, ('left', 'right'), 'failFast' if self.key == 'fail-fast' else 'allSettled')
        def collect(task):
            self.calls.append('collect')
            with self.open_tasks(cancel) as tasks:
                outcomes = tasks.wait_record(task['id'])['receipt']['outcomes']
            result = {'statuses': [row['status'] for row in outcomes],
                      'answers': [row['result'].get('answer') if isinstance(row['result'], dict) else None
                                  for row in outcomes]}
            return Failed(result) if self.key == 'fail-fast' else Complete(result)
        def run(task):
            if self.key == 'fail-fast':
                return Failed('A known fixture failure') if task['id'] == 'left' else Continue('after', {}, until=1000)
            with self.open_tasks(cancel) as tasks:
                result = self.bridge.run(tasks, task, cancel=cancel)
            if task['id'] == 'left' and self.key in ('one-worker', 'cancelled', 'missing-end'):
                self.entered.set()
                if not self.release.wait(10):
                    raise TimeoutError('the teaching invocation was not released')
            return result
        definitions = [Workflow('child', 1, {'run': run, 'after': lambda task: Complete('late')},
                                frozenset({'run', 'after'}))]
        if self.parent_installed:
            definitions.append(Workflow('parent', 1, {'plan': plan, 'collect': collect},
                                        frozenset({'plan', 'collect'})))
        return DurableTasks(self.path / 'tasks.sqlite', definitions, clock=lambda: 100, max_attempts=3)

    def capture(self, title, note):
        slots = self.scheduler.attempts()
        aliases = {row['id']: f'w{i}' for i, row in enumerate(slots, 1)}
        with self.open_tasks(Event()) as tasks:
            rows = []
            for task in tasks.tasks():
                starts = [row['revision'] for row in tasks.events(task['id']) if row['action'] == 'started']
                claim = starts[-1] if starts else None
                end = tasks.invocation_end(task['id'], claim) if claim is not None else None
                rows.append({**{key: task[key] for key in ('id', 'phase', 'status', 'revision', 'attempts', 'until')},
                             'owner': task.get('owner'), 'cancel_requested': task.get('cancel_requested', False),
                             'outcome_status': task.get('outcome_status'), 'settled': tasks.settled(task['id']),
                             'claim': claim, 'invocation': aliases.get(tasks.invocation(task['id'], claim)),
                             'end': end['kind'] if end is not None else None})
            waiting = tasks.wait_record('parent')
            selection = None if waiting is None or waiting['receipt'] is None else [
                {**{key: row[key] for key in ('id', 'revision', 'status')},
                 'input': row['result'].get('input_id') if isinstance(row['result'], dict) else None,
                 'answer': row['result'].get('answer') if isinstance(row['result'], dict) else None}
                for row in waiting['receipt']['outcomes']]
            wake = self.scheduler.wake()
            inputs = []
            for task in tasks.tasks():
                if task.get('owner') == 'parent' and self.key != 'fail-fast':
                    state = task['state']
                    item = next(item for item in self.children.inputs(state['child']) if item['id'] == state['input'])
                    inputs.append({'task': task['id'], 'input': item['id'], 'status': item['status'],
                                   'answer': item['record'].get('answer') if item['record'] is not None else None})
            budget = self.ledger.snapshot()
            self.frames.append({'title': title, 'note': note, 'tasks': rows, 'inputs': inputs,
                'wait': None if waiting is None else {'revision': waiting['revision'],
                    'policy': waiting['spec']['policy'],
                    'on': [row['id'] for row in waiting['spec']['dependencies']], 'selection': selection},
                'slots': [{'id': aliases[row['id']], 'task': row['task'], 'status': row['status'],
                           'error': row['error']} for row in slots],
                'local': [{**row, 'id': aliases[row['id']]} for row in self.scheduler.local()],
                'wake': {**wake, 'recovery': [aliases[id] for id in wake['recovery']]},
                'requests': self.calls.count('model'), 'parent_invocations': self.calls.count('plan'),
                'parent_definition': 'parent' in tasks.workflows, 'parent_result': tasks.get('parent')['result'],
                'budget': {key: budget[key] for key in ('spent', 'held', 'uncertain')}})

    def step(self, *, error=False):
        admitted = self.scheduler.poll()
        if len(admitted) != 1:
            raise RuntimeError('expected one actual phase reservation')
        self.join(error=error)
        return admitted[0]

    def join(self, *, error=False):
        rows = self.scheduler.wait(10)
        if any(not row['done'] for row in rows) or bool(any(row['error'] for row in rows)) != error:
            raise RuntimeError(str(rows))

    def close(self):
        self.release.set()
        self.scheduler.close()


def record():
    cases = []
    with TemporaryDirectory() as directory:
        for key in ('one-worker', 'saved-output', 'cancelled', 'missing-end', 'held', 'fail-fast'):
            path = Path(directory) / key
            path.mkdir()
            experiment = Experiment(path, key)
            e = experiment
            try:
                e.capture('Only the parent is admitted',
                          'One worker is free. No child input or paid request exists yet.')
                e.step()
                e.capture('The parent commits and returns', 'The immutable owner edges are saved. '
                          'The parent is completing.' if key == 'held' else
                          'The parent is waiting; its handler ended, so the only worker is free.')
                if key == 'held':
                    e.scheduler.close()
                    e.parent_installed = False
                    e.scheduler = e.open_scheduler()
                    e.capture('Reopen without the parent handler',
                              'The decided answer stays held. Inspection calls no handler and finalizes nothing.')
                if key == 'saved-output':
                    with sqlite3.connect(path / 'tasks.sqlite') as db:
                        db.execute("CREATE TRIGGER fail_phase BEFORE UPDATE OF status ON phase_tasks "
                            "WHEN NEW.id='left' AND NEW.status='completed' "
                            "BEGIN SELECT RAISE(ABORT,'fixture phase write failed'); END")
                    slot = e.step(error=True)
                    e.capture('Child output survived the failed phase checkpoint',
                              'The accepted input completed and spent 7 fixture tokens. Its phase still says running.')
                    with sqlite3.connect(path / 'tasks.sqlite') as db:
                        db.execute('DROP TRIGGER fail_phase')
                    e.scheduler.close()
                    e.scheduler = e.open_scheduler()
                    e.capture('A cold host only reads',
                              'No local worker survived. The exact reservation needs recovery.')
                    receipt = e.scheduler.get(slot['id'])
                    e.scheduler.reconcile(slot['id'], receipt['revision'], actor='host', reason='old worker joined')
                    e.capture('Explicitly reconcile the matched phase',
                              'Replay consent requeues this phase. It grants no model retry or token settlement.')
                    e.step()
                    e.capture('Collect the original accepted input',
                              'The retried phase uses its saved child result. Physical model calls remain one.')
                elif key in ('one-worker', 'cancelled', 'missing-end'):
                    slot, = e.scheduler.poll()
                    if not e.entered.wait(10):
                        raise TimeoutError('the actual child invocation did not reach the gate')
                    e.capture('The only worker now belongs to left',
                              'Its model-backed input has completed. A fixture gate keeps the phase invocation live.')
                    if key != 'one-worker':
                        with e.open_tasks(Event()) as tasks:
                            revision = tasks.get('left')['revision']
                        e.scheduler.cancel('left', revision, actor='host', reason='withdraw the live owned child')
                        e.capture('Cancellation fences the checkpoint',
                                  'The phase is cancelled, but its invocation is live. '
                                  'Parent collection remains blocked.')
                    if key == 'missing-end':
                        with sqlite3.connect(path / 'tasks.sqlite') as db:
                            db.execute("CREATE TRIGGER fail_end BEFORE INSERT ON phase_ends WHEN NEW.task='left' "
                                       "BEGIN SELECT RAISE(ABORT,'fixture end write failed'); END")
                    e.release.set()
                    e.join(error=key != 'one-worker')
                    e.capture('The actual child invocation ends',
                              'Its late result cannot replace cancellation.' if key != 'one-worker' else
                              'The committed result and end receipt let the parent depend on this settled child.')
                    if key == 'missing-end':
                        with sqlite3.connect(path / 'tasks.sqlite') as db:
                            db.execute('DROP TRIGGER fail_end')
                        e.scheduler.close()
                        e.scheduler = e.open_scheduler()
                        e.capture('Finished capacity does not prove joined work',
                                  'The missing end receipt keeps left unsettled. wake lists the exact recovery handle.')
                        receipt = e.scheduler.get(slot['id'])
                        e.scheduler.reconcile(slot['id'], receipt['revision'], actor='host', reason='worker joined')
                        e.capture('Record the explicit stopped-owner join',
                                  'left now settles. Its error, started-attempt count '
                                  'and paid child output remain intact.')
                elif key == 'fail-fast':
                    e.step()
                    e.capture('right sleeps until 1000', 'A saved deadline consumes no worker. The parent still waits.')
                    e.step()
                    e.capture('left has a known failure',
                              'The failed join makes wake active now. It does not sleep until the sibling deadline.')
                    with e.open_tasks(Event()) as tasks:
                        tasks.reconcile_dependencies()
                    e.capture('Cancel only the selected owned sibling',
                              'right had no live invocation, so it settles. '
                              'The parent receives failed/cancelled results.')
                    e.step()
                else:
                    e.step()
                    e.capture('left completes from its accepted model input', 'The parent answer remains held.')
                if key != 'fail-fast':
                    e.step()
                    e.capture('right completes from its own input',
                              'Two distinct child inputs made two physical model requests; fixture spend is 14.')
                    with e.open_tasks(Event()) as tasks:
                        tasks.reconcile_dependencies()
                    e.capture('The host publishes the dependency decision',
                              'The held answer finalizes without its handler.' if key == 'held' else
                              'An ordered immutable selection and ready checkpoint '
                              'commit together. No model runs here.')
                    if key != 'held':
                        e.step()
                e.capture('The parent outcome is durable',
                          'Worker capacity, phase recovery and paid model records retain their independent meaning.')
            finally:
                e.close()
            title, question, answer, explanation = {
                'one-worker': ('One worker, two children',
                    'Can both children run if the waiting parent owns the only worker?',
                    'release', 'Commit a Wait and return. The parked parent keeps its checkpoint '
                    'and releases the worker.'),
                'saved-output': ('A child answer outlives its phase', 'Must phase recovery call that model again?',
                    'recover', 'Reconcile the stopped phase; its exact accepted child input already owns the answer.'),
                'cancelled': ('A cancelled child is still running',
                    'May the parent collect immediately after cancellation?',
                    'hold', 'The cancellation fences writes. Collection also needs the actual invocation to end.'),
                'missing-end': ('The worker ended; its end receipt was lost',
                    'Can a finished slot settle this dependency?',
                    'recover', 'Use the wake recovery handle and explicitly join the stopped claim; '
                    'capacity is insufficient.'),
                'held': ('The parent decided before its children',
                    'May a reopened host publish the held answer immediately?',
                    'hold', 'Keep the original outcome until owned work settles. The parent handler never runs again.'),
                'fail-fast': ('An owned sibling fails before the deadline',
                    'Must the parent sleep until the other child wakes?',
                    'cancel', 'failFast cancels only selected owned siblings '
                    'and still collects their settled outcomes.'),
            }[key]
            cases.append({'key': key, 'title': title, 'question': question, 'answer': answer,
                          'explanation': explanation, 'frames': e.frames})
    return {'version': 1, 'source': 'public offline Python journals; identities aliased; selected fields only',
            'cases': cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    data = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if options.check:
        if FIXTURE.read_text() != data:
            raise SystemExit('dependency wait fixture is stale')
    else:
        FIXTURE.write_text(data)
    print('dependency wait fixture checked' if options.check else 'dependency wait fixture written')


if __name__ == '__main__':
    main()
