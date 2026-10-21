"""MCP client: a real subprocess speaking stdio, its tools in the registry, timeouts, cancels and shutdown."""

import json
from pathlib import Path
import sys
import threading
import time

import pytest

from agent import Agent, Cancelled, ConfigError, ToolRegistry
from agent.mcp import McpError, McpServer, McpServers, McpToolError, tool_name

FAKE = str(Path(__file__).with_name("mcp_fake_server.py"))


@pytest.fixture
def started():
    servers = []
    def start(**options):
        env = {key: str(value) for key, value in options.pop("env", {}).items()}
        server = McpServer("fake", sys.executable, [FAKE], env=env, **options)
        servers.append(server)
        server.start()
        return server
    yield start
    for server in servers:
        server.close()


def logged(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines()] if Path(path).exists() else []


def by_name(server):
    return {tool.name: tool for tool in server.tools()}


def test_the_handshake_and_a_paginated_tool_list(started, tmp_path):
    log = tmp_path / "log.jsonl"
    server = started(env={"FAKE_LOG": log, "FAKE_PAGE": 2})
    assert server.protocol_version == "2025-11-25" and server.server_info == {"name": "fake", "version": "1"}
    methods = [message.get("method") for message in logged(log)]
    assert methods[:2] == ["initialize", "notifications/initialized"]
    assert methods.count("tools/list") == 5  # nine tools in pages of two
    assert len(server.tools()) == 9


def test_tools_get_prefixed_names_that_chat_apis_accept(started):
    names = list(by_name(started()))
    assert "mcp__fake__echo" in names and "mcp__fake__get_user" in names
    long = [name for name in names if name.startswith("mcp__fake__xxx")]
    assert len(long) == 1 and len(long[0]) == 64  # cut, with a hash of the original name
    assert all(len(name) <= 64 and name.replace("_", "").replace("-", "").isalnum() for name in names)
    used = {"mcp__a__b"}
    assert tool_name("a", "b", used) != "mcp__a__b"  # a name already taken gets a hash too


def test_a_call_returns_text_and_errors_reach_the_model(started):
    tools = ToolRegistry(started().tools())
    def call(name, arguments="{}"):
        return tools.execute({"id": "c", "type": "function", "function": {"name": f"mcp__fake__{name}",
                                                                          "arguments": arguments}},
                             lambda c: True)["content"]
    assert call("echo", '{"text": "hi"}') == "hi"
    assert json.loads(call("fail"))["error"] == {"type": "McpToolError", "message": "the tool failed on purpose"}
    assert call("picture") == "a red square\n[image image/png: not shown to the model]"
    assert call("data") == '{"rows": 2}'  # structured content when there are no blocks


def test_an_agent_calls_an_mcp_tool(started):
    replies = iter([json.dumps({"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [
        {"id": "e", "type": "function", "function": {"name": "mcp__fake__echo", "arguments": '{"text": "pong"}'}}]},
        "finish_reason": "tool_calls"}]}),
        json.dumps({"choices": [{"message": {"role": "assistant", "content": "It said pong."},
                                 "finish_reason": "stop"}]})])
    agent = Agent(model="m", tools=started(trusted=True).tools())  # echo is read-only, so it runs unasked
    result = agent.run("Ping it.", chat_fn=lambda **kwargs: next(replies))
    assert result.content == "It said pong." and result.messages[-2]["content"] == "pong"


def test_a_slow_call_times_out_and_is_cancelled_on_the_server(started, tmp_path):
    log = tmp_path / "log.jsonl"
    server = started(env={"FAKE_LOG": log}, call_timeout=0.3)
    begun = time.monotonic()
    with pytest.raises(McpError, match="did not answer tools/call within 0.3 s"):
        server.call("slow", {"seconds": 5})
    assert time.monotonic() - begun < 2
    time.sleep(0.2)
    [cancel] = [message for message in logged(log) if message.get("method") == "notifications/cancelled"]
    assert cancel["params"]["reason"] == "timed out"
    assert server.call("echo", {"text": "still here"}) == "still here"  # the late answer is ignored


def test_the_runs_cancel_event_stops_a_call(started, tmp_path):
    log = tmp_path / "log.jsonl"
    tools = ToolRegistry(started(env={"FAKE_LOG": log}).tools())
    cancel = threading.Event()
    threading.Timer(0.2, cancel.set).start()
    begun = time.monotonic()
    message = tools.execute({"id": "c", "type": "function", "function": {
        "name": "mcp__fake__slow", "arguments": '{"seconds": 5}'}}, lambda c: True, cancel)
    assert json.loads(message["content"])["error"]["type"] == "Cancelled" and time.monotonic() - begun < 1
    time.sleep(0.2)
    assert any(m.get("method") == "notifications/cancelled" for m in logged(log))


def test_a_crashed_server_fails_its_call_and_the_next(started):
    server = started()
    with pytest.raises(McpError, match="exited; its stderr ends: fake server starting"):
        server.call("crash", {})
    time.sleep(0.1)
    with pytest.raises(McpError, match="not running"):
        server.call("echo", {"text": "hi"})


def test_requests_from_the_server_are_answered_as_unsupported(started):
    answer = started().call("ask", {})
    assert '"code": -32601' in answer and "roots/list is not supported" in answer


@pytest.mark.parametrize("env, error", [
    ({"FAKE_VERSION": "2099-01-01"}, "speaks protocol '2099-01-01'"),
    ({"FAKE_SILENT": "1"}, "did not answer initialize within 0.5 s"),
])
def test_a_server_that_cannot_start_is_closed(env, error):
    server = McpServer("fake", sys.executable, [FAKE], env=env, startup_timeout=0.5)
    with pytest.raises(McpError, match=error):
        server.start()
    assert server._process.poll() is not None


def test_calls_need_approval_unless_a_trusted_server_marks_them_read_only(started):
    assert all(tool.needs_approval is True for tool in started().tools())
    trusted = by_name(started(trusted=True))
    assert trusted["mcp__fake__echo"].needs_approval is False and trusted["mcp__fake__slow"].needs_approval is True


def test_tools_can_be_chosen_per_server(started):
    assert set(by_name(started(enabled_tools=["echo", "slow"], disabled_tools=["slow"]))) == {"mcp__fake__echo"}


def test_servers_are_read_from_a_claude_style_file(tmp_path):
    path = tmp_path / "mcp.json"
    path.write_text(json.dumps({"mcpServers": {"fake": {"type": "stdio", "command": sys.executable, "args": [FAKE],
                                                        "call_timeout": 5}}}))
    with McpServers.from_file(path) as servers:
        assert "mcp__fake__echo" in {tool.name for tool in servers.tools()}
        process = servers.servers[0]._process
    assert process.poll() is not None  # closed at the end of the with block


@pytest.mark.parametrize("spec, error", [
    ({"type": "http", "url": "https://example.com/mcp"}, "only stdio servers"),
    ({"command": "x", "timeout": 600000}, "unknown fields: timeout"),
    ({"args": []}, "command"),
])
def test_invalid_server_entries_are_rejected(tmp_path, spec, error):
    path = tmp_path / "mcp.json"
    path.write_text(json.dumps({"mcpServers": {"bad": spec}}))
    with pytest.raises(ConfigError, match=error):
        McpServers.from_file(path)


def test_closing_ends_the_servers_process_group(started):
    server = started()
    server.close()
    assert server._process.poll() is not None
    with pytest.raises(McpError, match="not running"):
        server.call("echo", {"text": "hi"})


def test_threads_share_a_server(started):
    server = started()
    answers = {}
    def ask(word):
        answers[word] = server.call("echo", {"text": word})
    threads = [threading.Thread(target=ask, args=(str(i),)) for i in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert answers == {str(i): str(i) for i in range(8)}
