"""Cold model-step recovery joins actual inputs, full history, response receipts and current tool policy."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from threading import Thread

import pytest

from agent import Agent, Client, Hook, JSONSession, ScriptedClient, Tool
from agent.context.compaction import SUMMARY_PROMPT
from agent.errors import APIConnectionError, Cancelled, ConfigError
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal, ModelRecoveryRequired
from agent.ext.recovery.requests import RequestJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.model.client import ModelOrigin
from examples._offline import response_record_chat


def journals(path, client, *, hooks=(), tools=(), safe=True, tool_safe=(), models_limit=5):
    agent = Agent(client=client, model='fixture', compact_at=None, hooks=hooks, tools=tools)
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
        'reader', 'Inspect the fixture', agent, replay_safe=safe,
        replay_safe_tools=frozenset(tool_safe))], parent='root')
    responses = ResponseJournal(path / 'responses.sqlite', scope='root')
    models = ModelJournal(path / 'models.sqlite', responses, scope='root', max_attempts=models_limit)
    return children, responses, models


def activate(models, children, child, **options):
    return models.activate_child(children, child, target='fixture', policy_version='v1', **options)


def stop_model_publication(models):
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state = 'known' BEGIN SELECT RAISE(ABORT, 'step publication failed'); END")


def allow_model_publication(models):
    with sqlite3.connect(models.path) as db: db.execute('DROP TRIGGER stop')


def test_known_response_inspection_checks_the_actual_physical_binding_without_dispatch(tmp_path):
    calls = []
    children, responses, models = journals(tmp_path, ScriptedClient(
        lambda **kwargs: calls.append('model') or response_record_chat()))
    child = children.admit('one', 'reader', 'Count the first samples')['id']
    assert activate(models, children, child)['status'] == 'completed'
    [step] = models.steps(children, child)
    assert models.known_response(step['id']) == responses.get(step['response_id'])
    other = children.admit('two', 'reader', 'Count the other samples')['id']
    assert activate(models, children, other)['status'] == 'completed'
    [other_step] = models.steps(children, other)
    with sqlite3.connect(models.path) as db:
        db.execute('UPDATE model_attempts SET response_id=? WHERE step=?', (other_step['response_id'], step['id']))
    with pytest.raises(ValueError, match='does not match'):
        models.known_response(step['id'])
    assert calls == ['model', 'model']


def test_known_response_is_automatically_associated_after_step_publication_failure(tmp_path):
    calls = []
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'root', 1000)
    def answer(**kwargs):
        calls.append('model')
        return response_record_chat()
    client = ScriptedClient(answer, on_attempt=ledger.observer('reader', estimate=lambda body: 1))
    children, responses, models = journals(tmp_path, client)
    child = children.admit('input-1', 'reader', 'Count the samples')['id']
    stop_model_publication(models)
    with pytest.raises(sqlite3.IntegrityError, match='step publication failed') as caught:
        activate(models, children, child)
    assert caught.value.run.messages == [{'role': 'user', 'content': 'Count the samples'}]
    [step] = models.steps(children, child)
    assert step['state'] == 'active' and len(step['attempts']) == 1
    assert responses.attempts()[0]['complete'] and ledger.snapshot()['spent'] == 7
    allow_model_publication(models)
    # Reopen all journals, reinstall the current host configuration, and recover the actual activation.
    children, responses, models = journals(tmp_path, client)
    member = children.get(child)
    recovered = models.recover_child(children, child, member['input']['revision'], actor='host', reason='call stopped')
    assert recovered['status'] == 'queued'
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == '42 samples'
    assert calls == ['model'] and ledger.snapshot()['spent'] == 7
    [step] = models.steps(children, child)
    assert step['state'] == 'known' and len(step['attempts']) == 1
    assert result['usage'] == [{'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}]


def test_cold_followup_reuses_a_known_summary_before_its_generation_at_a_new_history_point(tmp_path):
    calls = []
    def reply(messages, **options):
        summary = messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}
        calls.append('summary' if summary else 'generation')
        return json.dumps({'choices': [{'message': {'role': 'assistant',
            'content': 'A concise summary.' if summary else 'answer ' * 180}, 'finish_reason': 'stop'}],
            'usage': {'total_tokens': 700}})
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=0.5, context_window=1000)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root')
    child = children.admit('one', 'reader', 'old ' * 200)['id']
    assert activate(models, children, child)['status'] == 'completed'
    children.send(child, 'two', 'Next question')
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state='known' AND NEW.purpose='summary' "
                   "BEGIN SELECT RAISE(ABORT, 'summary save failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='summary save failed'):
        activate(models, children, child)
    allow_model_publication(models)
    models = ModelJournal(models.path, ResponseJournal(responses.path, scope='root'), scope='root')
    models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='stopped')
    result = activate(models, children, child)
    assert result['status'] == 'completed' and calls == ['generation', 'summary', 'generation']
    steps = models.steps(children, child)
    assert [step['purpose'] for step in steps] == calls and all(step['state'] == 'known' for step in steps)
    assert steps[0]['owner'] != steps[1]['owner'] == steps[2]['owner']
    assert steps[1]['point'] != steps[2]['point']


def test_complete_stream_is_associated_and_replayed_without_another_dispatch_or_reservation(tmp_path):
    calls = []
    class StreamingAgent(Agent):
        def resume(self, session, **options):
            for event in self.resume_stream(session, **options):
                if event['type'] == 'done':
                    return event['result']
    def stream(**options):
        calls.append('model')
        chunks = [{'choices': [{'index': 0, 'delta': {'content': '42 samples'}, 'finish_reason': 'stop'}]},
                  {'choices': [], 'usage': {'total_tokens': 7}}]
        return iter([line for chunk in chunks for line in ('data: ' + json.dumps(chunk), '')]
                    + ['data: [DONE]', ''])
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'root', 1000)
    client = ScriptedClient(response_record_chat, stream=stream, on_attempt=ledger.observer('root',
                            estimate=lambda body: 1))
    agent = StreamingAgent(client=client, model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root')
    child = children.admit('input', 'reader', 'Count')['id']
    stop_model_publication(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    [response] = responses.attempts()
    assert response['complete'] and response['state'] == 'closed' and ledger.snapshot()['spent'] == 7
    allow_model_publication(models)
    models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='stopped')
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == '42 samples'
    assert calls == ['model'] and ledger.snapshot()['spent'] == 7
    assert len(models.steps(children, child)[0]['attempts']) == 1


def test_origin_binding_failure_preserves_the_actual_run(tmp_path):
    class FailingOrigin(ScriptedClient):
        def with_origin(self, origin): raise RuntimeError('origin failed')
    session = JSONSession()
    with pytest.raises(RuntimeError, match='origin failed') as caught:
        Agent(client=FailingOrigin(response_record_chat), compact_at=None).run('hello', session=session)
    assert caught.value.run.messages == session.get_items() == [{'role': 'user', 'content': 'hello'}]


@pytest.mark.parametrize('streaming', [False, True])
def test_eager_transport_configuration_failure_is_a_provably_unstarted_step(tmp_path, streaming):
    class StreamingAgent(Agent):
        def resume(self, session, **options):
            for event in self.resume_stream(session, **options):
                if event['type'] == 'done':
                    return event['result']
    agent_type = StreamingAgent if streaming else Agent
    agent = agent_type(client=Client(base_url='file:///invalid', api_key='fixture'),
                       model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root')
    child = children.admit('input', 'reader', 'Read')['id']
    result = activate(models, children, child)
    assert result['status'] == 'failed' and 'ConfigError' in result['error']
    [step] = models.steps(children, child)
    assert (step['state'], step['retry_kind'], step['attempts']) == ('retry', 'not_started', [])
    assert responses.attempts() == []


def test_client_observer_clones_keep_custom_transport_and_original_observer():
    calls = []
    class Receipt:
        def record(self, usage, **kwargs): calls.append('original policy')
    class Custom(ScriptedClient):
        def chat(self, *args, **kwargs):
            calls.append('custom transport')
            return super().chat(*args, **kwargs)
    original = Custom(response_record_chat, on_attempt=lambda body: Receipt())
    old = original.on_attempt
    clone = original.with_observer(lambda prior: lambda body: calls.append('outer policy') or prior(body))
    assert clone is not original and original.on_attempt is old
    clone.chat([], 'fixture')
    assert calls == ['custom transport', 'outer policy', 'original policy']


@pytest.mark.parametrize('override', [False, True])
def test_scoped_activation_preserves_none_and_explicit_client_override_semantics(tmp_path, override):
    calls = []
    base = ScriptedClient(lambda **kw: calls.append('base') or response_record_chat())
    custom = ScriptedClient(lambda **kw: calls.append('custom') or response_record_chat())
    children, _, models = journals(tmp_path, base)
    child = children.admit('input', 'reader', 'Count')['id']
    result = activate(models, children, child, client=custom if override else None)
    assert result['status'] == 'completed' and calls == (['custom'] if override else ['base'])


def test_model_scope_ends_before_child_outcome_storage_and_keeps_the_actual_run(tmp_path, monkeypatch):
    children, _, models = journals(tmp_path, ScriptedClient(response_record_chat))
    child = children.admit('input', 'reader', 'Count')['id']
    original = children.activate
    probes = []
    def inspected(child, *, client_scope=None, **options):
        @contextmanager
        def scope(session, client):
            history = session.get_items()
            with client_scope(session, client) as proxy:
                cached = proxy.with_origin(ModelOrigin(session, 'generation', lambda: history))
                yield proxy
            with pytest.raises(Cancelled, match='ended'):
                cached.chat([{'role': 'user', 'content': 'Count'}], 'fixture')
            probes.append('scope ended before outcome')
        return original(child, client_scope=scope, **options)
    monkeypatch.setattr(children, 'activate', inspected)
    with sqlite3.connect(children.path) as db:
        db.execute("CREATE TRIGGER fail_outcome BEFORE UPDATE OF status ON child_inputs "
                   "WHEN NEW.status = 'completed' BEGIN SELECT RAISE(ABORT, 'outcome failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='outcome failed') as caught:
        activate(models, children, child)
    assert probes == ['scope ended before outcome']
    assert caught.value.run.content == '42 samples' and caught.value.run.turns == 1


def test_scope_cleanup_error_cannot_replace_a_completed_run_with_none(tmp_path):
    children, _, _ = journals(tmp_path, ScriptedClient(response_record_chat))
    child = children.admit('input', 'reader', 'Count')['id']
    @contextmanager
    def scope(session, client):
        yield client
        raise APIConnectionError('scope cleanup failed')
    result = children.activate(child, client_scope=scope)
    assert result['status'] == 'failed' and 'scope cleanup failed' in result['error']
    assert result['source'] == 'run' and result['turns'] == 1
    assert result['usage'] == [{'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}]
    assert [item['role'] for item in result['messages']] == ['user', 'assistant']


@pytest.mark.parametrize('change', ['prompt', 'policy', 'route', 'model', 'temperature'])
def test_changed_declaration_cannot_steal_a_known_response(tmp_path, change):
    calls = []
    client = ScriptedClient(lambda **kw: calls.append('model') or response_record_chat())
    children, _, models = journals(tmp_path, client)
    child = children.admit('input', 'reader', 'Count the samples')['id']
    stop_model_publication(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    allow_model_publication(models)
    models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='stopped')
    options = {}
    if change in ('prompt', 'model', 'temperature'):
        class Change(Hook):
            def before_request(self, request):
                if change == 'prompt': return replace(request, messages=[{'role': 'user', 'content': 'Different'}])
                if change == 'model': return replace(request, model='another-model')
                return replace(request, params={'temperature': 0.1})
        options['hooks'] = [Change()]
    target = 'different' if change == 'route' else 'fixture'
    policy = 'different' if change == 'policy' else 'v1'
    result = models.activate_child(children, child, target=target, policy_version=policy, **options)
    assert result['status'] == 'failed' and 'changed' in result['error']
    assert calls == ['model']


def test_identical_wire_prompts_for_distinct_inputs_still_get_distinct_steps(tmp_path):
    calls = []
    class HideHistory(Hook):
        def before_request(self, request):
            return replace(request, messages=[{'role': 'user', 'content': 'Same wire prompt'}])
    client = ScriptedClient(lambda **kw: calls.append(kw['messages']) or response_record_chat())
    children, _, models = journals(tmp_path, client, hooks=[HideHistory()])
    child = children.admit('first', 'reader', 'First input')['id']
    activate(models, children, child)
    children.send(child, 'second', 'Second input')
    activate(models, children, child)
    steps = models.steps(children, child)
    assert len(steps) == len(calls) == 2 and calls[0] == calls[1]
    assert steps[0]['owner'] != steps[1]['owner'] and steps[0]['point'] != steps[1]['point']


def test_current_tool_guard_is_checked_after_a_known_model_response_is_reused(tmp_path):
    effects, calls = [], []
    tool = Tool('save', 'Save a fixture', {}, lambda: effects.append('saved') or 'saved')
    def answer(messages, **kwargs):
        calls.append('model')
        if messages[-1]['role'] == 'tool':
            assert 'Denied' in messages[-1]['content']
            return response_record_chat()
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': 'save-1', 'type': 'function', 'function': {'name': 'save', 'arguments': '{}'}}]},
            'finish_reason': 'tool_calls'}]})
    client = ScriptedClient(answer)
    children, _, models = journals(tmp_path, client, tools=[tool])
    child = children.admit('input', 'reader', 'Save the fixture')['id']
    stop_model_publication(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    assert not effects
    allow_model_publication(models)
    class Deny(Hook):
        def before_tool(self, name, arguments, request): return 'Denied by current policy'
    children, _, models = journals(tmp_path, client, tools=[tool], hooks=[Deny()])
    models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='joined')
    result = activate(models, children, child)
    assert result['status'] == 'completed' and effects == [] and len(calls) == 2
    assert len(models.steps(children, child)) == 2


def test_parallel_children_share_the_base_client_without_replacing_each_others_observers(tmp_path):
    calls = []
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'root', 2000)
    client = ScriptedClient(lambda **kw: calls.append('model') or response_record_chat(),
                            on_attempt=ledger.observer('root', estimate=lambda body: 1))
    original = client.on_attempt
    children, _, models = journals(tmp_path, client)
    ids = [children.admit(str(n), 'reader', 'Count')['id'] for n in range(4)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda child: activate(models, children, child), ids))
    assert all(row['status'] == 'completed' for row in results)
    assert client.on_attempt is original and len(calls) == 4 and ledger.snapshot()['spent'] == 28
    assert sum(len(models.steps(children, child)) for child in ids) == 4


@pytest.mark.parametrize('field', ['logical', 'physical'])
def test_known_result_cannot_be_rebound_to_another_inputs_same_wire_request(tmp_path, field):
    calls = []
    client = ScriptedClient(lambda **kw: calls.append('model') or response_record_chat())
    children, responses, models = journals(tmp_path, client)
    first = children.admit('first', 'reader', 'Same prompt')['id']
    stop_model_publication(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, first)
    allow_model_publication(models)
    models.recover_child(children, first, children.get(first)['input']['revision'], actor='host', reason='stopped')
    second = children.admit('second', 'reader', 'Same prompt')['id']
    activate(models, children, second)
    [step] = models.steps(children, first)
    other = models.steps(children, second)[0]['response_id']
    with sqlite3.connect(models.path) as db:
        if field == 'logical': db.execute('UPDATE model_steps SET response_id = ? WHERE id = ?', (other, step['id']))
        else: db.execute('UPDATE model_attempts SET response_id = ? WHERE step = ?', (other, step['id']))
    result = activate(models, children, first)
    assert result['status'] == 'failed' and ('binding' in result['error'] or 'physical receipt' in result['error'])
    assert len(calls) == len(responses.attempts()) == 2


def test_admission_binding_failure_repairs_the_same_response_receipt_without_a_duplicate_request(tmp_path):
    calls = []
    children, responses, models = journals(tmp_path, ScriptedClient(
        lambda **kw: calls.append('model') or response_record_chat()))
    child = children.admit('input', 'reader', 'Count')['id']
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER fail_binding BEFORE UPDATE OF state ON model_attempts "
                   "WHEN NEW.state = 'linked' BEGIN SELECT RAISE(ABORT, 'binding failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='binding failed'): activate(models, children, child)
    assert calls == [] and len(responses.attempts()) == 1
    with sqlite3.connect(models.path) as db: db.execute('DROP TRIGGER fail_binding')
    models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='call stopped')
    [step] = models.steps(children, child)
    assert step['attempts'][0]['response_id'] == responses.attempts()[0]['id']
    result = activate(models, children, child)
    assert result['status'] == 'completed' and calls == ['model']
    assert len(models.steps(children, child)[0]['attempts']) == len(responses.attempts()) == 2


@contextmanager
def server(*statuses):
    received = []
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_POST(self):
            received.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            status = statuses[len(received) - 1] if len(received) <= len(statuses) else 200
            body = response_record_chat() if status == 200 else (
                '{"error":{"message":"busy"},"usage":{"total_tokens":2}}')
            data = body.encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers(); self.wfile.write(data)
    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True); thread.start()
    try: yield f'http://127.0.0.1:{http.server_port}', received
    finally:
        http.shutdown(); http.server_close(); thread.join(5)
        assert not thread.is_alive()


CRASH = r'''
import os,sys
from pathlib import Path
from agent import Agent,Client
from agent.ext.scheduling.children import ChildJournal,ChildDefinition
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.responses import ResponseJournal,ResponseReceipt,ResponseObserver
path=Path(sys.argv[1]);point=sys.argv[3]
ledger=TokenLedger(path/'tokens.sqlite','root',1000) if 'budget' in sys.argv else None
client=Client(base_url=sys.argv[2],api_key='test',max_retries=0,
              on_attempt=ledger.observer('root',estimate=lambda body:1) if ledger is not None else None)
children=ChildJournal(path/'children.sqlite',[ChildDefinition('reader','Inspect the fixture',
    Agent(client=client,model='fixture',compact_at=None),replay_safe=True)],parent='root')
responses=ResponseJournal(path/'responses.sqlite',scope='root')
models=ModelJournal(path/'models.sqlite',responses,scope='root',max_attempts=5)
original=ResponseReceipt.response
def response(self,raw,**options):
    if point=='before_capture':os._exit(23)
    original(self,raw,**options)
    if point=='after_capture':os._exit(23)
ResponseReceipt.response=response
admit=ResponseObserver.__call__
def called(self,body):
    receipt=admit(self,body)
    if point=='response_admission':os._exit(23)
    return receipt
ResponseObserver.__call__=called
child=children.admit('input','reader','Count the samples')['id']
models.activate_child(children,child,target='fixture',policy_version='v1',replay_safe_models='safe' in sys.argv)
'''


@pytest.mark.parametrize('point,count,ready', [('response_admission', 0, True), ('before_capture', 1, False),
                                             ('after_capture', 1, True)])
def test_real_process_loss_recovers_only_known_or_provably_unstarted_model_work(tmp_path, point, count, ready):
    with server() as (url, received):
        process = subprocess.run([sys.executable, '-c', CRASH, str(tmp_path), url, point],
                                 capture_output=True, timeout=15)
        assert process.returncode == 23, process.stderr.decode()
        client = Client(base_url=url, api_key='test', max_retries=0)
        children, responses, models = journals(tmp_path, client)
        [member] = children.children(); child = member['id']
        assert len(received) == count
        recovered = models.recover_child(children, child, children.get(child)['input']['revision'],
                                         actor='host', reason='process joined')
        assert recovered['status'] == ('queued' if ready else 'uncertain')
        if ready:
            result = activate(models, children, child)
            assert result['status'] == 'completed' and result['answer'] == '42 samples'
            assert len(received) == 1
        else:
            assert activate(models, children, child)['status'] == 'blocked'
            assert len(received) == 1 and models.steps(children, child)[0]['state'] == 'held'
        assert responses.attempts()


def test_safe_model_repetition_is_bounded_and_current_consent_can_revoke_it(tmp_path):
    with server() as (url, received):
        process = subprocess.run([sys.executable, '-c', CRASH, str(tmp_path), url, 'before_capture', 'safe'],
                                 capture_output=True, timeout=15)
        assert process.returncode == 23, process.stderr.decode()
        children, _, models = journals(tmp_path, Client(base_url=url, api_key='test', max_retries=0))
        [member] = children.children(); child = member['id']
        models.recover_child(children, child, children.get(child)['input']['revision'], actor='host',
                             reason='process joined', replay_safe_models=True)
        denied = activate(models, children, child, replay_safe_models=False)
        assert denied['status'] == 'failed' and len(received) == 1
        children.retry(child, children.get(child)['input']['revision'], actor='host', reason='consent restored')
        result = activate(models, children, child, replay_safe_models=True)
        assert result['status'] == 'completed' and len(received) == 2
        assert len(models.steps(children, child)[0]['attempts']) == 2


def test_model_retry_does_not_resolve_unknown_usage_or_bypass_current_admission(tmp_path):
    with server() as (url, received):
        process = subprocess.run([sys.executable, '-c', CRASH, str(tmp_path), url, 'before_capture', 'budget'],
                                 capture_output=True, timeout=15)
        assert process.returncode == 23, process.stderr.decode()
        ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'root', 1000)
        [lost] = ledger.attempts()
        held = ledger.recover(lost['id'], lost['revision'], actor='host', reason='process joined')
        client = Client(base_url=url, api_key='test', max_retries=0,
                        on_attempt=ledger.observer('root', estimate=lambda body: 1))
        children, _, models = journals(tmp_path, client)
        [member] = children.children(); child = member['id']
        models.recover_child(children, child, children.get(child)['input']['revision'], actor='host', reason='joined')
        [step] = models.steps(children, child)
        models.retry(step['id'], step['revision'], actor='host', reason='explicitly repeat the model call')
        children.retry(child, children.get(child)['input']['revision'], actor='host', reason='model retry granted')
        blocked = activate(models, children, child)
        assert blocked['status'] == 'failed' and len(received) == 1
        assert ledger.snapshot()['uncertain'] == 1 and ledger.snapshot()['spent'] == 0
        ledger.resolve(held['id'], held['revision'], 7, actor='fixture operator', reason='owned server response log')
        children.retry(child, children.get(child)['input']['revision'], actor='host', reason='usage reconciled')
        result = activate(models, children, child)
        assert result['status'] == 'completed' and len(received) == 2 and ledger.snapshot()['spent'] == 14


def test_http_retries_keep_physical_identity_and_existing_request_budget_observers(tmp_path, monkeypatch):
    monkeypatch.setattr('agent.model.client._sleep', lambda seconds: None)
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'root', 1000)
    requests = RequestJournal(tmp_path / 'requests.sqlite')
    observed = requests.observer('reader', protocol='chat-completions', target='fixture', policy_version='v1',
                                 admit=ledger.observer('root', estimate=lambda body: 1))
    with server(503, 200) as (url, received):
        children, responses, models = journals(tmp_path, Client(base_url=url, api_key='test', max_retries=1,
                                                               on_attempt=observed))
        child = children.admit('input', 'reader', 'Count')['id']
        result = activate(models, children, child)
    [step] = models.steps(children, child)
    assert result['status'] == 'completed' and len(received) == len(step['attempts']) == 2
    records = responses.attempts()
    assert records[0]['series'] == records[1]['series'] and [r['attempt'] for r in records] == [1, 2]
    assert [r['payload_kind'] for r in records] == ['http_error', 'response']
    assert [r['delegate_id'] for r in records] == [r['id'] for r in requests.attempts()]
    assert ledger.snapshot()['spent'] == 9


def test_physical_attempt_limit_cannot_be_reset_by_http_retry_or_reopen(tmp_path, monkeypatch):
    monkeypatch.setattr('agent.model.client._sleep', lambda seconds: None)
    with server(503, 200) as (url, received):
        client = Client(base_url=url, api_key='test', max_retries=3)
        children, _, models = journals(tmp_path, client, models_limit=1)
        child = children.admit('input', 'reader', 'Count')['id']
        result = activate(models, children, child)
        assert result['status'] == 'failed' and len(received) == 1
    _, _, models = journals(tmp_path, client, models_limit=100)
    [step] = models.steps(children, child)
    with pytest.raises(ValueError, match='attempt limit'):
        models.retry(step['id'], step['revision'], actor='host', reason='cannot raise the original cap')
