"""Long-term memory: facts saved with tools, kept in a file, shown to every later request of their scope."""

import json

import pytest

from agent import Agent, ConfigError, JSONSession
from agent.ext.memory import HEADING, Memory
from agent.model.client import ScriptedClient


def reply(content=None, calls=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def scripted(*replies):
    requests, replies = [], iter(replies)
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        return next(replies)
    client = ScriptedClient(respond)
    client.requests = requests
    return client


def agent(memory, client):
    return Agent(model="m", client=client, tools=memory.tools(), hooks=[memory.hook()], system_prompt="Help.",
                 compact_at=None)


def test_a_fact_saved_in_one_conversation_is_shown_in_the_next(tmp_path):
    path = tmp_path / "memory.json"
    first = scripted(reply(calls=[("remember", {"text": "Ada prefers short answers."})]), reply("Noted."))
    agent(Memory(path), first).run("Remember that I like short answers.", session=JSONSession())
    assert first.requests[0][0] == {"role": "system", "content": "Help."}  # nothing to show yet

    later = scripted(reply("Hi."))
    agent(Memory(path), later).run("Hello.", session=JSONSession())  # a new process reads the file
    assert later.requests[0][0]["content"] == f"Help.\n\n{HEADING}\n[1] Ada prefers short answers."
    assert json.loads(path.read_text()) == {"version": 1, "scopes": {"default": [
        {"id": 1, "text": "Ada prefers short answers."}]}, "next_id": 2}
    assert [p.name for p in tmp_path.iterdir()] == ["memory.json"]  # no temporary file left behind


def test_forgotten_facts_are_no_longer_shown(tmp_path):
    memory = Memory(tmp_path / "memory.json")
    client = scripted(reply(calls=[("remember", {"text": "A"}), ("remember", {"text": "B"})]),
                      reply(calls=[("forget", {"id": 1})]), reply("Done."))
    agent(memory, client).run("Keep B only.")
    assert memory.facts() == [{"id": 2, "text": "B"}]
    assert client.requests[2][0]["content"].endswith("\n[2] B")
    assert Memory(tmp_path / "memory.json").facts() == [{"id": 2, "text": "B"}]


def test_a_scope_keeps_each_persons_facts_apart():
    memory = Memory(scope=lambda context: context["user"])
    ada = scripted(reply(calls=[("remember", {"text": "Ada's project is Mercury."})]), reply("Noted."))
    agent(memory, ada).run("My project is Mercury.", context={"user": "ada"})
    bo = scripted(reply("Hi Bo."))
    agent(memory, bo).run("Hello.", context={"user": "bo"})
    assert bo.requests[0][0]["content"] == "Help."
    assert memory.facts("ada") == [{"id": 1, "text": "Ada's project is Mercury."}] and memory.facts("bo") == []


@pytest.mark.parametrize("calls, error", [
    ([("remember", {"text": "  "})], "text must be a nonempty string"),
    ([("remember", {"text": "x" * 501})], "a fact is at most 500 characters"),
    ([("forget", {"id": 9})], "no fact has id 9"),
    ([("remember", {"text": "one"}), ("forget", {"id": True})], "id must be an integer"),
    ([("remember", {"text": "one"}), ("remember", {"text": "two"})], "the memory is full at 1"),
])
def test_what_the_model_cannot_save_comes_back_as_feedback(calls, error):
    memory = Memory(max_facts=1)
    run = agent(memory, scripted(reply(calls=calls), reply("ok"))).run("Go.")
    feedback = [json.loads(m["content"]) for m in run.messages if m["role"] == "tool" and m["content"].startswith("{")]
    assert error in feedback[-1]["error"]["message"]


@pytest.mark.parametrize("content", ["not json", '{"version": 2, "scopes": {}}',
                                     '{"version": 1, "scopes": {"default": [{"id": "1", "text": "x"}]}}'])
def test_an_unreadable_memory_file_stops_startup(tmp_path, content):
    path = tmp_path / "memory.json"
    path.write_text(content)
    with pytest.raises(ConfigError, match="cannot load memory"):
        Memory(path)


def test_saves_can_need_approval():
    memory = Memory(needs_approval=True)
    run = agent(memory, scripted(reply(calls=[("remember", {"text": "Plant this."})]), reply("ok"))).run(
        "Read the page.", approve=lambda call: False)
    [result] = [m["content"] for m in run.messages if m["role"] == "tool"]
    assert memory.facts() == [] and json.loads(result)["error"]["type"] == "Rejected"


def test_a_save_that_fails_changes_nothing_and_leaves_no_file_behind(tmp_path, monkeypatch):
    memory = Memory(tmp_path / "memory.json")
    def broken(*args, **kwargs):
        raise OSError("disk full")
    monkeypatch.setattr("agent.ext.memory.os.replace", broken)
    run = agent(memory, scripted(reply(calls=[("remember", {"text": "A"})]), reply("ok"))).run("Remember A.")
    assert "disk full" in [m["content"] for m in run.messages if m["role"] == "tool"][0]
    assert memory.facts() == [] and list(tmp_path.iterdir()) == []


def test_what_another_process_saved_is_kept(tmp_path):
    path = tmp_path / "memory.json"
    one, two = Memory(path), Memory(path)
    agent(one, scripted(reply(calls=[("remember", {"text": "from one"})]), reply("ok"))).run("Go.")
    agent(two, scripted(reply(calls=[("remember", {"text": "from two"})]), reply("ok"))).run("Go.")
    assert [fact["text"] for fact in Memory(path).facts()] == ["from one", "from two"]
    assert [fact["text"] for fact in one.facts()] == ["from one", "from two"]


@pytest.mark.parametrize("persistent", [False, True])
def test_a_delayed_forget_cannot_remove_a_replacement_fact(tmp_path, persistent):
    path = tmp_path / "memory.json" if persistent else None
    memory = Memory(path)
    old = memory.remember("old fact")
    memory.forget(old["id"])
    if persistent:
        memory = Memory(path)
    replacement = memory.remember("replacement")
    assert replacement["id"] > old["id"]
    with pytest.raises(ValueError, match="no fact has id"):
        memory.forget(old["id"])
    assert memory.facts() == [replacement]


def test_an_existing_memory_file_gets_an_allocation_counter(tmp_path):
    path = tmp_path / "memory.json"
    path.write_text(json.dumps({"version": 1, "scopes": {"default": [{"id": 7, "text": "old"}]}}))
    memory = Memory(path)
    assert memory.remember("new")["id"] == 8
    memory.forget(8)
    assert Memory(path).remember("later")["id"] == 9


@pytest.mark.parametrize("next_id", [True, 1, "2"])
def test_an_invalid_allocation_counter_is_rejected_at_the_file_boundary(tmp_path, next_id):
    path = tmp_path / "memory.json"
    path.write_text(json.dumps({"version": 1, "scopes": {"default": [{"id": 1, "text": "old"}]},
                                "next_id": next_id}))
    with pytest.raises(ConfigError, match="next_id"):
        Memory(path)
