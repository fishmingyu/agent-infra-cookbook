"""A2A: an Agent served over JSON-RPC on a local HTTP server, and reached from its card as a remote agent and a
child."""

import json
import threading
import time
import urllib.request

import pytest

from agent import Agent, AgentError, Cancelled, ConfigError, Tool
from agent.errors import APIConnectionError, APIStatusError
from agent.ext.agents.a2a import A2AError, A2AServer, RemoteAgent, artifact_text
from agent.ext.agents.subagents import Subagent, Subagents
from agent.model.client import ScriptedClient
from agent.tools.registry import cancel_requested


def reply(content=None, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def echo_agent(**options):
    """Answers each user message with how many user messages its conversation holds, and the last one."""
    def respond(messages, **kwargs):
        users = [m["content"] for m in messages if m["role"] == "user"]
        return reply(f"{len(users)}: {users[-1]}")
    return Agent(model="offline", client=ScriptedClient(respond), compact_at=None, **options)


def tool_agent(tool: Tool):
    """Calls `tool` once, then answers with its result."""
    def respond(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            return reply(f"tool said {messages[-1]['content']}")
        return reply(calls=[(tool.name, {})])
    return Agent(model="offline", tools=[tool], client=ScriptedClient(respond), compact_at=None)


@pytest.fixture
def serve():
    servers = []
    def start(agent, **options):
        server = A2AServer(agent, name="helper", description="Helps.", **options)
        server.start()
        servers.append(server)
        return server
    yield start
    for server in servers:
        server.close()


def rpc(server, method, params=None, *, version="1.0", body=None, headers=None):
    """One raw JSON-RPC request, as any client would send it; the decoded answer."""
    data = body if body is not None else json.dumps({"jsonrpc": "2.0", "id": 7, "method": method,
                                                     "params": params or {}}).encode()
    request = urllib.request.Request(server.url + "/a2a", data=data, method="POST", headers={
        "Content-Type": "application/json", **({"A2A-Version": version} if version else {}), **(headers or {})})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read())


def message(text, **ids):
    return {"message": {"messageId": "m1", "role": "ROLE_USER", "parts": [{"text": text}], **ids}}


def test_the_card_names_the_agent_its_skills_and_its_json_rpc_interface(serve):
    skill = {"id": "sum", "name": "Sums", "description": "Adds numbers.", "tags": ["math"]}
    server = serve(echo_agent(), skills=[skill])
    with urllib.request.urlopen(server.url + "/.well-known/agent-card.json") as response:
        card = json.loads(response.read())
    assert card["name"] == "helper" and card["skills"] == [skill] and card["version"] == "1.0.0"
    assert card["supportedInterfaces"] == [{"url": server.url + "/a2a", "protocolBinding": "JSONRPC",
                                            "protocolVersion": "1.0"}]
    assert card["capabilities"] == {"streaming": True, "pushNotifications": False, "extendedAgentCard": False}
    assert card["defaultInputModes"] == card["defaultOutputModes"] == ["text/plain"]


def test_a_message_gets_a_completed_task_with_the_answer_as_its_artifact(serve):
    task = rpc(serve(echo_agent()), "SendMessage", message("hello"))["result"]["task"]
    assert task["status"]["state"] == "TASK_STATE_COMPLETED" and task["status"]["timestamp"].endswith("Z")
    assert task["artifacts"][0]["parts"] == [{"text": "1: hello", "mediaType": "text/plain"}]
    assert [m["role"] for m in task["history"]] == ["ROLE_USER", "ROLE_AGENT"]
    assert all(m["taskId"] == task["id"] and m["contextId"] == task["contextId"] for m in task["history"])


def test_a_message_in_the_same_context_continues_its_conversation(serve):
    remote = RemoteAgent(serve(echo_agent()).url)
    first = remote.send("one")["task"]
    second = remote.send("two", context_id=first["contextId"])["task"]
    other = remote.send("three")["task"]
    assert artifact_text(first) == "1: one" and artifact_text(second) == "2: two" and artifact_text(other) == "1: three"
    assert second["id"] != first["id"] and other["contextId"] != first["contextId"]


@pytest.mark.parametrize("call, code", [
    (dict(method="SendMessage", params=message("hi"), version=None), -32009),
    (dict(method="SendMessage", params=message("hi"), version="0.3"), -32009),
    (dict(method="Unknown"), -32601),
    (dict(method="CreateTaskPushNotificationConfig", params={"taskId": "x", "url": "https://a"}), -32003),
    (dict(method="GetExtendedAgentCard"), -32007),
    (dict(method="GetTask", params={"id": "missing"}), -32001),
    (dict(method="SendMessage", params={"message": {"messageId": "m", "role": "ROLE_USER",
                                                    "parts": [{"url": "https://a/f.pdf"}]}}), -32005),
    (dict(method="SendMessage", params={"message": {"role": "ROLE_USER", "parts": [{"text": "x"}]}}), -32602),
    (dict(method="SendMessage", params=message("hi", taskId="missing")), -32001),
    (dict(method=None, body=b"{not json"), -32700),
    (dict(method=None, body=b'{"jsonrpc": "2.0", "method": "GetTask"}'), -32600),
])
def test_requests_the_agent_cannot_take_get_the_protocols_errors(serve, call, code):
    answer = rpc(serve(echo_agent()), call.pop("method"), call.pop("params", None), **call)
    assert answer["error"]["code"] == code
    if -32009 <= code <= -32001:  # an A2A error names its reason
        assert answer["error"]["data"][0]["domain"] == "a2a-protocol.org"


def test_a_message_to_a_finished_task_is_refused(serve):
    server = serve(echo_agent())
    task = rpc(server, "SendMessage", message("hi"))["result"]["task"]
    assert rpc(server, "SendMessage", message("again", taskId=task["id"]))["error"]["code"] == -32004


def test_text_cut_inside_an_emoji_still_gets_an_answer(serve):
    server = serve(echo_agent())
    task = rpc(server, "SendMessage", message("cut \ud83d"))["result"]["task"]
    assert artifact_text(task) == "1: cut \ufffd"  # the agent's own text is whole
    assert task["history"][0]["parts"] == [{"text": "cut \ud83d"}]  # the client's comes back as it was sent
    assert rpc(server, "GetTask", {"id": task["id"]})["result"] == task
    read = RemoteAgent(server.url).get_task(task["id"])  # what this client reads is whole, whoever wrote it
    assert read["history"][0]["parts"] == [{"text": "cut \ufffd"}]


def gated():
    """A tool that waits for `gate`, or for the run's cancel; and the event it sets once it is running."""
    gate, running = threading.Event(), threading.Event()
    def wait():
        running.set()
        while not gate.wait(0.01):
            if cancel_requested():
                return "stopped"
        return "opened"
    return Tool("wait", "Wait.", {"type": "object", "properties": {}}, wait), gate, running


def test_return_immediately_answers_at_once_and_get_task_follows_the_task(serve):
    tool, gate, running = gated()
    remote = RemoteAgent(serve(tool_agent(tool)).url)
    task = remote.send("go", return_immediately=True)["task"]
    assert task["status"]["state"] in ("TASK_STATE_SUBMITTED", "TASK_STATE_WORKING")
    running.wait(5)
    assert remote.get_task(task["id"])["status"]["state"] == "TASK_STATE_WORKING"
    gate.set()
    for _ in range(100):
        task = remote.get_task(task["id"], history_length=1)
        if task["status"]["state"] == "TASK_STATE_COMPLETED":
            break
        time.sleep(0.02)
    assert artifact_text(task) == "tool said opened" and [m["role"] for m in task["history"]] == ["ROLE_AGENT"]


def test_a_working_task_is_canceled_and_its_context_takes_one_task_at_a_time(serve):
    tool, gate, running = gated()
    server = serve(tool_agent(tool))
    remote = RemoteAgent(server.url)
    task = remote.send("go", return_immediately=True)["task"]
    running.wait(5)
    with pytest.raises(A2AError, match="still working") as busy:
        remote.send("more", context_id=task["contextId"])
    assert busy.value.code == -32004
    assert remote.cancel_task(task["id"])["status"]["state"] == "TASK_STATE_CANCELED"
    with pytest.raises(A2AError) as again:
        remote.cancel_task(task["id"])
    assert again.value.code == -32002


def test_a_stream_sends_the_task_then_each_update_until_it_ends(serve):
    tool = Tool("look", "Look.", {"type": "object", "properties": {}}, lambda: "found")
    events = list(RemoteAgent(serve(tool_agent(tool)).url).stream("go"))
    kinds = [next(iter(event)) for event in events]
    assert kinds == ["task", "statusUpdate", "statusUpdate", "artifactUpdate", "statusUpdate"]
    states = [event["statusUpdate"]["status"]["state"] for event in events if "statusUpdate" in event]
    assert events[0]["task"]["status"]["state"] == "TASK_STATE_SUBMITTED"
    assert states == ["TASK_STATE_WORKING", "TASK_STATE_WORKING", "TASK_STATE_COMPLETED"]
    assert events[2]["statusUpdate"]["status"]["message"]["parts"] == [{"text": "Calling look"}]
    assert events[3]["artifactUpdate"]["lastChunk"] is True


def test_a_subscriber_follows_a_working_task_and_a_finished_one_has_nothing_to_follow(serve):
    tool, gate, running = gated()
    remote = RemoteAgent(serve(tool_agent(tool)).url)
    task = remote.send("go", return_immediately=True)["task"]
    running.wait(5)
    events = remote.subscribe(task["id"])
    assert next(events)["task"]["status"]["state"] == "TASK_STATE_WORKING"
    gate.set()
    rest = list(events)
    assert rest[-1]["statusUpdate"]["status"]["state"] == "TASK_STATE_COMPLETED"
    with pytest.raises(A2AError) as over:
        next(remote.subscribe(task["id"]))
    assert over.value.code == -32004


def test_tasks_are_listed_newest_first_by_context_and_in_pages(serve):
    server = serve(echo_agent())
    remote = RemoteAgent(server.url)
    first = remote.send("a")["task"]
    remote.send("b", context_id=first["contextId"])
    remote.send("c")
    page = rpc(server, "ListTasks", {"contextId": first["contextId"], "pageSize": 1})["result"]
    assert page["totalSize"] == 2 and page["nextPageToken"] == "1" and "artifacts" not in page["tasks"][0]
    assert page["tasks"][0]["history"][0]["parts"] == [{"text": "b"}]
    rest = rpc(server, "ListTasks", {"contextId": first["contextId"], "pageSize": 1, "pageToken": "1"})["result"]
    assert rest["nextPageToken"] == "" and rest["tasks"][0]["id"] == first["id"]
    assert rpc(server, "ListTasks", {"pageSize": 500})["error"]["code"] == -32602


def test_a_server_with_a_token_refuses_requests_without_it(serve, monkeypatch):
    server = serve(echo_agent(), token="s3cret")
    remote = RemoteAgent(server.url)  # the card stays public
    assert remote.card["securitySchemes"] == {"bearer": {"httpAuthSecurityScheme": {"scheme": "Bearer"}}}
    with pytest.raises(APIStatusError) as refused:
        remote.send("hi")
    assert refused.value.status == 401
    monkeypatch.setenv("HELPER_TOKEN", "s3cret")
    assert artifact_text(RemoteAgent(server.url, token_env_var="HELPER_TOKEN").send("hi")["task"]) == "1: hi"


def test_a_call_that_needs_approval_asks_approve_or_is_rejected(serve):
    tool = Tool("pay", "Pay.", {"type": "object", "properties": {}}, lambda: "paid", needs_approval=True)
    rejected = RemoteAgent(serve(tool_agent(tool)).url).send("pay")["task"]
    asked = []
    approved = RemoteAgent(serve(tool_agent(tool), approve=lambda call: asked.append(call) or True).url).send("pay")
    assert "paid" not in artifact_text(rejected) and artifact_text(approved["task"]) == "tool said paid"
    assert asked[0]["function"]["name"] == "pay"


@pytest.mark.parametrize("failure", [RuntimeError, SystemExit])
def test_a_run_that_fails_fails_its_task_with_the_reason(serve, failure):
    def broken(messages, **kwargs):
        raise failure("the model is down")
    remote = RemoteAgent(serve(Agent(model="offline", client=ScriptedClient(broken), compact_at=None)).url)
    task = remote.send("hi")["task"]
    assert task["status"]["state"] == "TASK_STATE_FAILED"
    assert "the model is down" in task["status"]["message"]["parts"][0]["text"]
    with pytest.raises(AgentError, match=f"TASK_STATE_FAILED: {failure.__name__}: the model is down") as failed:
        remote.run("hi")
    assert failed.value.run.messages == [{"role": "user", "content": "hi"}]


def test_a_remote_agent_is_a_child_the_parent_spawns_and_waits_for(serve):
    remote = RemoteAgent(serve(echo_agent()).url)
    subagents = Subagents([Subagent("helper", remote.about(), remote)])
    try:
        id = subagents.spawn(agent="helper", task="count me")["id"]
        report = subagents.wait(id=id, timeout=10)
        assert report == {"id": id, "agent": "helper", "status": "completed", "answer": "1: count me"}
    finally:
        subagents.close()


def test_a_done_check_for_a_remote_agent_is_an_error_and_not_ignored(serve):
    remote = RemoteAgent(serve(echo_agent()).url)
    remote.send = lambda *args, **options: pytest.fail("nothing may be sent")
    subagents = Subagents([Subagent("helper", "Helps.", remote)],
                          done_check=lambda answer: pytest.fail("it cannot run here"))
    report = subagents.wait(subagents.spawn("helper", "hi")["id"], timeout=5)
    assert report["status"] == "failed" and report["error"].startswith(f"{ConfigError.__name__}: a done check")


def test_cancelling_a_remote_child_cancels_its_task(serve):
    tool, gate, running = gated()
    server = serve(tool_agent(tool))
    subagents = Subagents([Subagent("helper", "Waits.", RemoteAgent(server.url))])
    try:
        id = subagents.spawn(agent="helper", task="go")["id"]
        running.wait(5)
        subagents.cancel(id=id)
        report = subagents.wait(id=id, timeout=10)
        assert report["status"] == "cancelled"
        task = next(iter(server.tasks.values()))
        for _ in range(100):
            if task.state == "TASK_STATE_CANCELED":
                break
            time.sleep(0.02)
        assert task.state == "TASK_STATE_CANCELED"
    finally:
        subagents.close()


def test_a_remote_child_whose_server_is_gone_is_still_cancelled(serve, monkeypatch):
    tool, gate, running = gated()
    remote = RemoteAgent(serve(tool_agent(tool)).url)
    def unreachable(id):
        raise APIConnectionError("connection refused")
    monkeypatch.setattr(remote, "cancel_task", unreachable)
    subagents = Subagents([Subagent("helper", "Waits.", remote)])
    id = subagents.spawn(agent="helper", task="go")["id"]
    assert running.wait(5)
    subagents.cancel(id=id)
    assert subagents.wait(id=id, timeout=10)["status"] == "cancelled"


def test_a_server_that_goes_away_stops_the_run_with_the_answers_that_came(serve):
    server = serve(echo_agent())
    def inputs(phase):
        server.close()
        return [{"role": "input", "content": "and this", "request_id": "r1"}]
    with pytest.raises(APIConnectionError) as lost:
        RemoteAgent(server.url).run("first", inputs=inputs)
    assert lost.value.run.content == "1: first"
    assert [m["content"] for m in lost.value.run.messages] == ["first", "1: first", "and this"]


def test_a_message_sent_to_a_remote_child_continues_its_context(serve):
    remote = RemoteAgent(serve(echo_agent()).url)
    queued = [{"role": "input", "content": "and this", "request_id": "r1"}]
    ran = remote.run("first", inputs=lambda phase: [queued.pop()] if queued else [])
    assert ran.content == "2: and this"
    assert [m["role"] for m in ran.messages] == ["user", "assistant", "input", "assistant"]


def test_a_remote_agent_needs_a_json_rpc_interface_of_version_1(serve, monkeypatch):
    server = serve(echo_agent())
    monkeypatch.setattr(server, "card", lambda: {"name": "old", "description": "An 0.3 agent.", "version": "1",
                                                 "supportedInterfaces": [{"url": server.url, "protocolBinding":
                                                                          "JSONRPC", "protocolVersion": "0.3"}]})
    with pytest.raises(A2AError, match="no JSONRPC interface of version 1.0"):
        RemoteAgent(server.url)


@pytest.mark.parametrize("configuration", ["x", {"historyLength": -1}, {"returnImmediately": "yes"}])
def test_a_message_with_a_bad_configuration_starts_no_task(serve, configuration):
    calls = []
    def respond(messages, **kwargs):
        calls.append(messages)
        return reply("ran")
    server = serve(Agent(model="offline", client=ScriptedClient(respond), compact_at=None))
    answer = rpc(server, "SendMessage", {**message("hi"), "configuration": configuration})
    assert answer["error"]["code"] == -32602
    time.sleep(0.1)
    assert not server.tasks and not calls  # refused before anything ran


def test_the_next_message_of_a_context_is_taken_as_soon_as_its_task_is_seen_to_end(serve):
    # The context is free before the task's last update, so a client that saw it end never meets "still working".
    server = serve(echo_agent())
    remote = RemoteAgent(server.url)
    context = remote.send("first")["task"]["contextId"]
    for n in range(2, 30):
        task = remote.send(f"message {n}", context_id=context)["task"]
        assert task["status"]["state"] == "TASK_STATE_COMPLETED", task


def test_a_stream_stays_open_through_a_long_quiet_stretch(serve, monkeypatch):
    from agent.ext.agents import a2a
    monkeypatch.setattr(a2a, "KEEPALIVE", 0.2)  # comments come more often than the client's timeout
    def respond(messages, **kwargs):
        time.sleep(1.5)  # a model call longer than the client waits for one read
        return reply("done slowly")
    server = serve(Agent(model="offline", client=ScriptedClient(respond), compact_at=None))
    kinds = [next(iter(event)) for event in RemoteAgent(server.url, timeout=1).stream("take your time")]
    assert kinds == ["task", "statusUpdate", "artifactUpdate", "statusUpdate"]


def test_a_server_closed_before_it_started_does_not_hang():
    server = A2AServer(echo_agent(), name="helper", description="Helps.")
    closing = threading.Thread(target=server.close, daemon=True)
    closing.start()
    closing.join(2)
    assert not closing.is_alive()


def test_a_server_on_every_interface_gives_the_address_its_card_names(serve):
    with pytest.raises(ValueError, match="public_url"):
        A2AServer(echo_agent(), name="helper", description="Helps.", host="0.0.0.0")
    # Behind a proxy too: the card gives the address clients reach, whatever the server listens on.
    server = serve(echo_agent(), public_url="https://agents.example/policy/")
    assert server.url == "https://agents.example/policy"
    assert server.card()["supportedInterfaces"][0]["url"] == "https://agents.example/policy/a2a"


def test_a_token_goes_only_where_the_card_was_read_and_never_in_clear_text_to_another_machine(serve, monkeypatch):
    monkeypatch.setenv("HELPER_TOKEN", "s3cret")
    with pytest.raises(ValueError, match="https"):
        RemoteAgent("http://agents.example", token_env_var="HELPER_TOKEN")
    server = serve(echo_agent(), token="s3cret")
    card = server.card  # a card that names another origin for its interface
    server.card = lambda: {**card(), "supportedInterfaces": [{"url": "http://localhost:1/a2a",
                                                               "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}]}
    with pytest.raises(A2AError, match="not where the card was read"):
        RemoteAgent(server.url, token_env_var="HELPER_TOKEN")
    assert RemoteAgent(server.url).endpoint == "http://localhost:1/a2a"  # nothing secret to send, so it may


def test_an_error_the_remote_agent_answers_stops_the_run_with_its_record(serve):
    server = serve(echo_agent())
    remote = RemoteAgent(server.url)
    def refuse(method, params):
        raise A2AError("this agent is busy", -32004)
    server.call = refuse
    with pytest.raises(AgentError, match="busy") as stopped:
        remote.run("hello")
    assert stopped.value.run.messages == [{"role": "user", "content": "hello"}]


def test_closing_the_server_cancels_the_tasks_still_running():
    tool, gate, running = gated()
    server = A2AServer(tool_agent(tool), name="helper", description="Helps.")
    server.start()
    task = RemoteAgent(server.url).send("go", return_immediately=True)["task"]
    running.wait(5)
    server.close()
    held = server.tasks[task["id"]]
    with held.changed:
        held.changed.wait_for(lambda: held.state in ("TASK_STATE_CANCELED",), timeout=5)
    assert held.state == "TASK_STATE_CANCELED" and server.contexts[task["contextId"]].running is None
