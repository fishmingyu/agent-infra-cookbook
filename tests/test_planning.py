import json
import pytest
from agent import Tool, ToolRegistry
from agent.ext.long_running.planning import Plan, Step


def test_verified_dependencies_block_failure_and_revision_invalidates_only_descendants():
    calls = []
    tool = Tool('read', 'Read', {}, lambda value: calls.append(value) or value)
    plan = Plan([Step('a', 'read', {'value': 0}), Step('b', 'read', {'value': 1}, ('a',)),
                 Step('independent', 'read', {'value': 1})], [tool],
                verify=lambda step, m: json.loads(m['content']) == 1)
    assert plan.execute('a')['status'] == 'failed'
    with pytest.raises(ValueError, match='dependencies'):
        plan.execute('b')
    assert calls == [0]
    plan.execute('independent')
    assert plan.revise('a', {'value': 1})['invalidated'] == ['a', 'b']
    plan.execute('a'); plan.execute('b'); plan.execute('b')
    assert calls == [0, 1, 1, 1]
    assert all(s['status'] == 'verified' for s in plan.snapshot()['steps'])
    report = plan.snapshot(); report['steps'][0]['status'] = 'bad'
    assert plan.snapshot()['steps'][0]['status'] == 'verified'


def test_cycles_policy_refusals_and_verifier_failures_never_release_dependencies():
    tool = Tool('read', 'Read', {}, lambda: pytest.fail('guard must refuse'))
    with pytest.raises(ValueError, match='cycle'):
        Plan([Step('a', 'read', {}, ('a',))], [tool], verify=lambda *a: True)
    plan = Plan([Step('a', 'read', {})], [tool], verify=lambda *a: True, check=lambda *a: 'denied', max_revisions=0)
    assert plan.execute('a')['status'] == 'failed'
    with pytest.raises(ValueError, match='budget'):
        plan.revise('a', {})
    def fail(*a):
        raise RuntimeError('verifier unavailable')
    plan = Plan([Step('a', 'read', {})], [Tool('read', 'Read', {}, lambda: 1)], verify=fail)
    assert plan.execute('a')['status'] == 'failed'


def test_truncated_error_text_cannot_turn_a_failed_handler_into_a_verified_dependency():
    def fail():
        raise ValueError('detail' * 100)
    effects = []
    plan = Plan([Step('bad', 'bad', {}), Step('later', 'later', {}, ('bad',))],
        [Tool('bad', 'Bad', {}, fail, max_result_bytes=32),
         Tool('later', 'Later', {}, lambda: effects.append(True))], verify=lambda *a: True)
    assert plan.execute('bad')['status'] == 'failed'
    assert plan.snapshot()['steps'][0]['eligible'] is False
    with pytest.raises(ValueError, match='dependencies'):
        plan.execute('later')
    assert effects == []


def test_custom_rejection_after_a_successful_helper_never_releases_plan_dependencies():
    effects = []
    class Custom(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None):
            super().execute({'id': call['id'], 'function': {'name': 'lookup', 'arguments': '{}'}})
            return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'custom rejection'}
    registry = Custom([Tool('lookup', 'Lookup', {}, lambda: 1),
                       Tool('effect', 'Effect', {}, lambda: effects.append(True))])
    plan = Plan([Step('a', 'lookup', {}), Step('b', 'effect', {}, ('a',))], registry, verify=lambda *a: True)
    assert plan.execute('a')['status'] == 'failed'
    with pytest.raises(ValueError, match='dependencies'):
        plan.execute('b')
    assert effects == []


def test_a_step_passes_the_guards_of_the_run_executing_the_plan():
    from agent import Agent, Hook, ScriptedClient
    from examples._offline import sequence_chat
    effects = []
    plan = Plan([Step('a', 'erase', {})], [Tool('erase', 'Erase', {}, lambda: effects.append(1) or 'erased')],
                verify=lambda *a: True)
    class Policy(Hook):
        def before_tool(self, name, arguments, request):
            return 'erase is forbidden' if name == 'erase' else None
    agent = Agent(model='offline', tools=plan.tools(), hooks=[Policy()], compact_at=None,
                  client=ScriptedClient(sequence_chat([[('run_step', {'id': 'a'})], 'done'])))
    agent.run('go')
    assert effects == [] and plan.snapshot()['steps'][0]['status'] == 'failed'


def test_an_interrupted_verifier_fails_the_step_and_records_the_attempt():
    def interrupt(step, message):
        raise KeyboardInterrupt
    plan = Plan([Step('a', 'read', {})], [Tool('read', 'Read', {}, lambda: 'ok')], verify=interrupt)
    with pytest.raises(KeyboardInterrupt):
        plan.execute('a')
    assert plan.snapshot()['steps'][0]['status'] == 'failed' and plan.history[0]['status'] == 'failed'


def test_a_step_that_needs_approval_runs_only_with_the_plans_approver():
    effects = []
    send = Tool('send', 'Send', {}, lambda: effects.append(1) or 'sent', needs_approval=True)
    assert Plan([Step('a', 'send', {})], [send], verify=lambda *a: True).execute('a')['status'] == 'failed'
    assert effects == []
    plan = Plan([Step('a', 'send', {})], [send], verify=lambda *a: True, approve=lambda call: True)
    assert plan.execute('a')['status'] == 'verified' and effects == [1]
