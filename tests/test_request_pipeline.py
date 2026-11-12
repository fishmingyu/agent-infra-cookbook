"""Request decisions, policy intersections and state survive whole batches and cold restarts."""

from dataclasses import asdict, replace
import json

import pytest

from agent import Agent, Extension, Hook, JSONSession, ScriptedClient, Tool
from agent.context.configuration import latest
from agent.errors import ConfigError, ContextLimitExceeded
from agent.ext.capabilities import Capabilities
from agent.ext.durable import DurableSession
from agent.ext.evals import Trial
from agent.ext.observability import Budget, Trace
from agent.ext.skills import Catalog
from agent.tools.registry import ToolRegistry, run_context


def response(text='done', calls=()):
    message = {'role': 'assistant', 'content': None if calls else text}
    if calls:
        message['tool_calls'] = list(calls)
    return json.dumps({'choices': [{'message': message, 'finish_reason': 'tool_calls' if calls else 'stop'}],
                       'usage': {'total_tokens': 3}})


def call(name, id='one', **arguments):
    return {'id': id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}


class Active(Extension):
    name = 'active'
    def tools(self, view):
        def activate():
            run_context().request('active.activate', ['read'])
            return 'activated'
        return [Tool('activate', 'Activate read', {}, activate)]
    def request(self, action, value, state):
        assert action == 'active.activate'
        return {'names': value}


def test_route_runs_once_before_roles_and_sees_usage_and_readonly_context():
    events, contexts = [], []
    class Roles(Extension):
        name = 'roles'
        def prompt(self, view):
            events.append(('prompt', view.model, view.limits.window))
            return 'Extra instructions'
        def transform(self, messages, view):
            events.append(('transform', view.model))
            return messages
        def check(self, request, view):
            with pytest.raises(TypeError): request.messages[0]['content'] = 'changed'
            events.append(('check', view.model))
        def observe(self, event): events.append(('observe', event['type']))
    def route(view):
        events.append(('route', view.default_model, len(view.usage)))
        contexts.append(view.context)
        with pytest.raises(TypeError): view.context['team'] = 'other'
        return 'chosen'
    def chat(messages, model, **kwargs):
        events.append(('send', model))
        return response(calls=[call('read')]) if len([e for e in events if e[0] == 'send']) == 1 else response()
    agent = Agent(model='default', route=route, extensions=[Roles()], tools=[Tool('read', 'Read', {}, lambda: 'ok')],
                  compact_at=None, client=ScriptedClient(chat, windows=lambda model: 777))
    result = agent.run('hello', context={'team': 'one'})
    assert result.content == 'done'
    assert [e for e in events if e[0] == 'route'] == [('route', 'default', 0), ('route', 'default', 1)]
    assert events[:3] == [('route', 'default', 0), ('prompt', 'chosen', 777), ('transform', 'chosen')]
    assert events.index(('check', 'chosen')) < events.index(('send', 'chosen'))
    assert contexts[0] == {'team': 'one'}


def test_policy_intersections_survive_a_later_legacy_hook_restoring_tools():
    read = Tool('read', 'Read', {}, lambda: 'ok')
    forbidden = Tool('delete', 'Delete', {}, lambda: pytest.fail('denied tool ran'))
    registry = ToolRegistry([read, forbidden])
    class Restore(Hook):
        def before_request(self, request): return replace(request, tools=registry)
    sent = []
    client = ScriptedClient(lambda tools, **kw: sent.append(tools) or response())
    policy = Capabilities({'alice': {'read': lambda arguments, context: True}})
    Agent(model='m', tools=registry, hooks=[Restore()], extensions=[policy], client=client).run(
        'read', context={'user': 'alice'})
    assert [tool['function']['name'] for tool in sent[0]] == ['read']


def test_catalog_activation_is_persisted_after_the_batch_and_outlives_compaction(tmp_path):
    catalog = Catalog([Tool('read_calendar', 'Read calendar', {}, lambda: 'Monday')])
    path = tmp_path / 'session.json'
    session = JSONSession()
    sent = []
    def chat(tools, **kwargs):
        sent.append([tool['function']['name'] for tool in tools])
        return response(calls=[call('find_tools', query='calendar')]) if len(sent) == 1 else response()
    agent = Agent(model='m', extensions=[catalog], client=ScriptedClient(chat), compact_at=None)
    result = agent.run('plan', session=session)
    assert 'read_calendar' not in sent[0] and 'read_calendar' in sent[1]
    assert result.extension_state['skills'] == {'active': ['read_calendar']}
    log = session.get_log()
    state_index = next(i for i, item in enumerate(log) if item['role'] == 'state' and item['value'].get('active'))
    assert log[state_index-1]['role'] == 'tool'
    session.add_items([{'role': 'compaction', 'summary': 'Plan a meeting', 'keep': 0},
                       {'role': 'user', 'content': 'continue'}])
    session.save(path)
    restored = JSONSession.load(path)
    models = []
    Agent(model='unused', extensions=[catalog], client=ScriptedClient(
        lambda model, tools, **kw: models.append((model, [t['function']['name'] for t in tools])) or response()),
        compact_at=None).resume(restored)
    assert models == [('m', ['read_calendar', 'find_tools', 'read_skill'])]


def test_owned_changes_do_not_grant_ownership_to_a_nested_registry_tool():
    nested = ToolRegistry([Tool('unowned', 'Unowned', {}, lambda: run_context().request('active.activate', ['bad']))])
    class Owner(Active):
        def tools(self, view):
            def outer(): return nested.execute(call('unowned'), context=run_context())
            return [Tool('outer', 'Outer', {}, outer)]
    replies = iter([response(calls=[call('outer')]), response()])
    result = Agent(model='m', extensions=[Owner()], client=ScriptedClient(lambda **kw: next(replies))).run('try')
    assert result.extension_state == {'active': {}}
    assert 'request' in result.messages[-2]['content']


def test_checkpointed_activation_is_reused_after_failed_batch_publication(tmp_path):
    path = tmp_path / 'durable.sqlite'
    class StopPublish(DurableSession):
        def add_items(self, items):
            if items and items[0].get('tool_calls'):
                raise OSError('publication stopped')
            super().add_items(items)
    with StopPublish(path) as session:
        session.submit('one', 'activate')
        agent = Agent(model='m', extensions=[Active()], compact_at=None,
                      client=ScriptedClient(lambda **kw: response(calls=[call('activate')])))
        with pytest.raises(OSError, match='publication stopped'): session.resume(agent)
        assert session.tasks[0]['result']['extension_state'] == {'active': {'names': ['read']}}
    with DurableSession(path) as session:
        result = session.resume(Agent(model='different', extensions=[Active()], compact_at=None,
                                      client=ScriptedClient(lambda **kw: response())))
        assert result.extension_state == {'active': {'names': ['read']}}
        assert latest(session.get_log(), 'state')['value'] == {'names': ['read']}
        assert all('extension_state' not in item for item in result.messages)


def test_budget_and_trace_accept_frozen_views_without_a_session():
    result = Agent(model='m', extensions=[Budget(10000), Trace()], compact_at=None,
                   client=ScriptedClient(lambda **kw: response())).run('hello')
    assert result.content == 'done'
    assert len([row for row in result.audit if row.get('kind') == 'request_preparation']) == 1


def test_checked_model_switch_is_recorded_before_a_resume():
    session = JSONSession()
    agent = Agent(model='old', compact_at=None, client=ScriptedClient(lambda **kw: response()))
    agent.run('hello', session=session)
    session.add_items([{'role': 'user', 'content': 'continue'}])
    agent.set_model('new', session=session)
    models = []
    agent.resume(session, client=ScriptedClient(lambda model, **kw: models.append(model) or response()))
    assert models == ['new'] and latest(session.get_log(), 'model')['model'] == 'new'


def test_impossible_model_switch_retains_the_previous_default():
    session = JSONSession()
    session.add_items([{'role': 'user', 'content': 'x' * 10000}])
    agent = Agent(model='large', client=ScriptedClient(lambda **kw: pytest.fail('no dispatch'),
                  windows=lambda model: 100 if model == 'small' else 10000))
    with pytest.raises(ContextLimitExceeded): agent.set_model('small', session=session)
    assert agent.model == 'large'


def test_extension_manifest_changes_after_a_summary_but_require_confirmation_for_security_removal():
    session = JSONSession()
    client = ScriptedClient(lambda **kw: response())
    Agent(model='m', extensions=[Active()], client=client, compact_at=None).run('hello', session=session)
    session.add_items([{'role': 'compaction', 'summary': 'done', 'keep': 0}])
    Agent(model='m', extensions=[Trace()], client=client, compact_at=None).run('next', session=session)
    secure = Active()
    secure.security = True
    Agent(model='m', extensions=[secure], client=client, compact_at=None).run('next', session=session)
    with pytest.raises(ConfigError, match='confirmation'):
        Agent(model='m', client=client, compact_at=None).run('next', session=session)
    Agent(model='m', client=client, compact_at=None, confirm_extension_removal=lambda name, state: True).run(
        'allowed', session=session)


def test_old_saved_trial_summary_usage_remains_readable():
    old = {'task': 'one', 'version': 1, 'trial': 1, 'outcome': 'passed', 'compactions': [{'total_tokens': 9}]}
    trial = Trial.from_record(old)
    assert trial.compaction_usage == [{'total_tokens': 9}] and 'compactions' not in asdict(trial)


def test_owned_wrapper_preserves_reserved_argument_names_and_context_results():
    class Echo(Extension):
        name = 'echo'
        def tools(self, view):
            return [Tool('echo', 'Echo context', {},
                         lambda _function: {'argument': _function, 'context': run_context()})]
    replies = iter([response(calls=[call('echo', _function='hello')]), response()])
    result = Agent(model='m', extensions=[Echo()], context_window=10000,
                   client=ScriptedClient(lambda **kw: next(replies))).run('echo', context={'user': 'Ada'})
    assert json.loads(result.messages[-2]['content']) == {'argument': 'hello', 'context': {'user': 'Ada'}}


def test_compaction_is_observed_after_commit_and_updates_the_run_before_observers_fail():
    from agent.context.compaction import SUMMARY_PROMPT
    class Audit(Extension):
        name = 'audit'
        def observe(self, event):
            if event['type'] == 'compaction': raise RuntimeError('audit unavailable')
    session = JSONSession()
    session.add_items([{'role': 'user', 'content': 'old ' * 2000}, {'role': 'assistant', 'content': 'done'}])
    def chat(messages, **kwargs):
        assert messages[0]['content'] == SUMMARY_PROMPT
        return response('Summary')
    with pytest.raises(RuntimeError, match='audit unavailable') as caught:
        Agent(model='m', extensions=[Audit()], context_window=2000, compact_at=.5,
              client=ScriptedClient(chat)).run('next', session=session)
    assert caught.value.run.compacted
    marker = next(item for item in session.get_items() if item['role'] == 'compaction')
    assert marker['summary_model'] == 'm' and marker['context']['prompt'].startswith('sha256:')


def test_final_checks_can_cancel_without_a_dispatch_trace():
    import threading
    from agent.errors import Cancelled
    cancel = threading.Event()
    class Stop(Extension):
        name = 'stop'
        def check(self, request, view): cancel.set()
    with pytest.raises(Cancelled) as caught:
        Agent(model='m', extensions=[Stop(), Trace()], client=ScriptedClient(
            lambda **kw: pytest.fail('cancelled request dispatched'))).run('hello', cancel=cancel)
    assert not caught.value.run.audit


def test_legacy_manifest_defaults_security_to_false_and_version_migration_is_explicit():
    session = JSONSession()
    session.add_items([{'role': 'extensions', 'enabled': [{'name': 'active', 'version': 1}]},
                       {'role': 'user', 'content': 'continue'}])
    client = ScriptedClient(lambda **kw: response())
    Agent(model='m', extensions=[Active()], client=client, compact_at=None).resume(session)
    class New(Active):
        version = 2
    with pytest.raises(ConfigError, match='migration'):
        Agent(model='m', extensions=[New()], client=client, compact_at=None).run('next', session=session)
    class Migrated(New):
        def migrate(self, version, state): return {**state, 'migrated_from': version}
    result = Agent(model='m', extensions=[Migrated()], client=client, compact_at=None).run('next', session=session)
    assert result.extension_state['active']['migrated_from'] == 1


def test_transcript_summary_uses_its_own_model_and_limits():
    from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens
    from agent.model.client import ModelLimits
    session = JSONSession()
    session.add_items([{'role': 'user', 'content': 'old ' * 3000}, {'role': 'assistant', 'content': 'done'}])
    summaries = []
    def chat(messages, model, **params):
        if messages[0]['content'] == SUMMARY_PROMPT:
            summaries.append(model)
            assert estimate_tokens(messages) + params['max_tokens'] <= 1000
            assert params['max_tokens'] <= 80
            return response('Old work summarized.')
        return response()
    limits = {'main': ModelLimits(window=5000), 'cheap': ModelLimits(window=1000, output=80)}
    client = ScriptedClient(chat, limits=limits)
    result = Agent(model='main', summary_model='cheap', client=client, compact_at=.5).run('next', session=session)
    assert result.compacted and summaries == ['cheap']
    assert next(item for item in session.get_items() if item['role'] == 'compaction')['summary_model'] == 'cheap'


def test_a_deferred_impossible_switch_rolls_back_with_a_run_record():
    session = JSONSession()
    session.add_items([{'role': 'user', 'content': 'x' * 10000}])
    agent = Agent(model='large', client=ScriptedClient(lambda **kw: pytest.fail('no dispatch'),
                  windows=lambda model: 100 if model == 'small' else 10000))
    agent.set_model('small')
    with pytest.raises(ContextLimitExceeded) as caught: agent.resume(session)
    assert agent.model == 'large' and caught.value.run.messages


def test_an_owned_request_callback_expires_when_its_tool_returns():
    callbacks = []
    class Capture(Active):
        def tools(self, view):
            def capture():
                callbacks.append(run_context().request)
                return 'captured'
            return [Tool('capture', 'Capture', {}, capture)]
    replies = iter([response(calls=[call('capture')]), response()])
    result = Agent(model='m', extensions=[Capture()], client=ScriptedClient(lambda **kw: next(replies))).run('try')
    with pytest.raises(ValueError, match='running owned tool'):
        callbacks[0]('active.activate', ['late'])
    assert result.extension_state['active'] == {}
