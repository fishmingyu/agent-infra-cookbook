"""Durable causal identities through real process restarts, child inputs and physical HTTP attempts."""

from concurrent.futures import ThreadPoolExecutor
import json
import sqlite3
import subprocess
import sys
from threading import Event

import pytest

from agent import Agent, Cancelled, Client, JSONSession, ScriptedClient
from agent.errors import Paused, TokenBudgetExceeded
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.decisions.decision_journal import DecisionDefinition, DecisionJournal
from agent.ext.recovery.requests import RequestJournal
from agent.ext.long_running.tracing import Span, TraceContext, TraceHook, TraceJournal, current_trace
from agent.model.decisions import DecisionClient, Question
from examples._offline import budget_chat, decision_reply
from test_request_journal import response, server, stream
from test_decisions import decision_server


def traces(root, **options):
    return TraceJournal(root / 'traces.sqlite', scope='workflow', **options)


def requests(root):
    return RequestJournal(root / 'requests.sqlite')


def observer(journal, ledger=None):
    return journal.observer('worker', protocol='chat-completions', target='local fixture', policy_version='v1',
                            admit=ledger.observer('worker', estimate=lambda body: 20, reserve_output=80)
                            if ledger is not None else None)


def child_journal(root, client=None):
    agent = Agent(client=client or ScriptedClient(budget_chat(80, 'done')), hooks=[TraceHook()], compact_at=None)
    return ChildJournal(root / 'children.sqlite', [ChildDefinition('worker', 'Read one record', agent,
        replay_safe=True)], parent='supervisor')


def test_nested_spans_links_and_context_reset_survive_reopen(tmp_path):
    journal = traces(tmp_path)
    assert current_trace() is None
    with journal.span('caller.a', attributes={'kind': 'parent'}) as first:
        assert current_trace() == first.context
        with journal.span('child') as child:
            assert current_trace() == child.context
        assert current_trace() == first.context
    with journal.span('caller.b') as second:
        pass
    with journal.span('shared.work', parent=None, links=[first.context, second.context]) as shared:
        pass
    assert current_trace() is None
    reopened = traces(tmp_path)
    a, b, c, d = reopened.spans()
    assert a['trace'] == b['trace'] and b['parent'] == a['id']
    assert c['trace'] != a['trace'] and d['trace'] not in (a['trace'], c['trace'])
    assert d['parent'] is None and [link['span_id'] for link in d['links']] == [a['id'], c['id']]
    assert all(row['state'] == 'ok' for row in reopened.spans())
    assert len(reopened.spans(first.context.trace_id)) == 2
    d['links'][0]['span_id'] = 'mutation'
    assert reopened.get(shared.context.span_id)['links'][0]['span_id'] == first.context.span_id


@pytest.mark.parametrize('failure,state', [(Cancelled('stop'), 'cancelled'), (Paused('wait'), 'paused'),
                                         (KeyboardInterrupt(), 'cancelled'), (RuntimeError('private text'), 'error')])
def test_work_failure_is_classified_without_logging_exception_text_and_resets_context(tmp_path, failure, state):
    journal = traces(tmp_path)
    with pytest.raises(type(failure)) as caught:
        with journal.span('work'):
            raise failure
    assert caught.value is failure and current_trace() is None
    [span] = journal.spans()
    assert span['state'] == state and span['terminal'] == {'error_type': type(failure).__name__}
    assert 'private text' not in json.dumps(journal.events(span['id']))


def test_failed_trace_end_does_not_mask_a_work_error_or_leave_ambient_context(tmp_path, monkeypatch):
    journal = traces(tmp_path)
    def fail(*args, **kwargs):
        raise sqlite3.OperationalError('trace store unavailable')
    monkeypatch.setattr(Span, 'finish', fail)
    with pytest.raises(RuntimeError, match='work failed'):
        with journal.span('work'):
            raise RuntimeError('work failed')
    assert current_trace() is None and journal.spans()[0]['state'] == 'active'
    with pytest.raises(sqlite3.OperationalError):
        with journal.span('successful.work'):
            pass
    assert current_trace() is None


VALID = {'v': 1, 'trace_id': 'a' * 32, 'span_id': 'b' * 16}
BAD_CARRIERS = [
    b'\xff', b'{', b'[]', b'null', b' ' * 513,
    json.dumps(dict(VALID, v=True)), json.dumps(dict(VALID, v=2)),
    json.dumps(dict(VALID, baggage='do not accept')),
    json.dumps(dict(VALID, trace_id='0' * 32)), json.dumps(dict(VALID, span_id='0' * 16)),
    json.dumps(dict(VALID, trace_id='A' * 32)), json.dumps(dict(VALID, span_id='short')),
    '{"v":1,"v":1,"trace_id":"' + 'a' * 32 + '","span_id":"' + 'b' * 16 + '"}',
]


@pytest.mark.parametrize('carrier', BAD_CARRIERS)
def test_process_carrier_rejects_ambiguous_unbounded_or_invalid_identity(carrier):
    with pytest.raises(ValueError):
        TraceContext.parse(carrier)


def test_valid_carrier_and_first_parent_binding_are_immutable_across_reopen(tmp_path):
    context = TraceContext.parse(json.dumps(VALID).encode())
    assert TraceContext.parse(context.carrier()) == context
    journal = traces(tmp_path)
    with journal.span('caller.a') as first:
        assert journal.remember('accepted.input') == first.context
    with journal.span('caller.b'):
        assert journal.remember('accepted.input') == first.context
    journal.remember('untraced.input', None)
    reopened = traces(tmp_path)
    assert reopened.parent('accepted.input') == first.context
    assert reopened.parent('untraced.input') is None
    with pytest.raises(KeyError):
        reopened.parent('never.admitted')
    with pytest.raises(ValueError, match='scope'):
        TraceJournal(journal.path, scope='other-workflow')
    assert len(reopened.spans()) == 2


def test_recovery_and_bounded_events_fence_the_old_handle_without_replaying_work(tmp_path):
    journal = traces(tmp_path, max_events=1)
    span = journal.start('work')
    assert span.event('progress', {'count': 1})
    assert not span.event('progress', {'count': 2})
    row = journal.get(span.context.span_id)
    assert row['truncated'] and row['event_count'] == 2
    recovered = journal.recover(row['id'], row['revision'], actor='host', reason='old process joined')
    assert recovered['state'] == 'interrupted'
    assert [e['kind'] for e in journal.events(row['id'])] == ['started', 'progress', 'interrupted']
    with pytest.raises(ValueError, match='stale'):
        span.finish()
    with pytest.raises(ValueError, match='stale'):
        span.event('late')
    assert len(journal.spans()) == 1


def test_bad_saved_parent_is_rejected_before_a_worker_can_start(tmp_path):
    journal = traces(tmp_path)
    children = child_journal(tmp_path)
    with journal.span('caller'):
        child = journal.admit_child(children, 'input', 'worker', 'Work')['id']
    with sqlite3.connect(journal.path) as db:
        db.execute('UPDATE trace_parents SET carrier = ?', ('{"v":1,"baggage":"forged"}',))
    with pytest.raises(ValueError, match='identity'):
        journal.activate_child(children, child)
    assert children.get(child)['input']['attempts'] == 0 and len(journal.spans()) == 1


def test_physical_retries_are_siblings_with_exact_request_and_budget_links_and_no_prompt_capture(tmp_path):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500)
    error = 503, b'{"error":"retry","usage":{"total_tokens":0}}', 'application/json'
    with server(error, response()) as (url, received, credentials):
        client = Client(base_url=url, api_key='do-not-log-key', max_retries=1,
                        on_attempt=journal.observer('model.attempt', admit=observer(evidence, ledger)))
        session = JSONSession()
        with journal.span('worker') as worker:
            result = Agent(client=client, hooks=[TraceHook()], compact_at=None).run('do-not-log-prompt', session=session)
    root, first, second = journal.spans()
    assert root['id'] == worker.context.span_id and first['parent'] == second['parent'] == root['id']
    assert [a['state'] for a in (first, second)] == ['error', 'response']
    assert [a['attributes']['attempt'] for a in (first, second)] == [1, 2]
    attempts = evidence.attempts()
    assert first['attributes']['series'] == second['attributes']['series'] == attempts[0]['series']
    for span, attempt in zip((first, second), attempts):
        admitted = next(e for e in journal.events(span['id']) if e['kind'] == 'admitted')
        assert admitted['attributes']['request_id'] == attempt['id']
        assert attempt['admission_id'] in {r['id'] for r in ledger.attempts()}
    assert ledger.snapshot()['spent'] == 80 and len(received) == 2
    assert result.audit == [{'kind': 'trace_context', 'trace_id': root['trace'], 'span_id': root['id']}]
    serialized = json.dumps(journal.spans()) + json.dumps([journal.events(a['id']) for a in journal.spans()])
    assert 'do-not-log-prompt' not in serialized and 'do-not-log-key' not in serialized
    assert 'trace_id' not in json.dumps(received) and 'trace_context' not in json.dumps(session.get_items())


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_decision_result_receipts_keep_exact_identity_through_tracing(tmp_path, provider):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500)
    with server((200, decision_reply(provider, .95).encode(), 'application/json')) as (url, received, _):
        client = DecisionClient(provider, 'model', endpoint=url, api_key='key',
            on_attempt=journal.observer('decision.attempt', admit=observer(evidence, ledger)))
        definition = DecisionDefinition('router', client,
            (Question('route', 'choice', 'Which queue?', choices={'billing': 'Bills', 'technical': 'Bugs'}),))
        saved = DecisionJournal(tmp_path / 'decisions.sqlite', [definition], scope='support')
        with journal.span('caller') as caller:
            job = saved.submit('ticket', 'router', 'Charged twice')
            saved.run(job['id'])
            saved.run(job['id'])
    _, attempt_span = journal.spans()
    [request] = evidence.attempts()
    [attempt] = saved.attempts(job['id'])
    assert attempt_span['parent'] == caller.context.span_id and attempt_span['state'] == 'response'
    assert attempt['admission_id'] == request['id']
    assert attempt['series_id'] == request['series'] == attempt_span['attributes']['series']
    assert request['admission_id'] == ledger.attempts()[0]['id'] and len(received) == 1


def test_trace_terminal_write_failure_still_closes_nested_accounting_and_never_retries(tmp_path, monkeypatch):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500)
    original = Span.finish
    def finish(span, state='ok', attributes=None):
        if state == 'response':
            raise sqlite3.OperationalError('trace outcome store failed')
        return original(span, state, attributes)
    monkeypatch.setattr(Span, 'finish', finish)
    with server(response()) as (url, received, _):
        client = Client(base_url=url, api_key='key', max_retries=3,
            on_attempt=journal.observer('model.attempt', admit=observer(evidence, ledger)))
        with pytest.raises(sqlite3.OperationalError, match='trace outcome'):
            client.chat([{'role': 'user', 'content': 'Read'}], 'model')
    assert len(received) == 1 and ledger.snapshot()['spent'] == 80
    assert evidence.attempts()[0]['state'] == 'closed' and journal.spans()[0]['state'] == 'active'


def test_trace_admission_write_failure_offers_both_nested_notifications_and_sends_nothing(tmp_path, monkeypatch):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500)
    original = Span.event
    def event(span, kind, attributes=None):
        if kind == 'admitted':
            raise sqlite3.OperationalError('trace admitted store failed')
        return original(span, kind, attributes)
    monkeypatch.setattr(Span, 'event', event)
    with server() as (url, received, _):
        client = Client(base_url=url, api_key='key', max_retries=3,
            on_attempt=journal.observer('model.attempt', admit=observer(evidence, ledger)))
        with pytest.raises(sqlite3.OperationalError, match='trace admitted'):
            client.chat([{'role': 'user', 'content': 'Read'}], 'model')
    assert received == [] and ledger.snapshot()['uncertain'] == 1
    assert evidence.attempts()[0]['state'] == 'closed'
    assert journal.spans()[0]['state'] == 'error'


def test_denied_nested_budget_is_traced_without_dispatch(tmp_path):
    journal = traces(tmp_path)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 10)
    with server() as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=journal.observer('model.attempt',
            admit=ledger.observer('worker', estimate=lambda body: 20, reserve_output=80)))
        with pytest.raises(TokenBudgetExceeded):
            client.chat([], 'model')
    assert received == [] and journal.spans()[0]['state'] == 'denied'


def test_accounting_failure_remains_primary_but_transport_outcome_is_independent(tmp_path):
    journal, calls = traces(tmp_path), []
    class Receipt:
        def record(self, usage, **options):
            calls.append('account')
            raise RuntimeError('account failed')
        def outcome(self, kind, **options):
            calls.append(kind)
    with server(response()) as (url, received, _):
        client = Client(base_url=url, api_key='key', max_retries=3,
            on_attempt=journal.observer('model.attempt', admit=lambda body: Receipt()))
        with pytest.raises(RuntimeError, match='account failed'):
            client.chat([], 'model')
    assert len(received) == 1 and calls == ['account', 'response']
    assert journal.spans()[0]['state'] == 'response'


@pytest.mark.parametrize('complete', [False, True])
def test_stream_close_and_exhaustion_keep_completeness_separate_from_trace_completion(tmp_path, complete):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    data = ('\n'.join(stream()) + '\n').encode()
    with server((200, data, 'text/event-stream')) as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=journal.observer('model.attempt', admit=observer(evidence)))
        lines = client.chat_stream([], 'model')
        if complete:
            list(lines)
        else:
            next(lines)
            lines.close()
    [attempt] = evidence.attempts()
    [span] = journal.spans()
    observation = next(e for e in journal.events(span['id']) if e['kind'] == 'observation')
    assert observation['attributes']['complete'] == attempt['observation_complete'] == complete
    assert span['state'] == ('response' if complete else 'cancelled') and len(received) == 1


def test_shared_client_binds_each_call_to_its_own_thread_parent_and_series(tmp_path):
    journal, evidence = traces(tmp_path), requests(tmp_path)
    configured = journal.observer('model.attempt', admit=observer(evidence))
    with server(*[response() for _ in range(6)]) as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=configured)
        def work(number):
            with journal.span('worker', attributes={'number': number}) as parent:
                client.chat([{'role': 'user', 'content': str(number)}], 'model')
                return parent.context.span_id
        with ThreadPoolExecutor(6) as pool:
            parents = set(pool.map(work, range(6)))
    attempts = [span for span in journal.spans() if span['name'] == 'model.attempt']
    assert {span['parent'] for span in attempts} == parents
    assert len({span['attributes']['series'] for span in attempts}) == len(received) == 6
    assert client.on_attempt is configured and current_trace() is None


def test_followups_keep_their_own_original_admitter_and_reopen_does_not_start_work(tmp_path):
    journal, children = traces(tmp_path), child_journal(tmp_path)
    with journal.span('first.caller') as first:
        child = journal.admit_child(children, 'first', 'worker', 'One')['id']
    with journal.span('followup.caller') as second:
        journal.send_child(children, child, 'next', 'Two')
    with journal.span('duplicate.caller'):
        journal.admit_child(children, 'first', 'worker', 'One')
        journal.send_child(children, child, 'next', 'Two')
    assert len(children.inputs(child)) == 2 and children.get(child)['input']['attempts'] == 0
    reopened = traces(tmp_path)
    reopened_children = child_journal(tmp_path)
    assert reopened.activate_child(reopened_children, child)['status'] == 'completed'
    assert reopened.activate_child(reopened_children, child)['status'] == 'completed'
    activations = [s for s in reopened.spans() if s['name'] == 'child.activation']
    assert [s['parent'] for s in activations] == [first.context.span_id, second.context.span_id]
    assert not any(s['attributes']['missing_parent'] for s in activations)


def test_uninstrumented_child_admission_is_an_explicit_root_and_head_race_cannot_run_a_followup(tmp_path, monkeypatch):
    journal, children = traces(tmp_path), child_journal(tmp_path)
    child = children.admit('first', 'worker', 'One')['id']
    children.send(child, 'next', 'Two')
    activate = children.activate
    def finish_first_elsewhere_then_check(child, **options):
        assert activate(child)['status'] == 'completed'
        return activate(child, **options)
    monkeypatch.setattr(children, 'activate', finish_first_elsewhere_then_check)
    assert journal.activate_child(children, child)['status'] == 'blocked'
    [span] = journal.spans()
    assert span['state'] == 'blocked' and span['parent'] is None and span['attributes']['missing_parent']
    assert children.inputs(child)[1]['attempts'] == 0


def test_later_traced_duplicates_do_not_invent_a_parent_for_legacy_inputs(tmp_path):
    journal, children = traces(tmp_path), child_journal(tmp_path)
    child = children.admit('first', 'worker', 'One')['id']
    children.send(child, 'next', 'Two')
    with journal.span('later.duplicate'):
        assert journal.admit_child(children, 'first', 'worker', 'One')['id'] == child
        journal.send_child(children, child, 'next', 'Two')
    journal.activate_child(children, child)
    journal.activate_child(children, child)
    activations = [span for span in journal.spans() if span['name'] == 'child.activation']
    assert all(span['parent'] is None and span['attributes']['missing_parent'] for span in activations)


def test_failed_parent_binding_prevents_new_child_or_followup_admission(tmp_path, monkeypatch):
    journal, children = traces(tmp_path), child_journal(tmp_path)
    def fail(*args, **kwargs):
        raise sqlite3.OperationalError('parent binding failed')
    monkeypatch.setattr(journal, 'remember', fail)
    with pytest.raises(sqlite3.OperationalError):
        journal.admit_child(children, 'first', 'worker', 'One')
    assert children.children() == []
    child = children.admit('first', 'worker', 'One')['id']
    with pytest.raises(sqlite3.OperationalError):
        journal.send_child(children, child, 'next', 'Two')
    assert len(children.inputs(child)) == 1


WORKER = r'''
import os
from pathlib import Path
import sys
from agent import Agent, Client
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.requests import RequestJournal
from agent.ext.long_running.tracing import TraceHook, TraceJournal
root, mode, endpoint = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
trace = TraceJournal(root / 'traces.sqlite', scope='workflow')
evidence = RequestJournal(root / 'requests.sqlite')
ledger = TokenLedger(root / 'tokens.sqlite', 'job', 500)
observe = trace.observer('model.attempt', admit=evidence.observer('worker', protocol='chat-completions',
    target='local fixture', policy_version='v1',
    admit=ledger.observer('worker', estimate=lambda body: 20, reserve_output=80)))
client = Client(base_url=endpoint, api_key='key', max_retries=1, on_attempt=observe)
children = ChildJournal(root / 'children.sqlite', [ChildDefinition('worker', 'Read',
    Agent(client=client, hooks=[TraceHook()], compact_at=None), replay_safe=True)], parent='supervisor')
if mode == 'admit':
    with trace.span('parent.run'):
        trace.admit_child(children, 'accepted-work', 'worker', 'Read one record')
        os._exit(23)
else:
    [child] = children.children()
    assert trace.activate_child(children, child['id'])['status'] == 'completed'
'''


def test_real_parent_process_exit_and_cold_child_process_keep_parent_retry_and_accounting_identity(tmp_path):
    error = 503, b'{"error":"retry","usage":{"total_tokens":0}}', 'application/json'
    with server(error, response()) as (url, received, _):
        admitted = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'admit', url],
                                  capture_output=True, text=True, timeout=15)
        assert admitted.returncode == 23, admitted.stderr
        assert received == []
        worker = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'activate', url],
                                capture_output=True, text=True, timeout=15)
        assert worker.returncode == 0, worker.stderr
    journal = traces(tmp_path)
    parent, child, first, second = journal.spans()
    assert parent['state'] == 'active' and child['parent'] == parent['id'] and child['state'] == 'ok'
    assert first['parent'] == second['parent'] == child['id']
    assert len({s['trace'] for s in (parent, child, first, second)}) == 1
    assert [s['state'] for s in (first, second)] == ['error', 'response']
    assert len(received) == 2 and TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500).snapshot()['spent'] == 80
    assert len(requests(tmp_path).attempts()) == 2
    recovered = journal.recover(parent['id'], parent['revision'], actor='host', reason='parent process exited 23')
    assert recovered['state'] == 'interrupted' and len(journal.spans()) == 4
    [member] = child_journal(tmp_path).children()
    assert member['status'] == 'completed' and len(received) == 2


def test_killed_worker_trace_recovery_does_not_recover_child_request_or_budget(decision_server, tmp_path):
    endpoint, state = decision_server
    entered, release = Event(), Event()
    def hold():
        entered.set()
        assert release.wait(10)
    state['on_request'] = hold
    admitted = subprocess.run([sys.executable, '-c', WORKER, str(tmp_path), 'admit', endpoint],
                              capture_output=True, text=True, timeout=15)
    assert admitted.returncode == 23, admitted.stderr
    worker = subprocess.Popen([sys.executable, '-c', WORKER, str(tmp_path), 'activate', endpoint],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert entered.wait(5)
        worker.kill()
        worker.communicate(timeout=5)
        journal = traces(tmp_path)
        parent, child, attempt = journal.spans()
        assert parent['state'] == child['state'] == attempt['state'] == 'active'
        ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'job', 500)
        before = ledger.snapshot()
        assert before['in_flight'] == 1 and before['held'] == 100
        for span in (parent, child, attempt):
            assert journal.recover(span['id'], span['revision'], actor='host',
                reason='worker was killed and joined')['state'] == 'interrupted'
        assert ledger.snapshot() == before and requests(tmp_path).attempts()[0]['state'] == 'active'
        assert child_journal(tmp_path).children()[0]['status'] == 'active'
        assert len(state['requests']) == 1 and len(journal.spans()) == 3
    finally:
        if worker.poll() is None:
            worker.kill()
        worker.communicate(timeout=5)
        release.set()
