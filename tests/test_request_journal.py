"""Actual request reconstruction, retry identity, failed attempts, bounded evidence and receipt composition."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import select
import sqlite3
import subprocess
import sys
from threading import Thread

import pytest

from agent import Agent, Client, Hook, JSONSession, ScriptedClient, Tool, ToolRegistry
from agent.errors import APIConnectionError, APIStatusError, ExtractionError, TokenBudgetExceeded
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.requests import RequestJournal
from agent.model.decisions import DecisionClient, Question
from agent.model.stream import iter_sse_data
from examples._offline import budget_chat, decision_reply


@contextmanager
def server(*responses):
    received, credentials = [], []
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            received.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            credentials.append(self.headers.get('Authorization') or self.headers.get('x-api-key'))
            status, data, content_type = responses[len(received) - 1]
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Retry-After', '0')
            self.end_headers()
            self.wfile.write(data)
    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{http.server_port}', received, credentials
    finally:
        http.shutdown()
        http.server_close()
        thread.join(5)
        assert not thread.is_alive()


def observer(journal, admit=None):
    return journal.observer('parent', protocol='chat-completions', target='local fixture',
                            policy_version='policy-v2', admit=admit)


def response(tokens=80):
    return 200, budget_chat(tokens, 'done')().encode(), 'application/json'


def stream(*, done=True, invalid=False):
    frames = ['data: ' + json.dumps({'choices': [], 'usage': {'total_tokens': 40}}), '']
    if invalid:
        frames += ['data: {broken', '']
    if done:
        frames += ['data: [DONE]', '']
    return frames


def test_reconstruction_matches_actual_wire_after_hooks_and_survives_reopen(tmp_path):
    selected = Tool('lookup', 'Look up a record', {}, lambda: 'found')
    class Select(Hook):
        def before_request(self, request):
            return replace(request, model='routed-model', system='Temporary policy',
                           tools=ToolRegistry([selected]), params={'temperature': 0.1, 'max_tokens': 64})
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    session = JSONSession()
    with server(response()) as (url, received, credentials):
        agent = Agent(client=Client(base_url=url, api_key='auth-must-not-be-logged', on_attempt=observer(journal)),
                      hooks=[Select()], model='initial-model', system_prompt='Initial policy', compact_at=None)
        agent.run('Keep my tool result: 研究', session=session)
        assert credentials == ['Bearer auth-must-not-be-logged']
    [attempt] = RequestJournal(journal.path).attempts()
    assert attempt['body'] == received[0] and list(attempt['body']) == list(received[0])
    assert attempt['body']['model'] == 'routed-model'
    assert attempt['body']['tools'] == [selected.definition()]
    assert attempt['body']['messages'][0]['content'] == 'Temporary policy'
    assert attempt['body']['temperature'] == 0.1 and attempt['body']['max_tokens'] == 64
    assert attempt['policy_version'] == 'policy-v2' and attempt['outcome'] == 'response'
    assert 'auth-must-not-be-logged' not in json.dumps(journal.attempts())
    assert session.get_items()[0] == {'role': 'user', 'content': 'Keep my tool result: 研究'}
    copy = journal.reconstruct(attempt['id'])
    copy['messages'][0]['content'] = 'changed'
    assert journal.reconstruct(attempt['id']) == received[0]


def test_each_http_retry_has_its_own_receipt_and_one_series_does_not_collapse_identical_calls(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    error = 503, json.dumps({'error': 'try again', 'usage': {'total_tokens': 0}}).encode(), 'application/json'
    with server(error, response(), response()) as (url, received, credentials):
        client = Client(base_url=url, api_key='key', max_retries=1, on_attempt=observer(journal))
        client.chat([{'role': 'user', 'content': 'same'}], 'model')
        client.chat([{'role': 'user', 'content': 'same'}], 'model')
    first, second, third = journal.attempts()
    assert [a['outcome'] for a in (first, second, third)] == ['error', 'response', 'response']
    assert first['http_status'] == 503 and first['error_type'] == 'InternalServerError'
    assert first['series'] == second['series'] != third['series']
    assert [a['attempt'] for a in (first, second, third)] == [1, 2, 1]
    assert len({a['id'] for a in journal.attempts()}) == 3
    assert [a['body'] for a in journal.attempts()] == received


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_decision_bodies_are_reconstructable_before_answer_validation(tmp_path, provider):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    question = Question('route', 'choice', 'Which queue?', choices={'billing': 'Bills', 'technical': 'Bugs'})
    with server((200, decision_reply(provider, 0.95).encode(), 'application/json')) as (url, received, credentials):
        client = DecisionClient(provider, 'pinned-model', endpoint=url, api_key='secret',
                                on_attempt=journal.observer('router', protocol=provider, target='local decision',
                                                            policy_version='routing-v1'))
        assert client.decide('Charged twice: 重复', [question]).answers['route'].value == 'billing'
    [attempt] = journal.attempts()
    assert journal.reconstruct(attempt['id']) == received[0]
    assert attempt['protocol'] == provider and attempt['outcome'] == 'response'
    assert attempt['usage'] == {'input_tokens': 80, 'output_tokens': 0}


def test_transport_response_does_not_claim_native_answer_validation_succeeded(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    with server((200, b'{"answers": [], "usage": {"total_tokens": 8}}', 'application/json')) as (url, _, _):
        client = DecisionClient('openai', 'model', endpoint=url, api_key='key', on_attempt=observer(journal))
        with pytest.raises(ExtractionError):
            client.decide('Question', [Question('q', 'predicate', 'Is it true?')])
    [attempt] = journal.attempts()
    assert attempt['outcome'] == 'response' and attempt['usage'] == {'total_tokens': 8}


def test_provider_error_code_is_not_mislabeled_as_actual_http_status(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    payload = b'{"error":{"code":500,"message":"provider failed"},"usage":{"total_tokens":7}}'
    with server((200, payload, 'application/json')) as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=observer(journal))
        with pytest.raises(APIStatusError):
            list(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model'))
    [attempt] = journal.attempts()
    assert len(received) == 1 and attempt['http_status'] == 200
    assert attempt['error_status'] == 500 and attempt['outcome'] == 'error'


def test_real_stream_records_client_usage_options_and_is_lazy_until_iteration(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    data = ('\n'.join(stream()) + '\n').encode()
    with server((200, data, 'text/event-stream')) as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=observer(journal))
        lines = client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model')
        assert journal.attempts() == [] and received == []
        list(lines)
    [attempt] = journal.attempts()
    assert attempt['body'] == received[0]
    assert attempt['body']['stream_options'] == {'include_usage': True}
    assert attempt['outcome'] == 'stream_complete' and attempt['observation_complete'] is True
    assert attempt['usage'] == {'total_tokens': 40}


@pytest.mark.parametrize('case,expected,error_type', [('done', 'stream_complete', None),
    ('missing_done', 'stream_incomplete', None), ('invalid', 'stream_incomplete', None),
    ('dropped', 'error', 'APIConnectionError'), ('closed', 'error', 'GeneratorExit')])
def test_stream_completion_error_and_early_close_are_distinct_from_usage_presence(tmp_path, case, expected, error_type):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    def lines(**body):
        yield from stream(done=case not in ('missing_done', 'dropped', 'closed'), invalid=case == 'invalid')
        if case == 'dropped':
            raise APIConnectionError('do not store this sensitive message')
    client = ScriptedClient(lambda **body: '', stream=lines, on_attempt=observer(journal))
    iterator = client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model')
    if case == 'closed':
        next(iterator)
        next(iterator)  # process the blank line before closing
        iterator.close()
    elif case == 'dropped':
        with pytest.raises(APIConnectionError):
            list(iterator)
    else:
        list(iterator)
    [attempt] = journal.attempts()
    assert attempt['state'] == 'closed' and attempt['outcome'] == expected
    assert attempt['error_type'] == error_type
    assert journal.observations(attempt['id'])[0]['usage'] == {'total_tokens': 40}
    if case == 'invalid':
        assert attempt['usage'] is None and attempt['usage_state'] == 'absent'
        assert journal.observations(attempt['id'])[1]['usage'] is None
    else:
        assert attempt['usage'] == {'total_tokens': 40}
    assert attempt['observation_complete'] == (case == 'done')
    assert 'sensitive message' not in json.dumps(journal.attempts())


def test_normal_stream_parser_close_after_done_is_transport_completion(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    client = ScriptedClient(lambda **body: '', stream=lambda **body: iter(stream()), on_attempt=observer(journal))
    list(iter_sse_data(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model')))
    [attempt] = journal.attempts()
    assert attempt['outcome'] == 'stream_complete' and attempt['error_type'] is None
    assert attempt['observation_complete'] is True


@pytest.mark.parametrize('usage,state', [(None, 'absent'), ({'total_tokens': -1}, 'stored'),
    ({'bad': float('nan')}, 'invalid'), ({'detail': 'x' * 500}, 'oversize')])
def test_usage_is_bounded_evidence_not_a_validated_bill(tmp_path, usage, state):
    journal = RequestJournal(tmp_path / 'requests.sqlite', max_usage_bytes=100)
    receipt = observer(journal)({'model': 'model'})
    receipt.record(usage)
    receipt.outcome('response')
    result = journal.get(receipt.id)
    assert result['usage_state'] == state and result['observation_complete'] is True
    assert result['state'] == 'closed'


def test_observation_history_is_bounded_and_latest_usage_remains_available(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite', max_observations=2)
    receipt = observer(journal)({'model': 'model'})
    for tokens in (10, 20, 30, 40):
        receipt.observe({'total_tokens': tokens})
    receipt.finish()
    receipt.outcome('stream_complete')
    result = journal.get(receipt.id)
    assert result['observations'] == 4 and result['truncated'] is True
    assert [o['usage']['total_tokens'] for o in journal.observations(receipt.id)] == [10, 20]
    assert result['usage'] == {'total_tokens': 40}


def test_body_limit_failure_prevents_dispatch_and_does_not_store_a_partial_body(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite', max_body_bytes=20)
    called = []
    client = ScriptedClient(lambda **body: called.append(1), on_attempt=observer(journal))
    with pytest.raises(ValueError, match='body limit'):
        client.chat([{'role': 'user', 'content': 'long request'}], 'model')
    assert called == [] and journal.attempts() == []


def test_nested_budget_denial_is_recorded_before_any_dispatch(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'shared', 50)
    called = []
    client = ScriptedClient(lambda **body: called.append(1), on_attempt=observer(journal,
        ledger.observer('chat', estimate=lambda body: 20, reserve_output=80)))
    with pytest.raises(TokenBudgetExceeded):
        client.chat([{'role': 'user', 'content': 'hello'}], 'model')
    [attempt] = journal.attempts()
    assert attempt['state'] == 'denied' and attempt['error_type'] == 'TokenBudgetExceeded'
    assert called == [] and ledger.attempts() == []


def test_body_snapshots_are_isolated_from_a_nested_admission_callback(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    def mutate(body):
        body['messages'][0]['content'] = 'changed in admission'
    with server(response()) as (url, received, _):
        client = Client(base_url=url, api_key='key', on_attempt=observer(journal, mutate))
        client.chat([{'role': 'user', 'content': 'original'}], 'model')
    assert journal.attempts()[0]['body'] == received[0]
    assert received[0]['messages'][0]['content'] == 'original'


@pytest.mark.parametrize('phase', ['admit', 'record', 'outcome'])
@pytest.mark.parametrize('streaming', [False, True])
def test_observer_connection_errors_never_retry_a_successful_or_unadmitted_request(tmp_path, phase, streaming):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    calls = []
    failure = APIConnectionError('observer storage disconnected')
    class Receipt:
        def record(self, usage, *, complete=True):
            if phase == 'record' and calls.count('record') == 0:
                calls.append('record')
                raise failure
        def observe(self, usage):
            pass
        def finish(self, *, complete=True):
            self.record(None, complete=complete)
        def outcome(self, kind, **metadata):
            if phase == 'outcome' and calls.count('outcome') == 0:
                calls.append('outcome')
                raise failure
    def admit(body):
        if phase == 'admit' and calls.count('admit') == 0:
            calls.append('admit')
            raise failure
        return Receipt()
    reply = (200, ('\n'.join(stream()) + '\n').encode(), 'text/event-stream') if streaming else response()
    with server(reply, reply) as (url, received, _):
        client = Client(base_url=url, api_key='key', max_retries=1, on_attempt=observer(journal, admit))
        with pytest.raises(APIConnectionError) as caught:
            if streaming:
                list(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model'))
            else:
                client.chat([{'role': 'user', 'content': 'hello'}], 'model')
        assert caught.value is failure
    assert len(received) == (0 if phase == 'admit' else 1)
    assert len(journal.attempts()) == 1


@pytest.mark.parametrize('streaming', [False, True])
def test_callback_failure_while_recording_http_error_stops_transport_retries_and_keeps_error_facts(tmp_path, streaming):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    failure = APIStatusError(502, 'accounting backend failed')
    class Receipt:
        def record(self, usage, *, complete=True):
            raise failure
        def outcome(self, kind, **metadata):
            pass
    error = 503, b'{"usage":{"total_tokens":0}}', 'application/json'
    with server(error, response()) as (url, received, _):
        client = Client(base_url=url, api_key='key', max_retries=1,
                        on_attempt=observer(journal, lambda body: Receipt()))
        with pytest.raises(APIStatusError) as caught:
            if streaming:
                list(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model'))
            else:
                client.chat([{'role': 'user', 'content': 'hello'}], 'model')
        assert caught.value is failure
    [attempt] = journal.attempts()
    assert len(received) == 1 and attempt['outcome'] == 'error'
    assert attempt['http_status'] == 503 and attempt['error_type'] == 'InternalServerError'


@pytest.mark.parametrize('dropped', [False, True])
def test_stream_accounting_write_failure_still_records_known_transport_outcome(tmp_path, dropped):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'shared', 500)
    target = 'uncertain' if dropped else 'settled'
    with sqlite3.connect(ledger.path) as db:
        db.execute(f"CREATE TRIGGER fail BEFORE UPDATE ON token_attempts WHEN NEW.state = '{target}' "
                   "BEGIN SELECT RAISE(ABORT, 'budget disk failed'); END")
    def lines(**body):
        yield from stream(done=not dropped)
        if dropped:
            raise APIConnectionError('connection dropped')
    client = ScriptedClient(lambda **body: '', stream=lines, on_attempt=observer(journal,
        ledger.observer('stream', estimate=lambda body: 20, reserve_output=80)))
    with pytest.raises(sqlite3.IntegrityError):
        list(iter_sse_data(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model')))
    [attempt] = journal.attempts()
    assert attempt['state'] == 'closed'
    assert attempt['outcome'] == ('error' if dropped else 'stream_complete')
    assert attempt['error_type'] == ('APIConnectionError' if dropped else None)
    assert ledger.attempts()[0]['state'] == 'active'


def test_stream_preserves_first_observer_failure_while_still_offering_finish_and_outcome(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    first = APIConnectionError('usage observation failed')
    later = APIStatusError(503, 'finish failed too')
    calls = []
    class Receipt:
        def observe(self, usage):
            calls.append('observe')
            raise first
        def finish(self, *, complete=True):
            calls.append('finish')
            raise later
        def outcome(self, kind, **metadata):
            calls.append('outcome')
    client = ScriptedClient(lambda **body: '', stream=lambda **body: iter(stream()),
                            on_attempt=observer(journal, lambda body: Receipt()))
    with pytest.raises(APIConnectionError) as caught:
        list(client.chat_stream([{'role': 'user', 'content': 'hello'}], 'model'))
    assert caught.value is first and calls == ['observe', 'finish', 'outcome']
    [attempt] = journal.attempts()
    assert attempt['state'] == 'closed' and attempt['outcome'] == 'error'


@pytest.mark.parametrize('stage', ['admission', 'journal_result', 'budget_result'])
def test_cross_journal_write_failures_never_dispatch_without_evidence_or_lose_known_usage(tmp_path, stage):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'shared', 500)
    called = []
    fixture = budget_chat(80, 'done')
    def respond(**body):
        called.append(1)
        return fixture(**body)
    if stage == 'budget_result':
        with sqlite3.connect(ledger.path) as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE ON token_attempts WHEN NEW.state = 'settled' "
                       "BEGIN SELECT RAISE(ABORT, 'budget disk failed'); END")
    else:
        target = 'active' if stage == 'admission' else 'observed'
        with sqlite3.connect(journal.path) as db:
            db.execute(f"CREATE TRIGGER fail BEFORE UPDATE ON request_attempts WHEN NEW.state = '{target}' "
                       "BEGIN SELECT RAISE(ABORT, 'journal disk failed'); END")
    client = ScriptedClient(respond, on_attempt=observer(journal,
        ledger.observer('chat', estimate=lambda body: 20, reserve_output=80)))
    with pytest.raises(sqlite3.IntegrityError):
        client.chat([{'role': 'user', 'content': 'hello'}], 'model')
    [attempt] = journal.attempts()
    assert called == ([] if stage == 'admission' else [1])
    assert attempt['state'] == {'admission': 'prepared', 'journal_result': 'active', 'budget_result': 'closed'}[stage]
    assert ledger.snapshot()['spent'] == (80 if stage == 'journal_result' else 0)
    if stage == 'budget_result':
        assert attempt['outcome'] == 'response'
        with pytest.raises(ValueError):
            journal.recover(attempt['id'], attempt['revision'], actor='operator', reason='transport already known')
    else:
        recovered = journal.recover(attempt['id'], attempt['revision'], actor='operator', reason='old owner joined')
        assert recovered['state'] == ('not_dispatched' if stage == 'admission' else 'uncertain')
    assert ledger.attempts()[0]['state'] == ('settled' if stage == 'journal_result' else 'active')


@pytest.mark.parametrize('body', ['{"model":"a","model":"b"}', '{"temperature":1e999}'])
def test_reconstruction_refuses_ambiguous_or_nonfinite_stored_json_even_with_a_matching_digest(tmp_path, body):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    receipt = observer(journal)({'model': 'model'})
    with sqlite3.connect(journal.path) as db:
        db.execute('UPDATE request_attempts SET body = ?, digest = ? WHERE id = ?',
                   (body, sha256(body.encode()).hexdigest(), receipt.id))
    with pytest.raises(ValueError):
        journal.reconstruct(receipt.id)


def test_reconstruction_detects_a_changed_stored_body_and_copies_all_opaque_replay_fields(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    body = {'model': 'model', 'messages': [{'role': 'assistant', 'content': None,
            'reasoning_signature': 'opaque', 'tool_calls': [{'id': 'previous', 'provider_extra': {'x': [1, 2]}}]}]}
    receipt = observer(journal)(body)
    assert journal.reconstruct(receipt.id) == body
    with sqlite3.connect(journal.path) as db:
        db.execute('UPDATE request_attempts SET body = ? WHERE id = ?', ('{}', receipt.id))
    with pytest.raises(ValueError, match='digest'):
        journal.reconstruct(receipt.id)


def test_parallel_logical_calls_do_not_share_retry_series(tmp_path):
    journal = RequestJournal(tmp_path / 'requests.sqlite')
    client = ScriptedClient(budget_chat(10, 'done'), on_attempt=observer(journal))
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda _: client.chat([{'role': 'user', 'content': 'same'}], 'model'), range(8)))
    attempts = journal.attempts()
    assert len({r['series'] for r in attempts}) == 8 and {r['attempt'] for r in attempts} == {1}


CRASH_WORKER = '''
import os, sys
from agent import ScriptedClient
from agent.ext.recovery.requests import RequestJournal
path, point = sys.argv[1:]
journal = RequestJournal(path)
def admission(body):
    if point == 'prepared': os._exit(17)
observer = journal.observer('worker', protocol='chat', target='fixture', policy_version='v1', admit=admission)
def observe(body):
    receipt = observer(body)
    if point == 'observed':
        receipt.outcome = lambda *args, **kwargs: os._exit(17)
    return receipt
def reply(**body):
    if point == 'active': os._exit(17)
    return '{"usage":{"total_tokens":40}}'
client = ScriptedClient(reply, on_attempt=observe)
client.chat([{'role':'user','content':'hello'}], 'model')
os._exit(17)
'''


@pytest.mark.parametrize('point,expected', [('prepared', 'prepared'), ('active', 'active'),
                                         ('observed', 'observed'), ('closed', 'closed')])
def test_real_process_loss_preserves_request_evidence_and_does_not_replay(tmp_path, point, expected):
    path = tmp_path / 'requests.sqlite'
    crashed = subprocess.run([sys.executable, '-c', CRASH_WORKER, str(path), point],
                             capture_output=True, text=True, timeout=15)
    assert crashed.returncode == 17, crashed.stderr
    journal = RequestJournal(path)
    [attempt] = journal.attempts()
    assert attempt['state'] == expected and journal.reconstruct(attempt['id'])['model'] == 'model'
    if point != 'closed':
        result = journal.recover(attempt['id'], attempt['revision'], actor='host', reason='process exited')
        assert result['state'] == ('not_dispatched' if point == 'prepared' else 'uncertain')
        assert len(journal.attempts()) == 1


def test_real_old_process_cannot_overwrite_a_fenced_request_receipt(tmp_path):
    code = '''
import sys
from agent import ScriptedClient
from agent.ext.recovery.requests import RequestJournal
journal = RequestJournal(sys.argv[1])
def reply(**body):
    print('admitted', flush=True)
    sys.stdin.readline()
    return '{"usage":{"total_tokens":40}}'
client = ScriptedClient(reply, on_attempt=journal.observer('worker',protocol='chat',target='local',policy_version='v1'))
try: client.chat([{'role':'user','content':'hello'}], 'model')
except ValueError as error: print(str(error),flush=True)
'''
    path = tmp_path / 'requests.sqlite'
    process = subprocess.Popen([sys.executable, '-c', code, str(path)], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert select.select([process.stdout], [], [], 10)[0]
        assert process.stdout.readline().strip() == 'admitted'
        journal = RequestJournal(path)
        [attempt] = journal.attempts()
        journal.recover(attempt['id'], attempt['revision'], actor='host', reason='test stale outcome fencing only')
        stdout, stderr = process.communicate('release\n', timeout=10)
        assert process.returncode == 0, stderr
        assert 'stale request evidence receipt' in stdout
        assert journal.get(attempt['id'])['state'] == 'uncertain'
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=10)
