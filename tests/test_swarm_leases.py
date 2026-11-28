"""A task's readiness and ownership survive process loss; unknown effects never become an automatic retry."""

from concurrent.futures import ThreadPoolExecutor
import sqlite3
import selectors
import subprocess
import sys
import threading

import pytest

from agent import Agent, ScriptedClient, ToolRegistry
from agent.errors import Cancelled
from agent.ext.agents.coordination import Board
from examples._offline import sequence_chat


def open_board(path, now, *, verify=None, lease=10):
    return Board(path / 'board.sqlite', path / 'drafts', ['ada', 'bo'],
                 lease_seconds=lease, clock=lambda: now[0], verify=verify)


def task(board, id):
    return next(t for t in board.schedule() if t['id'] == id)


def test_dependencies_and_verification_release_only_the_ready_subgraph(tmp_path):
    now = [100]
    with open_board(tmp_path, now, verify=lambda t, a: a['content'] == 'checked') as board:
        board.add('source', 'Read source', replay_safe=True)
        board.add('independent', 'Other source', replay_safe=True)
        board.add('join', 'Compare sources', needs=['source', 'independent'])
        assert {t['id'] for t in board.schedule() if t['ready']} == {'source', 'independent'}
        with pytest.raises(ValueError, match='dependencies'):
            board.claim('ada', 'join', 0)
        board.claim('ada', 'source', 0)
        with pytest.raises(ValueError, match='verification'):
            board.publish('ada', 'source', 1, 'source', 0, 'plausible but unchecked')
        assert board.artifact('source')['revision'] == 0 and not task(board, 'join')['ready']
        board.publish('ada', 'source', 1, 'source', 0, 'checked')
        assert not task(board, 'join')['ready']
        board.claim('bo', 'independent', 0)
        board.publish('bo', 'independent', 1, 'independent', 0, 'checked')
        assert task(board, 'join')['ready']
        board.claim('bo', 'join', 0)
        assert board.attempts('join')[0]['revision'] == 1


def test_admission_rejects_unknown_dependencies_without_leaving_a_task(tmp_path):
    with open_board(tmp_path, [100]) as board:
        with pytest.raises(ValueError, match='existing'):
            board.add('a', 'Unknown dependency', needs=['future'])
        with pytest.raises(ValueError, match='existing'):
            board.add('self', 'Cycle', needs=['self'])
        assert board.tasks() == []
        board.add('a', 'Root')
        board.add('b', 'Child', needs=['a', 'a'])
        assert task(board, 'b')['needs'] == ['a']


def test_verification_requirement_survives_a_connection_without_the_callback(tmp_path):
    with open_board(tmp_path, [100], verify=lambda t, a: a['content'] == 'checked') as host:
        host.add('a', 'Must be checked')
        host.claim('ada', 'a', 0)
    with open_board(tmp_path, [100]) as worker:
        with pytest.raises(ValueError, match='requires a configured'):
            worker.publish('ada', 'a', 1, 'result', 0, 'unverified')
        assert worker.artifact('result')['content'] is None


def test_verifier_failure_and_expiry_during_verification_publish_nothing(tmp_path):
    now = [100]
    def verify(t, a):
        if a['content'] == 'error':
            raise RuntimeError('verifier unavailable')
        now[0] = 110
        return True
    with open_board(tmp_path, now, verify=verify) as board:
        board.add('a', 'Check')
        board.claim('ada', 'a', 0)
        with pytest.raises(RuntimeError, match='unavailable'):
            board.publish('ada', 'a', 1, 'result', 0, 'error')
        assert board.artifact('result')['revision'] == 0
        with pytest.raises(ValueError, match='expired'):
            board.publish('ada', 'a', 1, 'result', 0, 'too late')
        assert board.artifact('result')['revision'] == 0 and task(board, 'a')['status'] == 'running'


def test_unexpired_renewal_keeps_the_fence_and_expired_renewal_cannot_resurrect_it(tmp_path):
    now = [100]
    with open_board(tmp_path, now) as board:
        board.add('a', 'Read', replay_safe=True)
        board.claim('ada', 'a', 0)
        now[0] = 109
        assert board.renew('ada', 'a', 1) == {'id': 'a', 'revision': 1, 'deadline': 119}
        with pytest.raises(ValueError, match='expired lease'):
            board.recover('a', 1)
        now[0] = 119
        for operation in (lambda: board.renew('ada', 'a', 1), lambda: board.release('ada', 'a', 1),
                          lambda: board.publish('ada', 'a', 1, 'result', 0, 'late')):
            with pytest.raises(ValueError, match='expired'):
                operation()
        assert board.recover('a', 1)['status'] == 'pending'
        board.claim('ada', 'a', 2)  # same worker, new revision: old identity alone grants nothing
        with pytest.raises(ValueError, match='owner'):
            board.publish('ada', 'a', 1, 'result', 0, 'old generation')
        board.publish('ada', 'a', 3, 'result', 0, 'new generation')
        assert [a['status'] for a in board.attempts('a')] == ['expired', 'completed']


@pytest.mark.parametrize('retry', [False, True])
def test_unknown_effect_requires_a_recorded_host_decision_and_never_releases_dependents(tmp_path, retry):
    now = [100]
    with open_board(tmp_path, now) as board:
        board.add('send', 'Send an email')
        board.add('followup', 'Follow up', needs=['send'])
        board.claim('ada', 'send', 0)
        with pytest.raises(ValueError, match='reconciliation'):
            board.release('ada', 'send', 1)
        now[0] = 110
        recovered = board.recover('send', 1)
        assert recovered == {'id': 'send', 'revision': 2, 'status': 'uncertain'}
        assert not task(board, 'send')['ready'] and not task(board, 'followup')['ready']
        with pytest.raises(ValueError, match='conflict'):
            board.claim('bo', 'send', 2)
        assert not {'recover', 'resolve', 'cancel'} & {t.name for t in board.tools('ada')}
        with pytest.raises(ValueError):
            board.resolve('send', 1, retry=retry, actor='operator')
        result = board.resolve('send', 2, retry=retry, actor='operator')
        assert result['status'] == ('pending' if retry else 'failed')
        assert not task(board, 'followup')['ready']
    with open_board(tmp_path, now) as reopened:
        assert reopened.resolutions('send') == [{'revision': 2, 'actor': 'operator', 'retry': retry}]


def test_model_arguments_cannot_override_identity_replay_or_verification_policy(tmp_path):
    with open_board(tmp_path, [100], verify=lambda t, a: False) as board:
        board.add('a', 'Checked work')
        board.claim('ada', 'a', 0)
        registry = ToolRegistry(board.tools('ada'))
        result = registry.execute({'id': 'spoof', 'function': {'name': 'publish_task', 'arguments':
            '{"id":"a","revision":1,"name":"result","base_revision":0,"content":"bad","verified":true}'}})
        assert 'error' in result['content'] and board.artifact('result')['revision'] == 0
        result = registry.execute({'id': 'spoof', 'function': {'name': 'recover', 'arguments':
            '{"id":"a","revision":1,"replay_safe":true}'}})
        assert 'error' in result['content'] and task(board, 'a')['status'] == 'running'


def test_failure_and_cancellation_block_dependencies_and_fence_late_results(tmp_path):
    with open_board(tmp_path, [100]) as board:
        for id in ('failed', 'cancelled', 'unstarted'):
            board.add(id, 'Work')
            board.add(id + '-child', 'Depends', needs=[id])
        board.claim('ada', 'failed', 0)
        board.fail('ada', 'failed', 1, 'source is unavailable')
        board.claim('bo', 'cancelled', 0)
        board.cancel('cancelled', 1)
        board.cancel('unstarted', 0)
        assert board.attempts('failed')[0]['detail'] == 'source is unavailable'
        assert board.attempts('cancelled')[0]['status'] == 'cancel_requested'
        assert board.attempts('unstarted') == []
        assert not any(t['ready'] for t in board.schedule())
        with pytest.raises(ValueError, match='owner'):
            board.publish('bo', 'cancelled', 1, 'late', 0, 'done after cancellation')


def test_a_cancelled_agent_cannot_publish_after_its_verifier_returns(tmp_path):
    cancel = threading.Event()
    def verify(t, a):
        cancel.set()
        return True
    with open_board(tmp_path, [100], verify=verify) as board:
        board.add('a', 'Check')
        board.claim('ada', 'a', 0)
        agent = Agent(model='offline', tools=board.tools('ada'), compact_at=None,
            client=ScriptedClient(sequence_chat([[('publish_task', {'id': 'a', 'revision': 1,
                'name': 'result', 'base_revision': 0, 'content': 'checked'})], 'done'])))
        with pytest.raises(Cancelled):
            agent.run('Publish', cancel=cancel)
        assert board.artifact('result')['content'] is None
        assert board.attempts('a')[0]['status'] == 'running'


def test_atomic_admission_and_publication_survive_storage_errors(tmp_path):
    with open_board(tmp_path, [100]) as board:
        board.add('a', 'Atomic work')
        connection = sqlite3.connect(tmp_path / 'board.sqlite')
        try:
            connection.executescript('''CREATE TRIGGER reject_attempt BEFORE INSERT ON board_attempts
                BEGIN SELECT RAISE(ABORT, 'storage failure'); END;''')
            with pytest.raises(sqlite3.DatabaseError, match='storage failure'):
                board.claim('ada', 'a', 0)
            assert task(board, 'a')['status'] == 'pending' and board.attempts('a') == []
            connection.executescript('DROP TRIGGER reject_attempt;')
            board.claim('ada', 'a', 0)
            connection.executescript('''CREATE TRIGGER reject_settlement BEFORE UPDATE ON board_attempts
                BEGIN SELECT RAISE(ABORT, 'storage failure'); END;''')
            with pytest.raises(sqlite3.DatabaseError, match='storage failure'):
                board.publish('ada', 'a', 1, 'result', 0, 'content')
            assert board.artifact('result')['revision'] == 0 and task(board, 'a')['status'] == 'running'
            connection.executescript('DROP TRIGGER reject_settlement;')
            board.publish('ada', 'a', 1, 'result', 0, 'content')
            assert board.attempts('a')[0]['status'] == 'completed'
        finally:
            connection.close()


def test_two_process_connections_cannot_recover_the_same_expired_revision_twice(tmp_path):
    now = [100]
    boards = [open_board(tmp_path, now) for _ in range(2)]
    try:
        boards[0].add('a', 'Read', replay_safe=True)
        boards[0].claim('ada', 'a', 0)
        now[0] = 110
        def recover(board):
            try:
                return board.recover('a', 1)
            except ValueError:
                return None
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(recover, boards))
        assert len([r for r in results if r]) == 1
        assert task(boards[0], 'a')['revision'] == 2
    finally:
        for board in boards:
            board.close()


def test_existing_unleased_database_is_not_silently_assigned_a_deadline(tmp_path):
    with sqlite3.connect(tmp_path / 'board.sqlite') as db:
        db.executescript('''CREATE TABLE board_tasks (id TEXT PRIMARY KEY, description TEXT,
            owner TEXT, revision INTEGER, status TEXT);
            INSERT INTO board_tasks VALUES ('old', 'Existing claim', 'ada', 1, 'running');''')
    with open_board(tmp_path, [100]) as board:
        assert task(board, 'old')['deadline'] is None
        with pytest.raises(ValueError, match='expired lease'):
            board.recover('old', 1)
        board.publish('ada', 'old', 1, 'result', 0, 'legacy publication')
        assert board.artifact('result')['content'] == 'legacy publication'


WORKER = r'''
import os, sys
from pathlib import Path
from agent.ext.agents.coordination import Board
root = Path(sys.argv[1])
with Board(root / 'board.sqlite', root / 'drafts', ['ada', 'bo'], lease_seconds=10, clock=lambda: 100) as board:
    claim = board.claim('ada', 'a', 0)
    if sys.argv[2] == 'crash':
        (root / 'external-effect').write_text('happened')
        os._exit(23)
    print('admitted', flush=True)
    sys.stdin.readline()
    try:
        board.publish('ada', 'a', claim['revision'], 'result', 0, 'old process')
    except ValueError:
        print('fenced', flush=True)
'''


@pytest.mark.parametrize('replay_safe', [False, True])
def test_real_process_loss_preserves_admission_and_honors_the_host_replay_policy(tmp_path, replay_safe):
    with open_board(tmp_path, [100]) as board:
        board.add('a', 'External operation', replay_safe=replay_safe)
    child = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'crash'], timeout=10, capture_output=True)
    assert child.returncode == 23, child.stderr.decode()
    with open_board(tmp_path, [110]) as board:
        assert board.attempts('a') == [{'revision': 1, 'worker': 'ada', 'deadline': 110,
                                       'status': 'running', 'detail': None}]
        assert board.recover('a', 1)['status'] == ('pending' if replay_safe else 'uncertain')
        assert (tmp_path / 'external-effect').read_text() == 'happened'
        assert board.artifact('result')['revision'] == 0


def test_an_old_live_process_is_fenced_after_another_worker_publishes(tmp_path):
    with open_board(tmp_path, [100]) as board:
        board.add('a', 'Read-only work', replay_safe=True)
    child = subprocess.Popen([sys.executable, '-c', WORKER, str(tmp_path), 'wait'],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            assert selector.select(timeout=10), 'worker did not admit the task in time'
            assert child.stdout.readline().strip() == 'admitted'
        with open_board(tmp_path, [110]) as board:
            board.recover('a', 1)
            board.claim('bo', 'a', 2)
            board.publish('bo', 'a', 3, 'result', 0, 'new process')
        output, error = child.communicate('\n', timeout=10)
        assert child.returncode == 0 and output.strip() == 'fenced', error
        with open_board(tmp_path, [110]) as board:
            assert board.artifact('result')['content'] == 'new process'
            assert [a['status'] for a in board.attempts('a')] == ['expired', 'completed']
    finally:
        if child.poll() is None:
            child.kill()
            child.communicate(timeout=10)
