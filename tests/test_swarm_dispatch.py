"""Persistent capacity, exact child inputs, verified dependencies and real process-loss recovery."""

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from threading import Barrier, Event

import pytest

from agent import Agent, ScriptedClient, Tool
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.agents.coordination import Board
from agent.ext.scheduling.swarm_dispatch import Swarm
from examples._offline import sequence_chat


SOURCES = {'a': 'Source A', 'b': 'Source B', 'join': 'Source A + Source B'}


def answer(**request):
    prompt = json.loads(next(m['content'] for m in request['messages'] if m['role'] == 'user'))
    text = ' + '.join(row['content'] for row in prompt['dependencies']) or SOURCES[prompt['task']]
    return sequence_chat([text])(**request)


def open_swarm(root, respond=answer, *, verify=None, capacity=2, safe=True, version=1, tools=(), now=None):
    board = Board(root / 'board.sqlite', root / 'drafts', ['ada', 'bo'],
                  lease_seconds=10 if now is not None else None, clock=lambda: now[0],
                  verify=verify or (lambda task, candidate: candidate['content'] == SOURCES.get(task['id'])))
    spec = ChildDefinition('reader', 'Read sources', Agent(client=ScriptedClient(respond), tools=tools,
                                                        compact_at=None), version=version, replay_safe=safe,
                           replay_safe_tools=frozenset(tool.name for tool in tools))
    children = ChildJournal(root / 'children.sqlite', [spec], parent='parent')
    return Swarm(root / 'swarm.sqlite', board, children, {'ada': 'reader', 'bo': 'reader'}, capacity=capacity)


def tasks(swarm):
    for task in ('a', 'b', 'join'):
        swarm.board.add(task, 'Read ' + task, needs=('a', 'b') if task == 'join' else (), replay_safe=True)
        swarm.register(task, 'reader')


def test_two_sources_run_concurrently_and_verified_join_uses_exact_dependency_receipts(tmp_path):
    barrier, observed = Barrier(2), []
    def respond(**request):
        prompt = json.loads(request['messages'][0]['content'])
        observed.append(prompt)
        if prompt['task'] != 'join':
            barrier.wait(5)
        return answer(**request)
    swarm = open_swarm(tmp_path, respond)
    tasks(swarm)
    try:
        result = swarm.run_ready()
        assert len(result) == 3 and all(row['status'] == 'released' for row in result)
        assert swarm.board.artifact('join')['content'] == SOURCES['join']
        join = next(row for row in observed if row['task'] == 'join')
        assert join['dependencies'] == [
            {'task': 'a', 'name': 'a', 'revision': 1, 'content': SOURCES['a']},
            {'task': 'b', 'name': 'b', 'revision': 1, 'content': SOURCES['b']}]
        assert len(swarm.children.children()) == 3
        assert all(len(swarm.children.inputs(row['child'])) == 1 for row in result)
    finally:
        swarm.board.close()


def test_capacity_and_worker_reservations_survive_reopen_and_concurrent_admission(tmp_path):
    first = open_swarm(tmp_path)
    tasks(first)
    second = open_swarm(tmp_path)
    try:
        with ThreadPoolExecutor(2) as pool:
            admissions = list(pool.map(lambda s: s.prepare(), (first, second)))
        assert sum(map(len, admissions)) == 2
        assert len({row['worker'] for row in first.dispatches()}) == 2
        assert first.children.children() == [] and all(row['status'] == 'pending' for row in first.board.tasks())
        assert second.prepare() == []
        for row in first.dispatches():
            first.activate(row['id'])
            first.settle(row['id'])
        second.run_ready()
        assert second.board.artifact('join')['content'] == SOURCES['join']
        with pytest.raises(ValueError, match='configuration'):
            Swarm(first.path, first.board, first.children, first.workers, capacity=1)
    finally:
        first.board.close()
        second.board.close()


def test_claim_conflict_releases_only_the_unstarted_dispatch(tmp_path):
    swarm = open_swarm(tmp_path, capacity=1)
    tasks(swarm)
    try:
        [row] = swarm.prepare()
        swarm.board.claim('bo', 'a', 0)
        assert swarm.activate(row['id'])['status'] == 'released'
        assert swarm.children.children() == []
        assert next(row for row in swarm.board.tasks() if row['id'] == 'a')['owner'] == 'bo'
    finally:
        swarm.board.close()


def test_invalid_claim_configuration_stops_instead_of_hot_looping_new_dispatches(tmp_path):
    now = [float('nan')]
    swarm = open_swarm(tmp_path, capacity=1, now=now)
    tasks(swarm)
    try:
        with pytest.raises(ValueError, match='clock must return finite'):
            swarm.run_ready()
        assert len(swarm.dispatches()) == 1 and swarm.dispatches()[0]['status'] == 'prepared'
        assert swarm.board.attempts('a') == [] and swarm.prepare() == []
    finally:
        swarm.board.close()


def test_rejected_candidate_keeps_dependencies_and_capacity_blocked_until_host_retirement(tmp_path):
    swarm = open_swarm(tmp_path, verify=lambda task, candidate: task['id'] != 'a', capacity=1)
    tasks(swarm)
    try:
        [row] = swarm.run_ready()
        assert row['status'] == 'blocked' and row['result']['answer'] == SOURCES['a']
        assert swarm.prepare() == [] and swarm.board.artifact('a')['revision'] == 0
        assert not next(row for row in swarm.board.schedule() if row['id'] == 'join')['ready']
        swarm.retire(row['id'], row['revision'], actor='operator', reason='candidate rejected; worker joined')
        swarm.run_ready()
        assert swarm.board.artifact('b')['content'] == SOURCES['b']
        assert swarm.board.artifact('join')['revision'] == 0
    finally:
        swarm.board.close()


def test_approval_pause_retries_same_durable_input_after_exact_host_grant(tmp_path):
    effects = []
    tool = Tool('write', 'Write once', {}, lambda: effects.append(1) or 'saved', needs_approval=True)
    swarm = open_swarm(tmp_path, sequence_chat([[('write', {})], SOURCES['a']]), tools=[tool], capacity=1)
    swarm.board.add('a', 'Write after approval', replay_safe=True)
    swarm.register('a', 'reader')
    try:
        [row] = swarm.run_ready()
        assert row['status'] == 'blocked' and row['result']['status'] == 'paused' and effects == []
        [approval] = swarm.children.approvals(row['child'])
        swarm.children.resolve_approval(row['child'], approval['id'], True, actor='operator')
        swarm.retry(row['id'], row['revision'], actor='operator', reason='exact call approved')
        [done] = swarm.run_ready()
        assert done['status'] == 'released' and effects == [1]
        assert done['child'] == row['child'] and done['input_id'] == row['input_id']
        assert done['result']['attempt'] == 2 and swarm.board.artifact('a')['content'] == SOURCES['a']
    finally:
        swarm.board.close()


def test_cancellation_does_not_free_a_live_slot_and_retirement_closes_pending_admission(tmp_path):
    entered, release = Event(), Event()
    def respond(**request):
        entered.set()
        assert release.wait(5)
        return answer(**request)
    swarm = open_swarm(tmp_path, respond, capacity=1)
    tasks(swarm)
    try:
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(swarm.run_ready)
            assert entered.wait(5)
            [row] = swarm.dispatches()
            cancelled = swarm.cancel(row['id'], actor='operator', reason='stop requested')
            assert cancelled['cancelled'] and swarm.prepare() == []
            with pytest.raises(ValueError, match='stop and join'):
                swarm.retire(row['id'], cancelled['revision'], actor='operator', reason='not yet stopped')
            release.set()
            future.result(10)
        row = swarm.get(row['id'])
        swarm.retire(row['id'], row['revision'], actor='operator', reason='worker joined; effects reconciled')
        assert swarm.board.artifact('a')['revision'] == 0
        [pending] = swarm.prepare()
        assert pending['task'] == 'b'
        swarm.retire(pending['id'], pending['revision'], actor='operator', reason='cancel before claim')
        assert swarm.prepare() == []
    finally:
        release.set()
        swarm.board.close()


def test_cancel_during_verification_fences_publication_without_waiting_for_verifier(tmp_path):
    entered, release = Event(), Event()
    def verify(task, candidate):
        entered.set()
        assert release.wait(5)
        return True
    swarm = open_swarm(tmp_path, verify=verify, capacity=1)
    tasks(swarm)
    try:
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(swarm.run_ready)
            assert entered.wait(5)
            [row] = swarm.dispatches()
            swarm.cancel(row['id'], actor='operator', reason='verifier still running')
            release.set()
            future.result(10)
        assert swarm.board.artifact('a')['revision'] == 0
    finally:
        release.set()
        swarm.board.close()


def test_stale_lease_keeps_capacity_reserved_until_join_and_cannot_publish(tmp_path):
    now = [100]
    swarm = open_swarm(tmp_path, capacity=1, now=now)
    tasks(swarm)
    try:
        [row] = swarm.prepare()
        swarm.activate(row['id'])
        now[0] = 111
        blocked = swarm.settle(row['id'])
        assert blocked['status'] == 'blocked' and swarm.board.artifact('a')['revision'] == 0
        swarm.board.recover('a', 1)
        assert swarm.prepare() == []
        swarm.retire(row['id'], blocked['revision'], actor='operator', reason='old invocation joined')
        [replacement] = swarm.prepare()
        assert replacement['task'] == 'a' and replacement['id'] != row['id']
    finally:
        swarm.board.close()


def test_dependency_prompt_uses_producing_task_receipt_after_artifact_is_overwritten(tmp_path):
    swarm = open_swarm(tmp_path, capacity=1, verify=lambda task, candidate: True)
    swarm.board.add('a', 'Original')
    swarm.register('a', 'reader', artifact='shared')
    swarm.board.add('join', 'Use original', needs=['a'])
    swarm.register('join', 'reader')
    try:
        [row] = swarm.prepare()
        swarm.activate(row['id'])
        swarm.settle(row['id'])
        swarm.board.add('other', 'Overwrite shared artifact')
        swarm.board.claim('bo', 'other', 0)
        swarm.board.publish('bo', 'other', 1, 'shared', 1, 'unrelated newer data')
        [join] = swarm.prepare()
        assert json.loads(join['intent']['prompt'])['dependencies'] == [
            {'task': 'a', 'name': 'shared', 'revision': 1, 'content': SOURCES['a']}]
    finally:
        swarm.board.close()


WORKER = r'''
import json, os, sys
from pathlib import Path
from agent import Agent, ScriptedClient
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.agents.coordination import Board
from agent.ext.scheduling.swarm_dispatch import Swarm
from examples._offline import sequence_chat
root, boundary = Path(sys.argv[1]), sys.argv[2]
def respond(**request):
    with (root/'model-calls').open('a') as log: log.write('call\n')
    if boundary == 'model': os._exit(23)
    return sequence_chat(['Source A'])(**request)
board=Board(root/'board.sqlite',root/'drafts',['ada','bo'],verify=lambda task,candidate:True)
children=ChildJournal(root/'children.sqlite',[ChildDefinition('reader','Read',
    Agent(client=ScriptedClient(respond),compact_at=None),replay_safe=True)],parent='parent')
swarm=Swarm(root/'swarm.sqlite',board,children,{'ada':'reader','bo':'reader'},capacity=1)
board.add('a','Read A',replay_safe=True)
swarm.register('a','reader')
def crash_after(original):
    def call(*args,**kwargs):
        result=original(*args,**kwargs)
        os._exit(23)
    return call
if boundary=='claim': board.claim=crash_after(board.claim)
if boundary=='admit': children.admit=crash_after(children.admit)
if boundary=='outcome': children.activate=crash_after(children.activate)
if boundary=='publish': board.publish=crash_after(board.publish)
swarm.run_ready()
raise RuntimeError('crash boundary was not reached')
'''


@pytest.mark.parametrize('boundary', ['claim', 'admit', 'model', 'outcome', 'publish'])
def test_real_process_loss_at_each_cross_journal_boundary(tmp_path, boundary):
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), boundary],
                            capture_output=True, text=True, timeout=15)
    assert worker.returncode == 23, worker.stderr
    calls = tmp_path / 'model-calls'
    before = calls.read_text().count('call') if calls.exists() else 0
    resumed = []
    def respond(**request):
        resumed.append(request)
        return answer(**request)
    swarm = open_swarm(tmp_path, respond, capacity=1)
    try:
        [row] = swarm.dispatches()
        assert swarm.prepare() == [] and len(swarm.board.attempts('a')) == 1
        if boundary in ('model', 'outcome'):
            assert row['status'] == 'active'
            swarm.run_ready()
            assert swarm.get(row['id'])['status'] == 'active'
            row = swarm.recover(row['id'], row['revision'], actor='operator', reason='process exited 23')
        if boundary == 'outcome':
            swarm.children.send(row['child'], 'follow-up', 'Do not accidentally run this input')
        result = swarm.run_ready()
        assert result[0]['status'] == 'released'
        assert swarm.board.artifact('a')['content'] == SOURCES['a']
        assert len(swarm.board.attempts('a')) == 1 and len(swarm.children.children()) == 1
        if boundary in ('outcome', 'publish'):
            assert before == 1
            assert calls.read_text().count('call') == 1
            assert resumed == []
        else:
            assert len(resumed) == 1
        if boundary == 'outcome':
            assert [r['status'] for r in swarm.children.inputs(row['child'])] == ['completed', 'queued']
    finally:
        swarm.board.close()


def test_claim_receipt_is_historical_and_publication_receipt_survives_artifact_updates(tmp_path):
    swarm = open_swarm(tmp_path)
    board = swarm.board
    try:
        board.add('a', 'Read A')
        first = board.claim('ada', 'a', 0, request_id='stable')
        assert board.claim('ada', 'a', 0, request_id='stable') == first == board.claim_receipt('stable')
        with pytest.raises(ValueError, match='different work'):
            board.claim('bo', 'a', 0, request_id='stable')
        board.publish('ada', 'a', 1, 'notes', 0, SOURCES['a'])
        board.add('b', 'Read B')
        board.claim('bo', 'b', 0)
        board.publish('bo', 'b', 1, 'notes', 1, SOURCES['b'])
        assert board.publication('a', 1) == {'name': 'notes', 'base_revision': 0, 'revision': 1,
                                             'content': SOURCES['a']}
        assert board.claim('ada', 'a', 0, request_id='stable') == first
        with pytest.raises(ValueError, match='owner'):
            board.check_claim('ada', 'a', 1)
    finally:
        board.close()


def test_expected_child_input_does_not_dispatch_a_later_followup(tmp_path):
    swarm = open_swarm(tmp_path)
    try:
        child = swarm.children.admit('one', 'reader', json.dumps({'task': 'a', 'dependencies': []}))
        original = child['input']['id']
        swarm.children.send(child['id'], 'follow', 'not the original input')
        assert swarm.children.activate(child['id'], expected_input=original)['status'] == 'completed'
        assert swarm.children.activate(child['id'], expected_input=original)['status'] == 'blocked'
        assert swarm.children.inputs(child['id'])[1]['attempts'] == 0
    finally:
        swarm.board.close()


def test_cancel_midway_through_journal_writes_is_repaired_before_slot_retirement(tmp_path, monkeypatch):
    swarm = open_swarm(tmp_path, capacity=1)
    tasks(swarm)
    try:
        [row] = swarm.prepare()
        row = swarm.activate(row['id'])
        original = swarm.children.cancel
        def unavailable(*args, **kwargs):
            raise sqlite3.OperationalError('offline storage unavailable')
        monkeypatch.setattr(swarm.children, 'cancel', unavailable)
        with pytest.raises(sqlite3.OperationalError):
            swarm.cancel(row['id'], actor='operator', reason='close work')
        assert swarm.get(row['id'])['cancelled']
        assert not swarm.children.get(row['child'])['cancel_requested']
        monkeypatch.setattr(swarm.children, 'cancel', original)
        current = swarm.get(row['id'])
        swarm.retire(row['id'], current['revision'], actor='operator', reason='all old execution joined')
        assert swarm.children.get(row['child'])['cancel_requested']
    finally:
        swarm.board.close()


def test_preexisting_admission_is_closed_when_run_starts_already_cancelled(tmp_path):
    swarm = open_swarm(tmp_path, capacity=1)
    tasks(swarm)
    try:
        [row] = swarm.prepare()
        cancel = Event()
        cancel.set()
        result = swarm.run_ready(cancel=cancel)
        assert result[0]['cancelled'] and swarm.children.children() == []
        assert swarm.prepare() == []
        assert next(task for task in swarm.board.tasks() if task['id'] == 'a')['status'] == 'cancelled'
    finally:
        swarm.board.close()


@pytest.mark.parametrize('original,current', [(False, True), (True, False)])
def test_new_dispatch_replay_intersects_original_and_current_definition_consent(tmp_path, original, current):
    now = [100]
    swarm = open_swarm(tmp_path, safe=original, capacity=1, now=now)
    tasks(swarm)
    [row] = swarm.prepare()
    swarm.activate(row['id'])
    now[0] = 111
    swarm.board.recover('a', 1)
    row = swarm.get(row['id'])
    swarm.retire(row['id'], row['revision'], actor='operator', reason='old owner joined')
    swarm.board.close()
    reopened = open_swarm(tmp_path, safe=current, capacity=1, now=now)
    try:
        [next_task] = reopened.prepare()
        assert next_task['task'] == 'b'
        assert next(task for task in reopened.board.schedule() if task['id'] == 'a')['ready']
        assert len(reopened.board.attempts('a')) == 1
    finally:
        reopened.board.close()


def test_unavailable_definition_and_absent_verifier_cannot_dispatch_saved_intent(tmp_path):
    swarm = open_swarm(tmp_path, capacity=1)
    tasks(swarm)
    [row] = swarm.prepare()
    swarm.board.close()
    reopened = open_swarm(tmp_path, capacity=1, version=2)
    try:
        with pytest.raises(ValueError, match='original child definition'):
            reopened.activate(row['id'])
        assert reopened.children.children() == []
        reopened.board.verify = None
        with pytest.raises(ValueError, match='independent Board verifier'):
            reopened.activate(row['id'])
    finally:
        reopened.board.close()


def test_verification_retry_reuses_saved_answer_without_another_model_request(tmp_path):
    calls, accepted = [], [False]
    def respond(**request):
        calls.append(request)
        return answer(**request)
    swarm = open_swarm(tmp_path, respond, verify=lambda task, candidate: accepted[0], capacity=1)
    swarm.board.add('a', 'Read A')
    swarm.register('a', 'reader')
    try:
        [row] = swarm.run_ready()
        assert row['status'] == 'blocked' and len(calls) == 1
        accepted[0] = True
        swarm.retry(row['id'], row['revision'], actor='verifier-owner', reason='independent evidence installed')
        [done] = swarm.run_ready()
        assert done['status'] == 'released' and len(calls) == 1
    finally:
        swarm.board.close()


def test_independent_processes_share_capacity_instead_of_each_getting_a_new_pool(tmp_path):
    swarm = open_swarm(tmp_path)
    tasks(swarm)
    try:
        script = WORKER[:WORKER.index("board.add('a'")] + '\nprint(len(swarm.prepare()),flush=True)\n'
        script = script.replace('capacity=1)', 'capacity=2)')
        processes = [subprocess.Popen([sys.executable, '-c', script, str(tmp_path), 'prepare'],
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(4)]
        results = [process.communicate(timeout=15) for process in processes]
        assert all(process.returncode == 0 for process in processes), results
        assert sum(int(out) for out, _ in results) == 2
        assert len(swarm.dispatches()) == 2 and len({row['worker'] for row in swarm.dispatches()}) == 2
        assert swarm.children.children() == []
    finally:
        swarm.board.close()


def test_activation_retries_never_reset_the_original_child_attempt_limit(tmp_path):
    from agent import APIConnectionError
    calls = []
    def unavailable(**request):
        calls.append(request)
        raise APIConnectionError('scripted unavailable model')
    swarm = open_swarm(tmp_path, unavailable, capacity=1)
    swarm.board.add('a', 'Read A')
    swarm.register('a', 'reader')
    try:
        for attempt in range(1, 4):
            [row] = swarm.run_ready()
            assert row['status'] == 'blocked' and row['result']['attempt'] == attempt
            if attempt < 3:
                swarm.retry(row['id'], row['revision'], actor='operator', reason='failure reconciled')
        with pytest.raises(ValueError, match='attempt limit'):
            swarm.retry(row['id'], row['revision'], actor='operator', reason='cannot widen original limit')
        assert len(calls) == 3 and len(swarm.children.children()) == 1
    finally:
        swarm.board.close()


@pytest.mark.parametrize('task_safe,original_safe', [(False, True), (True, False)])
def test_recovery_intersects_task_and_frozen_dispatch_replay_consent(tmp_path, task_safe, original_safe):
    from dataclasses import replace
    calls = []
    def crash_once(**request):
        calls.append(request)
        if len(calls) == 1:
            raise SystemExit('activation died')
        return answer(**request)
    swarm = open_swarm(tmp_path, crash_once, safe=original_safe, capacity=1)
    swarm.board.add('a', 'Read A', replay_safe=task_safe)
    swarm.register('a', 'reader')
    try:
        [row] = swarm.prepare()
        current = swarm.children.definitions['reader']
        swarm.children.definitions['reader'] = replace(current, replay_safe=True)
        with pytest.raises(SystemExit):
            swarm.activate(row['id'])
        row = swarm.get(row['id'])
        recovered = swarm.recover(row['id'], row['revision'], actor='operator', reason='old invocation stopped')
        assert recovered['status'] == 'blocked'
        assert swarm.children.inputs(recovered['child'])[0]['status'] == 'uncertain'
        swarm.run_ready()
        assert len(calls) == 1
        swarm.retry(row['id'], recovered['revision'], actor='operator', reason='effects separately reconciled')
        assert swarm.run_ready()[0]['status'] == 'released' and len(calls) == 2
    finally:
        swarm.board.close()
