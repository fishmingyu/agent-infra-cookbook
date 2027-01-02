"""Actual parked phases, immutable owners and terminal receipts; no handler runs during passive reads."""

from concurrent.futures import ThreadPoolExecutor
import sqlite3
import subprocess
import sys
import json
from hashlib import sha256
from threading import Event

import pytest

from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Failed, Wait, Workflow
from agent.ext.scheduling.scheduler import PhaseScheduler


def definitions(calls, *, policy='allSettled', bad=False):
    def plan(task):
        calls.append('plan')
        tasks.submit('left', 'child', 'work', 2, owner=task['id'])
        tasks.submit('right', 'child', 'work', 3, owner=task['id'])
        return Wait('collect', {'original': 'checkpoint'}, ('left', 'right'), policy)
    def collect(task):
        calls.append('collect')
        rows = tasks.wait_record(task['id'])['receipt']['outcomes']
        return Complete({'statuses': [row['status'] for row in rows],
                         'values': [row['result'] for row in rows]})
    def work(task):
        calls.append(task['id'])
        return Failed('fixture failure') if bad and task['id'] == 'left' else Complete(task['state'])
    parent = Workflow('parent', 1, {'plan': plan, 'collect': collect}, frozenset({'plan', 'collect'}))
    child = Workflow('child', 1, {'work': work}, frozenset({'work'}))
    tasks = None
    def bind(current):
        nonlocal tasks
        tasks = current
    return [parent, child], bind


def test_a_parked_parent_collects_exact_children_without_running_during_reads(tmp_path):
    calls = []
    workflows, bind = definitions(calls)
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows, max_attempts=1) as tasks:
        bind(tasks)
        tasks.submit('parent', 'parent', 'plan', {})
        waiting = tasks.advance('parent')
        assert waiting['status'] == 'waiting' and tasks.owned_children('parent') == ['left', 'right']
        assert waiting['wait']['dependencies'][0]['id'] == 'left'
        assert tasks.ready() == ['left', 'right']
        assert tasks.dependency_advice() == {
            'ready': [], 'finalize': [], 'blocked': [{'task': 'parent', 'on': ['left', 'right']}], 'cancel': []}
        assert tasks.wait_record('parent')['receipt'] is None and calls == ['plan']
        tasks.advance('left')
        assert tasks.reconcile_dependencies() == []
        tasks.advance('right')
        assert tasks.get('parent')['status'] == 'waiting' and calls == ['plan', 'left', 'right']
        assert tasks.dependency_advice()['ready'] == ['parent']
        assert tasks.reconcile_dependencies() == ['parent']
        assert tasks.get('parent')['status'] == 'ready'
        receipt = tasks.wait_record('parent')['receipt']
        assert [item['result'] for item in receipt['outcomes']] == [2, 3]
        done = tasks.advance('parent')
        assert done['status'] == 'completed' and done['result'] == {
            'statuses': ['completed', 'completed'], 'values': [2, 3]}
        assert tasks.reconcile_dependencies() == [] and tasks.wait_record('parent')['receipt'] == receipt
        assert calls == ['plan', 'left', 'right', 'collect']


def test_a_decided_parent_waits_for_owned_work_without_reinvoking_its_handler(tmp_path):
    calls = []
    def finish(task):
        calls.append('parent')
        tasks.submit('child', 'child', 'work', 7, owner=task['id'])
        return Complete('the held answer')
    parent = Workflow('parent', 1, {'work': finish})
    child = Workflow('child', 1, {'work': lambda task: Complete(task['state'])})
    with DurableTasks(tmp_path / 'tasks.sqlite', [parent, child]) as tasks:
        tasks.submit('parent', 'parent', 'work', {})
        held = tasks.advance('parent')
        assert held['status'] == 'completing' and held['result'] == 'the held answer'
        assert tasks.advance('parent') == held and not tasks.settled('parent')
    with DurableTasks(tmp_path / 'tasks.sqlite', [child]) as tasks:
        assert tasks.get('parent')['status'] == 'completing'
        tasks.advance('child')
        assert tasks.dependency_advice()['finalize'] == ['parent']
        tasks.reconcile_dependencies()
        assert tasks.get('parent')['status'] == 'completed' and tasks.get('parent')['result'] == 'the held answer'
        assert calls == ['parent']


def test_a_held_failure_cancels_owned_work_without_running_that_work(tmp_path):
    calls = []
    def fail(task):
        tasks.submit('child', 'child', 'work', {}, owner=task['id'])
        return Failed({'reason': 'the parent has a known failed outcome'})
    workflows = [Workflow('parent', 1, {'work': fail}), Workflow('child', 1, {
        'work': lambda task: calls.append('child') or Complete('unexpected')})]
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows) as tasks:
        tasks.submit('parent', 'parent', 'work', {})
        assert tasks.advance('parent')['status'] == 'completing'
        assert tasks.get('child')['status'] == 'cancelled'
        tasks.reconcile_dependencies()
        assert tasks.get('parent')['status'] == 'failed' and calls == []


def test_fail_fast_wakeup_does_not_sleep_until_an_owned_siblings_deadline(tmp_path):
    now, polled = [100], Event()
    def sleep(task):
        assert polled.wait(10)  # a phase that ended during poll() would free its slot for the next in the same call
        return Continue('after', {}, until=1000)
    def open_tasks(cancel):
        def plan(task):
            with open_tasks(cancel) as tasks:
                tasks.submit('sleeping', 'child', 'sleep', {}, owner=task['id'])
                tasks.submit('failed', 'child', 'fail', {}, owner=task['id'])
            return Wait('collect', {}, ('sleeping', 'failed'), 'failFast')
        return DurableTasks(tmp_path / 'tasks.sqlite', [Workflow('parent', 1, {'plan': plan,
            'collect': lambda task: Complete('joined')}), Workflow('child', 1, {
            'sleep': sleep, 'after': lambda task: Complete('late'),
            'fail': lambda task: Failed('known failure')})], clock=lambda: now[0])
    with open_tasks(Event()) as tasks:
        tasks.submit('parent', 'parent', 'plan', {})
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', open_tasks, scope='root', workers=1) as scheduler:
        for _ in range(3):
            polled.clear()
            assert len(scheduler.poll()) == 1
            polled.set()
            assert all(row['error'] is None for row in scheduler.wait(10))
        assert scheduler.wake()['active'] and now[0] == 100
        assert len(scheduler.poll()) == 1
        assert all(row['error'] is None for row in scheduler.wait(10))
        with open_tasks(Event()) as tasks:
            assert tasks.get('sleeping')['status'] == 'cancelled'
            assert tasks.get('parent')['status'] == 'completed'


def test_owned_child_cannot_wait_for_the_parent_that_holds_it(tmp_path):
    def parent(task):
        tasks.submit('child', 'child', 'work', {}, owner=task['id'])
        return Complete('decided')
    workflows = [Workflow('parent', 1, {'work': parent}),
                 Workflow('child', 1, {'work': lambda task: Wait('work', {}, ('parent',))})]
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows) as tasks:
        tasks.submit('parent', 'parent', 'work', {})
        tasks.advance('parent')
        with pytest.raises(ValueError, match='ownership/dependency cycle'):
            tasks.advance('child')
        assert tasks.get('parent')['status'] == 'completing' and tasks.wait_record('child') is None


def test_foreign_dependency_cannot_grant_fail_fast_cancellation_authority(tmp_path):
    workflows = [Workflow('plain', 1, {'work': lambda task: Complete(1)}),
                 Workflow('parent', 1, {'work': lambda task: Wait('work', {}, ('other',), 'failFast')})]
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows) as tasks:
        tasks.submit('other', 'plain', 'work', {})
        tasks.submit('parent', 'parent', 'work', {})
        with pytest.raises(ValueError, match='actual owned children'):
            tasks.advance('parent')
        assert tasks.get('other')['status'] == 'ready' and tasks.wait_record('parent') is None


def test_fail_fast_cancels_only_owned_siblings_and_preserves_the_waiting_parent(tmp_path):
    calls = []
    workflows, bind = definitions(calls, policy='failFast', bad=True)
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows) as tasks:
        bind(tasks)
        tasks.submit('parent', 'parent', 'plan', {})
        tasks.advance('parent')
        tasks.advance('left')
        assert tasks.get('left')['status'] == 'failed' and tasks.get('right')['status'] == 'ready'
        tasks.reconcile_dependencies()
        assert tasks.get('parent')['status'] == 'ready' and not tasks.get('parent').get('cancel_requested')
        assert tasks.get('right')['status'] == 'cancelled' and tasks.settled('right')
        result = tasks.advance('parent')['result']
        assert result == {'statuses': ['failed', 'cancelled'], 'values': ['fixture failure', None]}
        assert calls == ['plan', 'left', 'collect']


def test_cancelled_live_invocation_is_not_a_settled_dependency_until_it_returns(tmp_path):
    entered, release = Event(), Event()
    def child(task):
        entered.set()
        assert release.wait(10)
        return Complete('late actual result')
    workflows = [Workflow('parent', 1, {'work': lambda task: Wait('done', {}, ('child',)),
                 'done': lambda task: Complete('collected')}), Workflow('child', 1, {'work': child})]
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, workflows) as tasks, ThreadPoolExecutor(max_workers=1) as pool:
        tasks.submit('parent', 'parent', 'work', {})
        tasks.submit('child', 'child', 'work', {}, owner='parent')
        tasks.advance('parent')
        def work():
            with DurableTasks(path, workflows) as worker:
                return worker.advance('child', invocation_id='actual-child-invocation')
        future = pool.submit(work)
        try:
            assert entered.wait(10)
            current = tasks.get('child')
            tasks.cancel('child', current['revision'], actor='host', reason='cancel the exact live child')
            assert tasks.get('child')['status'] == 'cancelled' and not tasks.settled('child')
            assert tasks.reconcile_dependencies() == [] and tasks.get('parent')['status'] == 'waiting'
        finally:
            release.set()
        with pytest.raises(ValueError, match='stale task revision'):
            future.result(10)
        assert tasks.settled('child') and tasks.reconcile_dependencies() == ['parent']
        assert tasks.wait_record('parent')['receipt']['outcomes'][0]['status'] == 'cancelled'


SLOW = Workflow('slow', 1, {'plan': lambda task: Continue('work', {}, until=1e12),
                            'work': lambda task: Complete('unexpected')})
WAITS = Workflow('waits', 1, {'start': lambda task: Wait('after', {}, ('slow',)),
                              'after': lambda task: Complete('woke')})


@pytest.mark.parametrize('order', [('slow', 'waiter'), ('waiter', 'slow')])
def test_a_waiter_wakes_once_a_sleeping_task_is_cancelled_whichever_phase_ran_first(tmp_path, order):
    with DurableTasks(tmp_path / 'tasks.sqlite', [SLOW, WAITS]) as tasks:
        tasks.submit('slow', 'slow', 'plan', {})
        tasks.submit('waiter', 'waits', 'start', {})
        for task in order:  # the first wait upgrades the journal; a phase that returned before it has no end receipt
            tasks.advance(task)
        assert tasks.get('slow')['status'] == 'sleeping' and tasks.get('waiter')['status'] == 'waiting'
        tasks.cancel('slow', tasks.get('slow')['revision'], actor='host', reason='not needed')
        assert tasks.settled('slow') and tasks.reconcile_dependencies() == ['waiter']
        assert tasks.advance('waiter')['result'] == 'woke'


def test_a_phase_that_returned_before_the_first_wait_needs_no_recovery_by_the_schedulers_host(tmp_path):
    open_tasks = lambda cancel: DurableTasks(tmp_path / 'tasks.sqlite', [SLOW, WAITS])
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', open_tasks, scope='lesson', workers=1) as scheduler:
        for task, workflow, phase in (('slow', 'slow', 'plan'), ('waiter', 'waits', 'start')):
            with open_tasks(Event()) as tasks:
                tasks.submit(task, workflow, phase, {})
            assert len(scheduler.poll()) == 1 and all(row['error'] is None for row in scheduler.wait(10))
        scheduler.cancel('slow', 2, actor='host', reason='not needed')
        assert scheduler.wake()['recovery'] == [] and scheduler.wake()['active']
        assert [item['task'] for item in scheduler.poll()] == ['waiter']
        assert all(row['error'] is None for row in scheduler.wait(10))
        with open_tasks(Event()) as tasks:
            assert tasks.get('waiter')['result'] == 'woke'


@pytest.mark.parametrize('replay', [True, False])
def test_a_stopped_phase_the_host_recovered_before_the_first_wait_has_ended(tmp_path, replay):
    def stops(task):
        raise RuntimeError('the worker stopped')
    with DurableTasks(tmp_path / 'tasks.sqlite', [Workflow('slow', 1, {'plan': stops}, frozenset({'plan'})),
                                                  WAITS]) as tasks:
        tasks.submit('slow', 'slow', 'plan', {})
        with pytest.raises(RuntimeError, match='the worker stopped'):
            tasks.advance('slow')
        tasks.recover('slow', 1, actor='host', reason='the worker was joined', allow_replay=replay)
        tasks.submit('waiter', 'waits', 'start', {})
        tasks.advance('waiter')
        tasks.cancel('slow', 2, actor='host', reason='not needed')
        assert tasks.settled('slow') and tasks.reconcile_dependencies() == ['waiter']


def test_a_phase_whose_checkpoint_was_saved_has_ended_though_its_end_receipt_was_not(tmp_path):
    with DurableTasks(tmp_path / 'tasks.sqlite', [SLOW, WAITS]) as tasks:
        tasks.submit('slow', 'slow', 'plan', {})
        tasks.submit('waiter', 'waits', 'start', {})
        tasks.advance('waiter')
        with sqlite3.connect(tmp_path / 'tasks.sqlite') as db:
            db.execute("CREATE TRIGGER fail_end BEFORE INSERT ON phase_ends "
                       "BEGIN SELECT RAISE(FAIL, 'fixture end write failure'); END")
        with pytest.raises(sqlite3.IntegrityError, match='fixture end write failure'):
            tasks.advance('slow')
        assert tasks.get('slow')['status'] == 'sleeping' and tasks.invocation_end('slow', 1) is None
        tasks.cancel('slow', 2, actor='host', reason='not needed')
        assert tasks.settled('slow') and tasks.reconcile_dependencies() == ['waiter']


def test_a_phase_cancelled_while_it_ran_before_the_first_wait_still_needs_the_hosts_join(tmp_path):
    def cancelled(task):
        tasks.cancel('slow', task['revision'], actor='host', reason='not needed')
        return Complete('late')
    with DurableTasks(tmp_path / 'tasks.sqlite', [Workflow('slow', 1, {'plan': cancelled}), WAITS]) as tasks:
        tasks.submit('slow', 'slow', 'plan', {})
        with pytest.raises(ValueError, match='stale task revision'):
            tasks.advance('slow')
        tasks.submit('waiter', 'waits', 'start', {})
        tasks.advance('waiter')
        assert not tasks.settled('slow') and tasks.reconcile_dependencies() == []  # no event says that it ended
        tasks.joined('slow', 2, claim=1, invocation_id=None, actor='host', reason='its worker was joined')
        assert tasks.settled('slow') and tasks.reconcile_dependencies() == ['waiter']


def test_a_failed_cancelled_invocation_end_remains_visible_to_a_cold_host(tmp_path):
    entered, release, calls = Event(), Event(), []
    path = tmp_path / 'tasks.sqlite'
    def open_tasks(cancel):
        def plan(task):
            with open_tasks(cancel) as tasks:
                tasks.submit('child', 'child', 'work', {}, owner=task['id'])
            return Wait('collect', {}, ('child',))
        def child(task):
            calls.append('child')
            entered.set()
            assert release.wait(10)
            return Complete('the cancelled result')
        return DurableTasks(path, [Workflow('parent', 1, {'plan': plan,
            'collect': lambda task: Complete('collected')}), Workflow('child', 1, {'work': child})],
            max_attempts=1)
    with open_tasks(Event()) as tasks:
        tasks.submit('parent', 'parent', 'plan', {})
    scheduler_path = tmp_path / 'scheduler.sqlite'
    with PhaseScheduler(scheduler_path, open_tasks, scope='lesson', workers=1) as scheduler:
        assert len(scheduler.poll()) == 1
        assert all(row['error'] is None for row in scheduler.wait(10))
        attempt, = scheduler.poll()
        try:
            assert entered.wait(10)
            with sqlite3.connect(path) as db:
                db.execute("CREATE TRIGGER fail_end BEFORE INSERT ON phase_ends WHEN NEW.task='child' "
                           "BEGIN SELECT RAISE(FAIL, 'fixture end write failure'); END")
            with open_tasks(Event()) as tasks:
                revision = tasks.get('child')['revision']
            scheduler.cancel('child', revision, actor='host', reason='cancel the exact live child')
        finally:
            release.set()
        observation, = [row for row in scheduler.wait(10) if row['id'] == attempt['id']]
        assert observation['done'] and observation['error']['type'] == 'ValueError'
        finished = scheduler.get(attempt['id'])
        assert finished['status'] == 'finished' and finished['checkpoint']['status'] == 'cancelled'
        with sqlite3.connect(path) as db:
            db.execute('DROP TRIGGER fail_end')
    with PhaseScheduler(scheduler_path, open_tasks, scope='lesson', workers=1) as reopened:
        wake = reopened.wake()
        assert not wake['active'] and wake['at'] is None and wake['recovery'] == [attempt['id']]
        assert wake['blocked'] == [{'task': 'parent', 'reason': 'dependencies', 'on': ['child']}]
        with open_tasks(Event()) as tasks:
            assert tasks.invocation_end('child', 1) is None and not tasks.settled('child')
            assert tasks.get('parent')['status'] == 'waiting' and tasks.get('child')['attempts'] == 1
        assert reopened.poll() == [] and calls == ['child']
        reconciled = reopened.reconcile(attempt['id'], finished['revision'],
                                       actor='host', reason='the finished worker has been joined')
        assert reconciled['error'] == finished['error'] and reopened.wake()['recovery'] == []
        with open_tasks(Event()) as tasks:
            assert tasks.invocation_end('child', 1)['kind'] == 'joined' and tasks.settled('child')
            assert tasks.get('child')['attempts'] == 1
        assert len(reopened.poll()) == 1
        assert all(row['error'] is None for row in reopened.wait(10))
        with open_tasks(Event()) as tasks:
            assert tasks.get('parent')['status'] == 'completed' and calls == ['child']


@pytest.mark.parametrize('missing', ['owner', 'child'])
def test_a_partial_owned_archive_cannot_recreate_or_forget_promised_work(tmp_path, missing):
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)})]
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, workflows) as tasks:
        tasks.submit('parent', 'work', 'go', {})
        tasks.submit('child', 'work', 'go', {}, owner='parent')
    with sqlite3.connect(path) as db:
        db.execute('DELETE FROM phase_owners' if missing == 'owner' else "DELETE FROM phase_tasks WHERE id='child'")
    with pytest.raises(ValueError, match='promised task'):
        DurableTasks(path, workflows)


def test_restoring_an_old_version_marker_cannot_hide_owned_work(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)})]
    with DurableTasks(path, workflows) as tasks:
        tasks.submit('parent', 'work', 'go', {})
        tasks.submit('child', 'work', 'go', {}, owner='parent')
    with sqlite3.connect(path) as db:
        db.execute('PRAGMA user_version=1')
    with pytest.raises(ValueError, match='require a version-two archive'):
        DurableTasks(path, workflows)


def test_a_real_stopped_cancelled_claim_needs_exact_explicit_join_evidence(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)})]
    with DurableTasks(path, workflows) as tasks:
        tasks.submit('parent', 'work', 'go', {})
        tasks.submit('child', 'work', 'go', {}, owner='parent')
    worker = r'''
import os,sys
from agent.ext.scheduling.tasks import DurableTasks,Workflow
with DurableTasks(sys.argv[1],[Workflow('work',1,{'go':lambda task:os._exit(23)})]) as tasks:
    tasks.advance('child',invocation_id='stopped-owner')
'''
    crashed = subprocess.run([sys.executable, '-c', worker, str(path)], capture_output=True, text=True, timeout=15)
    assert crashed.returncode == 23, crashed.stderr
    with DurableTasks(path, workflows) as tasks:
        current = tasks.get('child')
        assert current['status'] == 'running' and current['attempts'] == 1
        tasks.cancel('child', current['revision'], actor='host', reason='the worker exited and was joined')
        current = tasks.get('child')
        assert not tasks.settled('child')
        with pytest.raises(ValueError, match='exact current task'):
            tasks.joined('child', current['revision'], claim=1, invocation_id='another-owner',
                         actor='host', reason='wrong identity')
        tasks.joined('child', current['revision'], claim=1, invocation_id='stopped-owner',
                     actor='host', reason='the subprocess exited and was joined')
        assert tasks.settled('child') and tasks.get('child')['attempts'] == 1


def test_a_missing_external_dependency_archive_is_not_a_new_task(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)}),
                 Workflow('wait', 1, {'go': lambda task: Wait('go', {}, ('external',))})]
    with DurableTasks(path, workflows) as tasks:
        tasks.submit('external', 'work', 'go', {})
        tasks.submit('parent', 'wait', 'go', {})
        tasks.advance('parent')
    with sqlite3.connect(path) as db:
        db.execute("DELETE FROM phase_tasks WHERE id='external'")
    with pytest.raises(ValueError, match='promised task is missing'):
        DurableTasks(path, workflows)


def test_an_end_receipt_must_bind_the_actual_claim_even_with_a_valid_digest(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)})]
    with DurableTasks(path, workflows) as tasks:
        tasks.submit('parent', 'work', 'go', {})
        tasks.submit('child', 'work', 'go', {}, owner='parent')
        tasks.advance('child', invocation_id='actual-owner')
    with sqlite3.connect(path) as db:
        body = json.loads(db.execute("SELECT body FROM phase_ends WHERE task='child'").fetchone()[0])
        body['invocation'] = 'a-different-owner'
        encoded = json.dumps(body, sort_keys=True, ensure_ascii=False, allow_nan=False)
        db.execute("UPDATE phase_ends SET body=?,digest=? WHERE task='child'",
                   (encoded, sha256(encoded.encode()).hexdigest()))
    with pytest.raises(ValueError, match='end receipt changed its binding'):
        DurableTasks(path, workflows)


def test_clearing_a_held_success_does_not_replace_it_with_a_later_cancel_result(tmp_path):
    def parent(task):
        tasks.submit('child', 'child', 'go', {}, owner=task['id'])
        return Complete('already decided')
    workflows = [Workflow('parent', 1, {'go': parent}), Workflow('child', 1, {'go': lambda task: Complete(1)})]
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows) as tasks:
        tasks.submit('parent', 'parent', 'go', {})
        held = tasks.advance('parent')
        with pytest.raises(ValueError, match='existing live parent'):
            tasks.submit('too-late', 'child', 'go', {}, owner='parent')
        tasks.cancel('parent', held['revision'], actor='host', reason='cancel while its answer is held')
        assert tasks.get('parent')['status'] == 'completing' and tasks.get('child')['status'] == 'cancelled'
        tasks.reconcile_dependencies()
        done = tasks.get('parent')
        assert done['status'] == 'completed' and done['result'] == 'already decided' and done['cancel_requested']


def test_an_identical_completed_wait_cannot_reset_its_current_attempt_budget(tmp_path):
    workflows = [Workflow('work', 1, {'go': lambda task: Complete(1)}), Workflow('wait', 1, {
        'go': lambda task: Wait('go', {}, ('child',))}, frozenset({'go'}))]
    with DurableTasks(tmp_path / 'tasks.sqlite', workflows, max_attempts=1) as tasks:
        tasks.submit('child', 'work', 'go', {})
        tasks.advance('child')
        tasks.submit('parent', 'wait', 'go', {})
        tasks.advance('parent')
        tasks.reconcile_dependencies()
        with pytest.raises(ValueError, match='repeated wait must change'):
            tasks.advance('parent')
        current = tasks.get('parent')
        assert current['attempts'] == 1
        recovered = tasks.recover('parent', current['revision'], actor='host', reason='phase stopped')
        assert recovered['status'] == 'uncertain'
