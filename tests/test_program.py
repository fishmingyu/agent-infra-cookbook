import json
import threading
import pytest
from agent import Tool, ToolRegistry
from agent.ext.scale.program import ProgramTools
from agent.tools.registry import cancel_requested, run_context


def test_program_runs_tools_through_guards_and_keeps_intermediate_data_out_of_result():
    seen = []
    host = ProgramTools([Tool('rows', 'Rows', {}, lambda: [{'amount': 4, 'private': 'secret'}, {'amount': 5}])],
                        check=lambda name, args: seen.append(name))
    result = host.run('total = 0\nfor row in rows():\n    total = total + row["amount"]\nresult = total')
    assert result == {'result': 9, 'calls': 1} and seen == ['rows'] and 'secret' not in str(result)
    deny = ProgramTools([Tool('effect', 'Effect', {}, lambda: pytest.fail('denied'))], check=lambda *a: 'no')
    with pytest.raises(ValueError, match='inner tool'):
        deny.run('result = effect()')


@pytest.mark.parametrize('code', ['import os', 'result = (1).__class__', 'while True:\n    pass',
    'result = __import__("os")', 'result = [0] * 100000000', 'result = 10 ** 1000000',
    'result = open("/etc/passwd")', 'def f():\n    pass'])
def test_unsupported_python_fails_without_ambient_authority(code):
    with pytest.raises((ValueError, KeyError)):
        ProgramTools([]).run(code)


def test_budgets_current_context_and_cancellation_reach_nested_calls():
    with pytest.raises(ValueError, match='instruction'):
        ProgramTools([], max_steps=5).run('for x in range(10):\n    result = x')
    with pytest.raises(ValueError, match='tool-call'):
        ProgramTools([Tool('f', 'F', {}, lambda: 1)], max_calls=1).run('a = f()\nresult = f()')
    event = threading.Event()
    def check():
        assert run_context() == {'user': 'ada'}
        event.set()
        assert cancel_requested()
        return 1
    host = ProgramTools([Tool('check', 'Check', {}, check)])
    call = {'id': 'outer', 'function': {'name': 'run_program', 'arguments': json.dumps({'code': 'result = check()'})}}
    result = ToolRegistry(host.tools()).execute(call, cancel=event, context={'user': 'ada'})
    assert json.loads(result['content'])['result'] == 1  # no further instruction after this completed call


@pytest.mark.parametrize('suffix', ['a = b = 1', 'result = 1 < 2 < 3', 'result = rows(effect())',
    'result = {1: 2}', 'for x in []:\n    result = x\nelse:\n    result = 0', 'rows = 1'])
def test_static_invalid_program_never_runs_a_valid_effect_prefix(suffix):
    effects = []
    host = ProgramTools([Tool('effect', 'Effect', {}, lambda: effects.append(True)),
                         Tool('rows', 'Rows', {}, lambda: [])])
    with pytest.raises(ValueError):
        host.run('effect()\n' + suffix)
    assert effects == []


@pytest.mark.parametrize('name', ['__secret', 'effect', 'len'])
def test_reserved_name_loads_are_rejected_before_effects(name):
    effects = []
    host = ProgramTools([Tool('effect', 'Effect', {}, lambda: effects.append(True))])
    with pytest.raises(ValueError, match='reserved'):
        host.run('effect()\nresult = ' + name)
    assert effects == []


def test_text_that_looks_like_json_retains_its_type_and_truncated_results_fail_closed():
    assert ProgramTools([Tool('read', 'Read', {}, lambda: 'true')]).run('result = read()')['result'] == 'true'
    for value in [{'data': 'x' * 1000}, 'x' * 1000]:  # a structure, and text that would still parse as text
        host = ProgramTools([Tool('rows', 'Rows', {}, lambda: value, max_result_bytes=32)])
        with pytest.raises(ValueError, match='result limit'):
            host.run('result = rows()')


def test_inner_calls_pass_the_guards_of_the_run_that_called_the_program():
    from dataclasses import replace
    from agent import Agent, Hook, ScriptedClient
    from examples._offline import sequence_chat
    effects = []
    erase = Tool('erase', 'Erase everything', {}, lambda: effects.append('erase') or 'erased')
    program = ProgramTools([erase])
    class Policy(Hook):
        def before_request(self, request):
            return replace(request, tools=request.tools.only([t.name for t in request.tools if t.name != 'erase']))
        def before_tool(self, name, arguments, request):
            return 'erase is forbidden' if name == 'erase' else None
    agent = Agent(model='offline', tools=[erase, *program.tools()], hooks=[Policy()], compact_at=None,
                  client=ScriptedClient(sequence_chat([[('run_program', {'code': 'result = erase()'})], 'done'])))
    run = agent.run('go')
    assert effects == [] and 'erase is forbidden' in run.messages[2]['content']


def test_supplied_custom_registry_keeps_its_execute_guard_inside_programs():
    class Guarded(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None):
            return super().execute(call, approve, cancel, check=lambda *a: 'denied', context=context)
    effects = []
    host = ProgramTools(Guarded([Tool('effect', 'Effect', {}, lambda: effects.append(True))]))
    with pytest.raises(ValueError, match='inner tool'):
        host.run('result = effect()')
    assert effects == []


def test_data_the_program_creates_is_bounded_in_total_not_only_per_value():
    lines = ['s = "' + 'a' * 900 + '"'] + ['s = s + s'] * 10  # one value of about 0.9 MB
    lines += [f'v{i} = s + "{i}"' for i in range(20)] + ['result = 1']  # many such values kept at once
    with pytest.raises(ValueError, match='data budget'):
        ProgramTools([]).run('\n'.join(lines))
    assert ProgramTools([]).run('result = 1730000000000 + 1')['result'] == 1730000000001  # epoch milliseconds


def test_an_inner_call_that_needs_approval_runs_only_with_the_programs_approver():
    effects = []
    send = Tool('send', 'Send', {}, lambda: effects.append(1) or 'sent', needs_approval=True)
    with pytest.raises(ValueError, match='Rejected'):
        ProgramTools([send]).run('result = send()')
    assert effects == []
    assert ProgramTools([send], approve=lambda call: True).run('result = send()')['result'] == 'sent'
