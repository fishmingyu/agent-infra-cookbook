"""Persistent source identities and atomic typed compaction receipts across all durable Session backends."""

from contextlib import ExitStack
from copy import deepcopy
import sqlite3

import pytest

from agent import SQLiteSession
from agent.context.branches import BranchJournal
from agent.context.compaction import model_view
from agent.ext.long_running.durable import DurableSession
from agent.messages import notice

JOURNAL = 'a' * 32
HISTORY = [{'role': 'user', 'content': 'Study the old evidence'},
           {'role': 'assistant', 'content': 'Old evidence. ' * 50},
           {'role': 'user', 'content': 'Continue the investigation'}]
MARKER = {'role': 'compaction', 'summary': 'Old evidence retained.', 'keep': 1}


@pytest.fixture(params=['sqlite', 'durable', 'branch'])
def sources(request, tmp_path):
    with ExitStack() as stack:
        def open_source(name='one'):
            if request.param == 'sqlite':
                return stack.enter_context(SQLiteSession(tmp_path / 'source.sqlite', name))
            if request.param == 'durable':
                return stack.enter_context(DurableSession(tmp_path / (name + '.sqlite')))
            tree = BranchJournal(tmp_path / 'source.sqlite', scope='source')
            return tree.fork(name)
        source = open_source()
        source.add_items(HISTORY)
        yield source, open_source


def publish(source, identity, snapshot=HISTORY, marker=MARKER):
    return source.publish_compaction(JOURNAL, 'job-1', snapshot, marker, source_identity=identity)


def test_receipt_and_marker_commit_together_and_later_whole_batches_remain(sources):
    source, reopen = sources
    assert source.compaction_receipt(JOURNAL, 'job-1') is None
    identity = source.compaction_identity()
    call = {'id': 'x', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}
    source.add_items([notice('Fresh evidence')])
    source.add_items([{'role': 'assistant', 'content': None, 'tool_calls': [call]},
                      {'role': 'tool', 'tool_call_id': 'x', 'content': 'New result'}])
    record = publish(source, identity)
    assert record['status'] == 'published' and record['position'] == 6
    assert record['marker']['keep'] == 4 and record['marker']['added'] == 3
    assert record['marker']['receipt']['journal_id'] == JOURNAL
    assert source.compaction_receipt(JOURNAL, 'job-1') == record
    source.add_items([{'role': 'assistant', 'content': 'Finished from the new result.'}])
    with_history = source.get_items()
    restored = reopen()
    assert restored.compaction_identity() == identity
    assert restored.compaction_receipt(JOURNAL, 'job-1') == record
    assert publish(restored, identity) == record and restored.get_items() == with_history
    assert sum(item['role'] == 'compaction' for item in with_history) == 1
    assert all('receipt' not in item for item in model_view(with_history))


def test_a_summary_that_utf_8_cannot_hold_is_published(tmp_path):
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items(HISTORY)
        record = publish(source, source.compaction_identity(), marker={**MARKER, 'summary': 'Half an emoji: \ud83d'})
        assert record['status'] == 'published' and source.get_items()[-1] == record['marker']


def test_matching_text_in_another_source_does_not_grant_publication_authority(sources):
    source, reopen = sources
    identity = source.compaction_identity()
    other = reopen('two')
    other.add_items(HISTORY)
    assert other.get_items() == source.get_items()
    with pytest.raises(ValueError, match='different source storage identity'):
        publish(other, identity)
    assert other.get_items() == HISTORY and other.compaction_receipt(JOURNAL, 'job-1') is None


def test_discarded_stale_job_does_not_resurrect_after_a_source_reset(sources):
    source, _ = sources
    identity = source.compaction_identity()
    if isinstance(source, DurableSession):
        with pytest.raises(ValueError, match='cannot be cleared'):
            source.clear()
        assert source.get_items() == HISTORY
        assert publish(source, identity)['status'] == 'published'
        return
    source.clear()
    stale = publish(source, identity)
    assert stale['status'] == 'stale' and stale['marker'] is None
    source.add_items(HISTORY)
    assert publish(source, identity) == stale and source.get_items() == HISTORY


def test_newer_compaction_supersedes_a_job_even_after_the_new_marker_is_undone(sources):
    source, _ = sources
    identity = source.compaction_identity()
    source.add_items([{'role': 'compaction', 'summary': 'A newer host summary.', 'keep': 1}])
    discarded = publish(source, identity)
    assert discarded['status'] == 'superseded'
    if isinstance(source, DurableSession):
        with pytest.raises(ValueError, match='cannot be popped'):
            source.pop_item()
        assert publish(source, identity) == discarded
        return
    source.pop_item()
    assert publish(source, identity) == discarded and source.get_items() == HISTORY


def test_undoing_a_published_marker_requires_reconciliation_instead_of_duplicate_publication(sources):
    source, _ = sources
    identity = source.compaction_identity()
    record = publish(source, identity)
    if isinstance(source, DurableSession):
        with pytest.raises(ValueError, match='cannot be popped'):
            source.pop_item()
        assert source.compaction_receipt(JOURNAL, 'job-1') == record
        assert publish(source, identity) == record
        return
    source.pop_item()
    with pytest.raises(ValueError, match='changed or disappeared'):
        source.compaction_receipt(JOURNAL, 'job-1')
    with pytest.raises(ValueError, match='changed or disappeared'):
        publish(source, identity)
    assert source.get_items() == HISTORY


def test_real_receipt_write_failure_rolls_back_the_marker_and_branch_cursor(sources):
    source, _ = sources
    identity = source.compaction_identity()
    with sqlite3.connect(identity['path']) as db:
        db.execute("CREATE TRIGGER fail_publication BEFORE INSERT ON compaction_publications "
                   "BEGIN SELECT RAISE(ABORT,'receipt write failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='receipt write failed'):
        publish(source, identity)
    assert source.get_items() == HISTORY and source.compaction_receipt(JOURNAL, 'job-1') is None
    with sqlite3.connect(identity['path']) as db:
        db.execute('DROP TRIGGER fail_publication')
    assert publish(source, identity)['status'] == 'published'
    assert len(source.get_items()) == len(HISTORY) + 1


def test_a_job_id_cannot_publish_a_different_marker(sources):
    source, _ = sources
    identity = source.compaction_identity()
    publish(source, identity)
    with pytest.raises(ValueError, match='different frozen intent'):
        publish(source, identity, marker={**MARKER, 'summary': 'Another artifact'})


def test_durable_pending_tool_intent_blocks_new_publication_until_its_complete_batch(tmp_path):
    call = {'id': 'x', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}
    message = {'role': 'assistant', 'content': None, 'tool_calls': [call]}
    with DurableSession(tmp_path / 'source.sqlite') as source:
        source.add_items(HISTORY)
        identity = source.compaction_identity()
        source.begin(message, [])
        with pytest.raises(ValueError, match='pending tool batch'):
            publish(source, identity)
        assert source.compaction_receipt(JOURNAL, 'job-1') is None
        source.add_items([message, {'role': 'tool', 'tool_call_id': 'x', 'content': 'done'}])
        assert publish(source, identity)['marker']['added'] == 2


def test_a_stale_branch_handle_must_refresh_before_its_publication(tmp_path):
    tree = BranchJournal(tmp_path / 'source.sqlite', scope='source')
    source = tree.fork('one')
    source.add_items(HISTORY)
    identity = source.compaction_identity()
    other = tree.open('one')
    other.add_items([notice('The target branch advanced')])
    with pytest.raises(ValueError, match='stale'):
        publish(source, identity)
    source.refresh()
    assert publish(source, identity)['marker']['added'] == 1


def test_transient_sqlite_cannot_claim_durable_source_identity():
    with SQLiteSession(':memory:') as source:
        source.add_items(HISTORY)
        with pytest.raises(ValueError, match='persistent source database'):
            source.compaction_identity()
        assert source.get_items() == HISTORY


@pytest.mark.parametrize('backend', ['sqlite', 'branch'])
@pytest.mark.parametrize('changed', ['frozen', 'added'])
def test_same_marker_at_same_position_cannot_acknowledge_a_rewritten_source_archive(tmp_path, backend, changed):
    with ExitStack() as stack:
        source = (stack.enter_context(SQLiteSession(tmp_path / 'source.sqlite')) if backend == 'sqlite'
                  else BranchJournal(tmp_path / 'source.sqlite', scope='source').fork('one'))
        source.add_items(HISTORY)
        identity = source.compaction_identity()
        source.add_items([notice('Original added evidence')])
        record = publish(source, identity)
        altered = deepcopy(source.get_items())
        altered[0 if changed == 'frozen' else len(HISTORY)]['content'] = 'A different archive'
        assert altered[-1] == record['marker']
        source.clear()
        source.add_items(altered)
        with pytest.raises(ValueError, match='reconcile source history'):
            source.compaction_receipt(JOURNAL, 'job-1')
        with pytest.raises(ValueError, match='reconcile source history'):
            publish(source, identity)
        assert source.get_items() == altered
