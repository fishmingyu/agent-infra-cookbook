"""Offline swarm scheduling: durable admission, two ready workers, verified join and uncertain-effect recovery."""

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.agents.coordination import Board
from examples._offline import swarm_chat


SOURCES = {'a': 'Source A', 'b': 'Source B', 'join': 'Source A + Source B'}


def open_board(root, now):
    return Board(root / 'board.sqlite', root / 'drafts', ['ada', 'bo'], lease_seconds=10,
                 clock=lambda: now, verify=lambda task, candidate: candidate['content'] == SOURCES.get(task['id']))


def crash_worker(root, id, now):
    """Commit an attempt, optionally make a non-transactional effect, then terminate without publishing."""
    with open_board(root, now) as board:
        board.claim('ada', id, 0)
        if id == 'send':
            (root / 'sent.txt').write_text('one external effect')
        os._exit(23)


def run_worker(root, worker, id, revision, now):
    with open_board(root, now) as board:
        admitted = board.claim(worker, id, revision)
        def read_evidence():
            text = (board.artifact('a')['content'] + ' + ' + board.artifact('b')['content']
                    if id == 'join' else SOURCES[id])
            return {'text': text}
        agent = Agent(model='offline', compact_at=None, tools=[*board.tools(worker),
            Tool('read_evidence', 'Read source evidence.', {'type': 'object', 'properties': {}}, read_evidence)],
            client=ScriptedClient(swarm_chat(id, admitted['revision'])))
        return agent.run('Claim, read and publish this task.').content


def crash(root, id, now):
    result = subprocess.run([sys.executable, '-m', 'examples.27_swarm_scheduling', '--worker', str(root), id, str(now)],
                            capture_output=True, timeout=10)
    if result.returncode != 23:
        raise RuntimeError(result.stderr.decode())


def main():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        with open_board(root, 100) as board:
            board.add('a', 'Read A', replay_safe=True)
            board.add('b', 'Read B', replay_safe=True)
            board.add('join', 'Compare A and B', needs=['a', 'b'], replay_safe=True)
            print('initial ready:', ', '.join(t['id'] for t in board.schedule() if t['ready']))
        crash(root, 'a', 100)
        with open_board(root, 111) as board:
            print('admitted attempts after crash:', len(board.attempts('a')))
            recovered = board.recover('a', 1)
            print('read-only recovery:', recovered['status'], 'revision', recovered['revision'])
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda item: run_worker(root, *item, 111), [('ada', 'a', 2), ('bo', 'b', 0)]))
            assert results == ['Published.', 'Published.']
        run_worker(root, 'bo', 'join', 0, 111)
        with open_board(root, 111) as board:
            print('verified result:', board.artifact('join')['content'])
            print('attempt outcomes:', ', '.join(a['status'] for a in board.attempts('a')))
            board.add('send', 'Send the report')
        crash(root, 'send', 111)
        with open_board(root, 122) as board:
            recovered = board.recover('send', 1)
            print('effect recovery:', recovered['status'], 'attempts', len(board.attempts('send')))
            print('external effect kept:', (root / 'sent.txt').exists())


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--worker':
        crash_worker(Path(sys.argv[2]), sys.argv[3], int(sys.argv[4]))
    else:
        main()
