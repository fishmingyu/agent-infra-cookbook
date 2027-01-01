from concurrent.futures import ThreadPoolExecutor
import json
import pytest
from agent import ToolRegistry
from agent.ext.agents.coordination import Board


def test_claim_has_one_winner_and_stale_publish_cannot_change_artifact_or_finish_task(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        board.add('shared', 'One claim')
        def claim(worker):
            try:
                return board.claim(worker, 'shared', 0)
            except ValueError:
                return None
        with ThreadPoolExecutor(2) as pool:
            claims = list(pool.map(claim, ['ada', 'bo']))
        assert sum(c is not None for c in claims) == 1
        owner = next(c['owner'] for c in claims if c)
        board.publish(owner, 'shared', 1, 'notes', 0, 'first')
        board.add('other', 'More work'); board.claim('bo', 'other', 0)
        with pytest.raises(ValueError, match='artifact conflict'):
            board.publish('bo', 'other', 1, 'notes', 0, 'lost update')
        assert board.artifact('notes')['content'] == 'first'
        assert next(t for t in board.tasks() if t['id'] == 'other')['status'] == 'running'
        board.publish('bo', 'other', 1, 'notes', 1, 'merged')
        assert board.artifact('notes')['revision'] == 2


def test_a_worker_refused_for_a_newer_revision_reads_it_with_its_own_tool_and_merges(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        board.add('intro', 'Intro'); board.add('appendix', 'Appendix')
        board.claim('ada', 'intro', 0); board.claim('bo', 'appendix', 0)
        board.publish('ada', 'intro', 1, 'report', 0, 'Intro')
        bo = ToolRegistry(board.tools('bo'))
        def call(tool, **arguments):
            return json.loads(bo.execute({'id': tool, 'function': {'name': tool,
                                                                   'arguments': json.dumps(arguments)}})['content'])
        refused = call('publish_task', id='appendix', revision=1, name='report', base_revision=0, content='Appendix')
        assert 'read_artifact' in refused['error']['message']
        latest = call('read_artifact', name='report')
        assert (latest['revision'], latest['content']) == (1, 'Intro')
        call('publish_task', id='appendix', revision=1, name='report', base_revision=latest['revision'],
             content=f"{latest['content']}\nAppendix")
        assert board.artifact('report') == {'name': 'report', 'revision': 2, 'content': 'Intro\nAppendix'}
        # A name that is not one comes back as an error, never as an artifact not yet published.
        for name in (5, ['report'], ''):
            assert 'artifact name' in call('read_artifact', name=name)['error']['message']


def test_the_board_compares_an_artifacts_revision_and_never_its_text(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        for worker, task in (('ada', 'intro'), ('bo', 'appendix'), ('bo', 'notes')):
            board.add(task, task); board.claim(worker, task, 0)
        board.publish('ada', 'intro', 1, 'report', 0, 'Intro')
        # A publication made from the newest revision is accepted though it leaves out what that one held.
        board.publish('bo', 'appendix', 1, 'report', 1, 'Appendix')
        assert board.artifact('report') == {'name': 'report', 'revision': 2, 'content': 'Appendix'}
        # Each artifact has revisions of its own, so one under another name meets no conflict.
        board.publish('bo', 'notes', 1, 'notes', 0, 'Notes')
        assert board.artifact('notes')['revision'] == 1


def test_bound_identity_isolation_and_explicit_mail_ack(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        board.draft('ada', 'same.txt', 'A'); board.draft('bo', 'same.txt', 'B')
        assert (board.workspace('ada') / 'same.txt').read_text() == 'A'
        with pytest.raises(ValueError, match='workspace'):
            board.draft('ada', '../bo/same.txt', 'bad')
        assert all('worker' not in t.parameters.get('properties', {}) for t in board.tools('ada'))
        id = board.send('bo', 'ada', 'merge')['id']
        assert board.mail('ada') == board.mail('ada') and board.mail('bo') == []
        with pytest.raises(ValueError, match='unknown mail'):
            board.ack('bo', id)
        board.ack('ada', id)
        assert board.mail('ada') == []


def test_a_worker_drafts_and_mails_with_its_own_tools(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        def call(worker, tool, **arguments):
            return json.loads(ToolRegistry(board.tools(worker)).execute(
                {'id': tool, 'function': {'name': tool, 'arguments': json.dumps(arguments)}})['content'])
        assert call('bo', 'write_draft', path='report.md', content='Appendix') == {'path': 'report.md', 'worker': 'bo'}
        assert (board.workspace('bo') / 'report.md').read_text() == 'Appendix'
        assert not (board.workspace('ada') / 'report.md').exists()
        # The sender is the worker whose tool it is, and a message stays until its reader acknowledges it.
        sent = call('bo', 'send_mail', to='ada', text='I added the appendix.')
        unread = [{'id': sent['id'], 'sender': 'bo', 'text': 'I added the appendix.'}]
        assert call('ada', 'read_mail') == unread and call('ada', 'read_mail') == unread
        assert call('ada', 'ack_mail', id=sent['id']) == {'acked': sent['id']}
        assert call('ada', 'read_mail') == []


def test_sibling_workspace_alias_is_rejected(tmp_path):
    root = tmp_path / 'drafts'; root.mkdir()
    (root / 'bo').mkdir()
    (root / 'ada').symlink_to(root / 'bo', target_is_directory=True)
    with pytest.raises(ValueError, match='alias'):
        Board(tmp_path / 'db', root, ['ada', 'bo'])


def test_only_the_owner_at_its_revision_publishes_or_releases_and_a_released_owner_cannot_publish(tmp_path):
    with Board(tmp_path / 'db', tmp_path / 'drafts', ['ada', 'bo']) as board:
        board.add('task', 'Write notes')
        claimed = board.claim('ada', 'task', 0)
        with pytest.raises(ValueError, match='owner'):
            board.publish('bo', 'task', claimed['revision'], 'notes', 0, 'not mine')
        with pytest.raises(ValueError, match='owner'):
            board.release('bo', 'task', claimed['revision'])
        released = board.release('ada', 'task', claimed['revision'])
        assert board.tasks()[0] == {'id': 'task', 'description': 'Write notes', 'owner': None,
                                    'revision': released['revision'], 'status': 'pending'}
        with pytest.raises(ValueError, match='owner'):
            board.publish('ada', 'task', claimed['revision'], 'notes', 0, 'stale')
        reclaimed = board.claim('bo', 'task', released['revision'])
        board.publish('bo', 'task', reclaimed['revision'], 'notes', 0, 'from bo')
        assert board.artifact('notes') == {'name': 'notes', 'revision': 1, 'content': 'from bo'}


def test_concurrent_publishes_from_one_base_have_one_winner(tmp_path):
    workers = [f'w{i}' for i in range(8)]
    boards = [Board(tmp_path / 'db', tmp_path / 'drafts', workers) for _ in workers]  # a connection per worker
    try:
        for i, worker in enumerate(workers):
            boards[0].add(f't{i}', 'Write the summary')
        claims = [board.claim(worker, f't{i}', 0) for i, (board, worker) in enumerate(zip(boards, workers))]
        def publish(i):
            try:
                return boards[i].publish(workers[i], f't{i}', claims[i]['revision'], 'summary', 0, workers[i])
            except ValueError:
                return None
        with ThreadPoolExecutor(len(workers)) as pool:
            published = [r for r in pool.map(publish, range(len(workers))) if r is not None]
        assert len(published) == 1
        assert boards[0].artifact('summary')['content'] == workers[int(published[0]['id'][1:])]
        assert sum(task['status'] == 'completed' for task in boards[0].tasks()) == 1
    finally:
        for board in boards:
            board.close()
