"""Public phase transitions, process loss, replay consent, deadlines and stale-write fencing."""

import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest

from agent import ScriptedClient
from agent.ext.long_running.durable import DurableSession
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow
from importlib import import_module


def workflow(handler=None, *, safe=True, version=1):
    return Workflow('demo', version, {'first': handler or (lambda task: Continue('last', task['state'], 110)),
                                      'last': lambda task: Complete(task['state'])},
                    frozenset({'first', 'last'} if safe else ()))


def test_explicit_retry_after_dependency_recovery_preserves_started_attempt_limit(tmp_path):
    def failed(task):
        raise RuntimeError('dependency needs reconciliation')
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow(failed)], max_attempts=2) as tasks:
        tasks.submit('a', 'demo', 'first', {'evidence': 'kept'})
        with pytest.raises(RuntimeError):
            tasks.advance('a')
        first = tasks.get('a')
        held = tasks.recover('a', first['revision'], actor='host', reason='dependency unresolved', allow_replay=False)
        assert held['status'] == 'uncertain' and held['attempts'] == 1
        ready = tasks.retry('a', held['revision'], actor='host', reason='dependency reconciled')
        assert ready['status'] == 'ready' and ready['attempts'] == 1 and ready['state'] == first['state']
        with pytest.raises(RuntimeError):
            tasks.advance('a')
        second = tasks.get('a')
        held = tasks.recover('a', second['revision'], actor='host', reason='owner joined', allow_replay=False)
        assert held['attempts'] == 2
        with pytest.raises(ValueError, match='attempt limit'):
            tasks.retry('a', held['revision'], actor='host', reason='another request')
        assert tasks.get('a') == held


def test_cancel_callback_failure_preserves_current_claim_and_invocation_guard_rejects_wrong_owner(tmp_path):
    def failed(task):
        raise RuntimeError('stopped')
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow(failed)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(RuntimeError):
            tasks.advance('a', invocation_id='actual')
        claim = tasks.get('a')
        with pytest.raises(ValueError, match='no longer owns'):
            with tasks.guard_running('a', claim['revision'], invocation_id='someone else'):
                pytest.fail('wrong invocation acquired publication authority')
        def already_committed(task):
            raise ValueError('the external store already has a receipt')
        with pytest.raises(ValueError, match='already has a receipt'):
            tasks.cancel('a', claim['revision'], actor='host', reason='late', before_commit=already_committed)
        assert tasks.get('a') == claim and tasks.invocation('a', claim['revision']) == 'actual'


@pytest.mark.parametrize('point', ['create', 'owner'])
def test_process_loss_during_schema_upgrade_rolls_back_metadata_without_losing_existing_tasks(tmp_path, point):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()]) as tasks:
        original = tasks.submit('a', 'demo', 'first', {'saved': 'before upgrade'})
    with sqlite3.connect(path) as db:
        db.execute('DROP TABLE phase_identity')
        db.execute('DROP TABLE phase_invocations')
    crash = r'''
import os, sqlite3, sys
from agent.ext.scheduling.tasks import DurableTasks
original = sqlite3.connect
class Crash(sqlite3.Connection):
    def execute(self, sql, *args, **kwargs):
        result = super().execute(sql, *args, **kwargs)
        match = 'CREATE TABLE IF NOT EXISTS phase_identity' if sys.argv[2]=='create' else 'INSERT OR IGNORE INTO phase_identity'
        if match in sql: os._exit(23)
        return result
sqlite3.connect = lambda *args, **kwargs: original(*args, **dict(kwargs, factory=Crash))
DurableTasks(sys.argv[1], [])
'''
    process = subprocess.run([sys.executable, '-c', crash, str(path), point],
                             capture_output=True, text=True, timeout=15)
    assert process.returncode == 23, process.stderr
    with DurableTasks(path, [workflow()]) as reopened:
        assert reopened.get('a') == original
        identity = reopened.journal_id
    with DurableTasks(path, [workflow()]) as reopened:
        assert reopened.journal_id == identity and reopened.get('a') == original


def test_reopen_completes_an_old_binary_schema_commit_with_missing_owner_without_losing_tasks(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()]) as tasks:
        original = tasks.submit('a', 'demo', 'first', {'saved': 'before old initialization gap'})
    with sqlite3.connect(path) as db:
        db.execute('DELETE FROM phase_identity')
    with DurableTasks(path, [workflow()]) as reopened:
        assert reopened.get('a') == original
        identity = reopened.journal_id
    with DurableTasks(path, []) as reopened:
        assert reopened.journal_id == identity


def test_sleep_is_persistent_and_opening_never_runs_or_recovers_work(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    now = [100.0]
    with DurableTasks(path, [workflow()], clock=lambda: now[0]) as tasks:
        initial = tasks.submit('a', 'demo', 'first', {'value': [5]})
        assert initial['revision'] == 0 and tasks.ready() == ['a'] and tasks.next_wake() is None
        sleeping = tasks.advance('a')
        assert (sleeping['phase'], sleeping['status'], sleeping['until']) == ('last', 'sleeping', 110)
        assert tasks.ready() == [] and tasks.next_wake() == 110
    with DurableTasks(path, [], clock=lambda: 109.999) as tasks:
        assert tasks.get('a') == sleeping and tasks.advance('a') == sleeping
        assert tasks.next_wake() == 110
    with DurableTasks(path, [workflow()], clock=lambda: 110) as tasks:
        assert tasks.ready() == ['a']
        complete = tasks.advance('a')
        assert complete['result'] == {'value': [5]} and complete['status'] == 'completed'
        assert tasks.advance('a') == complete and tasks.next_wake() is None and tasks.ready() == []
        assert [event['action'] for event in tasks.events('a')] == [
            'admitted', 'started', 'sleeping', 'started', 'completed']
        assert [event['revision'] for event in tasks.events('a')] == list(range(5))


def test_admission_is_deduplicated_against_original_input_after_progress(tmp_path):
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow()], clock=lambda: 100) as tasks:
        state = {'value': [5]}
        tasks.submit('a', 'demo', 'first', state)
        state['value'].append(9)
        sleeping = tasks.advance('a')
        assert tasks.submit('a', 'demo', 'first', {'value': [5]}) == sleeping
        with pytest.raises(ValueError, match='different input'):
            tasks.submit('a', 'demo', 'first', state)
        sleeping['state']['value'].append(1)
        assert tasks.get('a')['state'] == {'value': [5]}


@pytest.mark.parametrize('safe_then,safe_now,expected', [(True, True, 'ready'), (True, False, 'uncertain'),
                                                       (False, True, 'uncertain'), (False, False, 'uncertain')])
def test_original_and_current_replay_consent_are_both_required(tmp_path, safe_then, safe_now, expected):
    path = tmp_path / 'tasks.sqlite'
    def fail(task):
        raise OSError('effect may already have happened')
    with DurableTasks(path, [workflow(fail, safe=safe_then)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(OSError):
            tasks.advance('a')
        running = tasks.get('a')
    with DurableTasks(path, [workflow(safe=safe_now)], clock=lambda: 100) as tasks:
        assert tasks.get('a') == running
        recovered = tasks.recover('a', running['revision'], actor='operator', reason='old process joined')
        assert recovered['status'] == expected
        if expected == 'uncertain':
            assert tasks.advance('a') == recovered
            result = tasks.resolve('a', recovered['revision'], Complete({'verified': 'external receipt'}),
                                   actor='operator', reason='backend confirmed completion')
            assert result['result'] == {'verified': 'external receipt'}
            with pytest.raises(ValueError):
                tasks.resolve('a', recovered['revision'], Complete('stale'), actor='operator', reason='too late')
        assert tasks.events('a')[2]['actor'] == 'operator'


def test_bounded_recovery_does_not_reset_attempts_without_a_committed_checkpoint(tmp_path):
    def fail(task):
        raise KeyboardInterrupt()
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow(fail)], max_attempts=2) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        for attempt in (1, 2):
            with pytest.raises(KeyboardInterrupt):
                tasks.advance('a')
            running = tasks.get('a')
            assert running['attempts'] == attempt
            result = tasks.recover('a', running['revision'], actor='host', reason='interrupted owner joined')
            assert result['status'] == ('ready' if attempt == 1 else 'uncertain')
        assert tasks.advance('a')['attempts'] == 2


def test_lowering_attempt_limit_on_reopen_cannot_dispatch_an_already_admitted_retry(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    def fail(task):
        raise OSError()
    with DurableTasks(path, [workflow(fail)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(OSError):
            tasks.advance('a')
        tasks.recover('a', tasks.get('a')['revision'], actor='host', reason='old invocation joined')
    with DurableTasks(path, [workflow()], max_attempts=1) as tasks:
        assert tasks.advance('a')['status'] == 'uncertain'
        assert tasks.get('a')['attempts'] == 1
        assert tasks.events('a')[-1]['action'] == 'attempt_limit'


def test_revoking_replay_after_recovery_is_rechecked_before_the_next_dispatch(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    def fail(task):
        raise OSError()
    with DurableTasks(path, [workflow(fail)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(OSError):
            tasks.advance('a')
        tasks.recover('a', tasks.get('a')['revision'], actor='host', reason='old invocation joined')
    calls = []
    with DurableTasks(path, [workflow(lambda task: calls.append(1) or Complete('unsafe retry'), safe=False)]) as tasks:
        assert tasks.advance('a')['status'] == 'uncertain'
        assert calls == []
        assert tasks.events('a')[-1]['action'] == 'replay_revoked'


@pytest.mark.parametrize('installed', [[], [workflow(version=2)]])
def test_missing_or_mismatched_definitions_block_without_mutation(tmp_path, installed):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()]) as tasks:
        admitted = tasks.submit('a', 'demo', 'first', {})
    with DurableTasks(path, installed) as tasks:
        assert tasks.get('a') == admitted
        with pytest.raises(ValueError, match='matching workflow'):
            tasks.advance('a')
        assert tasks.get('a') == admitted and len(tasks.events('a')) == 1


@pytest.mark.parametrize('operation', ['recover', 'cancel'])
def test_old_callback_cannot_overwrite_a_fenced_revision(tmp_path, operation):
    path = tmp_path / 'tasks.sqlite'
    def old_callback(task):
        with DurableTasks(path, [workflow()]) as host:
            result = getattr(host, operation)('a', task['revision'], actor='host', reason='fence old invocation')
            assert result['status'] == ('ready' if operation == 'recover' else 'cancelled')
        return Complete('late output')
    with DurableTasks(path, [workflow(old_callback)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(ValueError, match='stale task revision'):
            tasks.advance('a')
        assert tasks.get('a')['result'] is None
        assert tasks.events('a')[-1]['action'] == ('recovered' if operation == 'recover' else 'cancel_requested')


def test_two_connections_cannot_invoke_the_same_phase_while_it_is_running(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    entered, release = Event(), Event()
    calls = []
    def callback(task):
        calls.append(1)
        entered.set()
        assert release.wait(5)
        return Complete('one invocation')
    definition = workflow(callback)
    def run():
        with DurableTasks(path, [definition]) as tasks:
            return tasks.advance('a')
    with DurableTasks(path, [definition]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with ThreadPoolExecutor() as pool:
            first = pool.submit(run)
            try:
                assert entered.wait(5)
                assert tasks.advance('a')['status'] == 'running'
            finally:
                release.set()
            assert first.result(timeout=5)['result'] == 'one invocation'
    assert calls == [1]


@pytest.mark.parametrize('outcome', [None, Continue('missing', {}), Continue('first', {}),
                                    Continue('last', {}, float('nan')), Complete(float('inf'))])
def test_invalid_outcome_never_erases_the_running_attempt(tmp_path, outcome):
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow(lambda task: outcome)]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(ValueError):
            tasks.advance('a')
        assert tasks.get('a')['status'] == 'running'
        assert [e['action'] for e in tasks.events('a')] == ['admitted', 'started']


@pytest.mark.parametrize('fail_on', ['state', 'event'])
def test_checkpoint_and_event_failures_roll_back_together(tmp_path, fail_on):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()], clock=lambda: 100) as tasks:
        tasks.submit('a', 'demo', 'first', {})
        with sqlite3.connect(path) as db:
            if fail_on == 'state':
                db.execute("CREATE TRIGGER fail BEFORE UPDATE ON phase_tasks WHEN NEW.status = 'sleeping' "
                           "BEGIN SELECT RAISE(ABORT, 'disk failed'); END")
            else:
                db.execute("CREATE TRIGGER fail BEFORE INSERT ON phase_events WHEN NEW.action = 'sleeping' "
                           "BEGIN SELECT RAISE(ABORT, 'disk failed'); END")
        with pytest.raises(sqlite3.IntegrityError, match='disk failed'):
            tasks.advance('a')
    with DurableTasks(path, [workflow()]) as tasks:
        assert tasks.get('a')['status'] == 'running'
        assert tasks.get('a')['revision'] == 1
        assert [e['action'] for e in tasks.events('a')] == ['admitted', 'started']


def test_corrupt_persisted_replay_flag_is_not_interpreted_as_consent(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()]) as tasks:
        tasks.submit('a', 'demo', 'first', {})
    with sqlite3.connect(path) as db:
        db.execute('UPDATE phase_tasks SET replay_safe = 2')
    with DurableTasks(path, [workflow()]) as tasks:
        with pytest.raises(ValueError, match='invalid stored task'):
            tasks.advance('a')
        assert [e['action'] for e in tasks.events('a')] == ['admitted']


def test_bad_clock_rolls_back_admission_and_does_not_create_an_unwakeable_task(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    with DurableTasks(path, [workflow()], clock=lambda: float('nan')) as tasks:
        with pytest.raises(ValueError, match='finite time'):
            tasks.submit('a', 'demo', 'first', {})
        with pytest.raises(KeyError):
            tasks.get('a')
        assert tasks.events('a') == []


@pytest.mark.parametrize('state', ['ready', 'sleeping', 'uncertain'])
def test_cancellation_prevents_future_invocation_and_clears_wakeup(tmp_path, state):
    def fail(task):
        raise OSError()
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow(fail if state == 'uncertain' else None, safe=False)],
                      clock=lambda: 100) as tasks:
        task = tasks.submit('a', 'demo', 'first', {})
        if state == 'sleeping':
            task = tasks.advance('a')
        elif state == 'uncertain':
            with pytest.raises(OSError):
                tasks.advance('a')
            task = tasks.recover('a', tasks.get('a')['revision'], actor='host', reason='stopped')
        cancelled = tasks.cancel('a', task['revision'], actor='host', reason='no longer needed')
        assert cancelled['status'] == 'cancelled'
        assert tasks.next_wake() is None and tasks.ready() == [] and tasks.advance('a') == cancelled
        assert tasks.events('a')[-1]['action'] == 'cancel_requested'


CRASH_WORKER = '''
import os, sqlite3, sys
from agent.ext.scheduling.tasks import Complete, Continue, DurableTasks, Workflow
path, point = sys.argv[1:]
def phase(task):
    if point == 'claim': os._exit(17)
    if point == 'effect':
        with sqlite3.connect(path + '.backend') as db:
            db.execute('CREATE TABLE IF NOT EXISTS effects (value)')
            db.execute('INSERT INTO effects VALUES (1)')
        os._exit(17)
    return Continue('last', task['state'], 110)
definition = Workflow('demo', 1, {'first': phase, 'last': lambda task: Complete('done')})
with DurableTasks(path, [definition], clock=lambda: 100) as tasks:
    tasks.submit('a', 'demo', 'first', {})
    if point == 'admit': os._exit(17)
    tasks.advance('a')
    if point == 'sleep': os._exit(17)
with DurableTasks(path, [definition], clock=lambda: 110) as tasks:
    tasks.advance('a')
    os._exit(17)
'''


@pytest.mark.parametrize('point,expected', [('admit', 'ready'), ('claim', 'running'), ('effect', 'running'),
                                         ('sleep', 'sleeping'), ('complete', 'completed')])
def test_real_process_death_at_each_phase_boundary(tmp_path, point, expected):
    path = tmp_path / 'tasks.sqlite'
    crashed = subprocess.run([sys.executable, '-c', CRASH_WORKER, str(path), point],
                             text=True, capture_output=True, timeout=15)
    assert crashed.returncode == 17, crashed.stderr
    with DurableTasks(path, [workflow(safe=False)], clock=lambda: 109) as tasks:
        task = tasks.get('a')
        assert task['status'] == expected
        if point in ('claim', 'effect'):
            assert tasks.recover('a', task['revision'], actor='host', reason='worker exited')['status'] == 'uncertain'
            assert tasks.advance('a')['status'] == 'uncertain'
        elif point == 'sleep':
            assert tasks.advance('a') == task and tasks.next_wake() == 110
    if point == 'effect':
        with sqlite3.connect(str(path) + '.backend') as backend:
            assert backend.execute('SELECT COUNT(*) FROM effects').fetchone()[0] == 1
    if point == 'sleep':
        with DurableTasks(path, [workflow()], clock=lambda: 110) as tasks:
            assert tasks.advance('a')['status'] == 'completed'


def test_agent_answer_is_reused_after_process_death_before_phase_checkpoint(tmp_path):
    path = tmp_path / 'tasks.sqlite'
    conversation = tmp_path / 'conversation.sqlite'
    code = '''
import os, sys
from importlib import import_module
from agent import ScriptedClient
from agent.ext.scheduling.tasks import DurableTasks, Workflow
from examples._offline import session_chat
definition = import_module('examples.31_task_phases').calculation_workflow(ScriptedClient(session_chat()))
original = definition.phases['calculate']
def crash(task):
    original(task)
    os._exit(17)
definition.phases['calculate'] = crash
with DurableTasks(sys.argv[1], [definition], clock=lambda: 100) as tasks:
    tasks.submit('sum', 'calculation', 'calculate', {'conversation': sys.argv[2], 'deadline': 110})
    tasks.advance('sum')
'''
    first = subprocess.run([sys.executable, '-c', code, str(path), str(conversation)],
                           capture_output=True, text=True, timeout=15)
    assert first.returncode == 17, first.stderr
    with DurableSession(conversation) as session:
        assert session.submit('calculate-v1', 'Compute 2 + 3.')['answer'] == '5'
    def unexpected_request(**kwargs):
        pytest.fail('completed admitted conversation must not send another request')
    definition = import_module('examples.31_task_phases').calculation_workflow(ScriptedClient(unexpected_request))
    with DurableTasks(path, [definition], clock=lambda: 110) as tasks:
        tasks.recover('sum', tasks.get('sum')['revision'], actor='host', reason='crashed process exited')
        assert tasks.advance('sum')['status'] == 'sleeping'
        assert tasks.advance('sum')['result'] == '5'
        assert tasks.get('sum')['attempts'] == 1
