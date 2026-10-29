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
