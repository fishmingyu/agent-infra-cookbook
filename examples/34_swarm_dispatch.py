"""Persist worker slots, reopen unstarted admissions, then dispatch a verified source DAG offline."""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.agents.coordination import Board
from agent.ext.scheduling.swarm_dispatch import Swarm
from examples._offline import swarm_dispatch_chat


EXPECTED = {'a': 'Source A', 'b': 'Source B', 'join': 'Source A + Source B'}


def open_swarm(root):
    board = Board(root / 'board.sqlite', root / 'drafts', ['ada', 'bo'], lease_seconds=30,
                  verify=lambda task, candidate: candidate['content'] == EXPECTED[task['id']])
    children = ChildJournal(root / 'children.sqlite', [ChildDefinition(
        'reader', 'Read source evidence', Agent(client=ScriptedClient(swarm_dispatch_chat), compact_at=None),
        replay_safe=True)], parent='research')
    return Swarm(root / 'swarm.sqlite', board, children, {'ada': 'reader', 'bo': 'reader'}, capacity=2)


def main():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        swarm = open_swarm(root)
        with swarm.board:
            for task in ('a', 'b', 'join'):
                swarm.board.add(task, 'Read ' + task, needs=['a', 'b'] if task == 'join' else (), replay_safe=True)
                swarm.register(task, 'reader')
            print('reserved before dispatch:', len(swarm.prepare()))
            print('children before dispatch:', len(swarm.children.children()))
        reopened = open_swarm(root)
        with reopened.board:
            print('slots still held after reopen:', sum(row['status'] != 'released' for row in reopened.dispatches()))
            completed = reopened.run_ready()
            print('verified task states:', ', '.join(row['status'] for row in reopened.board.tasks()))
            print('dependency result:', reopened.board.artifact('join')['content'])
            print('persistent children:', len(reopened.children.children()))
            print('released slots:', sum(row['status'] == 'released' for row in completed))
            print('publication receipts:', sum(reopened.board.publication(row['task'],
                  row['intent']['expected_revision'] + 1) is not None for row in completed))


if __name__ == '__main__':
    main()
