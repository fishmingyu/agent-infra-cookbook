"""Persistent capacity, exact phase dispatch, clock wakeups, cancellation and cross-journal recovery."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import sqlite3
from threading import Event, Lock, current_thread, main_thread

import pytest

from agent.ext.scheduling.scheduler import PhaseScheduler
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow


def setup(path, handler, *, workers=1, safe=True, now=lambda: 100, max_attempts=3):
    def factory(cancel):
        run = lambda task: handler(task, cancel)
        definition = Workflow('demo', 1, {'run': run, 'finish': lambda task: Complete(task['state'])},
                              frozenset({'run', 'finish'} if safe else ()))
        return DurableTasks(path / 'tasks.sqlite', [definition], clock=now, max_attempts=max_attempts)
    with factory(Event()) as tasks:
        identity = tasks.journal_id
    return factory, PhaseScheduler(path / 'scheduler.sqlite', factory, scope='lesson', workers=workers), identity


def submit(factory, *ids):
    with factory(Event()) as tasks:
        for id in ids:
            tasks.submit(id, 'demo', 'run', {'value': id})


def test_slots_bound_actual_handlers_across_connections_and_sleep_occupies_no_worker(tmp_path):
    started = {key: Event() for key in ('a', 'b', 'c')}
    release, lock, now = Event(), Lock(), [100]
    active, peak = 0, 0
    def run(task, cancel):
        nonlocal active, peak
        assert current_thread() is not main_thread()
        with lock:
            active += 1
            peak = max(active, peak)
        started[task['id']].set()
        assert release.wait(10)
        with lock:
            active -= 1
        return Continue('finish', task['state'], until=110)
    factory, scheduler, identity = setup(tmp_path, run, workers=2, now=lambda: now[0])
    submit(factory, 'a', 'b', 'c')
    try:
        slots = scheduler.poll()
        assert len(slots) == 2 and all(started[key].wait(10) for key in ('a', 'b'))
        assert scheduler.poll() == [] and scheduler.wake()['active']
        with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=2) as other:
            assert other.poll() == []
            assert other.wake()['recovery'] == [row['id'] for row in slots]
            with pytest.raises(ValueError, match='stop and join'):
                scheduler.reconcile(slots[0]['id'], 0, actor='host', reason='not actually stopped')
        release.set()
        assert all(row['done'] and row['error'] is None for row in scheduler.wait(10))
        assert len(scheduler.poll()) == 1
        scheduler.wait(10)
        assert scheduler.wake() == {'active': False, 'at': 110.0, 'blocked': [], 'recovery': []}
        with factory(Event()) as tasks:
            assert tasks.journal_id == identity and all(task['status'] == 'sleeping' for task in tasks.tasks())
        now[0] = 110
        assert scheduler.wake()['active']
        for _ in range(3):
            scheduler.poll()
            scheduler.wait(10)
        with factory(Event()) as tasks:
            assert all(task['status'] == 'completed' for task in tasks.tasks())
        assert peak == 2 and scheduler.wake()['at'] is None
    finally:
        release.set()
        scheduler.close()


def test_reopen_does_not_invoke_handlers_or_change_sleep_deadlines(tmp_path):
    effects, now = [], [100]
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel:
        effects.append('run') or Continue('finish', task['state'], until=200), now=lambda: now[0])
    submit(factory, 'a')
    scheduler.poll()
    scheduler.wait(10)
    scheduler.close()
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=1) as reopened:
        assert reopened.wake()['at'] == 200 and reopened.poll() == [] and effects == ['run']
        assert reopened.local() == []
        now[0] = 200
        assert len(reopened.poll()) == 1
        reopened.wait(10)
        with factory(Event()) as tasks:
            assert tasks.get('a')['result'] == {'value': 'a'}
        assert effects == ['run']


@pytest.mark.parametrize('original,current,expected', [(True, True, 'ready'), (True, False, 'uncertain'),
                                                       (False, True, 'uncertain'), (False, False, 'uncertain')])
def test_finished_worker_does_not_silently_recover_an_interrupted_phase(tmp_path, original, current, expected):
    effects, polled = [], Event()
    def fail(task, cancel):
        assert polled.wait(10)  # a phase that ended during poll() would free its slot for b in the same call
        effects.append(task['id'])
        raise OSError('effect may have happened')
    factory, scheduler, _ = setup(tmp_path, fail, safe=original)
    submit(factory, 'a', 'b')
    [slot] = scheduler.poll()
    polled.set()
    local = scheduler.wait(10)
    assert local[0]['error']['type'] == 'OSError'
    assert scheduler.get(slot['id'])['status'] == 'finished'
    assert slot['id'] in scheduler.wake()['recovery']
    assert len(scheduler.poll()) == 1  # the actual worker ended; unrelated work may use that slot
    scheduler.wait(10)
    scheduler.close()
    factory, reopened, _ = setup(tmp_path, lambda task, cancel: Complete('known'), safe=current)
    try:
        assert reopened.get(slot['id'])['error']['type'] == 'OSError' and reopened.local() == []
        result = reopened.reconcile(slot['id'], 1, actor='host', reason='old worker joined')
        assert result['checkpoint']['status'] == expected and effects == ['a', 'b']
        with factory(Event()) as tasks:
            assert tasks.get('a')['attempts'] == 1
        with pytest.raises(ValueError, match='current reservation'):
            reopened.reconcile(slot['id'], 1, actor='host', reason='stale acknowledgment')
    finally:
        reopened.close()


def test_lost_completion_receipt_collects_actual_task_progress_without_another_invocation(tmp_path):
    effects = []
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel: effects.append('run') or Complete(42))
    submit(factory, 'a')
    with sqlite3.connect(scheduler.path) as db:
        db.execute("CREATE TRIGGER fail BEFORE UPDATE ON scheduler_attempts WHEN NEW.status='finished' "
                   "BEGIN SELECT RAISE(ABORT,'receipt failed'); END")
    [slot] = scheduler.poll()
    assert scheduler.wait(10)[0]['error']['type'] == 'IntegrityError'
    assert scheduler.get(slot['id'])['status'] == 'active'
    assert scheduler.poll() == []
    scheduler.close()
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=1) as reopened:
        assert not reopened.wake()['active'] and reopened.wake()['recovery'] == [slot['id']]
        result = reopened.reconcile(slot['id'], 0, actor='host', reason='worker joined; task receipt is durable')
        assert result['checkpoint']['status'] == 'completed' and result['status'] == 'reconciled'
        assert reopened.poll() == [] and effects == ['run']


def test_a_reservation_cannot_execute_a_newer_phase(tmp_path, monkeypatch):
    release, entered, effects = Event(), Event(), []
    original = ThreadPoolExecutor.submit
    def submit_later(pool, function, *args):
        def delayed():
            entered.set()
            assert release.wait(10)
            return function(*args)
        return original(pool, delayed)
    monkeypatch.setattr(ThreadPoolExecutor, 'submit', submit_later)
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel:
        effects.append('run') or Continue('finish', {'value': 42}))
    submit(factory, 'a')
    try:
        [slot] = scheduler.poll()
        assert entered.wait(10)
        with factory(Event()) as tasks:
            tasks.advance('a')
            assert tasks.get('a')['phase'] == 'finish'
        release.set()
        assert scheduler.wait(10)[0]['error']['type'] == 'ValueError'
        assert effects == ['run'] and scheduler.get(slot['id'])['checkpoint']['status'] == 'ready'
        scheduler.poll()
        scheduler.wait(10)
        with factory(Event()) as tasks:
            assert tasks.get('a')['result'] == {'value': 42}
    finally:
        release.set()
        scheduler.close()


def test_a_reserved_revision_is_not_proof_of_owning_an_external_live_invocation(tmp_path):
    worker_entered, allow_factory, phase_entered, allow_phase = Event(), Event(), Event(), Event()
    def run(task, cancel):
        phase_entered.set()
        assert allow_phase.wait(10)
        return Complete(42)
    factory, original, _ = setup(tmp_path, run)
    submit(factory, 'a')
    original.close()
    def delayed(cancel):
        if current_thread() is not main_thread():
            worker_entered.set()
            assert allow_factory.wait(10)
        return factory(cancel)
    scheduler = PhaseScheduler(tmp_path / 'scheduler.sqlite', delayed, scope='lesson', workers=1)
    with ThreadPoolExecutor(max_workers=1) as external_pool:
        try:
            [slot] = scheduler.poll()
            assert worker_entered.wait(10)
            def external():
                with factory(Event()) as tasks:
                    return tasks.advance('a')
            other = external_pool.submit(external)
            assert phase_entered.wait(10)
            allow_factory.set()
            assert scheduler.wait(10)[0]['error']['type'] == 'ValueError'
            wake = scheduler.wake()
            assert wake['blocked'] == [{'task': 'a', 'reason': 'unowned_running'}] and wake['recovery'] == []
            settled = scheduler.reconcile(slot['id'], 1, actor='host', reason='scheduled invocation ended')
            assert settled['checkpoint']['status'] == 'running' and settled['checkpoint']['invocation'] is None
            with factory(Event()) as tasks:
                assert tasks.get('a')['status'] == 'running' and tasks.get('a')['revision'] == 1
            assert not other.done()
            allow_phase.set()
            assert other.result(timeout=10)['result'] == 42
        finally:
            allow_factory.set()
            allow_phase.set()
            scheduler.close()


def test_cancellation_commits_before_signal_and_retains_a_still_live_worker_slot(tmp_path):
    entered, signaled, release = Event(), Event(), Event()
    def run(task, cancel):
        entered.set()
        assert cancel.wait(10)
        with factory(Event()) as tasks:
            assert tasks.get(task['id'])['status'] == 'cancelled'
        signaled.set()
        assert release.wait(10)
        return Complete('late output')
    factory, scheduler, _ = setup(tmp_path, run)
    submit(factory, 'a', 'b')
    try:
        [slot] = scheduler.poll()
        assert entered.wait(10)
        with factory(Event()) as tasks:
            revision = tasks.get('a')['revision']
        scheduler.cancel('a', revision, actor='host', reason='withdraw work')
        assert signaled.wait(10) and scheduler.poll() == []
        assert scheduler.get(slot['id'])['status'] == 'active'
        release.set()
        assert scheduler.wait(10)[0]['error']['type'] == 'ValueError'
        assert scheduler.get(slot['id'])['checkpoint']['status'] == 'cancelled'
    finally:
        release.set()
        scheduler.close()


def test_task_recovery_and_scheduler_receipt_gap_never_resets_attempt_count(tmp_path):
    def fail(task, cancel):
        raise OSError('interrupted')
    factory, scheduler, _ = setup(tmp_path, fail)
    submit(factory, 'a')
    [slot] = scheduler.poll()
    scheduler.wait(10)
    with sqlite3.connect(scheduler.path) as db:
        db.execute("CREATE TRIGGER fail BEFORE UPDATE ON scheduler_attempts WHEN NEW.status='reconciled' "
                   "BEGIN SELECT RAISE(ABORT,'reconciliation failed'); END")
    with pytest.raises(sqlite3.IntegrityError):
        scheduler.reconcile(slot['id'], 1, actor='host', reason='worker ended')
    with factory(Event()) as tasks:
        task = tasks.get('a')
        assert task['status'] == 'ready' and task['attempts'] == 1 and task['revision'] == 2
    with sqlite3.connect(scheduler.path) as db:
        db.execute('DROP TRIGGER fail')
    assert scheduler.reconcile(slot['id'], 1, actor='host', reason='task recovery already committed')[
        'checkpoint']['revision'] == 2
    with factory(Event()) as tasks:
        assert tasks.get('a')['attempts'] == 1 and len(tasks.events('a')) == 3
    scheduler.close()


def test_namespaces_capacity_and_factory_identity_cannot_change_silently(tmp_path):
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel: Complete(42))
    submit(factory, 'a')
    for options in ({'scope': 'other', 'workers': 1}, {'scope': 'lesson', 'workers': 2}):
        with pytest.raises(ValueError, match='changed'):
            PhaseScheduler(scheduler.path, factory, **options)
    def other(cancel):
        return DurableTasks(tmp_path / 'other.sqlite', [])
    with pytest.raises(ValueError, match='changed'):
        PhaseScheduler(scheduler.path, other, scope='lesson', workers=1)
    scheduler.close()


def test_blocked_definitions_and_unowned_running_tasks_are_visible_without_dispatch(tmp_path):
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel: Complete(42))
    submit(factory, 'a')
    scheduler.close()
    def missing(cancel):
        return DurableTasks(tmp_path / 'tasks.sqlite', [])
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', missing, scope='lesson', workers=1) as opened:
        assert opened.wake() == {'active': False, 'at': None,
                                 'blocked': [{'task': 'a', 'reason': 'missing_workflow'}], 'recovery': []}
        assert opened.poll() == [] and opened.attempts() == []
    def interrupted(task):
        raise OSError('external phase owner stopped')
    with DurableTasks(tmp_path / 'tasks.sqlite', [Workflow('demo', 1, {'run': interrupted})]) as tasks:
        with pytest.raises(OSError): tasks.advance('a')
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=1) as opened:
        assert opened.wake()['blocked'] == [{'task': 'a', 'reason': 'unowned_running'}]
        assert opened.poll() == []


def test_storage_corruption_is_rejected_before_reconciliation(tmp_path):
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel: Complete(42))
    submit(factory, 'a')
    [slot] = scheduler.poll()
    scheduler.wait(10)
    with sqlite3.connect(scheduler.path) as db:
        original = db.execute('SELECT before FROM scheduler_attempts WHERE id=?', (slot['id'],)).fetchone()[0]
        point = json.loads(original)
        point['revision'] = True
        raw = json.dumps(point, sort_keys=True, ensure_ascii=True)
        db.execute('UPDATE scheduler_attempts SET before=?,before_digest=? WHERE id=?',
                   (raw, sha256(raw.encode()).hexdigest(), slot['id']))
    with pytest.raises(ValueError, match='invalid stored scheduler checkpoint'): scheduler.get(slot['id'])
    scheduler.close()


def test_close_before_dispatch_signals_without_starting_or_durably_cancelling_a_phase(tmp_path, monkeypatch):
    gate, entered, effects = Event(), Event(), []
    original = ThreadPoolExecutor.submit
    def deferred(pool, function, *args):
        def waiting():
            entered.set()
            assert gate.wait(10)
            return function(*args)
        return original(pool, waiting)
    monkeypatch.setattr(ThreadPoolExecutor, 'submit', deferred)
    factory, scheduler, _ = setup(tmp_path, lambda task, cancel: effects.append('run') or Complete(42))
    submit(factory, 'a')
    try:
        [slot] = scheduler.poll()
        assert entered.wait(10)
        scheduler.close(wait=False)
        assert scheduler.get(slot['id'])['status'] == 'active'
        gate.set()
        assert scheduler.wait(10)[0]['done'] and effects == []
        with factory(Event()) as tasks:
            assert tasks.get('a')['status'] == 'ready' and tasks.get('a')['attempts'] == 0
        assert scheduler.get(slot['id'])['checkpoint']['status'] == 'ready'
    finally:
        gate.set()
        scheduler.close()


def test_worker_setup_failure_holds_that_task_until_host_reconciliation(tmp_path):
    effects = []
    factory, first, _ = setup(tmp_path, lambda task, cancel: effects.append('run') or Complete(42))
    submit(factory, 'a')
    first.close()
    broken = [True]
    def setup_worker(cancel):
        if broken[0] and current_thread() is not main_thread():
            return DurableTasks(tmp_path / 'wrong.sqlite', [])
        return factory(cancel)
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', setup_worker, scope='lesson', workers=1) as scheduler:
        [slot] = scheduler.poll()
        assert scheduler.wait(10)[0]['error']['type'] == 'ValueError' and effects == []
        assert scheduler.wake()['blocked'] == [{'task': 'a', 'reason': 'worker_setup'}]
        assert scheduler.poll() == []
        broken[0] = False
        scheduler.reconcile(slot['id'], 1, actor='host', reason='worker ended; task factory repaired')
        scheduler.poll()
        scheduler.wait(10)
        assert effects == ['run'] and len(scheduler.local()) == 1
        assert len(scheduler.attempts()) == 2
        scheduler.poll()
        assert scheduler.local() == []  # durable receipts remain; finished Futures do not accumulate


def test_host_only_publication_phase_is_not_dispatched_by_a_worker(tmp_path):
    calls = []
    def publish(task):
        assert current_thread() is main_thread()
        calls.append('publish')
        return Complete(42)
    def factory(cancel):
        return DurableTasks(tmp_path / 'tasks.sqlite', [Workflow('demo', 1,
            {'run': lambda task: Continue('publish', {}), 'publish': publish})])
    submit(factory, 'a')
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=1,
                        eligible=lambda task: task['phase'] != 'publish') as scheduler:
        scheduler.poll()
        scheduler.wait(10)
        assert scheduler.poll() == [] and calls == []
        assert scheduler.wake()['blocked'] == [{'task': 'a', 'reason': 'host_policy'}]
        assert not scheduler.wake()['active']
        with factory(Event()) as tasks:
            assert tasks.advance('a', invocation_id='host-publication')['result'] == 42
        assert calls == ['publish']


def test_host_eligibility_is_rechecked_before_a_reserved_worker_claims_the_phase(tmp_path, monkeypatch):
    gate, waiting, calls, allowed = Event(), Event(), [], [True]
    original = ThreadPoolExecutor.submit
    def deferred(pool, function, *args):
        def work():
            waiting.set()
            assert gate.wait(10)
            return function(*args)
        return original(pool, work)
    monkeypatch.setattr(ThreadPoolExecutor, 'submit', deferred)
    factory, initial, _ = setup(tmp_path, lambda task, cancel: calls.append('run') or Complete(42))
    submit(factory, 'a')
    initial.close()
    with PhaseScheduler(tmp_path / 'scheduler.sqlite', factory, scope='lesson', workers=1,
                        eligible=lambda task: allowed[0]) as scheduler:
        try:
            scheduler.poll()
            assert waiting.wait(10)
            allowed[0] = False
            gate.set()
            scheduler.wait(10)
            assert calls == [] and scheduler.wake()['blocked'] == [{'task': 'a', 'reason': 'host_policy'}]
            with factory(Event()) as tasks:
                assert tasks.get('a')['status'] == 'ready' and tasks.get('a')['attempts'] == 0
        finally:
            gate.set()
