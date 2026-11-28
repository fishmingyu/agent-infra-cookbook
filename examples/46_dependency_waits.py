"""Park an actual parent, run two ModelJournal-backed inputs on its one worker, then collect; always offline."""

from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from agent import Agent, ScriptedClient
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.ext.scheduling.scheduler import PhaseScheduler
from agent.ext.scheduling.task_children import ChildTask
from agent.ext.scheduling.tasks import Complete, DurableTasks, Wait, Workflow
from examples._offline import response_record_chat


def demo(directory):
    path, calls, stages = Path(directory), [], []
    ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 100_000)
    def answer(**body):
        calls.append('model')
        return response_record_chat(**body)
    agent = Agent(model='fixture', compact_at=None, client=ScriptedClient(
        answer, on_attempt=ledger.observer('child', estimate=lambda body: 1)))
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
        'counter', 'Count the samples', agent, replay_safe=True)], parent='phase-root', max_turns=1)
    responses = ResponseJournal(path / 'responses.sqlite', scope='phase-root')
    models = ModelJournal(path / 'models.sqlite', responses, scope='phase-root', runtime_control=True)
    bridge = ChildTask(children, models, target='offline fixture', policy_version='v1')

    def plan(task):
        with open_tasks(Event()) as tasks:
            for name in ('left', 'right'):
                bridge.admit(tasks, name, 'child', owner=task['id'], request_id=name,
                             agent='counter', prompt='Count the ' + name + ' samples')
        return Wait('collect', {}, ('left', 'right'))
    def collect(task):
        with open_tasks(Event()) as tasks:
            outcomes = tasks.wait_record(task['id'])['receipt']['outcomes']
        return Complete([item['result']['answer'] for item in outcomes])
    def open_tasks(cancel):
        def child(task):
            with open_tasks(cancel) as current:
                return bridge.run(current, task, cancel=cancel)
        return DurableTasks(path / 'tasks.sqlite', [
            Workflow('parent', 1, {'plan': plan, 'collect': collect}, frozenset({'plan', 'collect'})),
            Workflow('child', 1, {'run': child}, frozenset({'run'}))])

    with open_tasks(Event()) as tasks:
        tasks.submit('parent', 'parent', 'plan', {})
    with PhaseScheduler(path / 'scheduler.sqlite', open_tasks, scope='lesson', workers=1) as scheduler:
        for _ in range(4):
            admitted = scheduler.poll()
            if len(admitted) != 1:
                raise RuntimeError('the one-worker teaching phase was not admitted exactly once')
            observations = scheduler.wait(10)
            if any(not row['done'] or row['error'] is not None for row in observations):
                raise RuntimeError(str(observations))
            with open_tasks(Event()) as tasks:
                stages.append({'parent': tasks.get('parent')['status'],
                               'active_slots': sum(row['status'] == 'active' for row in scheduler.attempts())})
        with open_tasks(Event()) as tasks:
            result = tasks.get('parent')['result']
            selected = tasks.wait_record('parent')['receipt']['outcomes']
            identities = [row['result']['input_id'] for row in selected]
    return {'stages': stages, 'answer': result, 'calls': len(calls), 'inputs': len(set(identities)),
            'spent': ledger.snapshot()['spent']}


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('parent checkpoints:', ', '.join(row['parent'] for row in result['stages']))
    print('reserved slots after each phase:', ', '.join(str(row['active_slots']) for row in result['stages']))
    print('distinct accepted child inputs:', result['inputs'])
    print('physical model requests:', result['calls'])
    print('shared spent:', result['spent'])
    print('answers:', '; '.join(result['answer']))


if __name__ == '__main__':
    main()
