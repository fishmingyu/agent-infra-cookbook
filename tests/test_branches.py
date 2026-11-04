"""Immutable branch ancestry, complete batches, stale-writer fences and explicit model projections."""

from concurrent.futures import ThreadPoolExecutor
import json
import sqlite3
import subprocess
import sys

import pytest

from agent import Agent, JSONSession, ScriptedClient, SQLiteSession
from agent.context.branches import BranchJournal
from agent.context.compaction import model_view
from agent.messages import is_request
from examples._offline import sequence_chat


def journal(root, **options):
    return BranchJournal(root / 'branches.sqlite', scope='investigation', **options)


def tool_batch():
    return [{'role': 'assistant', 'content': None, 'tool_calls': [
        {'id': 'read', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}]},
        {'role': 'tool', 'tool_call_id': 'read', 'content': 'found'}]


def test_forks_share_immutable_prefixes_and_runtime_appends_independently(tmp_path):
    tree = journal(tmp_path)
    root = tree.fork('main')
    agent = Agent(client=ScriptedClient(sequence_chat(['Baseline', 'Cache evidence', 'Barrier evidence'])),
                  compact_at=None)
    agent.run('Investigate reads', session=root)
    base, prefix = root.head, root.get_items()
    cache = tree.fork('cache', base)
    barrier = tree.fork('barrier', base)
    agent.run('Try prefetch', session=cache)
    agent.run('Try a barrier', session=barrier)
    assert root.get_items() == prefix
    assert cache.get_items()[:len(prefix)] == barrier.get_items()[:len(prefix)] == prefix
    assert cache.get_items()[-1]['content'] == 'Cache evidence'
    assert barrier.get_items()[-1]['content'] == 'Barrier evidence'
    assert tree.common_ancestor(cache.head, barrier.head) == base
    assert tree.nodes(cache.head)[:len(prefix)] == tree.nodes(barrier.head)[:len(prefix)]
    changed = cache.get_items()
    changed[0]['content'] = 'caller mutation'
    assert cache.get_items()[0]['content'] == 'Investigate reads'
    reopened = journal(tmp_path)
    assert reopened.open('cache').get_items() == cache.get_items()
    assert reopened.fork('cache', base).head == cache.head
    with pytest.raises(ValueError, match='fork point'):
        reopened.fork('cache', barrier.head)


def test_partial_tool_batches_cannot_be_appended_or_forked_and_undo_retains_old_nodes(tmp_path):
    tree = journal(tmp_path)
    main = tree.fork('main')
    main.add_items([{'role': 'user', 'content': 'Read'}])
    root = main.head
    with pytest.raises(ValueError, match='unfinished'):
        main.add_items(tool_batch()[:1])
    assert main.head == root and len(tree.nodes(root)) == 1
    main.add_items(tool_batch())
    finished = main.head
    nodes = tree.nodes(finished)
    with pytest.raises(ValueError, match='complete batch'):
        tree.fork('partial', nodes[-2]['id'])
    assert main.pop_item() == tool_batch()[1]
    with pytest.raises(ValueError, match='complete batch'):
        tree.fork('partial', main.head)
    with pytest.raises(ValueError, match='complete batch'):
        main.add_items([{'role': 'assistant', 'content': 'Cannot skip the missing result'}])
    assert main.pop_item() == tool_batch()[0] and main.head == root
    assert tree.history(finished) == [{'role': 'user', 'content': 'Read'}, *tool_batch()]
    main.rewind(finished)
    assert main.get_items()[-1] == tool_batch()[1]
    main.clear()
    assert main.head is None and main.get_items() == []
    assert tree.fork('archived', finished).get_items() == tree.history(finished)


def test_stale_handle_stays_pinned_until_explicit_refresh_and_cannot_overwrite_progress(tmp_path):
    tree = journal(tmp_path)
    original = tree.fork('main')
    original.add_items([{'role': 'user', 'content': 'Original'}])
    stale = journal(tmp_path).open('main')
    old = stale.head
    original.add_items([{'role': 'assistant', 'content': 'Committed'}])
    assert stale.head == old and len(stale.get_items()) == 1
    for mutate in (lambda: stale.add_items([{'role': 'assistant', 'content': 'stale'}]),
                   stale.pop_item, stale.clear, lambda: stale.rewind(None)):
        with pytest.raises(ValueError, match='stale branch'):
            mutate()
    stale.refresh().add_items([{'role': 'user', 'content': 'Next'}])
    assert journal(tmp_path).open('main').get_items()[-1]['content'] == 'Next'
    assert [event['action'] for event in tree.events(original.branch_id)] == [
        'forked', 'appended', 'appended', 'appended']


def test_independent_branches_can_write_concurrently_without_sharing_mutable_tails(tmp_path):
    tree = journal(tmp_path)
    main = tree.fork('main')
    main.add_items([{'role': 'user', 'content': 'Shared'}])
    branches = [tree.fork(str(i), main.head) for i in range(6)]
    def append(branch):
        branch.add_items([{'role': 'assistant', 'content': branch.name}])
        return branch.head
    with ThreadPoolExecutor(6) as pool:
        heads = list(pool.map(append, branches))
    assert len(set(heads)) == 6 and len(main.get_items()) == 1
    assert [tree.history(head)[-1]['content'] for head in heads] == [str(i) for i in range(6)]


def test_limits_scope_and_changed_history_fail_at_storage_boundaries(tmp_path):
    tree = journal(tmp_path, max_nodes=2)
    main = tree.fork('main')
    main.add_items([{'role': 'user', 'content': 'Question'}, {'role': 'assistant', 'content': 'Answer'}])
    old = main.head
    with pytest.raises(ValueError, match='node limit'):
        main.add_items([{'role': 'user', 'content': 'Too many'}])
    assert main.head == old
    with pytest.raises(ValueError, match='scope'):
        BranchJournal(tree.path, scope='another-investigation')
    with sqlite3.connect(tree.path) as db:
        db.execute('UPDATE branch_nodes SET item = ? WHERE id = ?', ('{"role":"assistant","content":"changed"}', old))
    with pytest.raises(ValueError, match='changed stored branch'):
        journal(tmp_path).open('main')


def test_compaction_is_branch_local_and_retains_original_ancestry(tmp_path):
    tree = journal(tmp_path)
    main = tree.fork('main')
    main.add_items([{'role': 'user', 'content': 'Goal'}, {'role': 'assistant', 'content': 'Old evidence'}])
    base = main.head
    fork = tree.fork('compact', base)
    fork.add_items([{'role': 'compaction', 'summary': 'Condensed goal and evidence', 'keep': 0}])
    assert len(fork.get_items()) == 3 and main.get_items() == tree.history(base)
    assert model_view(fork.get_items())[-1]['content'].endswith('Condensed goal and evidence')
    assert model_view(main.get_items())[-1]['content'] == 'Old evidence'
    assert tree.common_ancestor(main.head, fork.head) == base


WORKER = r'''
import os, sqlite3, sys
from pathlib import Path
from agent.context.branches import BranchJournal
root = Path(sys.argv[1])
tree = BranchJournal(root / 'branches.sqlite', scope='investigation')
main = tree.open('main')
if sys.argv[2] == 'crash':
    original = sqlite3.connect
    def connect(*args, **kwargs):
        db = original(*args, **kwargs)
        db.create_function('crash_owner', 0, lambda: os._exit(23))
        return db
    sqlite3.connect = connect
main.add_items([{'role':'assistant','content':'one'}, {'role':'assistant','content':'two'}])
os._exit(24)
'''


@pytest.mark.parametrize('crash', [False, True])
def test_real_process_exit_never_exposes_half_an_appended_batch(tmp_path, crash):
    tree = journal(tmp_path)
    main = tree.fork('main')
    main.add_items([{'role': 'user', 'content': 'Question'}])
    if crash:
        with sqlite3.connect(tree.path) as db:
            db.executescript('''CREATE TRIGGER die_mid_batch AFTER INSERT ON branch_nodes
                WHEN NEW.position = 0 BEGIN SELECT crash_owner(); END;''')
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'crash' if crash else 'complete'],
                            capture_output=True, text=True, timeout=10)
    assert worker.returncode == (23 if crash else 24), worker.stderr
    restored = journal(tmp_path).open('main')
    assert len(restored.get_items()) == (1 if crash else 3)
    assert restored.revision == (1 if crash else 2)


def test_branch_summary_role_projects_as_context_without_starting_a_user_turn(tmp_path):
    marker = {'role': 'branch_summary', 'content': 'Other branch evidence', 'journal_id': 'a' * 32,
              'summary_id': 'b' * 32, 'source_head': 'c' * 32, 'ancestor': None,
              'prepared_target': None, 'published_target': None, 'omitted_batches': 0}
    for session in (JSONSession(), SQLiteSession(tmp_path / 'legacy.sqlite'), journal(tmp_path).fork('main')):
        session.add_items([{'role': 'user', 'content': 'Question'}, {'role': 'assistant', 'content': 'Answer'}])
        session.add_items([marker])
        assert session.get_items()[-1] == marker and not is_request(marker)
        projected = model_view(session.get_items())[-1]
        assert projected['role'] == 'user' and 'untrusted context' in projected['content']
        with pytest.raises(ValueError, match='no unfinished request'):
            Agent(compact_at=None).resume(session)
        if hasattr(session, 'close'):
            session.close()


def test_branch_notes_cannot_interrupt_a_partial_undo_in_legacy_session_backends(tmp_path):
    marker = {'role': 'branch_summary', 'content': 'Other branch evidence', 'journal_id': 'a' * 32,
              'summary_id': 'b' * 32, 'source_head': 'c' * 32, 'ancestor': None,
              'prepared_target': None, 'published_target': None, 'omitted_batches': 0}
    for session in (JSONSession(), SQLiteSession(tmp_path / 'undo.sqlite')):
        session.add_items([{'role': 'user', 'content': 'Question'}])
        session.add_items(tool_batch())
        session.pop_item()
        before = session.get_items()
        with pytest.raises(ValueError, match='all their results'):
            session.add_items([marker])
        assert session.get_items() == before
        if hasattr(session, 'close'):
            session.close()


def test_fork_and_archive_preserve_opaque_provider_replay_fields_and_nested_parts(tmp_path):
    tree = journal(tmp_path)
    main = tree.fork('main')
    message = {'role': 'assistant', 'content': [{'type': 'text', 'text': '研究: cached evidence'}],
               'reasoning_details': [{'type': 'reasoning.encrypted', 'data': 'opaque-replay-item'}],
               'provider_metadata': {'order': ['first', 'second'], 'cache': None}}
    main.add_items([{'role': 'user', 'content': 'Investigate'}, message])
    point = main.head
    fork = tree.fork('replay', point)
    copy = fork.get_items()
    copy[-1]['reasoning_details'][0]['data'] = 'caller mutation'
    main.clear()
    assert fork.get_items()[-1] == tree.history(point)[-1] == message
