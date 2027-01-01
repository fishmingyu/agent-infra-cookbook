"""Native decision results survive failures independently of workflow, observation and accounting state."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import json
import sqlite3
import subprocess
import sys
from threading import Barrier, Event

import pytest

from agent import Cancelled
from agent.errors import APIStatusError, ExtractionError, TokenBudgetExceeded
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.decisions.decision_journal import DecisionDefinition, DecisionJournal
from agent.ext.decisions.decisions import ChoicePolicy
from agent.ext.recovery.requests import RequestJournal
from agent.model.decisions import DecisionClient, Question
from test_decisions import QUESTIONS, decision_server, reply


def definition(endpoint, provider='openai', *, safe=False, version=1, observer=None, questions=None):
    return DecisionDefinition('routing', DecisionClient(provider, 'requested-alias', endpoint=endpoint,
        api_key='fixture-secret-do-not-store', on_attempt=observer),
        tuple(QUESTIONS if questions is None else questions), version=version, replay_safe=safe)


def journal(root, spec, **options):
    return DecisionJournal(root / 'decisions.sqlite', [spec], scope='support', **options)


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_results_are_saved_once_and_reused_after_reopen_with_typed_keys(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    spec = definition(endpoint, provider)
    saved = journal(tmp_path, spec)
    job = saved.submit('ticket-1', 'routing', 'Charged twice.')
    assert saved.submit('ticket-1', 'routing', 'Charged twice.')['id'] == job['id']
    with pytest.raises(ValueError, match='different decision work'):
        saved.submit('ticket-1', 'routing', 'Changed input')
    result = saved.run(job['id'])
    assert result.raw == reply(provider) and result.model == 'pinned-build'
    assert result.answers['duplicate'].probabilities == {True: .92, False: pytest.approx(.08)}
    assert set(result.answers['severity'].probabilities) == {0, 1, 2}
    assert result.answers['route'].confidence == .71 and ChoicePolicy().select(result.answers['route']) == 'billing'
    result.raw['answers'] = 'caller mutation'
    reopened = journal(tmp_path, spec)
    assert reopened.run(job['id']).raw == reply(provider)
    assert reopened.result(job['id']).usage == {'input_tokens': 80, 'output_tokens': 0}
    assert len(server['requests']) == 1 and len(reopened.attempts(job['id'])) == 1
    assert reopened.get(job['id'])['state'] == 'completed'
    for path in tmp_path.glob('decisions.sqlite*'):
        assert b'fixture-secret-do-not-store' not in path.read_bytes()


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_refusal_and_missing_usage_survive_as_refusal_and_unknown(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    data = reply(provider)
    if provider == 'openai':
        data['answers'][1] = {'name': 'route', 'type': 'refusal'}
    else:
        data['answers']['route'] = {'type': 'refusal'}
    del data['usage']
    server['body'] = json.dumps(data).encode()
    saved = journal(tmp_path, definition(endpoint, provider))
    job = saved.submit('refused', 'routing', 'Unclear request')
    assert saved.run(job['id']).answers['route'].refused
    restored = saved.result(job['id'])
    assert restored.usage is None and restored.answers['route'].probabilities == {}
    assert ChoicePolicy(0, 0).select(restored.answers['route']) == 'review'
    assert saved.attempts(job['id'])[0]['usage_state'] == 'absent'


def test_capture_and_accounting_failures_are_independent_and_first_failure_survives(decision_server, tmp_path):
    endpoint, server = decision_server
    observed = []
    class Receipt:
        def record(self, usage, **options):
            observed.append(('usage', usage))
            raise RuntimeError('accounting rejected')
        def outcome(self, kind, **options):
            observed.append(('outcome', kind))
    def capture(raw):
        observed.append(('capture', raw))
        raise sqlite3.OperationalError('capture storage failed')
    client = definition(endpoint, observer=lambda body: Receipt()).client
    with pytest.raises(sqlite3.OperationalError, match='capture storage failed'):
        client.decide('text', QUESTIONS, on_response=capture)
    assert [kind for kind, _ in observed] == ['capture', 'usage', 'outcome']
    assert observed[1][1] == {'input_tokens': 80, 'output_tokens': 0}
    assert observed[2][1] == 'response' and len(server['requests']) == 1


def test_saved_response_survives_observer_failure_and_recovery_does_not_repeat_http(decision_server, tmp_path):
    endpoint, server = decision_server
    class Broken:
        def record(self, *args, **kwargs):
            raise RuntimeError('observer failed after response')
    spec = definition(endpoint, observer=lambda body: Broken())
    saved = journal(tmp_path, spec)
    job = saved.submit('observed', 'routing', 'Charged twice.')
    with pytest.raises(RuntimeError, match='observer failed'):
        saved.run(job['id'])
    [attempt] = saved.attempts(job['id'])
    assert attempt['raw'] is not None and attempt['outcome'] == 'response'
    assert saved.get(job['id'])['state'] == 'failed'
    recovered = saved.recover(job['id'], saved.get(job['id'])['revision'], actor='host', reason='invocation stopped')
    assert recovered['state'] == 'completed' and saved.run(job['id']).answers['route'].value == 'billing'
    assert len(server['requests']) == 1


def test_captured_invalid_result_keeps_usage_but_cannot_publish(decision_server, tmp_path):
    endpoint, server = decision_server
    raw = reply('openai')
    raw['answers'][1]['choice'] = 'technical'
    server['body'] = json.dumps(raw).encode()
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    saved = journal(tmp_path, definition(endpoint, observer=ledger.observer('decision')))
    job = saved.submit('invalid', 'routing', 'Charged twice.')
    with pytest.raises(ExtractionError):
        saved.run(job['id'])
    assert ledger.snapshot()['spent'] == 80
    recovered = saved.recover(job['id'], saved.get(job['id'])['revision'], actor='host', reason='validation failed')
    assert recovered['state'] == 'failed' and not recovered['result_available']
    assert saved.attempts(job['id'])[0]['validation'] == 'invalid'
    with pytest.raises(ValueError, match='no published'):
        saved.result(job['id'])
    assert len(server['requests']) == 1


def test_post_io_cancellation_saves_response_and_usage_without_reopening_work(decision_server, tmp_path):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    cancel = Event()
    server['on_request'] = cancel.set
    saved = journal(tmp_path, definition(endpoint, observer=ledger.observer('decision')))
    job = saved.submit('cancel', 'routing', 'Charged twice.')
    with pytest.raises(Cancelled):
        saved.run(job['id'], cancel=cancel)
    [attempt] = saved.attempts(job['id'])
    assert attempt['raw'] is not None and ledger.snapshot()['spent'] == 80
    assert saved.get(job['id'])['cancelled'] and saved.evidence(job['id'], attempt['id']).usage['input_tokens'] == 80
    recovered = saved.recover(job['id'], saved.get(job['id'])['revision'], actor='host', reason='socket returned')
    assert recovered['state'] == 'cancelled' and recovered['result_available']
    assert saved.result(job['id']).answers['route'].value == 'billing'
    cancel.clear()
    with pytest.raises(Cancelled):
        saved.run(job['id'])
    with pytest.raises(ValueError, match='current reconciled'):
        saved.retry(job['id'], recovered['revision'], actor='host', reason='cannot reopen cancellation')
    assert len(server['requests']) == 1


def test_cancelled_cached_run_returns_no_result_and_starts_no_attempt(decision_server, tmp_path):
    endpoint, server = decision_server
    saved = journal(tmp_path, definition(endpoint))
    job = saved.submit('cached', 'routing', 'text')
    saved.run(job['id'])
    cancel = Event()
    cancel.set()
    with pytest.raises(Cancelled):
        saved.run(job['id'], cancel=cancel)
    assert len(server['requests']) == len(saved.attempts(job['id'])) == 1


@pytest.mark.parametrize('changed', ['version', 'taxonomy', 'model', 'route', 'missing'])
def test_changed_definitions_block_activation_but_leave_historical_results_readable(decision_server, tmp_path, changed):
    endpoint, server = decision_server
    spec = definition(endpoint)
    saved = journal(tmp_path, spec)
    job = saved.submit('original', 'routing', 'text')
    saved.run(job['id'])
    if changed == 'version':
        new = replace(spec, version=2)
    elif changed == 'taxonomy':
        new = replace(spec, questions=tuple([replace(QUESTIONS[0], instructions='Changed meaning'), *QUESTIONS[1:]]))
    elif changed == 'model':
        new = replace(spec, client=DecisionClient('openai', 'other', endpoint=endpoint, api_key='k'))
    elif changed == 'route':
        new = replace(spec, client=DecisionClient('openai', 'requested-alias', endpoint=endpoint+'?other', api_key='k'))
    else:
        new = None
    reopened = DecisionJournal(saved.path, [new] if new else [], scope='support')
    assert not reopened.get(job['id'])['available']
    assert reopened.result(job['id']).raw == reply('openai')
    with pytest.raises(ValueError, match='matching decision definition'):
        reopened.run(job['id'])
    assert len(server['requests']) == 1


def test_request_and_budget_links_belong_to_the_exact_native_attempt(decision_server, tmp_path):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    observer = requests.observer('routing', protocol='native-openai', target='local fixture', policy_version='v1',
                                 admit=ledger.observer('routing'))
    saved = journal(tmp_path, definition(endpoint, observer=observer))
    job = saved.submit('linked', 'routing', 'text')
    saved.run(job['id'])
    [attempt] = saved.attempts(job['id'])
    [request] = requests.attempts()
    assert attempt['admission_id'] == request['id'] and attempt['series_id'] == request['series']
    assert requests.reconstruct(attempt['admission_id']) == server['requests'][0][2] == saved.get(job['id'])['body']
    assert next(row for row in ledger.attempts() if row['id'] == request['admission_id'])['state'] == 'settled'
    assert attempt['http_status'] == 200 and attempt['observation_complete'] == 1


def test_oversized_capture_does_not_erase_complete_accounting(decision_server, tmp_path):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    saved = journal(tmp_path, definition(endpoint, observer=ledger.observer('routing')), max_result_bytes=20)
    job = saved.submit('oversize', 'routing', 'text')
    with pytest.raises(ValueError, match='capture limit'):
        saved.run(job['id'])
    [attempt] = saved.attempts(job['id'])
    assert attempt['state'] == 'oversize' and attempt['raw'] is None and attempt['raw_bytes'] > 20
    assert attempt['usage']['input_tokens'] == 80 and attempt['outcome'] == 'response'
    assert ledger.snapshot()['spent'] == 80 and not saved.get(job['id'])['result_available']


def test_denied_admission_starts_no_http_and_cannot_be_blindly_rerun(decision_server, tmp_path):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 20)
    saved = journal(tmp_path, definition(endpoint, observer=ledger.observer('routing')))
    job = saved.submit('denied', 'routing', 'text')
    with pytest.raises(TokenBudgetExceeded):
        saved.run(job['id'])
    assert server['requests'] == [] and saved.attempts(job['id'])[0]['state'] == 'not_dispatched'
    with pytest.raises(ValueError, match='not queued'):
        saved.run(job['id'])


def test_input_and_declaration_hashes_are_checked_before_dispatch_or_evidence_reads(decision_server, tmp_path):
    endpoint, server = decision_server
    saved = journal(tmp_path, definition(endpoint))
    job = saved.submit('tampered', 'routing', 'text')
    with sqlite3.connect(saved.path) as db:
        db.execute('UPDATE decision_jobs SET input = ? WHERE id = ?', ('changed without new admission', job['id']))
    with pytest.raises(ValueError, match='digest'):
        saved.run(job['id'])
    assert server['requests'] == []


WORKER = r'''
import os,sys
from pathlib import Path
from agent.ext.decisions.decision_journal import DecisionDefinition, DecisionJournal
from agent.model.decisions import DecisionClient, Question
root,endpoint,provider,boundary,safe=Path(sys.argv[1]),sys.argv[2],sys.argv[3],sys.argv[4],sys.argv[5]=='yes'
questions=(Question('duplicate','predicate','Was the customer charged twice?'),
 Question('route','choice','Which queue should handle this?',
         choices={'billing':'Charges and refunds','technical':'Product failures'}),
 Question('severity','score','How severe is the problem?',levels=('Minor','Blocked','Urgent')))
client=DecisionClient(provider,'requested-alias',endpoint=endpoint,api_key='fixture-secret-do-not-store')
definition=DecisionDefinition('routing',client,questions,replay_safe=safe)
saved=DecisionJournal(root/'decisions.sqlite',[definition],scope='support')
job=saved.submit('process','routing','text')
if boundary=='captured':
 original=client.decide
 def decide(*args,**kwargs):
  capture=kwargs['on_response']
  def stop(raw):
   capture(raw)
   os._exit(23)
  kwargs['on_response']=stop
  return original(*args,**kwargs)
 client.decide=decide
elif boundary=='active':
 def exit_after_admission(body):
  print('admitted',flush=True)
  os._exit(23)
 client.on_attempt=exit_after_admission
if boundary=='workflow':
 from agent.ext.scheduling.tasks import DurableTasks,Workflow
 def classify(task):
  saved.run(task['state']['decision_job'])
  os._exit(23)
 workflow=Workflow('routing-flow',1,{'classify':classify},replay_safe=frozenset({'classify'}))
 with DurableTasks(root/'tasks.sqlite',[workflow]) as tasks:
  tasks.submit('flow','routing-flow','classify',{'decision_job':job['id']})
  tasks.advance('flow')
else:
 saved.run(job['id'])
if boundary=='published': os._exit(23)
raise RuntimeError('crash boundary was not reached')
'''


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
@pytest.mark.parametrize('boundary', ['captured', 'published'])
def test_real_process_exit_keeps_received_results_without_another_native_request(
        decision_server, tmp_path, provider, boundary):
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), endpoint, provider, boundary, 'no'],
                            capture_output=True, text=True, timeout=15)
    assert worker.returncode == 23, worker.stderr
    saved = journal(tmp_path, definition(endpoint, provider))
    [job] = saved.jobs()
    assert len(server['requests']) == 1
    if boundary == 'captured':
        assert job['state'] == 'active'
        with pytest.raises(ValueError, match='not queued'):
            saved.run(job['id'])
        saved.recover(job['id'], job['revision'], actor='operator', reason='process exit 23 observed')
    result = saved.run(job['id'])
    assert result.raw == reply(provider) and result.answers['route'].confidence == .71
    assert set(result.answers['duplicate'].probabilities) == {True, False}
    assert set(result.answers['severity'].probabilities) == {0, 1, 2}
    assert len(server['requests']) == 1 and len(saved.attempts(job['id'])) == 1


@pytest.mark.parametrize('original,current', [(False, True), (True, False), (True, True)])
def test_missing_response_recovery_intersects_original_and_current_replay_consent(
        decision_server, tmp_path, original, current):
    endpoint, server = decision_server
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), endpoint, 'openai', 'active',
                             'yes' if original else 'no'], capture_output=True, text=True, timeout=15)
    assert worker.returncode == 23
    saved = journal(tmp_path, definition(endpoint, safe=current))
    [job] = saved.jobs()
    recovered = saved.recover(job['id'], job['revision'], actor='host', reason='process stopped without a response')
    assert recovered['state'] == ('queued' if original and current else 'uncertain')
    assert server['requests'] == [] and recovered['attempts'] == 1
    if original and current:
        saved.run(job['id'])
        assert len(server['requests']) == 1 and saved.get(job['id'])['attempts'] == 2
    else:
        with pytest.raises(ValueError, match='not queued'):
            saved.run(job['id'])


def test_cancel_and_recovery_refuse_a_known_live_invocation_and_keep_late_response(decision_server, tmp_path):
    endpoint, server = decision_server
    entered, release = Event(), Event()
    def hold():
        entered.set()
        assert release.wait(5)
    server['on_request'] = hold
    saved = journal(tmp_path, definition(endpoint))
    job = saved.submit('live', 'routing', 'text')
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(saved.run, job['id'])
        try:
            assert entered.wait(5)
            current = saved.get(job['id'])
            with pytest.raises(ValueError, match='stop and join'):
                saved.recover(job['id'], current['revision'], actor='host', reason='not stopped yet')
            cancelled = saved.cancel(job['id'], actor='host', reason='stop requested')
            release.set()
            with pytest.raises(Cancelled):
                future.result(10)
        finally:
            release.set()
    [attempt] = saved.attempts(job['id'])
    assert attempt['raw'] is not None and saved.evidence(job['id'], attempt['id']).answers['route'].value == 'billing'
    recovered = saved.recover(job['id'], cancelled['revision'], actor='host', reason='old socket returned and joined')
    assert recovered['state'] == 'cancelled' and len(server['requests']) == 1


def test_late_old_response_is_retained_but_cannot_replace_a_newer_attempt_result(decision_server, tmp_path):
    endpoint, server = decision_server
    entered, release = Event(), Event()
    old, new = reply('openai'), reply('openai')
    old['model'], new['model'] = 'old-response-name', 'replacement-response-name'
    def hold_first():
        if len(server['requests']) == 1:
            entered.set()
            assert release.wait(5)
        else:
            server['body'] = json.dumps(new).encode()
    server['on_request'] = hold_first
    saved = journal(tmp_path, definition(endpoint, safe=True))
    job = saved.submit('late', 'routing', 'text')
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(saved.run, job['id'])
        try:
            assert entered.wait(5)
            other = journal(tmp_path, definition(endpoint, safe=True))
            # Deliberately violate the host's stop-before-recovery obligation to exercise publication fencing.
            other.recover(job['id'], other.get(job['id'])['revision'], actor='fault injection',
                          reason='test a late owner that wrongly resumes')
            assert other.run(job['id']).model == 'replacement-response-name'
            server['body'] = json.dumps(old).encode()
            release.set()
            with pytest.raises(ValueError, match='stale decision attempt'):
                future.result(10)
        finally:
            release.set()
    first, second = other.attempts(job['id'])
    assert other.result(job['id']).model == 'replacement-response-name'
    assert other.evidence(job['id'], first['id']).model == 'old-response-name'
    assert other.get(job['id'])['result_attempt'] == second['id'] and len(server['requests']) == 2


@pytest.mark.parametrize('record_fails', [False, True])
def test_cancellation_during_nested_admission_keeps_receipt_links_but_sends_no_http(
        decision_server, tmp_path, record_fails):
    endpoint, server = decision_server
    entered, release = Event(), Event()
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    admit = ledger.observer('routing')
    class Receipt:
        def __init__(self, delegate):
            self.id, self.delegate = delegate.id, delegate
        def record(self, *args, **kwargs):
            self.delegate.record(*args, **kwargs)
            if record_fails:
                raise RuntimeError('fixture record failure must not hide cancellation or skip outcome')
    def paused(body):
        receipt = admit(body)
        entered.set()
        assert release.wait(5)
        return Receipt(receipt)
    observer = requests.observer('routing', protocol='native-openai', target='local fixture', policy_version='v1',
                                 admit=paused)
    saved = journal(tmp_path, definition(endpoint, observer=observer))
    job = saved.submit('admission', 'routing', 'text')
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(saved.run, job['id'])
        try:
            assert entered.wait(5)
            saved.cancel(job['id'], actor='host', reason='cancel before callback returns')
            release.set()
            with pytest.raises(Cancelled):
                future.result(10)
        finally:
            release.set()
    [attempt] = saved.attempts(job['id'])
    [reservation] = ledger.attempts()
    [request] = requests.attempts()
    assert attempt['admission_id'] == request['id'] and request['admission_id'] == reservation['id']
    assert request['state'] == 'closed' and request['outcome'] == 'error' and request['error_type'] == 'Cancelled'
    assert attempt['state'] == 'not_dispatched' and attempt['outcome'] == 'error'
    assert reservation['state'] == 'uncertain' and server['requests'] == []


@pytest.mark.parametrize('safe', [False, True])
def test_real_process_killed_during_http_has_no_invented_response_and_requires_recovery(
        decision_server, tmp_path, safe):
    endpoint, server = decision_server
    entered, release = Event(), Event()
    def hold():
        entered.set()
        assert release.wait(5)
    server['on_request'] = hold
    worker = subprocess.Popen([sys.executable, '-c', WORKER, str(tmp_path), endpoint, 'openai', 'network',
                               'yes' if safe else 'no'], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        assert entered.wait(5)
        worker.kill()
        worker.communicate(timeout=5)
        release.set()
        saved = journal(tmp_path, definition(endpoint, safe=safe))
        [job] = saved.jobs()
        assert saved.attempts(job['id'])[0]['raw'] is None
        recovered = saved.recover(job['id'], job['revision'], actor='host', reason='killed process joined')
        assert recovered['state'] == ('queued' if safe else 'uncertain')
        assert len(server['requests']) == 1 and not recovered['result_available']
    finally:
        release.set()
        if worker.poll() is None:
            worker.kill()
            worker.communicate(timeout=5)


def test_failed_capture_disk_does_not_skip_request_evidence_or_budget_settlement(
        decision_server, tmp_path, monkeypatch):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 500)
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    observer = requests.observer('routing', protocol='native-openai', target='fixture', policy_version='v1',
                                 admit=ledger.observer('routing'))
    spec = definition(endpoint, observer=observer)
    saved = journal(tmp_path, spec)
    job = saved.submit('disk-failure', 'routing', 'text')
    unavailable, failures = [False], []
    original = sqlite3.connect
    def connect(database, *args, **kwargs):
        if str(database) == str(saved.path) and unavailable[0]:
            failures.append(1)
            raise sqlite3.OperationalError(f'decision capture disk failure {len(failures)}')
        return original(database, *args, **kwargs)
    monkeypatch.setattr(sqlite3, 'connect', connect)
    server['on_request'] = lambda: unavailable.__setitem__(0, True)
    with pytest.raises(sqlite3.OperationalError, match='failure 1'):
        saved.run(job['id'])
    unavailable[0] = False
    assert len(failures) >= 3 and ledger.snapshot()['spent'] == 80
    assert requests.attempts()[0]['state'] == 'closed' and requests.attempts()[0]['outcome'] == 'response'
    assert saved.get(job['id'])['state'] == 'active' and saved.attempts(job['id'])[0]['raw'] is None
    recovered = saved.recover(job['id'], saved.get(job['id'])['revision'],
                              actor='host', reason='failed store inspected')
    assert recovered['state'] == 'uncertain' and not recovered['result_available'] and len(server['requests']) == 1


def test_host_retry_cannot_reset_or_widen_an_admitted_attempt_limit(decision_server, tmp_path):
    endpoint, server = decision_server
    server['status'] = 503
    server['body'] = json.dumps({'error': 'fixture temporary failure', 'usage': {'total_tokens': 0}}).encode()
    spec = definition(endpoint, safe=True)
    saved = journal(tmp_path, spec, max_attempts=2)
    job = saved.submit('bounded', 'routing', 'text')
    for number in (1, 2):
        with pytest.raises(APIStatusError, match='fixture temporary failure'):
            saved.run(job['id'])
        assert saved.get(job['id'])['attempts'] == number
        if number == 1:
            saved.retry(job['id'], saved.get(job['id'])['revision'], actor='host', reason='one reconciled retry')
    reopened = journal(tmp_path, spec, max_attempts=10)
    assert reopened.submit('bounded', 'routing', 'text')['attempt_limit'] == 2
    with pytest.raises(ValueError, match='attempt limit'):
        reopened.retry(job['id'], reopened.get(job['id'])['revision'], actor='host', reason='cannot reset limit')
    assert len(server['requests']) == 2


def test_scope_and_changed_declarations_cannot_reuse_an_existing_admission(decision_server, tmp_path):
    endpoint, server = decision_server
    spec = definition(endpoint)
    saved = journal(tmp_path, spec)
    job = saved.submit('original', 'routing', 'text')
    with pytest.raises(ValueError, match='another scope'):
        DecisionJournal(saved.path, [spec], scope='someone else')
    changed = journal(tmp_path, replace(spec, version=2))
    with pytest.raises(ValueError, match='different decision declaration'):
        changed.submit('original', 'routing', 'text')
    assert changed.get(job['id'])['definition'] == 'routing' and server['requests'] == []


def test_cancel_while_final_publication_waits_for_sqlite_never_returns_a_decision(decision_server, tmp_path):
    endpoint, server = decision_server
    cancel, client_returned = Event(), Event()
    held = []
    class Receipt:
        def record(self, *args, **kwargs):
            pass
        def outcome(self, *args, **kwargs):
            db = sqlite3.connect(saved.path, check_same_thread=False)
            db.execute('BEGIN IMMEDIATE')
            held.append(db)
    spec = definition(endpoint, observer=lambda body: Receipt())
    saved = journal(tmp_path, spec)
    job = saved.submit('final-cancel', 'routing', 'text')
    original = spec.client.decide
    def decide(*args, **kwargs):
        result = original(*args, **kwargs)
        client_returned.set()
        return result
    spec.client.decide = decide
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(saved.run, job['id'], cancel=cancel)
        try:
            assert client_returned.wait(5)
            cancel.set()
            for db in held:
                db.rollback()
                db.close()
            held.clear()
            with pytest.raises(Cancelled):
                future.result(10)
        finally:
            for db in held:
                db.rollback()
                db.close()
    current = saved.get(job['id'])
    assert current['state'] == 'cancelled' and current['cancelled']
    [attempt] = saved.attempts(job['id'])
    assert saved.evidence(job['id'], attempt['id']).raw == reply('openai') and len(server['requests']) == 1


def test_concurrent_jobs_share_a_client_without_replacing_its_observer_or_crossing_receipt_links(
        decision_server, tmp_path):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'budget.sqlite', 'support', 2000)
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    observer = requests.observer('routing', protocol='native-openai', target='fixture', policy_version='v1',
                                 admit=ledger.observer('routing'))
    spec = definition(endpoint, observer=observer)
    saved = journal(tmp_path, spec)
    jobs = [saved.submit(name, 'routing', name) for name in ('first', 'second')]
    barrier = Barrier(2)
    server['on_request'] = lambda: barrier.wait(5)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda job: saved.run(job['id']), jobs))
    assert all(result.answers['route'].value == 'billing' for result in results)
    assert spec.client.on_attempt is observer and len(server['requests']) == 2 and ledger.snapshot()['spent'] == 160
    linked = []
    for job in jobs:
        [attempt] = saved.attempts(job['id'])
        request = requests.get(attempt['admission_id'])
        assert request['body']['input'] == job['input'] and request['series'] == attempt['series_id']
        linked.append(request['series'])
    assert len(set(linked)) == 2


def test_task_phase_recovery_reuses_a_committed_decision_before_its_own_checkpoint(decision_server, tmp_path):
    from agent.ext.scheduling.tasks import Complete, DurableTasks, Workflow
    endpoint, server = decision_server
    worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), endpoint, 'openai', 'workflow', 'no'],
                            capture_output=True, text=True, timeout=15)
    assert worker.returncode == 23, worker.stderr
    saved = journal(tmp_path, definition(endpoint))
    [job] = saved.jobs()
    assert job['state'] == 'completed' and not job['replay_safe']
    def classify(task):
        result = saved.run(task['state']['decision_job'])
        return Complete({'decision_job': job['id'], 'route': ChoicePolicy().select(result.answers['route'])})
    workflow = Workflow('routing-flow', 1, {'classify': classify}, replay_safe=frozenset({'classify'}))
    with DurableTasks(tmp_path / 'tasks.sqlite', [workflow]) as tasks:
        record = tasks.get('flow')
        assert record['status'] == 'running'
        tasks.recover('flow', record['revision'], actor='host', reason='process exit 23 observed')
        complete = tasks.advance('flow')
        assert complete['status'] == 'completed' and complete['result'] == {
            'decision_job': job['id'], 'route': 'billing'}
    assert len(server['requests']) == 1 and len(saved.attempts(job['id'])) == 1


def test_cancel_from_another_journal_instance_fences_a_cached_activation_return(decision_server, tmp_path):
    endpoint, server = decision_server
    spec = definition(endpoint)
    saved = journal(tmp_path, spec)
    job = saved.submit('cached-fence', 'routing', 'text')
    saved.run(job['id'])
    entered, release = Event(), Event()
    original = saved.result
    def result(id):
        value = original(id)
        entered.set()
        assert release.wait(5)
        return value
    saved.result = result
    other = journal(tmp_path, spec)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(saved.run, job['id'])
        try:
            assert entered.wait(5)
            other.cancel(job['id'], actor='host', reason='close while cached activation is returning')
            release.set()
            with pytest.raises(Cancelled):
                future.result(10)
        finally:
            release.set()
    assert other.result(job['id']).answers['route'].value == 'billing' and len(server['requests']) == 1
