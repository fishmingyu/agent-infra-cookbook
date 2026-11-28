"""A transfer changes the role that answers from the next request, over the same history, and outlives storage."""

import json

import pytest

from agent import Agent, ConfigError, JSONSession, ScriptedClient, SQLiteSession, Tool, run_context
from agent.context.compaction import SUMMARY_PROMPT
from agent.ext.long_running.durable import DurableSession
from agent.ext.agents.handoffs import Handoffs, Role

BASE = "You help with expense reports."
NO_ARGUMENTS = {"type": "object", "properties": {}}


def reply(*calls, text=None):
    """One response: tool calls given as names, or as (name, arguments), or else the final text."""
    calls = [(call, {}) if isinstance(call, str) else call for call in calls]
    message = {"role": "assistant", "content": None if calls else text}
    if calls:
        message["tool_calls"] = [{"id": f"call-{name}-{index}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for index, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                       "usage": {"total_tokens": 3}})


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


def scripted(*replies):
    """A client answering in turn; `requests` keeps each request's system prompt, tool names and messages."""
    requests, replies = [], iter(replies)
    def respond(messages, tools=(), **params):
        messages = json.loads(json.dumps(messages))
        system = messages[0]["content"] if messages and messages[0]["role"] == "system" else ""
        requests.append({"system": system, "tools": [tool["function"]["name"] for tool in tools],
                         "messages": messages})
        return next(replies)
    client = ScriptedClient(respond, stream=lambda **kwargs: sse(respond(**kwargs)))
    client.requests = requests
    return client


def roles(ran=None):
    """The report assistant's three roles; `ran` collects the names of the role tools that ran."""
    ran = [] if ran is None else ran
    def read_policy():
        ran.append("read_policy")
        return "Hotel refunds need an itemised receipt."
    def add_to_draft(text):
        ran.append("add_to_draft")
        return {"month": "July", "lines": 1}
    return {
        "triage": Role("Send policy questions to policy and report changes to writer.", []),
        "policy": Role("Answer from the expense policy.", [Tool("read_policy", "Read the expense policy",
                                                                NO_ARGUMENTS, read_policy)]),
        "writer": Role("Write the July report.", [Tool("add_to_draft", "Add a line to the July draft", {
            "type": "object", "properties": {"text": {"type": "string"}}}, add_to_draft)], to=("policy",)),
    }


def agent(client, ran=None, **options):
    handoffs = Handoffs(roles(ran), start="triage", **options)
    return Agent(model="m", system_prompt=BASE, tools=handoffs.tools(), extensions=[handoffs], client=client,
                 compact_at=None)


def results(messages):
    return [json.loads(message["content"]) if message["content"].startswith("{") else message["content"]
            for message in messages if message["role"] == "tool"]


def test_the_next_request_carries_the_new_roles_section_and_tools_over_the_same_messages():
    client = scripted(reply("transfer_to_policy"), reply("read_policy"), reply(text="A receipt was missing."))
    result = agent(client).run("Why was my hotel refund rejected?")
    first, second, third = client.requests
    assert first["system"] == f"{BASE}\n\nSend policy questions to policy and report changes to writer."
    assert first["tools"] == ["transfer_to_policy", "transfer_to_writer"]
    assert second["system"] == f"{BASE}\n\nAnswer from the expense policy."
    assert second["tools"] == third["tools"] == ["read_policy", "transfer_to_triage", "transfer_to_writer"]
    # The history goes on as it was: the request, the transfer call and its result, nothing replaced.
    assert second["messages"][1:] == [*first["messages"][1:], *result.messages[2:4]]
    assert results(result.messages) == [{"from": "triage", "to": "policy"}, "Hotel refunds need an itemised receipt."]
    assert result.extension_state["handoffs"] == {"active": "policy", "handoffs": 1, "user_requests": 1}


def test_a_role_offers_only_the_roles_it_may_hand_to():
    client = scripted(reply("transfer_to_writer"), reply(text="Which line should I add?"))
    agent(client).run("Add the refund to the July report")
    assert client.requests[1]["tools"] == ["add_to_draft", "transfer_to_policy"]


def test_a_call_to_another_roles_tool_or_the_agents_own_is_answered_as_an_unknown_tool():
    ran = []
    client = scripted(reply("read_policy", "lookup"), reply(text="I cannot read it."))
    own = Tool("lookup", "Look something up", NO_ARGUMENTS, lambda: ran.append("lookup"))
    handoffs = Handoffs(roles(ran), start="triage")
    runtime = Agent(model="m", tools=[*handoffs.tools(), own], extensions=[handoffs], client=client,
                    compact_at=None)
    result = runtime.run("Why was my hotel refund rejected?")
    assert "lookup" not in client.requests[0]["tools"]
    assert [error["error"]["message"] for error in results(result.messages)] == [
        "unknown tool: read_policy", "unknown tool: lookup"]
    assert ran == []


def test_a_role_tool_runs_as_an_ordinary_tool_with_the_runs_own_context():
    seen = []
    def whoami():
        seen.append(run_context())
        run_context().request("handoffs.transfer", {"from": "triage", "to": "triage", "user_requests": 1})
    handoffs = Handoffs({"triage": Role("", [Tool("whoami", "Who asks", NO_ARGUMENTS, whoami)]),
                         "policy": Role("", [])}, start="triage")
    client = scripted(reply("whoami"), reply(text="Ana."))
    result = Agent(model="m", tools=handoffs.tools(), extensions=[handoffs], client=client, compact_at=None).run(
        "Who am I?", context={"user": "ana"})
    # Only a transfer tool is the extension's own: another tool sees the caller's context and cannot change roles.
    assert type(seen[0]) is dict and seen[0] == {"user": "ana"}
    assert results(result.messages)[0]["error"]["type"] == "AttributeError"
    assert result.extension_state["handoffs"]["active"] == "triage"


def test_the_new_role_applies_from_the_next_request_not_within_its_batch():
    ran = []
    client = scripted(reply("transfer_to_policy", "read_policy"), reply(text="Asking policy."))
    result = agent(client, ran).run("Why was my hotel refund rejected?")
    transfer, read = results(result.messages)
    assert transfer == {"from": "triage", "to": "policy"}
    assert read["error"]["message"] == "unknown tool: read_policy" and ran == []
    assert "read_policy" in client.requests[1]["tools"]


def test_the_first_transfer_in_a_batch_counts_and_a_later_one_is_refused_naming_who_took_over():
    client = scripted(reply("transfer_to_writer", "transfer_to_policy"), reply(text="Writing."))
    result = agent(client).run("Add the refund to the July report")
    taken, refused = results(result.messages)
    assert taken == {"from": "triage", "to": "writer"}
    assert refused["error"]["message"] == "writer took over earlier in this batch; only the first transfer counts"
    assert result.extension_state["handoffs"]["active"] == "writer"
    assert client.requests[1]["system"].endswith("Write the July report.")


def test_max_handoffs_refuses_a_transfer_past_the_limit_and_a_new_user_request_counts_again():
    session = JSONSession()
    client = scripted(reply("transfer_to_policy"), reply("transfer_to_triage"), reply("transfer_to_policy"),
                      reply(text="Triage answers."), reply("transfer_to_policy"), reply(text="Policy answers."))
    runtime = agent(client, max_handoffs=2)
    first = runtime.run("Why was my hotel refund rejected?", session=session)
    *_, refused = results(first.messages)
    assert refused["error"]["message"] == ("this request has been handed on 2 times, the most allowed; "
                                           "answer it as triage")
    assert first.extension_state["handoffs"] == {"active": "triage", "handoffs": 2, "user_requests": 1}
    second = runtime.run("And the taxi?", session=session)
    assert results(second.messages)[-1] == {"from": "triage", "to": "policy"}
    assert second.extension_state["handoffs"] == {"active": "policy", "handoffs": 1, "user_requests": 2}


@pytest.mark.parametrize("backend", ["json", "sqlite"])
def test_a_saved_session_resumes_with_the_active_role(tmp_path, backend):
    session = JSONSession() if backend == "json" else SQLiteSession(tmp_path / "sessions.db")
    agent(scripted(reply("transfer_to_policy"), reply(text="A receipt was missing."))).run(
        "Why was my hotel refund rejected?", session=session)
    if backend == "json":
        session.save(tmp_path / "session.json")
        reopened = JSONSession.load(tmp_path / "session.json")
    else:
        session.close()
        reopened = SQLiteSession(tmp_path / "sessions.db")
    client = scripted(reply(text="The taxi needs one too."))
    result = agent(client).run("And the taxi?", session=reopened)
    if backend == "sqlite":
        reopened.close()
    assert client.requests[0]["system"].endswith("Answer from the expense policy.")
    assert client.requests[0]["tools"] == ["read_policy", "transfer_to_triage", "transfer_to_writer"]
    assert result.extension_state["handoffs"]["active"] == "policy"


def test_a_durable_session_keeps_a_transfer_whose_batch_was_not_published(tmp_path):
    class StopPublish(DurableSession):
        def add_items(self, items):
            if items and items[0].get("tool_calls"):
                raise OSError("publication stopped")
            super().add_items(items)
    path = tmp_path / "durable.sqlite"
    with StopPublish(path) as session:
        session.submit("refund", "Why was my hotel refund rejected?")
        with pytest.raises(OSError, match="publication stopped"):
            session.resume(agent(scripted(reply("transfer_to_policy"))))
    with DurableSession(path) as session:
        client = scripted(reply(text="A receipt was missing."))
        result = session.resume(agent(client))
        # The saved transfer is published with its state, not run again, and the next request is policy's.
        assert results(result.messages) == [{"from": "triage", "to": "policy"}]
        assert client.requests[0]["system"].endswith("Answer from the expense policy.")
        assert result.extension_state["handoffs"] == {"active": "policy", "handoffs": 1, "user_requests": 1}


def test_after_compaction_the_role_is_kept_though_the_transfer_is_summarized_away():
    session = JSONSession()
    agent(scripted(reply("transfer_to_policy"), reply(text="A receipt was missing. " * 60))).run(
        "Why was my hotel refund rejected? " * 30, session=session)
    summaries = []
    def summarize(messages, **options):
        assert messages[0] == {"role": "system", "content": SUMMARY_PROMPT}
        summaries.append(messages)
        return reply(text="The hotel refund lacked a receipt.")
    assert Agent(model="m", context_window=1000).compact(session, client=ScriptedClient(summarize))
    client = scripted(reply(text="The taxi needs one too."))
    agent(client).run("And the taxi?", session=session)
    sent = json.dumps(client.requests[0]["messages"])
    assert summaries and "transfer_to_policy" not in sent and "The hotel refund lacked a receipt." in sent
    assert client.requests[0]["system"].endswith("Answer from the expense policy.")
    assert client.requests[0]["tools"] == ["read_policy", "transfer_to_triage", "transfer_to_writer"]


def test_streaming_and_synchronous_runs_leave_the_same_history_and_state():
    def run(stream):
        session = JSONSession()
        client = scripted(reply("transfer_to_policy", "transfer_to_writer"), reply("read_policy"),
                          reply(text="A receipt was missing."))
        runtime = agent(client)
        if stream:
            events = list(runtime.run_stream("Why was my hotel refund rejected?", session=session))
            result = events[-1]["result"]
        else:
            result = runtime.run("Why was my hotel refund rejected?", session=session)
        return session.get_log(), result.messages, result.extension_state, client.requests
    assert run(stream=True) == run(stream=False)


def test_a_saved_active_role_that_is_no_longer_a_role_stops_before_the_request():
    session = JSONSession()
    agent(scripted(reply("transfer_to_policy"), reply(text="A receipt was missing."))).run(
        "Why was my hotel refund rejected?", session=session)
    client = scripted()
    others = {name: role for name, role in roles().items() if name != "policy"}
    others["writer"] = Role("Write the July report.", [], to=("triage",))
    handoffs = Handoffs(others, start="triage")
    runtime = Agent(model="m", tools=handoffs.tools(), extensions=[handoffs], client=client, compact_at=None)
    with pytest.raises(ConfigError, match="active role 'policy' is not one of the roles"):
        runtime.run("And the taxi?", session=session)
    assert client.requests == []


@pytest.mark.parametrize("options, error", [
    ({"roles": {}}, "at least one role"),
    ({"roles": {"two words": Role("", [])}}, "role name 'two words'"),
    ({"roles": {"a" * 53: Role("", [])}}, "must be 1-52"),
    ({"roles": {"triage": Role("", [], to=("policy",))}}, "role triage hands to 'policy', which is not another role"),
    ({"roles": {"triage": Role("", [], to=("triage",))}}, "which is not another role"),
    ({"roles": {"triage": Role("", [Tool("transfer_to_triage", "", NO_ARGUMENTS, lambda: None)])}},
     "named like a transfer tool: transfer_to_triage"),
    ({"roles": {"triage": Role("", [Tool("x", "One", NO_ARGUMENTS, print)]),
                "policy": Role("", [Tool("x", "Another", NO_ARGUMENTS, print)])}}, "two different tools are named x"),
    ({"start": "policy"}, "start 'policy' is not a role"),
    ({"max_handoffs": 0}, "max_handoffs must be a positive integer"),
])
def test_construction_checks_raise_value_error(options, error):
    arguments = {"roles": {"triage": Role("", [])}, "start": "triage", **options}
    with pytest.raises(ValueError, match=error):
        Handoffs(arguments.pop("roles"), **arguments)


def test_a_tool_two_roles_share_is_registered_once_and_offered_to_both():
    read = Tool("read_policy", "Read the expense policy", NO_ARGUMENTS, lambda: "Receipts are needed.")
    handoffs = Handoffs({"policy": Role("", [read]), "writer": Role("", [read])}, start="policy")
    client = scripted(reply("transfer_to_writer"), reply(text="Done."))
    Agent(model="m", tools=handoffs.tools(), extensions=[handoffs], client=client, compact_at=None).run("Go")
    assert handoffs.tools() == [read]
    assert [request["tools"] for request in client.requests] == [["read_policy", "transfer_to_writer"],
                                                                ["read_policy", "transfer_to_policy"]]


@pytest.mark.parametrize("consent", [False, True])
def test_a_transfer_that_started_without_a_saved_result_runs_again_only_with_replay_consent(tmp_path, consent):
    # The process dies after the transfer started and before its result was stored. Without consent the call is
    # answered as interrupted and the role stays; with the transfer names in replay_safe it runs again.
    from agent.ext.long_running.durable import DurableSession
    path = tmp_path / "durable.sqlite"
    names = [f"transfer_to_{name}" for name in ("triage", "policy", "writer")] if consent else []
    class Crash(DurableSession):
        def record(self, call, message):
            if call["function"]["name"].startswith("transfer_to_"):
                raise OSError("process died")
            return super().record(call, message)
    with Crash(path, replay_safe=names) as session:
        session.submit("r", "Why was my hotel refund rejected?")
        with pytest.raises(OSError):
            session.resume(agent(scripted(reply("transfer_to_policy"))))
    with DurableSession(path, replay_safe=names) as session:
        result = session.resume(agent(scripted(reply(text="answer"))))
    assert result.extension_state["handoffs"]["active"] == ("policy" if consent else "triage")
    answered = [message["content"] for message in result.messages if message["role"] == "tool"][-1]
    assert ("Interrupted" in answered) is not consent
