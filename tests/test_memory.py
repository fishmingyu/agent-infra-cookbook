"""Long-term memory: facts saved with tools, kept in a file, listed as each later conversation of their scope starts."""

import json

import pytest

from agent import Agent, ConfigError, JSONSession
from agent.ext.memory import HEADING, Memory
from agent.loop import Request, Run
from agent.model.client import ScriptedClient
from agent.tools.registry import ToolRegistry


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

    assert not any(HEADING in str(message.get("content")) for request in first.requests for message in request)

    later = scripted(reply("Hi."))
    agent(Memory(path), later).run("Hello.", session=JSONSession())  # a new process reads the file
    assert later.requests[0][:2] == [{"role": "system", "content": "Help."},  # the system prompt stays as it is
                                     {"role": "user", "content": f"{HEADING}\n[1] Ada prefers short answers."}]
    assert json.loads(path.read_text()) == {"version": 1, "scopes": {"default": [
        {"id": 1, "text": "Ada prefers short answers."}]}, "next_id": 2}
    assert [p.name for p in tmp_path.iterdir()] == ["memory.json"]  # no temporary file left behind


def test_a_forgotten_fact_is_not_listed_in_the_next_conversation(tmp_path):
    memory = Memory(tmp_path / "memory.json")
    client = scripted(reply(calls=[("remember", {"text": "A"}), ("remember", {"text": "B"})]),
                      reply(calls=[("forget", {"id": 1})]), reply("Done."))
    agent(memory, client).run("Keep B only.")
    assert memory.facts() == [{"id": 2, "text": "B"}]
    later = scripted(reply("Hi."))
    agent(memory, later).run("Hello.", session=JSONSession())
    assert later.requests[0][1] == {"role": "user", "content": f"{HEADING}\n[2] B"}
    assert Memory(tmp_path / "memory.json").facts() == [{"id": 2, "text": "B"}]


def call(id, name, arguments):
    return {"role": "assistant", "content": None, "tool_calls": [{"id": id, "type": "function", "function": {
        "name": name, "arguments": json.dumps(arguments)}}]}


def result(id, value):
    return {"role": "tool", "tool_call_id": id, "content": json.dumps(value)}


def test_the_list_holds_the_facts_as_they_stood_when_the_messages_began():
    memory = Memory()
    memory.remember("Ada prefers short answers.")
    def listed(*messages, hook=None):
        request = Request("Help.", list(messages), ToolRegistry(), "m", {}, Run(messages=[]))
        sent = (hook or memory.hook()).before_request(request).messages
        return sent[0]["content"].removeprefix(HEADING).strip() if len(sent) > len(messages) else None
    user, more = {"role": "user", "content": "Hi."}, {"role": "user", "content": "And?"}
    assert listed(user) == "[1] Ada prefers short answers."
    saved = memory.remember("Ada drinks tea.")
    talk = [user, call("c1", "remember", {"text": "Ada drinks tea."}), result("c1", saved), more]
    assert listed(*talk) == "[1] Ada prefers short answers."  # the model sees the save as its call
    forgot = memory.forget(1)
    talk += [call("c2", "forget", {"id": 1}), result("c2", forgot), more]
    assert listed(*talk) == "[1] Ada prefers short answers."  # still the list the conversation started with
    assert listed(*talk, hook=memory.hook()) == listed(*talk)  # nothing kept between requests: a restart agrees
    summary = {"role": "user", "content": "Summary of the conversation so far."}
    assert listed(summary, more) == "[2] Ada drinks tea."  # a compaction replaced the start: the facts as now
    assert listed({"role": "user", "content": "New."}) == "[2] Ada drinks tea."  # so does a new conversation


def test_the_list_stays_the_same_across_runs_of_one_session_with_the_extension():
    memory, requests = Memory(), []
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        if messages[-1] == {"role": "user", "content": "I like tea."}:
            return reply(calls=[("remember", {"text": "Ada likes tea."})])
        return reply("Noted.")
    agent = Agent(model="m", client=ScriptedClient(respond), extensions=[memory], system_prompt="Help.",
                  compact_at=None)
    session = JSONSession()
    agent.run("I like tea.", session=session)
    agent.run("And now?", session=session)  # a new run builds its extensions again
    assert not any(HEADING in str(message.get("content")) for request in requests for message in request)
    later = []
    Agent(model="m", client=ScriptedClient(lambda messages, **kwargs: later.append(messages) or reply("Hi.")),
          extensions=[memory], system_prompt="Help.", compact_at=None).run("Hello.", session=JSONSession())
    assert later[0][1] == {"role": "user", "content": f"{HEADING}\n[1] Ada likes tea."}


def test_a_session_continued_for_another_scope_does_not_list_what_the_first_one_forgot():
    memory = Memory(scope=lambda context: context["user"])
    ada = scripted(reply(calls=[("remember", {"text": "Ada's diagnosis is X."})]), reply(calls=[("forget", {"id": 1})]),
                   reply("Done."))
    talk = agent(memory, ada).run("Note it, then drop it.", context={"user": "ada"}).messages
    request = Request("Help.", list(talk), ToolRegistry(), "m", {}, Run(messages=[]), context={"user": "bo"})
    assert memory.hook().before_request(request).messages == talk  # nothing listed for Bo


def test_forget_keeps_the_scope_out_of_the_conversation_and_its_list_to_that_scope(tmp_path):
    path, ada, bo = tmp_path / "memory.json", {"user": "ada@example.com"}, {"user": "bo@example.com"}
    memory = Memory(path, scope=lambda context: context["user"])
    agent(memory, scripted(reply(calls=[("remember", {"text": "Ada's diagnosis is X."})]), reply("Noted."))).run(
        "Note my diagnosis.", context=ada, session=JSONSession())
    session, talk = JSONSession(), scripted(reply(calls=[("forget", {"id": 1})]), reply("Forgotten."), reply("Sure."))
    agent(memory, talk).run("Forget my diagnosis.", context=ada, session=session)
    reopened = Memory(path, scope=lambda context: context["user"])  # a new process reads the file and its key
    agent(reopened, talk).run("Thanks.", context=ada, session=session)
    assert "ada@example.com" not in json.dumps(session.get_items())  # the run's context is not stored
    listed = {"role": "user", "content": f"{HEADING}\n[1] Ada's diagnosis is X."}
    assert [request[1] for request in talk.requests] == [listed] * 3  # one list through the conversation
    other = scripted(reply("Hi Bo."))
    agent(reopened, other).run("Hello.", context=bo, session=session)
    assert not any(HEADING in str(message.get("content")) for message in other.requests[0])
    items = session.get_items()
    at = next(i for i, message in enumerate(items) if message["role"] == "tool")
    def first(*messages):
        request = Request("Help.", list(messages), ToolRegistry(), "m", {}, Run(messages=[]), context=ada)
        return reopened.hook().before_request(request).messages[0]
    assert first(items[at - 1], items[at]) == listed  # the call and its receipt
    edited = {**items[at], "content": items[at]["content"].replace("X.", "Y.")}
    assert first(items[at - 1], edited) == items[at - 1]  # the receipt covers the text too: nothing is listed


def test_a_scope_keeps_each_persons_facts_apart():
    memory = Memory(scope=lambda context: context["user"])
    ada = scripted(reply(calls=[("remember", {"text": "Ada's project is Mercury."})]), reply("Noted."))
    agent(memory, ada).run("My project is Mercury.", context={"user": "ada"})
    bo = scripted(reply("Hi Bo."))
    agent(memory, bo).run("Hello.", context={"user": "bo"})
    assert bo.requests[0] == [{"role": "system", "content": "Help."}, {"role": "user", "content": "Hello."}]
    assert memory.facts("ada") == [{"id": 1, "text": "Ada's project is Mercury."}] and memory.facts("bo") == []


@pytest.mark.parametrize("calls, error", [
    ([("remember", {"text": "  "})], "text must be a nonempty string"),
    ([("remember", {"text": "x" * 501})], "a fact is at most 500 characters"),
    ([("forget", {"id": 9})], "no fact has id 9"),
    ([("remember", {"text": "one"}), ("forget", {"id": 1}), ("forget", {"id": 1})],
     "no fact has id 1; one forgotten in this conversation stays listed until it ends"),
    ([("remember", {"text": "one"}), ("forget", {"id": True})], "id must be an integer"),
    ([("remember", {"text": "one"}), ("remember", {"text": "two"})], "the memory is full at 1"),
])
def test_what_the_model_cannot_save_comes_back_as_feedback(calls, error):
    memory = Memory(max_facts=1)
    run = agent(memory, scripted(reply(calls=calls), reply("ok"))).run("Go.")
    feedback = [json.loads(m["content"]) for m in run.messages if m["role"] == "tool" and m["content"].startswith("{")]
    assert error in feedback[-1]["error"]["message"]


@pytest.mark.parametrize("content", ["not json", '{"version": 2, "scopes": {}}',
                                     '{"version": 1, "scopes": {"default": [{"id": "1", "text": "x"}]}}',
                                     '{"version": 1, "scopes": {}, "key": 5}'])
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
