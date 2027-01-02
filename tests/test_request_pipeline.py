"""Request decisions, policy intersections and state survive whole batches and cold restarts."""

from dataclasses import asdict, replace
import json

import pytest

from agent import Agent, Extension, Hook, JSONSession, ScriptedClient, Tool
from agent.context.configuration import latest
from agent.errors import ConfigError, ContextLimitExceeded
from agent.ext.safety.capabilities import Capabilities
from agent.ext.long_running.durable import DurableSession
from agent.ext.evaluation.evals import Trial
from agent.ext.evaluation.observability import Budget, Trace
from agent.ext.scale.skills import Catalog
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


def test_a_call_an_extension_refuses_never_reaches_its_tool():
    ran = []
    write = Tool('write', 'Write', {}, lambda path: ran.append(path))
    policy = Capabilities({'ada': {'write': lambda arguments, context: arguments['path'] == 'drafts/safe'}})
    replies = iter([response(calls=[call('write', path='/etc/passwd'), call('write', id='two', path='drafts/safe')]),
                    response()])
    result = Agent(model='m', tools=[write], extensions=[policy], compact_at=None,
                   client=ScriptedClient(lambda **kw: next(replies))).run('write', context={'user': 'ada'})
    assert ran == ['drafts/safe']
    assert json.loads(result.messages[2]['content']) == {
        'error': {'type': 'Refused', 'message': 'operation exceeds the current capability'}}


def test_a_reason_from_an_extensions_check_stops_the_request_before_it_is_sent():
    class Closed(Extension):
        name = 'closed'
        def check(self, request, view): return 'closed for the day'
    sent = []
    with pytest.raises(ConfigError, match='closed for the day'):
        Agent(model='m', extensions=[Closed()], compact_at=None,
              client=ScriptedClient(lambda **kw: sent.append(kw) or response())).run('hello')
    assert sent == []


def test_a_programs_own_check_still_refuses_its_calls_in_a_run_with_hooks():
    from agent.ext.scale.program import ProgramTools
    ran = []
    program = ProgramTools([Tool('effect', 'Effect', {}, lambda: ran.append(True))],
                           check=lambda name, arguments: f'{name} is not for programs')
    replies = iter([response(calls=[call('run_program', code='result = effect()')]), response()])
    result = Agent(model='m', tools=program.tools(), hooks=[Hook()], compact_at=None,  # a hook that allows every call
                   client=ScriptedClient(lambda **kw: next(replies))).run('run it')
    assert ran == [] and 'effect is not for programs' in result.messages[2]['content']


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
    # The list never changes; the search's result is what makes read_calendar callable through call_tool.
    assert sent == [['find_tools', 'call_tool', 'read_skill']] * 2
    assert result.extension_state['skills'] == {'active': ['read_calendar'], 'found': {'read_calendar': {
        'name': 'read_calendar', 'description': 'Read calendar', 'parameters': {}}}}
    log = session.get_log()
    state_index = next(i for i, item in enumerate(log) if item['role'] == 'state' and item['value'].get('active'))
    assert log[state_index-1]['role'] == 'tool'
    session.add_items([{'role': 'compaction', 'summary': 'Plan a meeting', 'keep': 0},
                       {'role': 'user', 'content': 'continue'}])
    session.save(path)
    restored = JSONSession.load(path)
    models = []
    def resumed(model, tools, **kw):
        models.append((model, [t['function']['name'] for t in tools]))
        found = {'id': 'two', 'type': 'function', 'function': {'name': 'call_tool', 'arguments': json.dumps(
            {'name': 'read_calendar', 'arguments': {}})}}
        return response(calls=[found]) if len(models) == 1 else response()
    after = Agent(model='unused', extensions=[catalog], client=ScriptedClient(resumed),
                  compact_at=None).resume(restored)
    # The receipt was compacted away, yet the owned state still lets call_tool run the tool found before.
    assert models[0] == ('m', ['find_tools', 'call_tool', 'read_skill'])
    assert [m['content'] for m in after.messages if m['role'] == 'tool'][-1] == 'Monday'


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


def test_first_compaction_reserves_extension_prompt_before_request_growth_is_checked():
    from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens
    class LargePrompt(Extension):
        name = 'instructions'
        def prompt(self, view): return 'P' * 2400
    session = JSONSession()
    session.add_items([item for i in range(5) for item in (
        {'role': 'user', 'content': f'old{i}' + 'H' * 400}, {'role': 'assistant', 'content': 'A' * 400})])
    calls = []
    def chat(messages, **params):
        if messages[0]['content'] == SUMMARY_PROMPT:
            calls.append('summary')
            return response('S' * min(600, params['max_tokens'] * 3))
        calls.append('generation')
        if estimate_tokens(messages) > 1000:
            raise ContextLimitExceeded('provider window exceeded', window=1000)
        return response()
    result = Agent(model='m', extensions=[LargePrompt()], context_window=1000, compact_at=.8,
                   client=ScriptedClient(chat)).run('next', session=session, compact_after_run=False)
    assert result.content == 'done' and calls == ['summary', 'generation']


def test_durable_summary_freezes_its_own_window_separately_from_generation(tmp_path):
    from agent import SQLiteSession
    from agent.ext.recovery.background import DurableSummaries
    from agent.ext.recovery.compaction_jobs import CompactionJobs
    from agent.model.client import ModelLimits
    summaries = []
    def client_for(spec, stage):
        def chat(model, **params):
            summaries.append(model)
            return response('Old work summarized.')
        return ScriptedClient(chat)
    directory = tmp_path / 'jobs'
    with SQLiteSession(tmp_path / 'source.sqlite') as session:
        session.add_items([{'role': 'user', 'content': 'old ' * 3000}, {'role': 'assistant', 'content': 'done'}])
        with CompactionJobs(directory, client_for, scope='test', target='fixture', policy_version='v1') as jobs:
            client = ScriptedClient(lambda **kw: response(), limits={
                'main': ModelLimits(window=5000), 'cheap': ModelLimits(window=1000, output=80)})
            agent = Agent(model='main', summary_model='cheap', compact_at=.5, wait_at=.6,
                          compact_while_running=True, summary_driver=DurableSummaries(jobs), client=client)
            result = agent.run('next', session=session, compact_after_run=False)
            assert result.compacted and summaries == ['cheap']
            spec = jobs.jobs()[0]['state']['spec']
            assert spec['window'] == 5000 and spec['options']['summary_window'] == 1000
        with CompactionJobs(directory, client_for, scope='test', target='fixture', policy_version='v1') as reopened:
            assert reopened.jobs()[0]['state']['spec']['options']['summary_window'] == 1000


def test_cold_resume_prepares_the_restored_base_prompt_before_model_dispatch():
    session = JSONSession()
    Agent(model='m', system_prompt='Saved original prompt', client=ScriptedClient(
        lambda **kw: response()), compact_at=None).run('first', session=session)
    session.add_items([{'role': 'user', 'content': 'continue'}])
    sent = []
    result = Agent(model='unused', system_prompt='New host prompt', client=ScriptedClient(
        lambda messages, **kw: sent.append(messages[0]['content']) or response())).resume(session)
    assert result.messages[0]['content'] == 'Saved original prompt'
    assert sent == ['Saved original prompt']


@pytest.mark.parametrize('contribution', ['prompt', 'tools'])
def test_new_assembly_does_not_attribute_previous_usage_to_its_larger_input(contribution):
    from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens
    class Growing(Extension):
        name = 'growing'
        def prompt(self, view):
            return 'P' * 1500 if contribution == 'prompt' and view.usage else None
        def tools(self, view):
            return [Tool('extra', 'D' * 1500, {}, lambda: None)] if contribution == 'tools' and view.usage else []
    calls = []
    def chat(messages, **params):
        size = estimate_tokens(messages) + estimate_tokens(params.get('tools', []))
        if messages[0]['content'] == SUMMARY_PROMPT:
            calls.append('summary')
            return response('short')
        calls.append('generation')
        if size > 1000:
            raise ContextLimitExceeded('provider window exceeded', window=1000)
        raw = json.loads(response(calls=[call('read')]) if len(calls) == 1 else response())
        raw['usage'] = {'prompt_tokens': 100, 'completion_tokens': 10, 'total_tokens': 110}
        return json.dumps(raw)
    result = Agent(model='m', tools=[Tool('read', 'Read', {}, lambda: 'X' * 1500)], extensions=[Growing()],
                   context_window=1000, client=ScriptedClient(chat)).run(
                       'read', session=JSONSession(), compact_after_run=False)
    assert result.content == 'done' and calls == ['generation', 'summary', 'generation']


def test_cold_prior_usage_keeps_its_prepared_prompt_identity(tmp_path):
    class Records:
        saved = None
        def identity(self): return {'id': 'fixture'}
        def save(self, history, state): self.saved = json.loads(json.dumps(state))
        def load(self, history):
            if self.saved is None: return None
            return {'state': self.saved, 'pending_generation': None, 'pending_tool': False, 'sequence': 1}
    records, calls = Records(), []
    class Client(ScriptedClient):
        def control_checkpoint(self, session, config): return records
    def chat(messages, **params):
        from agent.context.compaction import SUMMARY_PROMPT
        summary = messages[0]['content'] == SUMMARY_PROMPT
        calls.append('summary' if summary else 'generation')
        raw = json.loads(response('short' if summary else 'done'))
        raw['usage'] = {'prompt_tokens': 500, 'completion_tokens': 1, 'total_tokens': 501}
        return json.dumps(raw)
    session = JSONSession()
    Agent(model='m', system_prompt='Old prompt', context_window=1000, client=Client(chat)).run(
        'old' * 300, session=session, compact_after_run=False)
    path = tmp_path / 'session.json'
    session.save(path)
    saved = json.loads(path.read_text())
    saved.pop('context_report', None)  # a backend whose sizing hint does not persist; control must restore it
    path.write_text(json.dumps(saved))
    Agent(model='m', system_prompt='P' * 1500, context_window=1000, client=Client(chat)).run(
        'next' * 100, session=JSONSession.load(path), compact_after_run=False)
    assert calls == ['generation', 'summary', 'generation']


def test_cold_prepared_request_rechecks_current_sections_when_they_are_removed():
    class Facts(Extension):
        name = 'facts'
        def prompt(self, view):
            return 'Private facts for Ada' if view.context['user'] == 'Ada' else None
    class Records:
        saved = None
        def identity(self): return {'id': 'fixture'}
        def save(self, history, state): self.saved = json.loads(json.dumps(state))
        def load(self, history):
            if self.saved is None: return None
            state = json.loads(json.dumps(self.saved))
            return {'state': state, 'pending_generation': {
                'view': state['sent'], 'request': state['ready_request']}, 'pending_tool': False, 'sequence': 1}
    records, session = Records(), JSONSession()
    class Client(ScriptedClient):
        def control_checkpoint(self, session, config): return records
    def fail(**params): raise OSError('before dispatch')
    with pytest.raises(OSError, match='before dispatch'):
        Agent(model='m', extensions=[Facts()], compact_at=None, context_window=1000,
              client=Client(fail)).run('hello', session=session, context={'user': 'Ada'})
    with pytest.raises(ConfigError, match='request changed'):
        Agent(model='m', extensions=[Facts()], compact_at=None, context_window=1000, client=Client(
            lambda **params: pytest.fail('stale private section dispatched'))).resume(
                session, context={'user': 'Bob'})
