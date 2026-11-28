"""Park a phase without a thread, reopen its journal and resume one offline agent conversation."""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.durable import DurableSession
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow
from examples._offline import session_chat


def calculation_workflow(client):
    """Reuse the admitted conversation answer if a crash separates its commit from the phase checkpoint."""
    def calculate(task):
        state = task['state']
        agent = Agent(client=client, tools=[Tool('add', 'Add two numbers', {}, lambda a, b: a + b)], compact_at=None)
        with DurableSession(state['conversation'], replay_safe={'add'}) as session:
            admitted = session.submit('calculate-v1', 'Compute 2 + 3.')
            answer = admitted['answer'] if admitted['status'] == 'completed' else session.resume(agent).content
        return Continue('finish', {'answer': answer}, until=state['deadline'])

    phases = {'calculate': calculate, 'finish': lambda task: Complete(task['state']['answer'])}
    return Workflow('calculation', 1, phases,
                    replay_safe=frozenset({'calculate', 'finish'}))


def main():
    now = [100.0]
    requests = []
    scripted = session_chat()

    def respond(**request):
        requests.append(request)
        return scripted(**request)

    with TemporaryDirectory() as directory:
        path = Path(directory)
        definition = calculation_workflow(ScriptedClient(respond))
        with DurableTasks(path / 'tasks.sqlite', [definition], clock=lambda: now[0]) as tasks:
            tasks.submit('sum', 'calculation', 'calculate',
                         {'conversation': str(path / 'conversation.sqlite'), 'deadline': 110.0})
            print('first phase:', tasks.advance('sum')['status'])
            print('next wake:', tasks.next_wake())
        # No process or Python stack needs to survive this interval.
        with DurableTasks(path / 'tasks.sqlite', [definition], clock=lambda: now[0]) as tasks:
            print('before deadline:', tasks.advance('sum')['status'])
            now[0] = 110.0
            print('due:', ', '.join(tasks.ready()))
            print('answer:', tasks.advance('sum')['result'])
            print('model requests:', len(requests))
            print('transitions:', ', '.join(event['action'] for event in tasks.events('sum')))


if __name__ == '__main__':
    main()
