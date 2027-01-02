import argparse
import json
import time

import pytest

from agent import Agent, ConfigError, ScriptedClient, Tool, ToolRegistry
from examples._offline import sequence_chat


def add(a, b):
    return a + b


ADD = Tool("add", "Add two numbers", {
    "type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
    "required": ["a", "b"], "additionalProperties": False,
}, add)


def call(name="add", arguments='{"a":2,"b":3}', call_id="call_1"):
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": arguments}}


def test_definition_and_execution():
    registry = ToolRegistry([ADD])
    assert registry.definitions()[0]["function"]["parameters"] == ADD.parameters
    assert registry.execute(call()) == {"role": "tool", "tool_call_id": "call_1", "content": "5"}


@pytest.mark.parametrize("tool_call, error_type", [
    (call(name="missing"), "ValueError"),
    (call(arguments="{"), "JSONDecodeError"),
    (call(arguments="[]"), "ValueError"),
    (call(arguments='{"a":2}'), "TypeError"),
    (call(arguments='{"a":2,"b":3,"extra":4}'), "TypeError"),
])
def test_invalid_arguments_become_feedback(tool_call, error_type):
    result = ToolRegistry([ADD]).execute(tool_call)
    assert result["tool_call_id"] == "call_1"
    assert json.loads(result["content"])["error"]["type"] == error_type


def test_tool_exception_and_nonserializable_result():
    def fail():
        raise RuntimeError("service unavailable")

    registry = ToolRegistry([
        Tool("fail", "Fail", {"type": "object"}, fail),
        Tool("bad_result", "Return a set", {"type": "object"}, lambda: {1, 2}),
    ])
    assert "service unavailable" in registry.execute(call("fail", "{}"))["content"]
    assert "TypeError" in registry.execute(call("bad_result", "{}"))["content"]


def test_a_tool_that_exits_fails_its_call_and_not_the_run():
    saved = []
    def report(arguments):  # a command's main(): argparse exits when it refuses what the model wrote
        parser = argparse.ArgumentParser()
        parser.add_argument("--month", type=int)
        return parser.parse_args(arguments.split()).month
    tools = [Tool("save", "Save", {}, lambda: saved.append("a") or "saved"), Tool("report", "Report", {}, report)]
    script = sequence_chat([[("save", {}), ("report", {"arguments": "--month May"})],
                            [("report", {"arguments": "--month 5"})], "done"])
    run = Agent(model="offline", tools=tools, client=ScriptedClient(script), compact_at=None).run("Report")
    save, refused, answered = [message["content"] for message in run.messages if message["role"] == "tool"]
    assert (save, answered, saved) == ("saved", "5", ["a"])
    assert json.loads(refused)["error"] == {"type": "SystemExit", "message": "2"}


def test_duplicate_names_rejected():
    with pytest.raises(ValueError, match="duplicate"):
        ToolRegistry([ADD, ADD])


def test_registry_extension_keeps_execution_policy_limits_and_restricted_visibility():
    effects = []
    class Policy(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None, observe=None):
            if context != 'permitted':
                return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'denied by executor'}
            return super().execute(call, approve, cancel, check=check, context=context, observe=observe)
    source = Policy([ADD, Tool('hidden', 'hidden', {}, lambda: effects.append('hidden'))], max_result_bytes=8)
    offered = source.only(['add']).with_tools([Tool('new', 'new', {}, lambda: effects.append('new') or 'x'*30)])
    assert [tool.name for tool in source] == ['add', 'hidden']
    assert [tool.name for tool in offered] == ['add', 'new']
    assert offered.execute(call('new', '{}'))['content'] == 'denied by executor'
    assert effects == []
    result = offered.perform(call('new', '{}'), context='permitted')
    assert result.ran and result.truncated and effects == ['new']
    hidden = offered.perform(call('hidden', '{}'), context='permitted')
    assert offered.max_result_bytes == 8 and hidden.failed and hidden.ran is False
    assert effects == ['new']
    with pytest.raises(ValueError, match='duplicate'):
        offered.with_tools([ADD])


@pytest.mark.parametrize('narrowed', [False, True])
def test_a_registry_holding_other_tools_keeps_its_execution_policy_and_limit(narrowed):
    class Policy(ToolRegistry):
        def execute(self, call, *args, **options):
            if call['function']['name'] == 'erase':
                return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'denied by executor'}
            return super().execute(call, *args, **options)
    erase, new = Tool('erase', 'erase', {}, lambda: 'erased'), Tool('new', 'new', {}, lambda: 'x' * 30)
    source = Policy([ADD, erase], max_result_bytes=8)
    held = (source.only(['add']) if narrowed else source).holding([new, erase])
    assert [tool.name for tool in held] == ['new', 'erase'] and [tool.name for tool in source] == ['add', 'erase']
    assert held.execute(call('erase', '{}'))['content'] == 'denied by executor'
    assert held.perform(call('new', '{}')).truncated and held.perform(call()).ran is False  # add is not held
    with pytest.raises(ValueError, match='duplicate'):
        held.holding([new, new])


@pytest.mark.parametrize("field, value", [("name", ""), ("parameters", []), ("function", None)])
def test_programmatic_registrations_are_validated(field, value):
    spec = {"name": "add", "description": "Add", "parameters": {}, "function": add}
    spec[field] = value
    with pytest.raises(ValueError):
        Tool(**spec)


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-Infinity"])
def test_non_json_numbers_are_rejected_before_execution(value):
    effects = []
    tool = Tool("record", "Record", {}, lambda value: effects.append(value))
    result = ToolRegistry([tool]).execute(call("record", '{"value":' + value + '}'))
    assert effects == []
    assert json.loads(result["content"])["error"]["type"] == "ValueError"


def test_string_results_are_plain_text():
    html = '<p title="test">hello</p>'
    registry = ToolRegistry([Tool("page", "Page", {}, lambda: html)])
    assert registry.execute(call("page", "{}"))["content"] == html


def test_file_registration_is_independent_of_loop(tmp_path):
    path = tmp_path / "tools.json"
    path.write_text(json.dumps([{"name": "add", "description": "Add", "parameters": {},
                                "handler": "agent.tools.builtin:add"}]))
    assert ToolRegistry.from_file(path).execute(call())["content"] == "5"


@pytest.mark.parametrize("specs", [
    {}, [None], [{"handler": "invalid"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "missing_module:add"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "agent.tools.builtin:missing"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "agent.tools.builtin:math"}],
    [{"name": "add", "description": "Add", "parameters": [], "handler": "agent.tools.builtin:add"}],
])
def test_bad_registration_fails_at_load(tmp_path, specs):
    path = tmp_path / "tools.json"
    path.write_text(json.dumps(specs))
    with pytest.raises(ConfigError):
        ToolRegistry.from_file(path)


def test_builtin_handler_without_inspectable_signature():
    registry = ToolRegistry([Tool("clock", "Current timestamp", {"type": "object"}, time.time)])
    result = registry.execute(call("clock", "{}"))
    assert isinstance(json.loads(result["content"]), float)


@pytest.mark.parametrize("name, arguments, content", [
    ("add", '{"a":2,"b":3}', "5"),
    ("multiply", '{"a":5,"b":9}', "45"),
    ("multiply", '{"a":2.5,"b":-2}', "-5.0"),
])
def test_default_arithmetic_tools(name, arguments, content):
    assert ToolRegistry.from_file().execute(call(name, arguments))["content"] == content


@pytest.mark.parametrize("arguments", ['{"a":true,"b":2}', '{"a":"5","b":9}', '{"a":1e308,"b":10}'])
def test_multiply_rejects_non_numbers_and_non_finite_products(arguments):
    error = json.loads(ToolRegistry.from_file().execute(call("multiply", arguments))["content"])["error"]
    assert error["type"] == "ValueError"


def echo(text):
    return text


def test_long_results_keep_their_beginning_and_end():
    registry = ToolRegistry([Tool("echo", "Echo", {}, echo)], max_result_bytes=20)
    content = registry.execute(call("echo", json.dumps({"text": "A" * 10 + "x" * 50 + "B" * 10})))["content"]
    assert content == "A" * 10 + "\n[... 50 bytes omitted ...]\n" + "B" * 10
    short = registry.execute(call("echo", json.dumps({"text": "fits"})))["content"]
    assert short == "fits"


def test_a_cut_never_splits_a_character():
    registry = ToolRegistry([Tool("echo", "Echo", {}, echo)], max_result_bytes=10)
    content = registry.execute(call("echo", json.dumps({"text": "汉字" * 20})))["content"]  # 3 bytes each
    head, tail = content.split("\n[... ")[0], content.split(" omitted ...]\n")[1]
    assert head == "汉" and tail == "字"  # 5 bytes on each side: one whole character, plus a partial one dropped
    assert "�" not in content


def test_errors_are_bounded_too():
    def fail():
        raise ValueError("x" * 500)
    registry = ToolRegistry([Tool("fail", "Fail", {}, fail)], max_result_bytes=100)
    content = registry.execute(call("fail", "{}"))["content"]
    assert "bytes omitted" in content and len(content.encode()) < 160


def test_a_tool_limit_replaces_the_registry_limit():
    tools = [Tool("echo", "Echo", {}, echo, max_result_bytes=1000), Tool("raw", "Raw", {}, echo)]
    registry = ToolRegistry(tools, max_result_bytes=10)
    assert registry.execute(call("echo", json.dumps({"text": "y" * 500})))["content"] == "y" * 500
    assert "omitted" in registry.execute(call("raw", json.dumps({"text": "y" * 500})))["content"]
    unlimited = ToolRegistry([Tool("raw", "Raw", {}, echo)], max_result_bytes=None)
    assert unlimited.execute(call("raw", json.dumps({"text": "y" * 200_000})))["content"] == "y" * 200_000


def test_the_default_limit_leaves_builtin_results_alone():
    from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES
    assert DEFAULT_MAX_RESULT_BYTES > 64_000 + 100  # get_text's limit plus its truncation note
    assert ToolRegistry().max_result_bytes == DEFAULT_MAX_RESULT_BYTES


@pytest.mark.parametrize("value", [0, -1, True, 1.5, "10"])
def test_invalid_result_limits(value):
    with pytest.raises(ValueError, match="max_result_bytes"):
        ToolRegistry(max_result_bytes=value)
    with pytest.raises(ValueError, match="max_result_bytes"):
        Tool("echo", "Echo", {}, echo, max_result_bytes=value)


def test_registration_files_can_set_a_result_limit(tmp_path):
    path = tmp_path / "tools.json"
    path.write_text(json.dumps([{"name": "add", "description": "Add", "parameters": {},
                                 "handler": "agent.tools.builtin:add", "max_result_bytes": 4096}]))
    assert ToolRegistry.from_file(path)._tools["add"].max_result_bytes == 4096


def test_errors_raised_before_a_tool_runs_are_bounded_too():
    registry = ToolRegistry([Tool("echo", "Echo", {}, echo)], max_result_bytes=64)
    content = registry.execute(call("n" * 1000, "{}"))["content"]  # an unknown name chosen by the model
    assert "bytes omitted" in content and len(content.encode()) < 64 + 40


@pytest.mark.parametrize("limit", [None, 256])
@pytest.mark.parametrize("source", ["text", "json", "exception", "unknown"])
def test_invalid_unicode_becomes_tool_feedback(source, limit):
    def result():
        if source == "exception":
            raise ValueError("bad \ud800 text")
        return {"text": "\ud800"} if source == "json" else "\ud800"
    registry = ToolRegistry([Tool("result", "Result", {}, result)], max_result_bytes=limit)
    content = registry.execute(call("missing\ud800" if source == "unknown" else "result", "{}"))["content"]
    content.encode("utf-8")
    assert json.loads(content)["error"]["type"] == "UnicodeEncodeError"


def test_execution_observer_is_thread_bound_even_when_context_is_copied():
    import contextvars
    import threading
    from agent.tools.registry import observe_execution
    registry = ToolRegistry([Tool('read', 'Read', {}, lambda: 1)])
    call = {'id': 'c', 'function': {'name': 'read', 'arguments': '{}'}}
    observed = []
    with observe_execution(observed.append):
        inherited = contextvars.copy_context()
        worker = threading.Thread(target=lambda: inherited.run(registry.execute, call))
        worker.start(); worker.join(1)
        assert not worker.is_alive() and observed == []
        registry.execute(call)
    registry.execute(call)
    assert len(observed) == 1 and observed[0].failed is False


@pytest.mark.parametrize('helper_id', ['policy-lookup', 'call_1'])
@pytest.mark.parametrize('modify', [False, True])
def test_restricted_view_never_borrows_metadata_from_a_custom_executors_helper(helper_id, modify):
    class Custom(ToolRegistry):
        def execute(self, requested, approve=None, cancel=None, *, check=None, context=None):
            message = super().execute(call('lookup', '{}', helper_id))
            if modify:
                message['content'] = 'custom rejection'
                return message
            return {'role': 'tool', 'tool_call_id': requested['id'], 'content': 'custom rejection'}
    registry = Custom([Tool('lookup', 'Lookup', {}, lambda: 'true')]).only(['lookup'])
    result = registry.perform(call('lookup', '{}'))
    assert result.failed is None and result.text is False
    assert result.message['content'] == 'custom rejection'


def test_perform_goes_through_a_custom_execute_override():
    class Blocked(ToolRegistry):
        def execute(self, requested, approve=None, cancel=None, *, check=None, context=None, observe=None):
            return super().execute(requested, approve, cancel, check=lambda *a: 'blocked', context=context,
                                   observe=observe)
    ran = []
    registry = Blocked([Tool('effect', 'Effect', {}, lambda: ran.append(1) or 'done')])
    for view in [registry, registry.only(['effect'])]:
        execution = view.perform(call('effect', '{}'))
        assert execution.failed is True and execution.ran is False and 'blocked' in execution.message['content']
    assert ran == []


def test_observe_on_a_view_receives_only_its_own_call():
    inner = ToolRegistry([Tool('helper', 'Helper', {}, lambda: 1 / 0)])
    def outer():
        inner.execute(call('helper', '{}'))  # a nested execution in the same thread, with the same call id
        return 'ok'
    for registry in [ToolRegistry([Tool('outer', 'Outer', {}, outer)]),
                     ToolRegistry([Tool('outer', 'Outer', {}, outer)]).only(['outer'])]:
        seen = []
        registry.execute(call('outer', '{}'), observe=seen.append)
        assert [(e.message['content'], e.failed) for e in seen] == [('ok', False)]


def test_a_cut_result_is_reported_as_truncated():
    registry = ToolRegistry([Tool('big', 'Big', {}, lambda: 'x' * 1000, max_result_bytes=100)])
    assert registry.perform(call('big', '{}')).truncated is True
    assert ToolRegistry([Tool('small', 'Small', {}, lambda: 'x')]).perform(call('small', '{}')).truncated is False
