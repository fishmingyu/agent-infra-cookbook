import json
import pytest
from agent import Agent, ScriptedClient, Tool
from agent.errors import ConfigError, TokenBudgetExceeded
from agent.ext.evaluation.evals import EvalTask, run_eval
from agent.ext.evaluation.observability import Budget, Trace
from examples._offline import sequence_chat


def test_outcome_and_trajectory_graders_can_reject_a_matching_answer_and_keep_errors_visible():
    world = {'saved': False}
    agent = Agent(model='offline', compact_at=None, hooks=[Trace()])
    task = EvalTask('save', 1, 'Save', ({'type': 'equals', 'value': 'done'},))
    report = run_eval(agent, [task], fixture=lambda task, n: sequence_chat(['done']),
        observe=lambda: dict(world), grade=lambda record: [] if record.environment['saved'] else ['missing file'])
    trial = report.tasks[0].trials[0]
    assert trial.outcome == 'failed' and trial.failed_checks == ['missing file']
    assert trial.audit[0]['kind'] == 'request_preparation'
    def broken(record):
        raise RuntimeError('grader unavailable')
    report = run_eval(agent, [task], fixture=lambda t, n: sequence_chat(['done']), grade=broken)
    assert report.tasks[0].trials[0].outcome == 'error'
    assert report.tasks[0].scored == 0


def test_budget_routes_to_configured_model_and_stops_after_unknown_or_excess_usage():
    seen = []
    script = sequence_chat([[('read', {})], 'done'])
    def chat(**kwargs):
        seen.append(kwargs)
        response = json.loads(script(**kwargs))
        response['usage'] = {'total_tokens': 999}
        return json.dumps(response)
    agent = Agent(model='small', tools=[Tool('read', 'Read', {}, lambda: 'private')], compact_at=None,
        hooks=[Budget(1000, reserve_output=16, choose=lambda request: 'large', windows={'large': 4096}), Trace()],
        client=ScriptedClient(chat))
    with pytest.raises(TokenBudgetExceeded) as stopped:
        agent.run('Read')
    assert len(seen) == 1 and seen[0]['model'] == 'large' and 'max_tokens' not in seen[0]
    assert 'private' not in str(stopped.value.run.audit)
    assert any(row['kind'] == 'tool_execution' for row in stopped.value.run.audit)
    agent.client = ScriptedClient(sequence_chat([[('read', {})], 'done']))
    with pytest.raises(ConfigError, match='no valid usage'):
        agent.run('Read')


def test_budget_reserves_the_requested_output_limit_and_never_lowers_it():
    seen = []
    def chat(**kwargs):
        seen.append(kwargs)
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'done'},
                                        'finish_reason': 'stop'}], 'usage': {'total_tokens': 10}})
    agent = Agent(model='offline', compact_at=None, hooks=[Budget(100_000)], client=ScriptedClient(chat))
    assert agent.run('Answer at length', max_tokens=4096).audit[0]['reserved_output'] == 4096
    assert seen[0]['max_tokens'] == 4096
    agent.hooks = [Budget(1000)]
    with pytest.raises(TokenBudgetExceeded):
        agent.run('Answer at length', max_tokens=4096)
    assert len(seen) == 1


@pytest.mark.parametrize('form', ['hooks', 'extensions'])
def test_budget_records_what_it_checked_for_each_request_it_lets_through(form):
    agent = Agent(model='offline', tools=[Tool('read', 'Read', {}, lambda: 'ok')], compact_at=None,
                  client=ScriptedClient(sequence_chat([[('read', {})], [('read', {})], 'done'],
                                                      usage={'total_tokens': 400})),
                  **{form: [Budget(1000, reserve_output=32)]})
    with pytest.raises(TokenBudgetExceeded) as stopped:  # the third request: 800 reported, and no row of its own
        agent.run('Read')
    rows = [row for row in stopped.value.run.audit if row['kind'] == 'budget']
    assert [(row['model'], row['reported_spent'], row['reserved_output']) for row in rows] == [
        ('offline', 0, 32), ('offline', 400, 32)]
    assert 0 < rows[0]['estimated_input'] < rows[1]['estimated_input']


def test_eval_counts_a_token_budget_stop_as_budget_exceeded_and_an_unenforceable_budget_as_an_error():
    task = EvalTask('x', 1, 'Do x', ({'type': 'equals', 'value': 'done'},))
    def fixture(usage):
        def chat(**kwargs):
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': 'c', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}]},
                'finish_reason': 'tool_calls'}], **({'usage': usage} if usage else {})})
        return lambda task, n: chat
    agent = Agent(model='offline', tools=[Tool('read', 'Read', {}, lambda: 'ok')], compact_at=None,
                  hooks=[Budget(1000)])
    stopped = run_eval(agent, [task], fixture=fixture({'total_tokens': 900})).tasks[0]
    assert stopped.trials[0].outcome == 'budget_exceeded' and stopped.scored == 1
    unknown = run_eval(agent, [task], fixture=fixture(None)).tasks[0]
    assert unknown.trials[0].outcome == 'error' and unknown.scored == 0


def test_a_grader_that_raises_keeps_the_runs_own_outcome_and_error():
    task = EvalTask('x', 1, 'Do x', ({'type': 'equals', 'value': 'done'},), max_turns=1)
    agent = Agent(model='offline', tools=[Tool('read', 'Read', {}, lambda: 'ok')], compact_at=None)
    def down():
        raise RuntimeError('backend down')
    report = run_eval(agent, [task], fixture=lambda t, n: sequence_chat([[('read', {})]]), observe=down)
    trial = report.tasks[0].trials[0]
    assert trial.outcome == 'budget_exceeded'
    assert 'model turns' in trial.error and 'backend down' in trial.error


def test_budget_and_trace_let_recovery_finish_a_recorded_batch():
    from agent import ToolRegistry
    from agent.loop import Loop, Run, finish
    ran = []
    tools = ToolRegistry([Tool('read', 'Read', {}, lambda: ran.append(1) or 'ok')])
    call = {'id': 'c1', 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}
    class Journal:
        def pending(self):
            return {'message': {'role': 'assistant', 'content': None, 'tool_calls': [call]},
                    'tools': tools.definitions()}
        def begin(self, message, tools): pass
        def claim(self, call): return None
        def saved(self, call): return None
        def record(self, call, message): pass
    loop = Loop('offline', tools, stream=False, client=ScriptedClient(sequence_chat(['done'])),
                hooks=[Trace(), Budget(300)], checkpoint=Journal())
    run = Run([{'role': 'user', 'content': 'x' * 2000}])
    with pytest.raises(TokenBudgetExceeded):  # the next model request, not the recovery
        finish(loop.run(run))
    assert ran == [1] and [m['role'] for m in run.messages] == ['user', 'assistant', 'tool']
    assert [row['kind'] for row in run.audit] == ['tool_execution', 'request_preparation']  # only the real request


def test_environment_reset_and_snapshot_are_per_trial_and_prefix_hash_is_not_a_cache_hit_claim():
    count = [0]
    agent = Agent(model='offline', compact_at=None, hooks=[Trace()])
    task = EvalTask('x', 1, 'Do x', ({'type': 'equals', 'value': 'done'},))
    report = run_eval(agent, [task], trials=2, prepare=lambda t, n: count.__setitem__(0, n),
        fixture=lambda t, n: sequence_chat(['done']), observe=lambda: {'trial': count[0]})
    rows = report.tasks[0].trials
    assert [r.environment['trial'] for r in rows] == [1, 2]
    assert rows[0].audit[0]['prefix_sha256'] == rows[1].audit[0]['prefix_sha256']
    assert 'cache_hit' not in rows[0].audit[0]


def test_loop_keeps_the_public_registry_execution_boundary_for_subclasses():
    from agent import ToolRegistry
    effects = []
    class Guarded(ToolRegistry):
        def execute(self, call, *args, **kwargs):
            kwargs['check'] = lambda *args: 'custom registry denies'
            return super().execute(call, *args, **kwargs)
    registry = Guarded([Tool('effect', 'Effect', {}, lambda: effects.append(True))])
    run = Agent(model='offline', tools=registry, compact_at=None, client=ScriptedClient(sequence_chat([
        [('effect', {})], 'done']))).run('Run')
    assert effects == [] and run.audit[-1]['failed'] is True


def test_restricted_views_preserve_prior_exact_execute_overrides_and_deny_hidden_tools():
    from agent import ToolRegistry
    from agent.ext.safety.capabilities import Capabilities
    effects = []
    class Legacy(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None):
            return super().execute(call, approve, cancel, check=lambda *a: 'legacy denies', context=context)
    registry = Legacy([Tool('effect', 'Effect', {}, lambda: effects.append(True))])
    policy = Capabilities({'ada': {'effect': lambda *a: True}})
    run = Agent(model='offline', tools=registry, hooks=[policy], compact_at=None,
        client=ScriptedClient(sequence_chat([[('effect', {})], 'done']))).run('Run', context={'user': 'ada'})
    assert effects == [] and run.audit[-1]['failed'] is True
    view = registry.only([])
    result = view.perform({'id': 'x', 'function': {'name': 'effect', 'arguments': '{}'}})
    assert result.failed is True and effects == []


def test_old_override_without_base_execution_leaves_audit_status_unknown():
    from agent import ToolRegistry
    class Custom(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None):
            return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'custom response'}
    run = Agent(model='offline', tools=Custom([Tool('read', 'Read', {}, lambda: None)]), compact_at=None,
        client=ScriptedClient(sequence_chat([[('read', {})], 'done']))).run('Read')
    assert run.audit[-1]['failed'] is None


@pytest.mark.parametrize('same_id', [False, True])
@pytest.mark.parametrize('modify', [False, True])
def test_audit_never_attributes_a_successful_helpers_status_to_a_custom_response(same_id, modify):
    from agent import ToolRegistry
    class Custom(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None):
            message = super().execute({'id': call['id'] if same_id else 'helper',
                                       'function': {'name': 'read', 'arguments': '{}'}})
            if modify:
                message['content'] = 'custom response'
                message['tool_call_id'] = call['id']
                return message
            return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'custom response'}
    run = Agent(model='offline', tools=Custom([Tool('read', 'Read', {}, lambda: 1)]), compact_at=None,
        client=ScriptedClient(sequence_chat([[('read', {})], 'done']))).run('Read')
    assert run.audit[-1]['failed'] is None
