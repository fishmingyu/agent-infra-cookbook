"""Typed native responses cross a network boundary before they can select a host-owned route."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import subprocess
import sys
import threading

import pytest

from agent import Agent, ScriptedClient
from agent.errors import (APIStatusError, AuthenticationError, Cancelled, ConfigError, ExtractionError, RateLimitError,
                          TokenBudgetExceeded)
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.decisions.decisions import ChoicePolicy, estimate_decision_input, evaluate_choices
from agent.model.decisions import DecisionClient, Question, decision_request, parse_decision


QUESTIONS = [Question('duplicate', 'predicate', 'Was the customer charged twice?'),
             Question('route', 'choice', 'Which queue should handle this?',
                      choices={'billing': 'Charges and refunds', 'technical': 'Product failures'}),
             Question('severity', 'score', 'How severe is the problem?', levels=('Minor', 'Blocked', 'Urgent'))]


def reply(provider, *, p=0.95):
    answers = {
        'duplicate': {'type': 'noul', 'noul': 0.92},
        'route': {'type': 'choice', 'choice': 'billing', 'confidence': 0.71,
                  'probabilities': {'billing': p, 'technical': 1 - p}},
        'severity': {'type': 'score', 'score': 1.1, 'confidence': 0.42,
                     'probabilities': {'0': 0.1, '1': 0.7, '2': 0.2}},
    }
    if provider == 'openai':
        answers['duplicate'] = {'type': 'predicate', 'probability': 0.92}
        for name in ('route', 'severity'):
            answers[name]['probabilities'] = [
                {'value': int(key) if name == 'severity' else key, 'probability': value}
                for key, value in answers[name]['probabilities'].items()]
        answers = [{'name': name, **answer} for name, answer in answers.items()]
    return {'model': 'pinned-build', 'answers': answers, 'usage': {'input_tokens': 80, 'output_tokens': 0}}


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_requests_keep_the_closed_answer_space_and_normalize_all_three_types(provider):
    payload = decision_request(provider, 'pinned-build', 'Charged twice.', QUESTIONS)
    if provider == 'openai':
        assert payload['input'] == 'Charged twice.' and 'state' not in payload
        assert payload['questions'][0]['type'] == 'predicate'
        assert payload['questions'][1]['choices'] == [
            {'value': 'billing', 'description': 'Charges and refunds'},
            {'value': 'technical', 'description': 'Product failures'}]
        assert [level['label'] for level in payload['questions'][2]['levels']] == ['Minor', 'Blocked', 'Urgent']
    else:
        assert payload['state'] == 'Charged twice.' and 'input' not in payload
        assert payload['questions']['duplicate']['type'] == 'noul'
        assert payload['questions']['route']['criteria'] == QUESTIONS[1].choices
        assert payload['questions']['severity']['criteria'] == ['Minor', 'Blocked', 'Urgent']
    raw = reply(provider)
    decision = parse_decision(json.dumps(raw), provider, QUESTIONS)
    assert decision.model == 'pinned-build' and decision.raw == raw and decision.usage == raw['usage']
    assert decision.answers['duplicate'].probabilities == {True: 0.92, False: pytest.approx(0.08)}
    assert decision.answers['severity'].value == 1.1
    answer = decision.answers['route']
    assert answer.confidence == 0.71 and answer.probabilities['billing'] == 0.95
    assert ChoicePolicy().select(answer) == 'billing'
    assert ChoicePolicy(min_probability=0.96).select(answer) == 'review'


@pytest.mark.parametrize('mutation', [
    lambda r: r['answers'].pop('duplicate'),
    lambda r: r['answers'].update(extra={'type': 'noul', 'noul': 0.5}),
    lambda r: r['answers']['duplicate'].update(noul=True),
    lambda r: r['answers']['duplicate'].update(noul=float('nan')),
    lambda r: r['answers']['duplicate'].update(noul=10 ** 400),
    lambda r: r['answers']['duplicate'].update(noul=1.2),
    lambda r: r['answers']['route'].update(type='score'),
    lambda r: r['answers']['route'].update(choice='external'),
    lambda r: r['answers']['route'].update(choice='technical'),
    lambda r: r['answers']['route'].update(confidence=float('inf')),
    lambda r: r['answers']['route'].update(probabilities={'billing': 0.9, 'technical': 0.2}),
    lambda r: r['answers']['route'].update(probabilities={'billing': 1.0}),
    lambda r: r['answers']['severity'].update(score=2),
    lambda r: r.update(model=None),
])
def test_invalid_answers_fail_as_a_whole_and_preserve_known_usage(mutation):
    raw = reply('jev')
    mutation(raw)
    with pytest.raises(ExtractionError) as failed:
        parse_decision(json.dumps(raw), 'jev', QUESTIONS)
    assert failed.value.partial == {'usage': raw['usage']}


@pytest.mark.parametrize('mutation', [
    lambda r: r['answers'].append(r['answers'][0]),
    lambda r: r['answers'][1]['probabilities'].append(r['answers'][1]['probabilities'][0]),
    lambda r: r['answers'][2]['probabilities'][0].update(value=False),
    lambda r: r['answers'][1]['probabilities'][0].update(value=['billing']),
    lambda r: r['answers'][0].update(name=['duplicate']),
])
def test_openai_answer_arrays_require_unique_typed_labels_and_names(mutation):
    raw = reply('openai')
    mutation(raw)
    with pytest.raises(ExtractionError):
        parse_decision(json.dumps(raw), 'openai', QUESTIONS)


@pytest.mark.parametrize('provider', ['jev', 'pplx'])
@pytest.mark.parametrize('answers', [
    '"route":{"type":"refusal"},"route":{"type":"refusal"}',
    '"route":{"type":"choice","choice":"billing",'
    '"probabilities":{"billing":0.1,"billing":0.9,"technical":0.1}}',
])
def test_duplicate_wire_keys_cannot_be_overwritten_before_validation(provider, answers):
    text = '{"model":"m","answers":{' + answers + '}}'
    with pytest.raises(ExtractionError, match='duplicate JSON key'):
        parse_decision(text, provider, [QUESTIONS[1]])


def test_refusal_does_not_grant_a_route_and_missing_usage_stays_unknown():
    raw = reply('openai')
    raw['answers'][1] = {'name': 'route', 'type': 'refusal'}
    del raw['usage']
    result = parse_decision(json.dumps(raw), 'openai', QUESTIONS)
    answer = result.answers['route']
    assert answer.refused and answer.value is None and answer.probabilities == {}
    assert ChoicePolicy(min_probability=0).select(answer) == 'review'
    assert result.usage is None


def choice(probability):
    data = reply('pplx', p=probability)
    data['answers']['route']['choice'] = 'billing' if probability >= 0.5 else 'technical'
    return parse_decision(json.dumps(data), 'pplx', QUESTIONS).answers['route']


def test_margin_ties_and_provider_confidence_have_distinct_meanings():
    assert ChoicePolicy(min_probability=0.5, min_margin=0.1).select(choice(0.52)) == 'review'
    assert ChoicePolicy(min_probability=0, min_margin=0).select(choice(0.5)) == 'review'
    assert ChoicePolicy(min_probability=0.9, min_margin=0.2).select(choice(0.95)) == 'billing'


def test_probability_evaluation_reports_the_error_cost_of_abstention():
    samples = [(choice(0.9), 'billing'), (choice(0.8), 'technical'), (choice(0.55), 'billing')]
    report = evaluate_choices(samples, ChoicePolicy(min_probability=0.85))
    assert report['coverage'] == pytest.approx(1 / 3)
    assert report['selective_error'] == 0 and report['accuracy'] == pytest.approx(2 / 3)
    assert report['brier'] == pytest.approx((0.02 + 1.28 + 0.405) / 3)
    assert report['ece'] == pytest.approx((0.1 + 0.8 + 0.45) / 3)
    assert evaluate_choices(samples, ChoicePolicy(min_probability=1))['selective_error'] is None
    with pytest.raises(ValueError, match='outside'):
        evaluate_choices([(choice(0.9), 'unknown')], ChoicePolicy())


def test_all_refusals_have_zero_coverage_without_invented_calibration():
    raw = reply('jev')
    raw['answers']['route'] = {'type': 'refusal'}
    answer = parse_decision(json.dumps(raw), 'jev', QUESTIONS).answers['route']
    report = evaluate_choices([(answer, 'billing')], ChoicePolicy())
    assert report['coverage'] == 0 and report['accuracy'] == 0 and report['answered'] == 0
    assert report['selective_error'] is report['brier'] is report['ece'] is None


@pytest.fixture
def decision_server():
    state = {'body': json.dumps(reply('openai')).encode(), 'status': 200, 'requests': [], 'headers': {}}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers['Content-Length']))
            state['requests'].append((self.path, dict(self.headers), json.loads(body)))
            if callback := state.get('on_request'):
                callback()
            self.send_response(state['status'])
            for key, value in state['headers'].items():
                self.send_header(key, value)
            self.send_header('Content-Length', str(state.get('content_length', len(state['body']))))
            self.end_headers()
            try:
                self.wfile.write(state['body'])
            except BrokenPipeError:
                pass  # a crash test deliberately kills a client while the response is held

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01))
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/v1/decisions', state
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_clients_use_real_http_native_payloads_and_the_provider_credential(decision_server, monkeypatch, provider):
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    env = {'jev': 'TYPESAFE_API_KEY', 'pplx': 'PERPLEXITY_API_KEY', 'openai': 'OPENAI_API_KEY'}[provider]
    monkeypatch.setenv(env, 'provider-secret')
    result = DecisionClient(provider, 'pinned-build', endpoint=endpoint).decide('Duplicate charge.', QUESTIONS)
    assert result.answers['route'].value == 'billing'
    path, headers, body = server['requests'][0]
    assert path == '/v1/decisions' and headers['Authorization'] == 'Bearer provider-secret'
    assert body == decision_request(provider, 'pinned-build', 'Duplicate charge.', QUESTIONS)


@pytest.mark.parametrize('status,error', [(401, AuthenticationError), (429, RateLimitError)])
def test_http_errors_are_mapped_and_never_retried_implicitly(decision_server, status, error):
    endpoint, server = decision_server
    server.update(status=status, body=b'{"error":{"message":"rejected"}}')
    with pytest.raises(error):
        DecisionClient('openai', 'm', api_key='secret', endpoint=endpoint).decide('text', QUESTIONS)
    assert len(server['requests']) == 1


def test_redirects_do_not_forward_a_decision_credential(decision_server):
    endpoint, server = decision_server
    server.update(status=307, body=b'', headers={'Location': endpoint + '/redirected'})
    with pytest.raises(APIStatusError) as failed:
        DecisionClient('openai', 'm', api_key='secret', endpoint=endpoint).decide('x', QUESTIONS)
    assert failed.value.status == 307 and len(server['requests']) == 1


@pytest.mark.parametrize('body,limit', [(b'bad json', 100), (b'\xff', 100), (b'x' * 101, 100)])
def test_network_answers_are_bounded_utf8_json(decision_server, body, limit):
    endpoint, server = decision_server
    server['body'] = body
    with pytest.raises(ExtractionError):
        DecisionClient('openai', 'm', api_key='k', endpoint=endpoint, max_response_bytes=limit).decide('x', QUESTIONS)


def test_pre_cancel_and_missing_credentials_send_no_request(decision_server, monkeypatch):
    endpoint, server = decision_server
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    with pytest.raises(ConfigError):
        DecisionClient('openai', 'm', endpoint=endpoint).decide('x', QUESTIONS)
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(Cancelled):
        DecisionClient('openai', 'm', api_key='k', endpoint=endpoint).decide('x', QUESTIONS, cancel=cancel)
    assert server['requests'] == []


def test_cancelled_inflight_decision_cannot_release_an_action(decision_server):
    endpoint, server = decision_server
    cancel = threading.Event()
    server['on_request'] = cancel.set
    with pytest.raises(Cancelled):
        DecisionClient('openai', 'm', api_key='k', endpoint=endpoint).decide('x', QUESTIONS, cancel=cancel)
    assert len(server['requests']) == 1


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_decisions_and_chat_charge_one_scope_without_rewriting_the_payload(decision_server, tmp_path, provider):
    from examples._offline import budget_chat
    endpoint, server = decision_server
    data = reply(provider)
    data['usage'] = {'input_tokens': 80, 'output_tokens': 3, 'input_tokens_details': {'cached_tokens': 40}}
    server['body'] = json.dumps(data).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    parent = Agent(model='chat', client=ScriptedClient(budget_chat(20, 'Ready.'),
                   on_attempt=ledger.observer('parent', estimate=lambda body: 0)))
    parent.run('Prepare.', max_tokens=100)
    result = DecisionClient(provider, 'requested-model', endpoint=endpoint, api_key='provider-secret',
        on_attempt=ledger.observer(provider, estimate=estimate_decision_input)).decide('Duplicate charge.', QUESTIONS)
    assert result.usage == data['usage']
    assert ledger.snapshot()['spent'] == 103 and ledger.snapshot()['held'] == 0
    assert [row['label'] for row in ledger.attempts()] == ['parent', provider]
    assert server['requests'][0][2] == decision_request(provider, 'requested-model', 'Duplicate charge.', QUESTIONS)
    assert 'provider-secret' not in json.dumps(ledger.attempts()) + json.dumps(ledger.events())


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_admission_failure_prevents_http_and_creates_no_attempt(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 10)
    client = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k', on_attempt=ledger.observer(provider))
    with pytest.raises(TokenBudgetExceeded):
        client.decide('text', QUESTIONS)
    assert server['requests'] == [] and ledger.attempts() == []


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_native_pre_cancel_does_not_admit_but_post_io_cancel_keeps_complete_usage(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k', on_attempt=ledger.observer(provider))
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(Cancelled):
        client.decide('text', QUESTIONS, cancel=cancel)
    assert server['requests'] == [] and ledger.attempts() == []
    cancel.clear()
    server['on_request'] = cancel.set
    with pytest.raises(Cancelled):
        client.decide('text', QUESTIONS, cancel=cancel)
    assert len(server['requests']) == 1 and ledger.snapshot()['spent'] == 80
    assert ledger.snapshot()['held'] == 0 and ledger.attempts()[0]['state'] == 'settled'


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_invalid_native_answers_still_charge_complete_usage(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    data = reply(provider)
    data['answers'] = [] if provider == 'openai' else {}
    server['body'] = json.dumps(data).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k', on_attempt=ledger.observer(provider))
    with pytest.raises(ExtractionError) as failed:
        client.decide('text', QUESTIONS)
    assert failed.value.partial == {'usage': data['usage']}
    assert ledger.snapshot()['spent'] == 80 and ledger.snapshot()['held'] == 0


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
@pytest.mark.parametrize('usage', [None, {'input_tokens': True, 'output_tokens': 0}])
def test_unknown_native_usage_blocks_a_subsequent_chat_request(decision_server, tmp_path, provider, usage):
    endpoint, server = decision_server
    data = reply(provider)
    data['usage'] = usage
    server['body'] = json.dumps(data).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    result = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k',
                            on_attempt=ledger.observer(provider)).decide('text', QUESTIONS)
    assert result.answers['route'].value == 'billing' and result.usage == usage
    assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] > 0
    chat = ScriptedClient(lambda **params: pytest.fail('uncertain usage must prevent dispatch'),
                          on_attempt=ledger.observer('parent'))
    with pytest.raises(ConfigError, match='unresolved'):
        Agent(model='chat', client=chat).run('continue')


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
@pytest.mark.parametrize('usage', [None, {'input_tokens': 7, 'output_tokens': 1}])
def test_native_http_error_usage_is_accounted_without_implicit_retry(decision_server, tmp_path, provider, usage):
    endpoint, server = decision_server
    server.update(status=503, body=json.dumps({'error': {'message': 'busy'}, 'usage': usage}).encode())
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k', on_attempt=ledger.observer(provider))
    with pytest.raises(APIStatusError):
        client.decide('text', QUESTIONS)
    assert len(server['requests']) == 1
    row, = ledger.attempts()
    assert row['state'] == ('settled' if usage else 'uncertain')
    assert ledger.snapshot()['spent'] == (8 if usage else 0)


@pytest.mark.parametrize('body,limit', [(b'bad json', 100), (b'\xff', 100), (b'x' * 101, 100),
    (b'{"usage":{"input_tokens":900,"input_tokens":0,"output_tokens":0}}', 100)])
def test_unreadable_native_usage_retains_a_reservation(decision_server, tmp_path, body, limit):
    endpoint, server = decision_server
    server['body'] = body
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient('openai', 'm', endpoint=endpoint, api_key='k', max_response_bytes=limit,
                            on_attempt=ledger.observer('decision'))
    with pytest.raises(ExtractionError):
        client.decide('text', QUESTIONS)
    assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] > 0


def test_refused_native_answer_is_not_a_free_request(decision_server, tmp_path):
    endpoint, server = decision_server
    data = reply('openai')
    data['answers'][1] = {'name': 'route', 'type': 'refusal'}
    server['body'] = json.dumps(data).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    result = DecisionClient('openai', 'm', endpoint=endpoint, api_key='k',
                            on_attempt=ledger.observer('decision')).decide('text', QUESTIONS)
    assert ChoicePolicy().select(result.answers['route']) == 'review'
    assert ledger.snapshot()['spent'] == 80 and ledger.snapshot()['held'] == 0


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_decision_input_estimate_includes_each_questions_repeated_evidence(provider):
    short = decision_request(provider, 'm', 'tiny state', QUESTIONS)
    long = decision_request(provider, 'm', 'large state ' * 100, QUESTIONS)
    one = decision_request(provider, 'm', 'large state ' * 100, QUESTIONS[:1])
    assert estimate_decision_input(long) > estimate_decision_input(short)
    assert estimate_decision_input(long) > 2 * estimate_decision_input(one)


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_inflight_native_reservation_blocks_a_concurrent_chat_dispatch(decision_server, tmp_path, provider):
    from examples._offline import budget_chat
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    started, release, results = threading.Event(), threading.Event(), []

    def hold():
        started.set()
        assert release.wait(5)

    server['on_request'] = hold
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 800)
    native = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k',
                            on_attempt=ledger.observer(provider, estimate=lambda body: 0, reserve_output=500))
    worker = threading.Thread(target=lambda: results.append(native.decide('text', QUESTIONS)))
    worker.start()
    parent = Agent(model='chat', client=ScriptedClient(budget_chat(20, 'Done.'),
                   on_attempt=ledger.observer('parent', estimate=lambda body: 0)))
    try:
        assert started.wait(5) and ledger.snapshot()['held'] == 500
        with pytest.raises(TokenBudgetExceeded):
            parent.run('work', max_tokens=500)
    finally:
        release.set()
        worker.join(5)
    assert not worker.is_alive() and len(results) == 1
    parent.run('work', max_tokens=500)
    assert ledger.snapshot()['spent'] == 100 and ledger.snapshot()['held'] == 0


def test_native_process_crash_keeps_the_admitted_attempt_uncertain(decision_server, tmp_path):
    endpoint, server = decision_server
    started, release = threading.Event(), threading.Event()

    def hold():
        started.set()
        assert release.wait(10)

    server['on_request'] = hold
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 1000)
    program = '''
import sys
from agent.ext.evaluation.budget import TokenLedger
from agent.model.decisions import DecisionClient, Question
ledger = TokenLedger(sys.argv[1], 'job', 1000)
client = DecisionClient('openai', 'm', endpoint=sys.argv[2], api_key='fixture',
                        on_attempt=ledger.observer('child'))
client.decide('text', [Question('route', 'choice', 'Route?', choices={'a':'A','b':'B'})])
'''
    worker = subprocess.Popen([sys.executable, '-c', program, ledger.path, endpoint],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert started.wait(5)
        worker.kill()
        worker.communicate(timeout=5)
        row, = ledger.attempts()
        assert row['state'] == 'active' and ledger.snapshot()['held'] > 0
        ledger.recover(row['id'], row['revision'], actor='host', reason='process died while awaiting decision')
        with pytest.raises(ConfigError, match='unresolved'):
            ledger.reserve(1, label='retry')
    finally:
        release.set()
        if worker.poll() is None:
            worker.kill()
            worker.communicate(timeout=5)


@pytest.mark.parametrize('trailing', [b'', b'not-part-of-the-json' * 50], ids=['complete', 'truncated'])
def test_bounded_http_error_prefix_cannot_fabricate_complete_zero_usage(decision_server, tmp_path, trailing):
    endpoint, server = decision_server
    prefix = b'{"usage":{"input_tokens":0,"output_tokens":0}}'
    server.update(status=503, body=prefix + trailing)
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient('openai', 'm', endpoint=endpoint, api_key='k', max_response_bytes=len(prefix),
                            on_attempt=ledger.observer('decision'))
    with pytest.raises(APIStatusError) as failed:
        client.decide('text', QUESTIONS)
    assert failed.value.status == 503 and len(failed.value.body.encode()) <= len(prefix)
    row, = ledger.attempts()
    assert row['state'] == ('uncertain' if trailing else 'settled')
    assert ledger.snapshot()['uncertain'] == int(bool(trailing))
    assert bool(ledger.snapshot()['held']) is bool(trailing)


@pytest.mark.parametrize('provider', ['jev', 'pplx', 'openai'])
def test_cancellation_during_native_admission_prevents_http(decision_server, tmp_path, provider):
    endpoint, server = decision_server
    server['body'] = json.dumps(reply(provider)).encode()
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    cancel = threading.Event()
    admit = ledger.observer(provider)

    def observer(body):
        receipt = admit(body)
        cancel.set()  # a host admission callback may block long enough for cancellation
        return receipt

    client = DecisionClient(provider, 'm', endpoint=endpoint, api_key='k', on_attempt=observer)
    with pytest.raises(Cancelled):
        client.decide('text', QUESTIONS, cancel=cancel)
    assert server['requests'] == [] and ledger.snapshot()['spent'] == 0
    assert ledger.snapshot()['uncertain'] == 1


def test_a_redirect_body_cannot_bypass_the_native_response_limit(decision_server, tmp_path):
    endpoint, server = decision_server
    server.update(status=307, body=b'x' * 10000, headers={'Location': endpoint + '/unexpected'})
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient('openai', 'm', endpoint=endpoint, api_key='k', max_response_bytes=10,
                            on_attempt=ledger.observer('decision'))
    with pytest.raises(APIStatusError) as failed:
        client.decide('text', QUESTIONS)
    assert failed.value.status == 307 and failed.value.body == 'x' * 10
    assert len(server['requests']) == 1 and ledger.snapshot()['uncertain'] == 1


@pytest.mark.parametrize('status', [200, 503])
def test_incomplete_http_framing_cannot_claim_complete_native_usage(decision_server, tmp_path, status):
    from agent.errors import APIConnectionError
    endpoint, server = decision_server
    body = json.dumps(reply('openai')).encode() if status == 200 else b'{"usage":{"input_tokens":0,"output_tokens":0}}'
    server.update(status=status, body=body, content_length=len(body) + 100)
    ledger = TokenLedger(tmp_path / 'tokens.db', 'job', 2000)
    client = DecisionClient('openai', 'm', endpoint=endpoint, api_key='k', max_response_bytes=len(body) + 200,
                            on_attempt=ledger.observer('decision'))
    with pytest.raises(APIConnectionError if status == 200 else APIStatusError):
        client.decide('text', QUESTIONS)
    assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['held'] > 0
