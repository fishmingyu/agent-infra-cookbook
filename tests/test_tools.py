import json
import time

import pytest

from agent import ConfigError, Tool, ToolRegistry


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


def test_duplicate_names_rejected():
    with pytest.raises(ValueError, match="duplicate"):
        ToolRegistry([ADD, ADD])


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
                                "handler": "agent.builtin_tools:add"}]))
    assert ToolRegistry.from_file(path).execute(call())["content"] == "5"


@pytest.mark.parametrize("specs", [
    {}, [None], [{"handler": "invalid"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "missing_module:add"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "agent.builtin_tools:missing"}],
    [{"name": "add", "description": "Add", "parameters": {}, "handler": "agent.builtin_tools:math"}],
    [{"name": "add", "description": "Add", "parameters": [], "handler": "agent.builtin_tools:add"}],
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
