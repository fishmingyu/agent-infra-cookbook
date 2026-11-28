"""Persist user inputs, stop after initial delivery, then reopen and distinguish steering from follow-up."""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.inputs import InputJournal
from examples._offline import interactive_chat


def main():
    with TemporaryDirectory() as directory:
        path = Path(directory) / 'inputs.sqlite'
        queue = InputJournal(path, scope='lesson')
        queue.enqueue('root', 'Read both sources')
        queue.enqueue('root', 'Read both sources')
        effects, requests = [], []

        def read_a():
            effects.append('A')
            queue.enqueue('steer', 'Keep the answer brief', mode='steering')
            queue.enqueue('follow', 'Summarise the answer')
            return 'A'

        agent = Agent(model='offline', compact_at=None, client=ScriptedClient(interactive_chat(requests)), tools=[
            Tool('read_a', 'Read source A', {}, read_a),
            Tool('read_b', 'Read source B', {}, lambda: effects.append('B') or 'B')])
        initial = queue.stream(agent)
        print('first delivery:', next(initial)['message']['request_id'])
        initial.close()
        print('requests before reopen:', len(requests))
        reopened = InputJournal(path, scope='lesson')
        result = reopened.run(agent)
        print('request order:', ' -> '.join(requests))
        print('tool effects:', ', '.join(effects))
        print('input receipts:', ', '.join(m['request_id'] for m in reopened.history() if m['role'] == 'input'))
        print('answer:', result.content)
        print('idle activation:', reopened.run(agent))


if __name__ == '__main__':
    main()
