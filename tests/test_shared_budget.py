"""Shared model admission: real clients, concurrent workers and persistent uncertain costs."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import threading

import pytest

from agent import Agent, JSONSession, ScriptedClient
from agent.errors import APIConnectionError, APIStatusError, ConfigError, ExtractionError, TokenBudgetExceeded
from agent.ext.evaluation.budget import Reservation, TokenLedger
from agent.ext.agents.subagents import Subagent, Subagents
from agent.model.client import Client
from agent.model.stream import iter_sse_data


def reply(tokens=20, text='done'):
    usage = {'prompt_tokens': max(0, tokens - 1), 'completion_tokens': min(tokens, 1), 'total_tokens': tokens}
    return json.dumps({'model': 'fixture', 'choices': [{'message': {'role': 'assistant', 'content': text},
                      'finish_reason': 'stop'}], 'usage': usage})


def chunks(tokens=20, *, done=True):
    frames = [{'choices': [{'index': 0, 'delta': {'content': 'done'}, 'finish_reason': 'stop'}]},
              {'choices': [], 'usage': {'total_tokens': tokens}}]
    return [line for frame in frames for line in ('data: ' + json.dumps(frame), '')] + (
        ['data: [DONE]', ''] if done else [])


@pytest.fixture
def ledger(tmp_path):
    return TokenLedger(tmp_path / 'tokens.db', 'job', 800)


@contextmanager
def server(*responses):
    """An owned local HTTP server; each response is status, bytes, content type."""
    received = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            received.append(body)
            status, data, content_type = responses[len(received) - 1]
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{http.server_port}', received
    finally:
        http.shutdown()
        http.server_close()
        thread.join(5)
        assert not thread.is_alive()


def test_atomic_reservation_releases_only_unused_tokens(ledger):
    first = ledger.reserve(500, label='a')
    first.start()
    with pytest.raises(TokenBudgetExceeded):
        ledger.reserve(500, label='b')
    assert ledger.snapshot()['held'] == 500
    first.record({'prompt_tokens': 60, 'completion_tokens': 20, 'total_tokens': 80})
    second = ledger.reserve(500, label='b')
    second.start()
    second.record({'total_tokens': 220})
    assert ledger.snapshot() == {'scope': 'job', 'limit': 800, 'spent': 300, 'held': 0, 'available': 500,
                                 'uncertain': 0, 'in_flight': 0, 'overrun': 0}
    assert [row['state'] for row in ledger.events()] == ['reserved', 'active', 'settled'] * 2


def test_two_threads_cannot_both_admit_the_same_remaining_tokens(ledger):
    gate, outcomes = threading.Barrier(3), []

    def worker(label):
        gate.wait(5)
        try:
            ledger.reserve(500, label=label).start()
            outcomes.append('admitted')
        except TokenBudgetExceeded:
            outcomes.append('blocked')

    threads = [threading.Thread(target=worker, args=(label,)) for label in ('a', 'b')]
    for thread in threads:
        thread.start()
    gate.wait(5)
    for thread in threads:
        thread.join(5)
        assert not thread.is_alive()
    assert sorted(outcomes) == ['admitted', 'blocked']
    assert ledger.snapshot()['held'] == 500 and len(ledger.attempts()) == 1


def test_unknown_cost_freezes_even_headroom_and_requires_host_evidence(ledger):
    receipt = ledger.reserve(500, label='worker')
    receipt.start()
    receipt.record({'total_tokens': 80}, complete=False)
    assert ledger.snapshot()['available'] == 300 and ledger.snapshot()['uncertain'] == 1
    with pytest.raises(ConfigError, match='unresolved'):
        ledger.reserve(20, label='another')
    with pytest.raises(ConfigError):
        receipt.release()
    row, = ledger.attempts()
    with pytest.raises(ValueError, match='erase'):
        ledger.resolve(row['id'], row['revision'], 0, actor='host', reason='guess')
    ledger.resolve(row['id'], row['revision'], 120, actor='host', reason='provider receipt 41')
    assert ledger.snapshot()['spent'] == 120 and ledger.snapshot()['held'] == 0
    ledger.reserve(500, label='another').release()
    with pytest.raises(ConfigError):
        receipt.record({'total_tokens': 0})
    assert any(event['actor'] == 'host' and event['reason'] == 'provider receipt 41' for event in ledger.events())


def test_release_and_host_recovery_fence_unstarted_and_active_receipts(ledger):
    unstarted = ledger.reserve(500, label='not sent')
    ledger.recover(unstarted.id, unstarted.revision, actor='host', reason='lost owner before dispatch')
    with pytest.raises(ConfigError):
        unstarted.start()
    active = ledger.reserve(500, label='may have sent')
    active.start()
    ledger.recover(active.id, active.revision, actor='host', reason='lost owner after dispatch admission')
    with pytest.raises(ConfigError):
        active.record({'total_tokens': 0})
    assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] == 500


def test_actual_overrun_is_recorded_without_truncation(ledger):
    receipt = ledger.reserve(500, label='underestimated')
    receipt.start()
    receipt.record({'total_tokens': 900})
    assert ledger.snapshot()['spent'] == 900 and ledger.snapshot()['overrun'] == 100
    with pytest.raises(TokenBudgetExceeded):
        ledger.reserve(0, label='later')


@pytest.mark.parametrize('usage', [None, {}, {'total_tokens': True}, {'total_tokens': -1},
    {'total_tokens': 1.5}, {'total_tokens': 2**63}, {'total_tokens': float('nan')},
    {'prompt_tokens': 10}, {'total_tokens': 20, 'prompt_tokens': 12, 'completion_tokens': 9},
    {'total_tokens': 20, 'input_tokens': 21}, {'total_tokens': 4, 'input_tokens': '4'}])
def test_invalid_provider_usage_does_not_free_capacity(ledger, usage):
    receipt = ledger.reserve(500, label='provider')
    receipt.start()
    receipt.record(usage)
    assert ledger.snapshot()['spent'] == 0 and ledger.snapshot()['held'] == 500
    assert ledger.snapshot()['uncertain'] == 1


@pytest.mark.parametrize('usage, total', [({'total_tokens': 0}, 0),
    ({'prompt_tokens': 12, 'completion_tokens': 8}, 20), ({'input_tokens': 12, 'output_tokens': 8}, 20),
    ({'total_tokens': 20, 'prompt_tokens': 12, 'completion_tokens': 8,
      'prompt_tokens_details': {'cached_tokens': 12}}, 20)])
def test_complete_usage_and_cache_details_do_not_create_extra_charges(ledger, usage, total):
    receipt = ledger.reserve(100, label='provider')
    receipt.start()
    receipt.record(usage)
    assert ledger.snapshot()['spent'] == total and ledger.snapshot()['held'] == 0
    with pytest.raises(ConfigError):
        receipt.record(usage)


def test_scopes_are_explicit_and_cannot_be_reopened_with_a_looser_limit(ledger):
    reopened = TokenLedger(ledger.path, 'job', 800)
    ledger.reserve(500, label='a').start()
    with pytest.raises(TokenBudgetExceeded):
        reopened.reserve(500, label='b')
    with pytest.raises(ValueError, match='same'):
        TokenLedger(ledger.path, 'job', 9999)
    other = TokenLedger(ledger.path, 'other-job', 800)
    assert other.snapshot()['available'] == 800


def test_storage_failure_rolls_back_usage_and_the_receipt_can_retry(ledger):
    receipt = ledger.reserve(500, label='a')
    receipt.start()
    with sqlite3.connect(ledger.path) as connection:
        connection.execute("CREATE TRIGGER reject_usage BEFORE INSERT ON token_events WHEN NEW.state='settled' "
                           "BEGIN SELECT RAISE(ABORT, 'storage failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='storage failed'):
        receipt.record({'total_tokens': 80})
    assert ledger.attempts()[0]['state'] == 'active' and ledger.snapshot()['held'] == 500
    with sqlite3.connect(ledger.path) as connection:
        connection.execute('DROP TRIGGER reject_usage')
    receipt.record({'total_tokens': 80})
    assert ledger.snapshot()['spent'] == 80 and len(ledger.events()) == 3


def test_native_http_retries_reserve_and_charge_each_attempt(ledger, monkeypatch):
    monkeypatch.setattr('agent.model.client._sleep', lambda delay: None)
    failed = json.dumps({'error': {'message': 'busy'}, 'usage': {'total_tokens': 7}}).encode()
    with server((503, failed, 'application/json'), (200, reply(11).encode(), 'application/json')) as (url, requests):
        client = Client(url, 'not-a-secret', on_attempt=ledger.observer('root', estimate=lambda body: 10))
        assert client.chat([{'role': 'user', 'content': 'private task'}], 'm', max_tokens=100) == reply(11)
    assert len(requests) == 2 and ledger.snapshot()['spent'] == 18
    assert [row['reserved'] for row in ledger.attempts()] == [110, 110]
    assert 'private task' not in json.dumps(ledger.attempts()) + json.dumps(ledger.events())


@pytest.mark.parametrize('raw', [
    '{"usage":{"total_tokens":900},"usage":{"total_tokens":0}}',
    '{"usage":{"total_tokens":900,"total_tokens":0}}',
])
def test_ambiguous_usage_keys_do_not_choose_the_cheaper_duplicate(ledger, raw):
    client = ScriptedClient(lambda **options: raw, on_attempt=ledger.observer('root', estimate=lambda body: 10))
    assert client.chat([], 'm', max_tokens=100) == raw
    assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] == 110


@pytest.mark.parametrize('later', [0, 'bad'])
def test_streaming_usage_cannot_erase_an_earlier_known_lower_bound(ledger, later):
    lines = [line for count in [900, later] for line in ('data: ' + json.dumps({'usage': {'total_tokens': count}}), '')]
    lines += ['data: [DONE]', '']
    client = ScriptedClient(lambda **options: None, stream=lambda **options: iter(lines),
                            on_attempt=ledger.observer('stream', estimate=lambda body: 0))
    list(iter_sse_data(client.chat_stream([], 'm', max_tokens=100)))
    row, = ledger.attempts()
    assert row['state'] == 'uncertain' and row['reported'] == 900
    assert ledger.snapshot()['held'] == 900 and ledger.snapshot()['overrun'] == 100
    with pytest.raises(ValueError, match='erase'):
        ledger.resolve(row['id'], row['revision'], 0, actor='host', reason='incorrect lower report')


def test_increasing_stream_usage_keeps_its_final_total(ledger):
    lines = [line for count in [80, 120] for line in ('data: ' + json.dumps({'usage': {'total_tokens': count}}), '')]
    lines += ['data: [DONE]', '']
    client = ScriptedClient(lambda **options: None, stream=lambda **options: iter(lines),
                            on_attempt=ledger.observer('stream', estimate=lambda body: 0))
    list(iter_sse_data(client.chat_stream([], 'm', max_tokens=200)))
    assert ledger.snapshot()['spent'] == 120 and ledger.snapshot()['held'] == 0


def test_contradictory_live_usage_freezes_admission_before_the_stream_closes(ledger):
    lines = [line for count in [80, 0] for line in ('data: ' + json.dumps({'usage': {'total_tokens': count}}), '')]
    lines += ['data: [DONE]', '']
    client = ScriptedClient(lambda **options: None, stream=lambda **options: iter(lines),
                            on_attempt=ledger.observer('stream', estimate=lambda body: 0))
    stream = client.chat_stream([], 'm', max_tokens=500)
    try:
        for _ in range(4):
            next(stream)
        assert ledger.attempts()[0]['state'] == 'active'
        assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['available'] == 300
        with pytest.raises(ConfigError, match='unresolved'):
            ledger.reserve(20, label='another request')
    finally:
        stream.close()
    assert ledger.attempts()[0]['state'] == 'uncertain'


@pytest.mark.parametrize('streaming', [False, True])
def test_unknown_http_failure_blocks_a_retry_before_another_network_request(ledger, monkeypatch, streaming):
    monkeypatch.setattr('agent.model.client._sleep', lambda delay: None)
    with server((503, b'{}', 'application/json')) as (url, requests):
        client = Client(url, 'k', on_attempt=ledger.observer('root', estimate=lambda body: 10))
        with pytest.raises(ConfigError, match='unresolved'):
            if streaming:
                list(client.chat_stream([], 'm', max_tokens=100))
            else:
                client.chat([], 'm', max_tokens=100)
    assert len(requests) == 1 and ledger.snapshot()['held'] == 110
    assert ledger.snapshot()['uncertain'] == 1


def test_streaming_retry_and_terminal_usage_settle_two_distinct_attempts(ledger, monkeypatch):
    monkeypatch.setattr('agent.model.client._sleep', lambda delay: None)
    failed = json.dumps({'usage': {'total_tokens': 0}}).encode()
    wire = '\n'.join(chunks(20)).encode()
    with server((503, failed, 'application/json'), (200, wire, 'text/event-stream')) as (url, requests):
        client = Client(url, 'k', on_attempt=ledger.observer('stream', estimate=lambda body: 10))
        stream = client.chat_stream([], 'm', max_tokens=100)
        assert ledger.attempts() == []
        list(iter_sse_data(stream))
    assert len(requests) == 2 and ledger.snapshot()['spent'] == 20
    assert [row['state'] for row in ledger.attempts()] == ['settled', 'settled']


@pytest.mark.parametrize('consume', ['none', 'first', 'usage', 'all'])
def test_stream_close_keeps_uncertain_usage_and_unstarted_streams_reserve_nothing(ledger, consume):
    client = ScriptedClient(lambda **options: None, stream=lambda **options: iter(chunks(20)),
                            on_attempt=ledger.observer('stream', estimate=lambda body: 10))
    stream = client.chat_stream([], 'm', max_tokens=100)
    if consume == 'first':
        next(stream)
    elif consume == 'usage':
        for _ in range(4):
            next(stream)
    elif consume == 'all':
        list(iter_sse_data(stream))
    stream.close()
    if consume == 'none':
        assert ledger.attempts() == []
    else:
        row, = ledger.attempts()
        assert row['state'] == ('settled' if consume == 'all' else 'uncertain')
        assert row['reported'] == (20 if consume in ('usage', 'all') else None)


def test_truncated_stream_keeps_known_usage_as_a_lower_bound(ledger):
    client = ScriptedClient(lambda **options: None, stream=lambda **options: iter(chunks(20, done=False)),
                            on_attempt=ledger.observer('stream', estimate=lambda body: 10))
    with pytest.raises(APIConnectionError):
        list(iter_sse_data(client.chat_stream([], 'm', max_tokens=100)))
    row, = ledger.attempts()
    assert row['state'] == 'uncertain' and row['reported'] == 20


def test_parent_and_background_summary_reserve_before_a_child_can_dispatch(ledger):
    started, release = threading.Event(), threading.Event()

    def respond(messages, **params):
        if 'max_tokens' in params:
            started.set()
            assert release.wait(5)
            return reply(30, 'Short summary.')
        return reply(600, 'one ' * 100)

    larger = TokenLedger(Path(ledger.path).with_name('larger.db'), 'job', 2000)
    client = ScriptedClient(respond, on_attempt=larger.observer('parent+summary', estimate=lambda body: 0,
                                                              reserve_output=100))
    runtime = Agent(model='m', client=client, context_window=1000, compact_at=0.5,
                    compact_while_running=True, summarize_with_prefix=True)
    session = JSONSession()
    result = runtime.run('first ' * 100, session=session)
    assert started.wait(5) and result.compaction_usage == []
    snapshot = larger.snapshot()
    assert snapshot['spent'] == 600 and snapshot['held'] > 0
    called = []
    child_client = ScriptedClient(lambda **options: called.append(1) or reply(),
                                 on_attempt=larger.observer('child', estimate=lambda body: 10))
    try:
        with pytest.raises(TokenBudgetExceeded):
            Agent(model='child', client=child_client).run('work', max_tokens=snapshot['available'])
        assert called == []
    finally:
        release.set()
        runtime.apply_pending_compaction(session, wait=True)
    assert larger.snapshot()['spent'] == 630 and larger.snapshot()['held'] == 0
    assert result.compaction_usage == []  # later runtime collection cannot double-charge the ledger


def test_real_subagent_loops_share_the_parent_client_scope(ledger):
    started, release = threading.Event(), threading.Event()

    def respond(**options):
        started.set()
        assert release.wait(5)
        return reply(80)

    child_client = ScriptedClient(respond, on_attempt=ledger.observer('child', estimate=lambda body: 0))
    team = Subagents([Subagent('worker', 'work', Agent(model='child'))], client=child_client, max_tokens=500)
    team.spawn('worker', 'task')
    assert started.wait(5)
    parent = Agent(model='parent', client=ScriptedClient(lambda **options: pytest.fail('no parent dispatch'),
                   on_attempt=ledger.observer('parent', estimate=lambda body: 0)))
    try:
        with pytest.raises(TokenBudgetExceeded):
            parent.run('other work', max_tokens=500)
    finally:
        release.set()
        assert team.wait('agent-1', timeout=5)['status'] == 'completed'
    assert ledger.snapshot()['spent'] == 80
    assert team.delivered[0]['usage'] == [{'prompt_tokens': 79, 'completion_tokens': 1, 'total_tokens': 80}]


@pytest.mark.parametrize('started', [False, True])
def test_process_crash_preserves_admission_and_host_recovery_fences_old_receipts(ledger, started):
    program = '''
import json, os, sys
from agent.ext.evaluation.budget import TokenLedger
ledger = TokenLedger(sys.argv[1], 'job', 800)
receipt = ledger.reserve(500, label='crashed worker')
if sys.argv[2] == 'started':
    receipt.start()
print(json.dumps({'id': receipt.id, 'revision': receipt.revision}), flush=True)
os._exit(7)
'''
    process = subprocess.run([sys.executable, '-c', program, ledger.path, 'started' if started else 'reserved'],
                             capture_output=True, text=True, timeout=10)
    assert process.returncode == 7
    evidence = json.loads(process.stdout)
    reopened = TokenLedger(ledger.path, 'job', 800)
    assert reopened.snapshot()['held'] == 500
    row = reopened.recover(**evidence, actor='host', reason='worker process exited 7')
    assert row['state'] == ('uncertain' if started else 'released')
    old = Reservation(reopened, evidence['id'], evidence['revision'])
    with pytest.raises(ConfigError):
        old.record({'total_tokens': 0}) if started else old.start()
    if started:
        with pytest.raises(ConfigError):
            reopened.reserve(20, label='retry')
        reopened.resolve(row['id'], row['revision'], 120, actor='host', reason='provider accounting receipt')
    assert reopened.snapshot()['available'] == (680 if started else 800)


def test_admission_failure_and_local_configuration_errors_send_nothing(ledger, monkeypatch):
    monkeypatch.delenv('OPENROUTER_API_KEY', raising=False)
    with server((200, reply().encode(), 'application/json')) as (url, requests):
        observer = ledger.observer('root', estimate=lambda body: 900)
        client = Client(url, 'k', on_attempt=observer)
        with pytest.raises(TokenBudgetExceeded):
            client.chat([], 'm', max_tokens=100)
        with pytest.raises(ConfigError):
            Client(url, on_attempt=observer).chat([], 'm')
    assert requests == [] and ledger.attempts() == []


def test_invalid_model_output_still_charges_complete_usage_once(ledger):
    body = json.loads(reply(20))
    body['choices'][0]['message']['tool_calls'] = 'invalid'
    client = ScriptedClient(lambda **options: json.dumps(body), on_attempt=ledger.observer('root'))
    with pytest.raises(ExtractionError) as stopped:
        Agent(model='m', client=client).run('task', max_tokens=100)
    assert ledger.snapshot()['spent'] == 20 and ledger.snapshot()['held'] == 0
    assert stopped.value.run.usage == [{'prompt_tokens': 19, 'completion_tokens': 1, 'total_tokens': 20}]


def test_a_nonstream_error_body_keeps_usage_when_a_stream_was_requested(ledger):
    failed = json.dumps({'error': {'code': 500, 'message': 'failed'}, 'usage': {'total_tokens': 20}}).encode()
    with server((200, failed, 'application/json')) as (url, requests):
        client = Client(url, 'k', on_attempt=ledger.observer('root'))
        with pytest.raises(APIStatusError):
            list(client.chat_stream([], 'm', max_tokens=100))
    row, = ledger.attempts()
    assert row['state'] == 'uncertain' and row['reported'] == 20


def test_two_processes_cannot_admit_the_same_remaining_tokens(ledger):
    program = '''
import sys
from agent.errors import TokenBudgetExceeded
from agent.ext.evaluation.budget import TokenLedger
ledger = TokenLedger(sys.argv[1], 'job', 800)
sys.stdin.readline()
try:
    ledger.reserve(500, label='process').start()
    print('admitted', flush=True)
except TokenBudgetExceeded:
    print('blocked', flush=True)
'''
    processes = [subprocess.Popen([sys.executable, '-c', program, ledger.path], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(2)]
    try:
        for process in processes:
            process.stdin.write('go\n')
            process.stdin.flush()
        outcomes = []
        for process in processes:
            stdout, stderr = process.communicate(timeout=10)
            assert process.returncode == 0, stderr
            outcomes.append(stdout.strip())
        assert sorted(outcomes) == ['admitted', 'blocked'] and ledger.snapshot()['held'] == 500
    finally:
        for process in processes:
            if process.poll() is None:
                process.kill()
                process.communicate(timeout=5)


def test_a_live_old_process_cannot_overwrite_host_reconciliation(ledger):
    program = '''
import json, sys
from agent.errors import ConfigError
from agent.ext.evaluation.budget import TokenLedger
ledger = TokenLedger(sys.argv[1], 'job', 800)
receipt = ledger.reserve(500, label='old worker')
receipt.start()
print(json.dumps({'id': receipt.id, 'revision': receipt.revision}), flush=True)
sys.stdin.readline()
try:
    receipt.record({'total_tokens': 0})
except ConfigError:
    print('fenced', flush=True)
'''
    process = subprocess.Popen([sys.executable, '-c', program, ledger.path], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        # A short, flushed admission record precedes the worker's explicit wait.
        evidence = json.loads(process.stdout.readline())
        row = ledger.recover(**evidence, actor='host', reason='worker disconnected; dispatch remains uncertain')
        ledger.resolve(row['id'], row['revision'], 120, actor='host', reason='provider receipt')
        stdout, stderr = process.communicate('continue\n', timeout=10)
        assert process.returncode == 0 and stdout.strip() == 'fenced', stderr
        assert ledger.snapshot()['spent'] == 120 and ledger.snapshot()['held'] == 0
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)
