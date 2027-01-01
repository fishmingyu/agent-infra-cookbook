"""Response capture precedes publication; replay retains exact evidence and current tool authority."""

from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import sqlite3
import subprocess
import sys
from threading import Thread

import pytest

from agent import Agent, Client, Hook, JSONSession, SQLiteSession, ScriptedClient, Tool
from agent.errors import APIConnectionError, APIStatusError, ExtractionError, status_error
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.requests import RequestJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.model.response import respond


def answer(text='42', *, message=None):
    return json.dumps(
        {
            'model': 'fixture',
            'opaque_provider': {'keep': [1, 'x']},
            'choices': [
                {
                    'index': 0,
                    'message': message or {'role': 'assistant', 'content': text},
                    'finish_reason': 'tool_calls' if message else 'stop',
                }
            ],
            'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7},
        }
    )


def lines(*, done=True):
    result = [
        ': keepalive',
        'event: message',
        'id: event-1',
        'data: '
        + json.dumps(
            {
                'model': 'fixture',
                'choices': [
                    {'index': 0, 'delta': {'role': 'assistant', 'reasoning_content': 'count'}, 'finish_reason': None}
                ],
            }
        ),
        '',
        'data: '
        + json.dumps(
            {'opaque': ['retained'], 'choices': [{'index': 0, 'delta': {'content': '42'}, 'finish_reason': 'stop'}]}
        ),
        '',
        'data: ' + json.dumps({'choices': [], 'usage': {'total_tokens': 7}}),
        '',
    ]
    return result + (['data: [DONE]', ''] if done else [])


def observer(journal, admit=None):
    return journal.observer('parent', target='local fixture', policy_version='policy-v1', admit=admit)


@contextmanager
def server(*replies):
    received = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            received.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            status, content, kind = replies[len(received) - 1]
            data = content.encode()
            self.send_response(status)
            self.send_header('Content-Type', kind)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{http.server_port}', received
    finally:
        http.shutdown()
        http.server_close()
        thread.join(5)
        assert not thread.is_alive()


def finish(generator):
    while True:
        try:
            next(generator)
        except StopIteration as stopped:
            return stopped.value


@pytest.mark.parametrize('stream', [False, True])
def test_real_http_capture_and_offline_replay_preserve_response_and_accounting(tmp_path, stream):
    journal = ResponseJournal(tmp_path / 'responses.sqlite', scope='test')
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    budget = TokenLedger(tmp_path / 'tokens.sqlite', scope='test', max_tokens=1000)
    admit = requests.observer(
        'chat',
        protocol='chat-completions',
        target='local',
        policy_version='v1',
        admit=budget.observer('chat', estimate=lambda body: 1, reserve_output=10),
    )
    raw = '\r\n'.join(lines()) + '\r\n' if stream else answer()
    with server((200, raw, 'text/event-stream' if stream else 'application/json')) as (url, received):
        client = Client(base_url=url, api_key='never-record-this-key', on_attempt=observer(journal, admit))
        result = finish(respond(client, [], 'fixture', stream=stream))
    [record] = ResponseJournal(journal.path, scope='test').attempts()
    assert record['complete'] and record['state'] == 'closed'
    assert record['request'] == received[0] and record['delegate_id'] == requests.attempts()[0]['id']
    assert result.content == '42' and budget.snapshot()['spent'] == 7
    assert 'never-record-this-key' not in json.dumps(record)
    if stream:
        assert [chunk['text'] for chunk in record['chunks']] == lines()
        assert all(chunk['elapsed_ns'] >= 0 for chunk in record['chunks'])
    else:
        assert record['payload'] == raw and 'opaque_provider' in record['payload']
    before = budget.snapshot()
    replay = finish(respond(journal.replay_client([record['id']]), [], 'fixture', stream=stream))
    assert replay == result and budget.snapshot() == before


def test_raw_malformed_json_is_known_before_parser_failure(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    client = ScriptedClient(lambda **kw: '{broken', on_attempt=observer(journal))
    with pytest.raises(ExtractionError):
        finish(respond(client, [], 'fixture', stream=False))
    [record] = journal.attempts()
    assert record['payload'] == '{broken' and record['complete'] and record['state'] == 'closed'
    with pytest.raises(ExtractionError):
        finish(respond(journal.replay_client([record['id']]), [], 'fixture', stream=False))


def test_refusal_and_opaque_reasoning_are_retained(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    message = {
        'role': 'assistant',
        'content': None,
        'refusal': 'Cannot help',
        'reasoning_details': [{'type': 'reasoning.encrypted', 'data': 'opaque'}],
    }
    client = ScriptedClient(lambda **kw: answer(message=message), on_attempt=observer(journal))
    first = finish(respond(client, [], 'fixture', stream=False))
    second = finish(respond(journal.replay_client([journal.attempts()[0]['id']]), [], 'fixture', stream=False))
    assert first == second and second.refusal == 'Cannot help' and second.message == message


def test_each_retry_retains_its_http_error_body_and_success(tmp_path, monkeypatch):
    monkeypatch.setattr('agent.model.client._sleep', lambda seconds: None)
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    bad = '{"error":{"message":"overloaded"},"usage":{"total_tokens":2}}'
    with server((503, bad, 'application/json'), (200, answer(), 'application/json')) as (url, received):
        Client(base_url=url, api_key='test', on_attempt=observer(journal)).chat([], 'fixture')
    first, second = journal.attempts()
    assert (
        len(received) == 2 and first['series'] == second['series'] and [first['attempt'], second['attempt']] == [1, 2]
    )
    assert first['payload'] == bad and first['payload_kind'] == 'http_error' and first['error_status'] == 503
    with pytest.raises(APIStatusError) as caught:
        journal.replay_client([first['id']]).chat([], 'fixture')
    assert caught.value.status == 503 and caught.value.body == bad
    assert journal.replay_client([second['id']]).chat([], 'fixture') == answer()


def test_truncated_http_error_excerpt_remains_incomplete_and_cannot_be_replayed(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')

    def fail(**kw):
        error = status_error(503, '{"error":"partial')
        error.partial = {'usage': None}
        raise error

    with pytest.raises(APIStatusError):
        ScriptedClient(fail, on_attempt=observer(journal)).chat([], 'fixture')
    [record] = journal.attempts()
    assert record['payload'] == '{"error":"partial' and not record['complete']
    with pytest.raises(ValueError, match='complete'):
        journal.replay_client([record['id']]).chat([], 'fixture')


@pytest.mark.parametrize(
    'raw,error',
    [
        ('{"error":{"code":503,"message":"busy"},"usage":{"total_tokens":3}}', APIStatusError),
        ('<html>not SSE</html>', ExtractionError),
    ],
)
def test_complete_non_sse_body_from_stream_endpoint_is_captured_before_rejection(tmp_path, raw, error):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    with server((200, raw, 'application/json')) as (url, received):
        client = Client(base_url=url, api_key='test', on_attempt=observer(journal))
        with pytest.raises(error):
            finish(respond(client, [], 'fixture', stream=True))
    [record] = journal.attempts()
    assert record['payload'] == raw and record['payload_kind'] == 'stream_body' and record['complete']
    with pytest.raises(error):
        finish(respond(journal.replay_client([record['id']]), [], 'fixture', stream=True))
    assert len(received) == 1


def test_non_sse_capture_failure_remains_primary_when_later_finish_also_fails(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    calls = []
    class Broken:
        def observe(self, usage): calls.append('observe')
        def finish(self, **kwargs):
            calls.append('finish')
            raise RuntimeError('later finish failure')
        def outcome(self, *args, **kwargs): calls.append('outcome')
    with sqlite3.connect(journal.path) as db:
        db.execute("CREATE TRIGGER fail_capture BEFORE UPDATE OF payload ON response_attempts "
                   "BEGIN SELECT RAISE(ABORT, 'first capture failure'); END")
    with server((200, '{"error":{"message":"busy"}}', 'application/json')) as (url, received):
        client = Client(base_url=url, api_key='test', on_attempt=observer(journal, lambda body: Broken()))
        with pytest.raises(sqlite3.IntegrityError, match='first capture failure'):
            list(client.chat_stream([], 'fixture'))
    assert calls == ['observe', 'finish', 'outcome'] and len(received) == 1


@pytest.mark.parametrize('done', [False, True])
def test_early_stream_close_retains_only_seen_lines_and_requires_completion(tmp_path, done):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    client = ScriptedClient(lambda **kw: iter(lines(done=done)), on_attempt=observer(journal))
    stream = client.chat_stream([], 'fixture')
    if done:
        assert list(stream) == lines()
    else:
        assert next(stream) == ': keepalive'
        stream.close()
    [record] = journal.attempts()
    assert record['complete'] == done
    assert len(record['chunks']) == (len(lines()) if done else 1)
    if not done:
        with pytest.raises(ValueError, match='complete'):
            list(journal.replay_client([record['id']]).chat_stream([], 'fixture'))


def test_stream_eof_is_never_promoted_to_a_complete_tool_batch(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    client = ScriptedClient(lambda **kw: iter(lines(done=False)), on_attempt=observer(journal))
    with pytest.raises(APIConnectionError):
        finish(respond(client, [], 'fixture', stream=True))
    [record] = journal.attempts()
    assert not record['complete'] and record['chunks']
    assert record['outcome'] == 'stream_incomplete'


@pytest.mark.parametrize('method', ['record', 'finish', 'observe', 'outcome'])
def test_captured_result_survives_an_independent_observer_failure(tmp_path, method):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    calls = []

    class Broken:
        def record(self, *a, **kw):
            calls.append('record')
            if method == 'record':
                raise RuntimeError('account failed')

        def finish(self, **kw):
            calls.append('finish')
            if method == 'finish':
                raise RuntimeError('account failed')

        def observe(self, *a):
            calls.append('observe')
            if method == 'observe':
                raise RuntimeError('account failed')

        def outcome(self, *a, **kw):
            calls.append('outcome')
            if method == 'outcome':
                raise RuntimeError('account failed')

    streaming = method in ('finish', 'observe')
    client = ScriptedClient(
        lambda **kw: iter(lines()) if streaming else answer(), on_attempt=observer(journal, lambda body: Broken())
    )
    with pytest.raises(RuntimeError, match='account failed'):
        if streaming:
            list(client.chat_stream([], 'fixture'))
        else:
            client.chat([], 'fixture')
    [record] = journal.attempts()
    assert record['state'] == 'closed' and 'outcome' in calls
    assert record['complete'] == (method != 'observe')


@pytest.mark.parametrize('stream', [False, True])
def test_capture_failure_still_finishes_delegate_and_never_retries(tmp_path, stream):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    calls = []

    class Accounting:
        def record(self, *a, **kw):
            calls.append('record')

        def observe(self, *a):
            calls.append('observe')

        def finish(self, **kw):
            calls.append('finish')

        def outcome(self, *a, **kw):
            calls.append('outcome')

    with sqlite3.connect(journal.path) as db:
        db.execute(
            "CREATE TRIGGER fail_capture BEFORE UPDATE OF payload, payload_kind ON response_attempts "
            "BEGIN SELECT RAISE(ABORT, 'capture failed'); END"
        )

    def dispatch(**kw):
        calls.append('dispatch')
        return iter(lines()) if stream else answer()

    client = ScriptedClient(dispatch, on_attempt=observer(journal, lambda body: Accounting()))
    with pytest.raises(sqlite3.IntegrityError, match='capture failed'):
        if stream:
            list(client.chat_stream([], 'fixture'))
        else:
            client.chat([], 'fixture')
    assert calls.count('dispatch') == 1 and 'outcome' in calls
    assert ('finish' if stream else 'record') in calls


@pytest.mark.parametrize('stream', [False, True])
def test_overflow_is_explicit_and_never_replayed_as_a_complete_capture(tmp_path, stream):
    journal = ResponseJournal(tmp_path / 'r', scope='test', max_response_bytes=20)
    client = ScriptedClient(lambda **kw: iter(lines()) if stream else answer(), on_attempt=observer(journal))
    with pytest.raises(ValueError, match='capture limit'):
        if stream:
            list(client.chat_stream([], 'fixture'))
        else:
            client.chat([], 'fixture')
    [record] = journal.attempts()
    assert record['overflow'] and not record['complete'] and record['state'] == 'closed'
    with pytest.raises(ValueError, match='complete'):
        replay = journal.replay_client([record['id']])
        if stream:
            list(replay.chat_stream([], 'fixture'))
        else:
            replay.chat([], 'fixture')


def test_recovery_fences_old_caller_and_does_not_change_the_delegate_budget(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    budget = TokenLedger(tmp_path / 'tokens', scope='test', max_tokens=1000)
    receipt = observer(journal, budget.observer('test', estimate=lambda body: 1))(
        {'messages': [], 'model': 'fixture', 'stream': False}
    )
    receipt.response(answer())
    before = budget.snapshot()
    row = journal.get(receipt.id)
    for revision in (True, -1, row['revision'] - 1):
        with pytest.raises(ValueError):
            journal.recover(receipt.id, revision, actor='host', reason='joined')
    recovered = journal.recover(receipt.id, row['revision'], actor='host', reason='joined')
    assert recovered['state'] == 'recovered' and budget.snapshot() == before
    with pytest.raises(ValueError, match='stale'):
        receipt.response(answer('late'))
    assert journal.replay_client([receipt.id]).chat([], 'fixture') == answer()


def test_failed_usage_separator_capture_still_offers_received_usage_to_accounting(tmp_path):
    data = 'data: ' + json.dumps({'choices': [], 'usage': {'total_tokens': 80}})
    journal = ResponseJournal(tmp_path / 'r', scope='test', max_response_bytes=len(data.encode()) + 1)
    ledger = TokenLedger(tmp_path / 'tokens', 'test', 1000)
    client = ScriptedClient(
        lambda **kw: iter([data, '']), on_attempt=observer(journal, ledger.observer('test', estimate=lambda body: 1))
    )
    with pytest.raises(ValueError, match='capture limit'):
        list(client.chat_stream([], 'fixture'))
    assert ledger.attempts()[0]['reported'] == 80
    assert ledger.snapshot()['uncertain'] == 1
    [record] = journal.attempts()
    assert record['overflow'] and not record['complete']


@pytest.mark.parametrize(
    'params,other',
    [({'temperature': 1}, {'temperature': True}), ({'temperature': 0.1}, {'temperature': 0.2}), ({}, {'tools': []})],
)
def test_replay_refuses_changed_requests_without_consuming_the_result(tmp_path, params, other):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    ScriptedClient(lambda **kw: answer(), on_attempt=observer(journal)).chat([], 'fixture', **params)
    replay = journal.replay_client([journal.attempts()[0]['id']])
    with pytest.raises(ValueError, match='differs'):
        replay.chat([], 'fixture', **other)
    assert replay.chat([], 'fixture', **params) == answer()
    with pytest.raises(ValueError, match='exhausted'):
        replay.chat([], 'fixture', **params)


@pytest.mark.parametrize('field', ['payload', 'request', 'text', 'extent'])
def test_read_and_replay_refuse_corrupted_evidence(tmp_path, field):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    client = ScriptedClient(lambda **kw: iter(lines()) if field == 'text' else answer(), on_attempt=observer(journal))
    if field == 'text':
        list(client.chat_stream([], 'fixture'))
    else:
        client.chat([], 'fixture')
    [record] = journal.attempts()
    with sqlite3.connect(journal.path) as db:
        if field == 'text':
            db.execute("UPDATE response_lines SET text = 'changed' WHERE sequence = 1")
        elif field == 'extent':
            db.execute('UPDATE response_attempts SET bytes = bytes + 1')
        else:
            db.execute(f"UPDATE response_attempts SET {field} = 'changed'")
    with pytest.raises(ValueError):
        journal.get(record['id'])


def test_replayed_tool_calls_meet_current_guards_and_complete_history_batches(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    effects = []
    tool = Tool('write', 'Write a fixture', {}, lambda: effects.append('written') or 'saved')
    message = {
        'role': 'assistant',
        'content': None,
        'tool_calls': [{'id': 'call-1', 'type': 'function', 'function': {'name': 'write', 'arguments': '{}'}}],
    }
    replies = iter([answer(message=message), answer('finished')])
    original = Agent(
        client=ScriptedClient(lambda **kw: next(replies), on_attempt=observer(journal)),
        model='fixture',
        tools=[tool],
        compact_at=None,
    ).run('Write the fixture')
    assert effects == ['written']

    class Deny(Hook):
        def before_tool(self, name, arguments, request):
            return 'Denied by current policy'

    ids = [row['id'] for row in journal.attempts()]
    replay_agent = Agent(
        client=journal.replay_client(ids), model='fixture', tools=[tool], compact_at=None, hooks=[Deny()]
    )
    with pytest.raises(ValueError, match='differs') as caught:
        replay_agent.run('Write the fixture')
    # The changed tool feedback prevents reuse of the second historical model response.
    assert effects == ['written']
    assert len(caught.value.run.messages) >= 3
    assert caught.value.run.messages[-1]['role'] == 'tool'
    assert 'Denied' in caught.value.run.messages[-1]['content']
    assert original.content == 'finished'


def test_parallel_calls_keep_independent_requests_and_captures(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    client = ScriptedClient(lambda messages, **kw: answer(messages[-1]['content']), on_attempt=observer(journal))
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = list(workers.map(lambda n: client.chat([{'role': 'user', 'content': str(n)}], 'fixture'), range(8)))
    assert len(results) == len(journal.attempts()) == 8
    assert len({row['series'] for row in journal.attempts()}) == 8
    for row in journal.attempts():
        assert (
            json.loads(row['payload'])['choices'][0]['message']['content'] == row['request']['messages'][-1]['content']
        )


def test_failed_terminal_write_requires_explicit_recovery_of_the_already_known_body(tmp_path):
    journal = ResponseJournal(tmp_path / 'r', scope='test')
    with sqlite3.connect(journal.path) as db:
        db.execute(
            "CREATE TRIGGER fail_close BEFORE UPDATE OF state ON response_attempts "
            "WHEN NEW.state = 'closed' BEGIN SELECT RAISE(ABORT, 'close failed'); END"
        )
    with pytest.raises(sqlite3.IntegrityError, match='close failed'):
        ScriptedClient(lambda **kw: answer(), on_attempt=observer(journal)).chat([], 'fixture')
    [record] = journal.attempts()
    assert record['complete'] and record['state'] == 'active'
    with pytest.raises(ValueError, match='closed or recovered'):
        journal.replay_client([record['id']]).chat([], 'fixture')
    journal.recover(record['id'], record['revision'], actor='host', reason='call already returned')
    assert journal.replay_client([record['id']]).chat([], 'fixture') == answer()


CRASH = r'''
import os,sys
from agent import Agent, Client, SQLiteSession
from agent.ext.recovery.responses import ResponseJournal
journal=ResponseJournal(sys.argv[1],scope='crash')
point=sys.argv[3]
class Kill:
    def __call__(self, body):
        if point=='admission': os._exit(23)
        return self
    def record(self,*a,**kw): os._exit(23)
    def observe(self,*a): pass
    def finish(self,**kw): os._exit(23)
client=Client(base_url=sys.argv[2],api_key='test',max_retries=0,
              on_attempt=journal.observer('child',target='local',policy_version='v1',admit=Kill()))
if point=='publication':
    with SQLiteSession(sys.argv[1]+'.history') as session:
        Agent(client=client,model='fixture',compact_at=None).run('Count the samples',session=session)
elif point in ('partial','done'):
    stream=client.chat_stream([], 'fixture')
    for line in stream:
        if point=='partial' or line=='data: [DONE]': os._exit(23)
else:
    client.chat([], 'fixture')
'''


@pytest.mark.parametrize(
    'point,complete,count',
    [('admission', False, 0), ('body', True, 1), ('partial', False, 1), ('done', True, 1), ('publication', True, 1)],
)
def test_real_process_loss_preserves_known_output_without_repeating_a_paid_request(tmp_path, point, complete, count):
    path = tmp_path / 'r'
    stream = point in ('partial', 'done')
    with server(
        (200, '\n'.join(lines()) + '\n' if stream else answer(), 'text/event-stream' if stream else 'application/json')
    ) as (url, received):
        result = subprocess.run([sys.executable, '-c', CRASH, str(path), url, point], capture_output=True, timeout=15)
        assert result.returncode == 23, result.stderr.decode()
        journal = ResponseJournal(path, scope='crash')
        [row] = journal.attempts()
        assert row['complete'] == complete and len(received) == count
        recovered = journal.recover(row['id'], row['revision'], actor='host', reason='process joined')
        assert recovered['state'] == (
            'recovered' if complete else 'not_dispatched' if point == 'admission' else 'uncertain'
        )
        if complete:
            if point == 'publication':
                with SQLiteSession(str(path) + '.history') as session:
                    assert [item['role'] for item in session.get_items()] == ['user']
                    response = Agent(
                        client=journal.replay_client([row['id']]), model='fixture', compact_at=None
                    ).resume(session)
                    assert [item['role'] for item in session.get_items()] == ['user', 'assistant']
            else:
                response = finish(respond(journal.replay_client([row['id']]), [], 'fixture', stream=stream))
            assert response.content == '42'
        else:
            with pytest.raises(ValueError, match='complete'):
                finish(respond(journal.replay_client([row['id']]), [], 'fixture', stream=stream))
        assert len(received) == count
