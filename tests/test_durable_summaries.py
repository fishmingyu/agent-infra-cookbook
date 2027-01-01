"""Driver ownership and explicit collection; the runtime's threshold/control integration is tested separately."""

from copy import deepcopy
import json
import sqlite3
from threading import Event
from unittest.mock import patch

import pytest

from agent import SQLiteSession, ScriptedClient
from agent.context.compaction import plan_compaction
from agent.errors import APIConnectionError, Cancelled, ConfigError
from agent.ext.recovery.background import DurableSummaries, SummaryRecoveryRequired
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.messages import notice
from examples._offline import response_record_chat

HISTORY = [{'role': 'user', 'content': 'Inspect the old experiment'},
           {'role': 'assistant', 'content': 'Measured evidence. ' * 200},
           {'role': 'user', 'content': 'Now explain the result'}]


def open_source(path, name='source'):
    source = SQLiteSession(path / (name + '.sqlite'))
    if not source.get_items():
        source.add_items(deepcopy(HISTORY))
    return source


def open_jobs(path, calls, *, answer=response_record_chat, factory=None, guard=None, ledger=None, **options):
    def configure(spec, stage):
        if factory is not None:
            factory(spec, stage)
        def respond(**body):
            calls.append(deepcopy(body))
            return answer(**body)
        return ScriptedClient(respond, on_attempt=None if ledger is None else ledger.observer(
            'summary', estimate=lambda body: 1))
    return CompactionJobs(path / 'jobs', configure, scope='lesson', target='fixture', policy_version='v1',
                          workers=1, guard=guard, **options)


def start(driver, source):
    snapshot = source.get_items()
    return driver.start(source, snapshot=snapshot, plan=plan_compaction(snapshot, 4000), model='fixture',
                         window=4000, prefix=None, reserve_tokens=0, owner={'input': 'actual-parent-input'})


def test_start_is_admission_only_and_reads_do_not_construct_clients_or_call_guards(tmp_path):
    calls, clients, guards = [], [], []
    with open_source(tmp_path) as source, open_jobs(
            tmp_path, calls, factory=lambda spec, stage: clients.append(stage),
            guard=lambda event: guards.append(event['operation'])) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        before = deepcopy(guards)
        assert driver.pending(source) == handle
        assert driver.status(source, handle) == {
            'ready': False, 'blocked': None, 'phase': 'transcript', 'status': 'ready', 'reports': []}
        assert driver.receipt(source, handle) is None
        assert guards == before and clients == calls == []
        source.add_items([notice('A notice after runtime freeze')])
        assert start(driver, source) == handle
        outcome = driver.collect(source, handle, wait=True)
        assert outcome['applied'] and outcome['stored'] and not outcome['unkept'] and outcome['added'] == 1
        assert outcome['reports'][0]['reported_usage']['total_tokens'] == 7
        assert len(calls) == 1 and len(clients) == 1
        again = driver.collect(source, handle, wait=True)
        assert again['applied'] and not again['stored'] and again['receipt'] == outcome['receipt']
        assert len(calls) == 1 and driver.pending(source) is None


def test_cold_discovery_returns_the_original_descriptor_without_configuring_a_client(tmp_path):
    calls = []
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls) as jobs:
        handle = start(DurableSummaries(jobs), source)
        configuration = DurableSummaries(jobs).configuration()
    def forbidden(*args):
        pytest.fail('passive discovery cannot invoke client construction or current action policy')
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, factory=forbidden, guard=forbidden) as jobs:
        driver = DurableSummaries(jobs)
        assert driver.configuration() == configuration and driver.pending(source) == handle
        assert not driver.status(source, handle)['ready'] and driver.receipt(source, handle) is None
        assert calls == []


def test_unknown_paid_output_requires_separate_recovery_and_retains_uncertain_spend(tmp_path):
    calls = []
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'lesson', 10000)
    def lost(**body):
        raise APIConnectionError('the output was lost')
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, answer=lost, ledger=ledger) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        with pytest.raises(SummaryRecoveryRequired):
            driver.collect(source, handle, wait=True)
        task = jobs.get(handle['job'])
        assert task['status'] == 'running' and len(calls) == 1 and ledger.snapshot()['uncertain'] == 1
        held = jobs.recover(task['id'], task['revision'], actor='host', reason='old worker stopped and joined')
        assert held['status'] == 'uncertain'
        with pytest.raises(SummaryRecoveryRequired):
            driver.collect(source, handle, wait=True)
        assert len(calls) == 1 and ledger.snapshot()['uncertain'] == 1
        assert source.get_items() == HISTORY


def test_cancelling_the_foreground_wait_preserves_the_job_and_its_late_result(tmp_path):
    calls, entered, release, cancel = [], Event(), Event(), Event()
    def answer(**body):
        entered.set()
        assert release.wait(10)
        return response_record_chat(**body)
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, answer=answer) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        try:
            assert driver.collect(source, handle) is None
            assert entered.wait(10)
            cancel.set()
            with pytest.raises(Cancelled):
                driver.collect(source, handle, wait=True, cancel=cancel)
            assert driver.pending(source) == handle and jobs.get(handle['job'])['status'] == 'running'
        finally:
            release.set()
        jobs.wait(10)
        assert driver.collect(source, handle, wait=True)['stored'] and len(calls) == 1


def test_source_receipt_collects_after_stopped_owner_recovery_at_the_phase_cap(tmp_path):
    calls = []
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, max_attempts=1) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        driver.collect(source, handle)
        jobs.wait(10)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                       "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'checkpoint lost'); END")
        with pytest.raises(sqlite3.IntegrityError):
            driver.collect(source, handle, wait=True)
        assert driver.receipt(source, handle)['status'] == 'published'
        with pytest.raises(SummaryRecoveryRequired):
            driver.collect(source, handle, wait=True)
        with sqlite3.connect(tmp_path / 'jobs' / 'jobs.sqlite') as db:
            db.execute('DROP TRIGGER fail')
        task = jobs.get(handle['job'])
        assert jobs.recover(task['id'], task['revision'], actor='host', reason='owner stopped')['status'] == 'uncertain'
        outcome = driver.collect(source, handle, wait=True)
        assert outcome['applied'] and not outcome['stored'] and outcome['status'] == 'published'
        assert len(calls) == 1 and sum(item['role'] == 'compaction' for item in source.get_items()) == 1


def test_a_wrong_source_or_changed_descriptor_cannot_dispatch_or_publish(tmp_path):
    calls = []
    with open_source(tmp_path) as source, open_source(tmp_path, 'other') as other, open_jobs(tmp_path, calls) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        with pytest.raises(ConfigError, match='another source'):
            driver.collect(other, handle, wait=True)
        forged = {**handle, 'spec': '0' * 64}
        with pytest.raises(ConfigError, match='frozen ownership'):
            driver.status(source, forged)
        assert calls == [] and source.get_items() == other.get_items() == HISTORY


def test_source_receipt_must_match_the_actual_model_artifact_not_only_its_job_id(tmp_path):
    calls = []
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        driver.collect(source, handle)
        jobs.wait(10)
        source.publish_compaction(handle['journal'], handle['job'], HISTORY,
                                   {'role': 'compaction', 'summary': 'An unrelated summary', 'keep': 1},
                                   source_identity=source.compaction_identity())
        with pytest.raises(ConfigError, match='owned background summary artifact'):
            driver.receipt(source, handle)
        assert len(calls) == 1


def test_cold_reserved_capacity_requires_reconciliation_instead_of_an_unbounded_wait(tmp_path):
    calls = []
    with open_source(tmp_path) as source:
        with open_jobs(tmp_path, calls) as jobs:
            driver = DurableSummaries(jobs)
            handle = start(driver, source)
            with patch('concurrent.futures.ThreadPoolExecutor.submit', side_effect=RuntimeError('executor stopped')):
                with pytest.raises(RuntimeError):
                    jobs.poll()
        with open_jobs(tmp_path, calls) as reopened:
            driver = DurableSummaries(reopened)
            assert driver.status(source, handle)['blocked'] == 'cold_capacity'
            with pytest.raises(SummaryRecoveryRequired, match='cold_capacity'):
                driver.collect(source, handle, wait=True)
            assert calls == []
            [attempt] = reopened.scheduler.attempts()
            reopened.scheduler.reconcile(attempt['id'], attempt['revision'], actor='host', reason='old owner stopped')
            assert driver.collect(source, handle, wait=True)['stored'] and len(calls) == 1


def test_cold_discovery_keeps_a_paid_failed_summary_until_explicit_collection(tmp_path):
    calls = []
    def unusable(**body):
        raw = json.loads(response_record_chat())
        raw['choices'][0]['message']['tool_calls'] = [
            {'id': 'read', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}]
        raw['choices'][0]['finish_reason'] = 'tool_calls'
        return json.dumps(raw)
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, answer=unusable) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        driver.schedule(source, handle)
        jobs.wait(10)
        assert jobs.get(handle['job'])['status'] == 'completed' and len(calls) == 1
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, answer=unusable) as jobs:
        driver = DurableSummaries(jobs)
        assert driver.pending(source) == handle and driver.status(source, handle)['ready']
        outcome = driver.collect(source, handle, wait=True)
        assert outcome['unkept'] and not outcome['applied'] and not outcome['stored']
        assert outcome['reports'][0]['reported_usage']['total_tokens'] == 7
        assert driver.pending(source) is None and source.get_items() == HISTORY
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls, answer=unusable) as jobs:
        assert DurableSummaries(jobs).pending(source) is None and len(calls) == 1


def test_foreground_control_must_save_its_report_before_source_publication(tmp_path):
    calls = []
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        driver.schedule(source, handle)
        jobs.wait(10)
        def fail(reports):
            assert reports[0]['reported_usage']['total_tokens'] == 7
            raise sqlite3.OperationalError('foreground report checkpoint failed')
        with pytest.raises(sqlite3.OperationalError, match='report checkpoint'):
            driver.collect(source, handle, wait=True, before_publish=fail)
        assert source.get_items() == HISTORY and driver.receipt(source, handle) is None
        assert driver.pending(source) == handle and jobs.get(handle['job'])['status'] == 'ready'
        assert driver.collect(source, handle, wait=True)['stored'] and len(calls) == 1


def test_cancellation_during_the_foreground_report_save_leaves_the_ready_job_uncollected(tmp_path):
    calls, cancel = [], Event()
    with open_source(tmp_path) as source, open_jobs(tmp_path, calls) as jobs:
        driver = DurableSummaries(jobs)
        handle = start(driver, source)
        driver.schedule(source, handle)
        jobs.wait(10)
        with pytest.raises(Cancelled, match='before durable'):
            driver.collect(source, handle, wait=True, cancel=cancel, before_publish=lambda reports: cancel.set())
        assert source.get_items() == HISTORY and driver.receipt(source, handle) is None
        assert jobs.get(handle['job'])['status'] == 'ready' and driver.pending(source) == handle
        cancel.clear()
        assert driver.collect(source, handle, wait=True, cancel=cancel)['stored'] and len(calls) == 1


def test_a_narrowed_publication_attempt_cap_cannot_acknowledge_an_uncertain_job(tmp_path):
    calls = []
    with open_source(tmp_path) as source:
        with open_jobs(tmp_path, calls) as jobs:
            driver = DurableSummaries(jobs)
            handle = start(driver, source)
            driver.schedule(source, handle)
            jobs.wait(10)
            with patch.object(source, 'publish_compaction', side_effect=sqlite3.OperationalError('source unavailable')):
                with pytest.raises(sqlite3.OperationalError, match='source unavailable'):
                    driver.collect(source, handle, wait=True)
            task = jobs.get(handle['job'])
            jobs.recover(task['id'], task['revision'], actor='host', reason='old publication stopped')
        with open_jobs(tmp_path, calls, max_attempts=1) as jobs:
            driver = DurableSummaries(jobs)
            assert driver.pending(source) == handle and driver.status(source, handle)['ready']
            with pytest.raises(SummaryRecoveryRequired, match='terminal outcome: uncertain'):
                driver.collect(source, handle, wait=True)
            assert driver.pending(source) == handle and source.get_items() == HISTORY and len(calls) == 1
        with open_jobs(tmp_path, calls) as jobs:
            task = jobs.get(handle['job'])
            jobs.recover(task['id'], task['revision'], actor='host', reason='original publication capacity restored')
            driver = DurableSummaries(jobs)
            assert driver.collect(source, handle, wait=True)['stored'] and len(calls) == 1


def test_a_summary_that_finishes_during_a_status_read_is_ready_not_blocked(tmp_path):
    """Publication is coordinator-only, so a job that just reached it looks blocked to a read made for the old phase."""
    release = Event()
    def summarize(**body):
        assert release.wait(10)
        return response_record_chat()
    with open_source(tmp_path) as source:
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(summarize), scope='lesson',
                            target='fixture', policy_version='v1', workers=1) as jobs:
            driver = DurableSummaries(jobs)
            handle = start(driver, source)
            jobs.poll()
            wake = jobs.scheduler.wake
            def finished_first():
                release.set()
                jobs.wait(10)
                return wake()
            with patch.object(jobs.scheduler, 'wake', finished_first):
                progress = driver.status(source, handle)
            assert progress['ready'] and progress['blocked'] is None and progress['phase'] == 'publish'
