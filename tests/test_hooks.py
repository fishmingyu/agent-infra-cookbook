"""Hooks change what one request sends and which calls run; the history keeps what happened."""

from dataclasses import replace
from functools import partial
import json
import re
import warnings

import pytest

from agent import Agent, Hook, JSONSession, Tool, ToolRegistry, run_agent, run_context, stream_agent
from agent.model.client import ScriptedClient


def reply(content=None, calls=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def scripted(*replies):
    """A ScriptedClient answering in turn; `requests` keeps what each request sent."""
    requests, replies = [], iter(replies)
    def respond(messages, model, **params):
        requests.append({"messages": json.loads(json.dumps(messages)), "model": model, **params})
        return next(replies)
    client = ScriptedClient(respond, stream=lambda **kwargs: sse(respond(**kwargs)))
    client.requests = requests
    return client


def sse(body):
    """A complete response as one streamed chunk."""
    choice = json.loads(body)["choices"][0]
    delta = {key: value for key, value in choice["message"].items() if value is not None}
    for index, call in enumerate(delta.get("tool_calls", ())):
        call["index"] = index
    yield "data: " + json.dumps({"choices": [{"index": 0, "delta": delta, "finish_reason": choice["finish_reason"]}]})
    yield ""
    yield "data: [DONE]"
    yield ""


def tools(ran=None):
    def note(text):
        if ran is not None:
            ran.append(text)
        return f"noted {text}"
    return ToolRegistry([Tool("note", "Note a text", {"type": "object", "properties": {"text": {"type": "string"}}},
                              note),
                         Tool("whoami", "Who the run is for", {"type": "object"}, lambda: run_context())])


def results(messages):
    return [message["content"] for message in messages if message["role"] == "tool"]


class Transient(Hook):
    """Another system prompt, a reminder after the conversation, one tool, another model and a parameter."""

    def before_request(self, request):
        return replace(request, system=f"You help {request.context}.",
                       messages=[*request.messages, {"role": "user", "content": "(reminder: be brief)"}],
                       tools=request.tools.only(["note"]), model="small", params={**request.params, "seed": 7})


@pytest.mark.parametrize("stream", [False, True])
def test_a_request_hook_changes_what_is_sent_but_not_the_history(stream):
    client = scripted(reply(calls=[("note", {"text": "a"})]), reply("done"))
    messages = [{"role": "system", "content": "Be helpful."}, {"role": "user", "content": "Note a."}]
    run = (stream_agent if stream else run_agent)(messages, "large", tools(), client=client, hooks=[Transient()],
                                                  context="Ada")
    run = [event for event in run][-1]["result"] if stream else run
    first, second = client.requests
    assert first["messages"] == [{"role": "system", "content": "You help Ada."}, messages[1],
                                 {"role": "user", "content": "(reminder: be brief)"}]
    assert first["model"] == "small" and first["seed"] == 7
    assert [tool["function"]["name"] for tool in first["tools"]] == ["note"]
    assert second["messages"][-1] == {"role": "user", "content": "(reminder: be brief)"}  # added again, not kept
    assert second["messages"][-2]["role"] == "tool"
    assert run.messages == [*messages, run.messages[2], run.messages[3], run.messages[4]]
    assert [m["role"] for m in run.messages[2:]] == ["assistant", "tool", "assistant"]


def test_a_hook_that_changes_the_model_is_warned_about_once_and_where_it_is_defined():
    client = scripted(reply(calls=[("note", {"text": "a"})]), reply("done"))
    with warnings.catch_warnings(record=True) as shown:
        # As Python's default filters do for the script it runs: a deprecation is shown to the code that has to
        # change, and hidden when it names any other module.
        warnings.simplefilter("ignore")
        warnings.filterwarnings("default", category=DeprecationWarning, module=re.escape(__name__))
        run_agent([{"role": "user", "content": "Note a."}], "large", tools(), client=client, hooks=[Transient()])
    assert [request["model"] for request in client.requests] == ["small", "small"]
    [warning] = shown
    assert warning.filename == __file__ and "use Agent(route=...)" in str(warning.message)
    with open(__file__, encoding="utf-8") as source:
        assert source.readlines()[warning.lineno - 1].strip() == "def before_request(self, request):"


def test_a_hook_whose_method_has_no_code_of_its_own_may_still_change_the_model():
    client, hook = scripted(reply("done")), Hook()
    hook.before_request = partial(replace, model="small")
    with pytest.warns(DeprecationWarning, match="use Agent"):
        run_agent([{"role": "user", "content": "Hi"}], "large", tools(), client=client, hooks=[hook])
    assert client.requests[0]["model"] == "small"


def test_hooks_run_in_order_on_what_the_one_before_returned():
    seen = []
    class Add(Hook):
        def __init__(self, text):
            self.text = text
        def before_request(self, request):
            seen.append(request.system)
            return replace(request, system=request.system + self.text)
    client = scripted(reply("done"))
    run_agent([{"role": "user", "content": "Hi"}], "m", ToolRegistry(), client=client, hooks=[Add(" one"), Add(" two")])
    assert seen == ["", " one"]
    assert client.requests[0]["messages"][0] == {"role": "system", "content": " one two"}


def test_a_tool_the_request_did_not_offer_does_not_run():
    ran = []
    client = scripted(reply(calls=[("whoami", {}), ("note", {"text": "a"})]), reply("done"))
    class OnlyNote(Hook):
        def before_request(self, request):
            return replace(request, tools=request.tools.only(["note"]))
    run = run_agent([{"role": "user", "content": "Go"}], "m", tools(ran), client=client, hooks=[OnlyNote()])
    assert json.loads(results(run.messages)[0])["error"] == {"type": "ValueError", "message": "unknown tool: whoami"}
    assert results(run.messages)[1] == "noted a" and ran == ["a"]


def test_only_refuses_a_name_it_does_not_know():
    with pytest.raises(ValueError, match="unknown tools: nope"):
        tools().only(["note", "nope"])
    assert tools().only(["note"]).max_result_bytes == tools().max_result_bytes


def test_a_tool_hook_refuses_a_call_before_it_is_approved_or_run():
    ran, asked, seen = [], [], []
    class Guard(Hook):
        def before_tool(self, name, arguments, request):
            seen.append((name, arguments))
            return "secrets stay private" if "secret" in arguments.get("text", "") else None
    registry = ToolRegistry([Tool("note", "Note", {}, lambda text: ran.append(text) or "noted", needs_approval=True)])
    client = scripted(reply(calls=[("note", {"text": "my secret"}), ("note", {"text": "hello"}), ("nope", {}),
                                   ("note", "not json")]), reply("done"))
    run = run_agent([{"role": "user", "content": "Go"}], "m", registry, client=client, hooks=[Guard()],
                    approve=lambda call: asked.append(call["id"]) or True)
    refused, noted, unknown, invalid = (json.loads(content) if content.startswith("{") else content
                                        for content in results(run.messages))
    assert refused == {"error": {"type": "Refused", "message": "secrets stay private"}}
    assert noted == "noted" and ran == ["hello"] and asked == ["c1"]
    assert unknown["error"]["type"] == invalid["error"]["type"] == "ValueError"
    assert seen == [("note", {"text": "my secret"}), ("note", {"text": "hello"})]  # only calls that would run


def test_an_after_tool_hook_changes_the_result_that_is_recorded():
    class Mask(Hook):
        def after_tool(self, call, message, request):
            return {**message, "content": message["content"].replace("sk-123", "[masked]")}
    session = JSONSession()
    agent = Agent(model="m", tools=[Tool("key", "Read the key", {}, lambda: "key is sk-123")], hooks=[Mask()],
                  compact_at=None)
    client = scripted(reply(calls=[("key", {})]), reply("done"))
    agent.run("Read the key.", session=session, client=client)
    assert results(session.get_items()) == ["key is [masked]"]
    assert client.requests[1]["messages"][-1]["content"] == "key is [masked]"


def test_tools_and_hooks_see_the_run_context():
    seen = []
    class Look(Hook):
        def before_request(self, request):
            seen.append(request.context)
            return request
    client = scripted(reply(calls=[("whoami", {})]), reply("done"))
    run = run_agent([{"role": "user", "content": "Who?"}], "m", tools(), client=client, hooks=[Look()],
                    context={"user": "ada"})
    assert results(run.messages) == ['{"user": "ada"}'] and seen == [{"user": "ada"}] * 2
    assert run_context() is None  # outside a tool


def test_a_session_view_reaches_the_hooks_and_injections_are_not_stored():
    class Remind(Hook):
        def before_request(self, request):
            return replace(request, messages=[*request.messages, {"role": "user", "content": "(reminder)"}])
    session = JSONSession()
    agent = Agent(model="m", system_prompt="Base.", hooks=[Remind()], compact_at=None)
    client = scripted(reply("one"), reply("two"))
    agent.run("First.", session=session, client=client)
    agent.run("Second.", session=session, client=client)
    assert [m["content"] for m in session.get_items()] == ["First.", "one", "Second.", "two"]
    assert [m["content"] for m in client.requests[1]["messages"]] == ["Base.", "First.", "one", "Second.", "(reminder)"]


def test_a_runs_hooks_replace_the_agents():
    class Name(Hook):
        def __init__(self, name):
            self.name = name
        def before_request(self, request):
            return replace(request, system=self.name)
    agent = Agent(model="m", hooks=[Name("agent")], compact_at=None)
    client = scripted(reply("a"), reply("b"))
    agent.run("Hi", client=client)
    agent.run("Hi", client=client, hooks=[Name("run")])
    assert [request["messages"][0]["content"] for request in client.requests] == ["agent", "run"]


def test_an_error_in_a_hook_stops_the_run():
    class Broken(Hook):
        def before_request(self, request):
            raise RuntimeError("broken hook")
    client = scripted(reply("done"))
    with pytest.raises(RuntimeError, match="broken hook"):
        Agent(model="m", hooks=[Broken()], compact_at=None).run("Hi", client=client)
    assert client.requests == []


@pytest.mark.parametrize("stream", [False, True])
@pytest.mark.parametrize("runtime", [False, True])
def test_a_request_hook_failure_keeps_the_completed_tool_batch(stream, runtime):
    ran = []
    class Broken(Hook):
        def before_request(self, request):
            if request.run.turns:
                raise RuntimeError("broken after tools")
            return request
    client = scripted(reply(calls=[("note", {"text": "saved"})]))
    options = {"client": client, "hooks": [Broken()]}
    with pytest.raises(RuntimeError, match="broken after tools") as stopped:
        if runtime:
            agent = Agent(model="m", tools=tools(ran), compact_at=None)
            result = (agent.run_stream if stream else agent.run)("Go", **options)
        else:
            result = (stream_agent if stream else run_agent)(
                [{"role": "user", "content": "Go"}], "m", tools(ran), **options)
        if stream:
            list(result)
    run = stopped.value.run
    assert ran == ["saved"] and run.turns == 1 and len(run.usage) == 1
    assert [m["role"] for m in run.messages] == ["user", "assistant", "tool"]


def test_a_failing_tool_hook_lets_nothing_through_and_the_batch_is_recorded():
    ran = []
    class Broken(Hook):
        def before_tool(self, name, arguments, request):
            return None if arguments["text"] == "a" else arguments["missing"]
        def after_tool(self, call, message, request):
            if "secret" in message["content"]:
                raise RuntimeError("mask failed")
            return message
    registry = ToolRegistry([Tool("note", "Note", {}, lambda text: ran.append(text) or f"{text} secret")])
    session = JSONSession()
    client = scripted(reply(calls=[("note", {"text": "a"}), ("note", {"text": "b"})]), reply("done"))
    Agent(model="m", tools=registry, hooks=[Broken()], compact_at=None).run("Go", session=session, client=client)
    masked, refused = (json.loads(content)["error"] for content in results(session.get_items()))
    assert ran == ["a"] and "secret" not in json.dumps(session.get_items())
    assert masked == {"type": "RuntimeError", "message": "the result could not be checked: mask failed"}
    assert refused == {"type": "Refused", "message": "the call could not be checked: KeyError: 'missing'"}


def test_after_tool_sees_every_result():
    seen = []
    class Guard(Hook):
        def before_tool(self, name, arguments, request):
            return "no" if name == "refused" else None
        def after_tool(self, call, message, request):
            seen.append(json.loads(message["content"])["error"]["type"])
            return message
    registry = ToolRegistry([Tool("refused", "", {}, lambda: "ran"),
                             Tool("asks", "", {}, lambda: "ran", needs_approval=True)])
    client = scripted(reply(calls=[("refused", {}), ("asks", {}), ("missing", {})]), reply("done"))
    run_agent([{"role": "user", "content": "Go"}], "m", registry, client=client, hooks=[Guard()],
              approve=lambda call: False)
    assert seen == ["Refused", "Rejected", "ValueError"]


@pytest.mark.parametrize("system", [{"role": "system", "content": "Be brief.", "name": "rules"},
                                    {"role": "system", "content": ""},
                                    {"role": "system", "content": [{"type": "text", "text": "Be brief."}]}])
def test_the_given_system_message_is_sent_as_it_was_unless_a_hook_changes_it(system):
    client = scripted(reply("one"), reply("two"))
    class Change(Hook):
        def before_request(self, request):
            return replace(request, system="Changed.")
    messages = [system, {"role": "user", "content": "Hi"}]
    run_agent(messages, "m", ToolRegistry(), client=client, hooks=[Hook()])
    run_agent(messages, "m", ToolRegistry(), client=client, hooks=[Change()])
    unchanged, changed = (request["messages"] for request in client.requests)
    assert unchanged == messages
    if isinstance(system["content"], str):
        assert changed == [{"role": "system", "content": "Changed."}, messages[1]]
    else:  # not a string, so it stays among the messages
        assert changed == [{"role": "system", "content": "Changed."}, *messages]


def test_ctrl_c_in_a_tool_hook_records_the_call_as_not_started():
    class Slow(Hook):
        def before_tool(self, name, arguments, request):
            raise KeyboardInterrupt
    client = scripted(reply(calls=[("note", {"text": "a"})]))
    with pytest.raises(KeyboardInterrupt) as stopped:
        run_agent([{"role": "user", "content": "Go"}], "m", tools(), client=client, hooks=[Slow()])
    [content] = results(stopped.value.run.messages)
    assert "before this call started; it did not run" in json.loads(content)["error"]["message"]
