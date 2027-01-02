"""Structured output: a final answer must be JSON matching a schema, and one that is not is sent back."""

import json
import re

import pytest

from agent import Agent, JSONSession, MaxTurnsExceeded, ToolRegistry, run_agent, stream_agent
from agent.model.client import ScriptedClient
from agent.model.output import check_schema, parse_output, response_format

CONTACT = {"type": "object", "properties": {
    "name": {"type": "string"},
    "age": {"type": "integer"},
    "role": {"enum": ["viewer", "editor"]},
    "emails": {"type": "array", "items": {"type": "string"}},
    "manager": {"anyOf": [{"$ref": "#/$defs/person"}, {"type": "null"}]},
}, "required": ["name", "age"], "additionalProperties": False,
    "$defs": {"person": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}}}


@pytest.mark.parametrize("text, value", [
    ('{"name": "Ada", "age": 36}', {"name": "Ada", "age": 36}),
    ('```json\n{"name": "Ada", "age": 36.0, "role": "editor"}\n```', {"name": "Ada", "age": 36.0, "role": "editor"}),
    ('{"name": "Ada", "age": 36, "emails": ["a@b"], "manager": {"name": "Bo"}}',
     {"name": "Ada", "age": 36, "emails": ["a@b"], "manager": {"name": "Bo"}}),
    ('{"name": "Ada", "age": 36, "manager": null}', {"name": "Ada", "age": 36, "manager": None}),
])
def test_an_answer_that_matches_is_decoded(text, value):
    assert parse_output(text, CONTACT) == value


@pytest.mark.parametrize("text, problem", [
    ("Ada is 36.", "the answer is not JSON"),
    ('{"name": "Ada"}', "$ is missing age"),
    ('{"name": "Ada", "age": "36"}', "$.age should be integer, not string"),
    ('{"name": "Ada", "age": 36.5}', "$.age should be integer, not number"),
    ('{"name": "Ada", "age": true}', "$.age should be integer, not boolean"),
    ('{"name": "Ada", "age": 36, "role": "admin"}', '$.role should be one of ["viewer", "editor"]'),
    ('{"name": "Ada", "age": 36, "city": "Paris"}', "$ has an unexpected property city"),
    ('{"name": "Ada", "age": 36, "emails": ["a@b", 7]}', "$.emails[1] should be string, not number"),
    ('{"name": "Ada", "age": 36, "manager": {"title": "CTO"}}', "$.manager matches none of the allowed forms"),
    ('[1, 2]', "$ should be object, not array"),
])
def test_an_answer_that_does_not_match_says_where(text, problem):
    with pytest.raises(ValueError, match="^the answer") as error:
        parse_output(text, CONTACT)
    assert problem in str(error.value)


@pytest.mark.parametrize("ref", ["#/$defs/persn", "#/components/person", "https://example.com/person.json"])
def test_a_reference_the_check_cannot_follow_stops_the_run_before_it_starts(ref):
    schema = {"type": "object", "properties": {"manager": {"$ref": ref}}, "$defs": {"person": {"type": "object"}}}
    client = scripted('{"manager": 1}')
    with pytest.raises(ValueError, match="does not lead to an entry of \\$defs or definitions"):
        run_agent([{"role": "user", "content": "Who?"}], "m", ToolRegistry(), client=client, output_schema=schema)
    assert client.requests == []


def test_definitions_are_followed_as_well_as_defs():
    schema = {"type": "object", "properties": {"manager": {"$ref": "#/definitions/person"}},
              "definitions": {"person": {"type": "object", "required": ["name"]}}}
    with pytest.raises(ValueError, match=r"\$.manager is missing name"):
        parse_output('{"manager": {}}', schema)


@pytest.mark.parametrize("schema, text, problem", [
    ({"properties": {"extra": True}}, '{"extra": [1]}', None),
    ({"properties": {"legacy": False}}, '{"kept": 1}', None),
    ({"properties": {"legacy": False}}, '{"legacy": 1}', "$.legacy is not allowed"),
    ({"items": False}, "[]", None),
    ({"items": False}, "[1]", "$[0] is not allowed"),
    ({"anyOf": [{"type": "integer"}, True]}, '"any"', None),
    ({"$ref": "#/$defs/any", "$defs": {"any": True}}, '"any"', None),
])
def test_true_takes_any_value_and_false_takes_none(schema, text, problem):
    check_schema(schema)
    if problem is None:
        assert parse_output(text, schema) == json.loads(text)
    else:
        with pytest.raises(ValueError, match=re.escape(problem)):
            parse_output(text, schema)


def test_true_is_not_one():
    assert parse_output("1", {"const": 1}) == 1 and parse_output("1.0", {"enum": [1]}) == 1.0
    with pytest.raises(ValueError):
        parse_output("true", {"enum": [1]})


@pytest.mark.parametrize("text", ["NaN", "Infinity", "-Infinity", "1e999", '[{"x": NaN}]', '{"x": 1e999}'])
def test_nonfinite_numbers_are_rejected_even_in_unconstrained_values(text):
    with pytest.raises(ValueError, match="not JSON.*non-finite"):
        parse_output(text, {})


@pytest.mark.parametrize("keyword", ["const", "enum"])
@pytest.mark.parametrize("value, option", [([True], [1]), ({"x": [False]}, {"x": [0]})])
def test_container_constants_use_json_equality(keyword, value, option):
    schema = {keyword: [option] if keyword == "enum" else option}
    with pytest.raises(ValueError, match="does not match"):
        parse_output(json.dumps(value), schema)
    assert parse_output(json.dumps(option), schema) == option
    assert parse_output('{"x": [1.0]}', {"const": {"x": [1]}}) == {"x": [1.0]}


def test_reference_chains_reach_the_terminal_schema():
    schema = {"$ref": "#/$defs/alias", "$defs": {
        "alias": {"$ref": "#/$defs/integer"}, "integer": {"type": "integer"}}}
    assert parse_output("42", schema) == 42
    with pytest.raises(ValueError, match="should be integer"):
        parse_output('"wrong"', schema)


def test_a_reference_cycle_stops_the_run_before_requesting():
    schema = {"$ref": "#/$defs/a", "$defs": {"a": {"$ref": "#/$defs/b"}, "b": {"$ref": "#/$defs/a"}}}
    client = scripted("42")
    with pytest.raises(ValueError, match="cyclic"):
        run_agent([{"role": "user", "content": "Who?"}], "m", ToolRegistry(), client=client, output_schema=schema)
    assert client.requests == []


@pytest.mark.parametrize("stream", [False, True])
def test_a_nonfinite_answer_is_corrected_before_publishing_output(stream):
    client = scripted("NaN", "42")
    run = (stream_agent if stream else run_agent)(
        [{"role": "user", "content": "Count"}], "m", ToolRegistry(), client=client, output_schema={"type": "number"})
    run = list(run)[-1]["result"] if stream else run
    assert run.output == 42 and run.turns == 2
    assert run.messages[2]["role"] == "notice" and "not JSON" in run.messages[2]["content"]


def reply(content):
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]})


def scripted(*answers):
    requests, answers = [], iter(answers)
    def respond(messages, model, **params):
        requests.append({"messages": json.loads(json.dumps(messages)), **params})
        return reply(next(answers))
    def stream(**kwargs):
        body = json.loads(respond(**kwargs))["choices"][0]
        yield "data: " + json.dumps({"choices": [{"index": 0, "delta": body["message"], "finish_reason": "stop"}]})
        yield ""
        yield "data: [DONE]"
        yield ""
    client = ScriptedClient(respond, stream=stream)
    client.requests = requests
    return client


def test_a_run_with_an_output_schema_asks_for_it_and_decodes_the_answer():
    client = scripted('{"name": "Ada", "age": 36}')
    run = run_agent([{"role": "user", "content": "Who?"}], "m", ToolRegistry(), client=client, output_schema=CONTACT)
    assert run.output == {"name": "Ada", "age": 36} and run.content == '{"name": "Ada", "age": 36}'
    assert client.requests[0]["response_format"] == response_format(CONTACT)


CLOSED = {"type": "object", "properties": {
    "name": {"type": "string"},
    "manager": {"anyOf": [{"$ref": "#/$defs/person"}, {"type": "null"}]},
}, "required": ["name", "manager"], "additionalProperties": False,
    "$defs": {"person": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"],
                         "additionalProperties": False}}}


@pytest.mark.parametrize("schema, strict", [
    (CLOSED, True),
    (CONTACT, False),  # optional fields, and an open object in $defs
    ({**CLOSED, "required": ["name"]}, False),
    ({**CLOSED, "$defs": {"person": {"type": "object", "properties": {"name": {"type": "string"}},
                                     "required": ["name"]}}}, False),
    ({"type": "object", "properties": {"tags": {"type": "array", "items": {"type": "object"}}},
      "required": ["tags"], "additionalProperties": False}, False),
    ({"type": "array", "items": {"type": "string"}}, False),  # strict mode needs an object at the root
    # A keyword the check does not read, strict mode may refuse too: a length, an allOf, an anyOf at the root.
    ({**CLOSED, "properties": {**CLOSED["properties"], "name": {"type": "string", "minLength": 1}}}, False),
    ({**CLOSED, "properties": {**CLOSED["properties"], "name": {"allOf": [{"type": "object"}]}}}, False),
    ({"type": "object", "anyOf": [CLOSED]}, False),
    # Nor does it take true or false where a schema goes: true lets any object through, an open one too.
    ({**CLOSED, "properties": {**CLOSED["properties"], "name": True}}, False),
    ({**CLOSED, "properties": {**CLOSED["properties"], "name": {"type": "array", "items": True}}}, False),
])
def test_strict_mode_is_asked_for_only_when_every_object_is_closed_and_requires_all_its_properties(schema, strict):
    assert response_format(schema) == {"type": "json_schema",
                                       "json_schema": {"name": "answer", "strict": strict, "schema": schema}}


def test_a_response_format_of_ones_own_is_kept():
    client = scripted('{"name": "Ada", "age": 36}')
    run_agent([{"role": "user", "content": "Who?"}], "m", ToolRegistry(), client=client, output_schema=CONTACT,
              response_format={"type": "json_object"})
    assert client.requests[0]["response_format"] == {"type": "json_object"}


@pytest.mark.parametrize("stream", [False, True])
def test_an_answer_that_does_not_match_is_sent_back_with_what_is_wrong(stream):
    client = scripted("Ada, 36.", '{"name": "Ada", "age": 36}')
    entry = stream_agent if stream else run_agent
    run = entry([{"role": "user", "content": "Who?"}], "m", ToolRegistry(), client=client, output_schema=CONTACT)
    events = list(run) if stream else []
    run = events[-1]["result"] if stream else run
    if stream:  # the rejected text, then a mark, then the answer
        kinds = [event["type"] for event in events]
        assert kinds == ["content", "output_rejected", "content", "done"]
        assert events[1]["message"] == run.messages[2]
    assert run.output == {"name": "Ada", "age": 36}
    assert [m["role"] for m in run.messages] == ["user", "assistant", "notice", "assistant"]
    assert run.messages[2]["content"].startswith("[Output check] the answer is not JSON")
    assert run.messages[2]["content"].endswith("Answer again with only the JSON.")
    assert client.requests[1]["messages"][-1] == {"role": "user", "content": run.messages[2]["content"]}


def test_an_answer_that_never_matches_stops_at_max_turns_and_can_be_resumed():
    session = JSONSession()
    agent = Agent(model="m", compact_at=None)
    with pytest.raises(MaxTurnsExceeded) as stopped:
        agent.run("Who?", session=session, client=scripted("Ada.", "Still Ada."), output_schema=CONTACT, max_turns=2)
    assert stopped.value.run.output is None
    assert [m["role"] for m in session.get_items()] == ["user", "assistant", "notice", "assistant", "notice"]
    result = agent.resume(session, client=scripted('{"name": "Ada", "age": 36}'), output_schema=CONTACT)
    assert result.output == {"name": "Ada", "age": 36}


def test_a_run_without_an_output_schema_has_no_output():
    client = scripted('{"a": 1}')
    run = run_agent([{"role": "user", "content": "Hi"}], "m", ToolRegistry(), client=client)
    assert run.output is None and "response_format" not in client.requests[0]
