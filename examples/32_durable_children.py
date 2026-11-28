"""Admit children before bounded dispatch; resume ordered follow-ups and acknowledge durable parent notices."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, SQLiteSession, Tool
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from examples._offline import sequence_chat, session_chat


def calculator():
    return ChildDefinition('calculator', 'Compute with the add tool',
                           Agent(client=ScriptedClient(session_chat()), compact_at=None,
                                 tools=[Tool('add', 'Add two numbers', {}, lambda a, b: a + b)]),
                           replay_safe=True, replay_safe_tools=frozenset({'add'}))


def main():
    with TemporaryDirectory() as directory:
        path = Path(directory)
        journal = ChildJournal(path / 'children.sqlite', [calculator()], parent='supervisor')
        first = journal.admit('calculation-a', 'calculator', 'Compute 2 + 3.')['id']
        second = journal.admit('calculation-b', 'calculator', 'Compute 2 + 3.')['id']
        print('admitted before dispatch:', journal.get(first)['status'])
        journal.send(first, 'follow-up', 'Add 3 to the previous result.')
        print('accepted inputs:', len(journal.inputs(first)))
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(journal.activate, [first, second]))
        print('first answers:', ', '.join(result['answer'] for result in results))
        # The host can disappear here; membership, the follow-up and known outcomes remain.
        reopened = ChildJournal(path / 'children.sqlite', [calculator()], parent='supervisor')
        print('reopened ready:', len(reopened.ready()))
        print('follow-up answer:', reopened.activate(first)['answer'])
        with SQLiteSession(path / 'parent.sqlite') as session:
            inbox = reopened.inbox(session)
            parent = Agent(client=ScriptedClient(sequence_chat(['All three outcomes are recorded.'])),
                           inbox=inbox, compact_at=None)
            result = parent.run('Collect the completed calculations.', session=session)
            print('parent notices:', sum(entry['role'] == 'notice' for entry in result.messages))
            print('after parent save:', len(inbox()))
        print('known outcomes:', ', '.join(child['status'] for child in reopened.children()))


if __name__ == '__main__':
    main()
