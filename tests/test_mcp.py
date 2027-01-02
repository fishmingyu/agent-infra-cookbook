"""MCP client: a real subprocess speaking stdio and a local Streamable HTTP server, their tools in the
registry, timeouts, cancels and shutdown."""

from dataclasses import replace
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
from types import SimpleNamespace

import pytest

from agent import Agent, Cancelled, ConfigError, Hook, Tool, ToolRegistry
from agent.mcp import HttpServer, McpError, McpServer, McpServers, StdioServer, tool_name
from agent.model.client import ScriptedClient
from examples._offline import sequence_chat

FAKE = str(Path(__file__).with_name("mcp_fake_server.py"))


@pytest.fixture
def started():
    servers = []
    def start(**options):
        env = {key: str(value) for key, value in options.pop("env", {}).items()}
        server = StdioServer("fake", sys.executable, [FAKE], env=env, **options)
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
    messages = logged(log)
    methods = [message.get("method") for message in messages]
    assert methods[:3] == ["server/discover", "initialize", "notifications/initialized"]  # not 2026-07-28
    assert "io.modelcontextprotocol/protocolVersion" in messages[0]["params"]["_meta"]
    assert "_meta" not in messages[1]["params"] and not server.modern
    assert methods.count("tools/list") == 5  # nine tools in pages of two
    assert len(server.tools()) == 9


def test_an_answer_sent_in_a_batch_reaches_its_call(started):
    server = started(env={"FAKE_VERSION": "2025-03-26"}, call_timeout=5)  # the one version that allowed batches
    assert server.call("batch", {}) == "batched"


def test_a_server_info_that_is_not_an_object_is_left_out(started):
    server = started(env={"FAKE_INFO": json.dumps("fake 1")})
    assert server.server_info == {} and len(server.tools()) == 9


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
    result = agent.run("Ping it.", client=ScriptedClient(lambda **kwargs: next(replies)))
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


def test_a_crashed_server_fails_its_call_and_is_started_again_for_the_next(started, tmp_path):
    server = started(env={"FAKE_LOG": tmp_path / "log"})
    with pytest.raises(McpError, match="exited; its stderr ends: fake server starting"):
        server.call("crash", {})
    time.sleep(0.1)
    assert server.call("echo", {"text": "hi"}) == "hi" and server.restarts == 1
    assert [m.get("method") for m in logged(tmp_path / "log")].count("initialize") == 2
    assert server.changed  # its tools are listed again on the next refresh()


def test_a_server_that_keeps_crashing_is_given_up(started):
    server = started(max_restarts=1)
    for _ in range(2):
        with pytest.raises(McpError, match="exited"):
            server.call("crash", {})
        time.sleep(0.1)
    with pytest.raises(McpError, match="not running"):
        server.call("echo", {"text": "hi"})


def test_a_restart_that_fails_after_its_handshake_neither_hangs_nor_ends_the_server(started, tmp_path):
    server = started(env={"FAKE_STARTS": tmp_path / "starts"})
    with pytest.raises(McpError, match="exited"):
        server.call("crash", {})
    time.sleep(0.1)
    with pytest.raises(McpError):  # the second process exits after initialize, while it is listed
        server.call("echo", {"text": "hi"})
    time.sleep(0.3)
    assert server.call("echo", {"text": "again"}) == "again" and server.restarts == 2


def test_requests_wait_until_a_restart_has_shaken_hands(started, tmp_path):
    log = tmp_path / "log"
    server = started(env={"FAKE_LOG": log})
    with pytest.raises(McpError, match="exited"):
        server.call("crash", {})
    time.sleep(0.1)
    log.write_text("")
    threads = [threading.Thread(target=server.call, args=("echo", {"text": str(n)})) for n in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    methods = [message.get("method") for message in logged(log)]
    # known to be older since the first start: no server/discover again
    assert methods[:3] == ["initialize", "notifications/initialized", "tools/list"]
    assert methods.count("tools/call") == 3 and methods.count("initialize") == 1 and server.restarts == 1


def test_a_closed_server_is_not_started_again(started):
    server = started()
    server.close()
    with pytest.raises(McpError, match="not running"):
        server.call("echo", {"text": "hi"})


def test_a_new_tool_list_is_fetched_on_refresh(started):
    server = started()
    assert server.call("grow", {}) == "grown"
    deadline = time.monotonic() + 5
    while not server.changed and time.monotonic() < deadline:
        time.sleep(0.01)
    assert server.refresh() and not server.changed and "mcp__fake__added" in by_name(server)
    assert not server.refresh()  # nothing new since


def test_update_keeps_a_registry_that_offers_fewer_tools_narrow(started):
    server = started()
    narrow = ToolRegistry([tool for tool in server.tools() if tool.name == "mcp__fake__echo"])  # from the server
    servers = McpServers([server])
    server.call("grow", {})
    time.sleep(0.2)
    assert [tool.name for tool in servers.update(narrow)] == ["mcp__fake__echo"]


def test_update_puts_the_servers_current_tools_in_a_registry(started):
    servers = McpServers([started()])
    registry = ToolRegistry([Tool("own", "Own", {}, lambda: "own"), *servers.tools()])
    assert "mcp__fake__added" not in {tool.name for tool in servers.update(registry)}
    servers.servers[0].call("grow", {})
    time.sleep(0.2)
    updated = {tool.name for tool in servers.update(registry)}
    assert {"own", "mcp__fake__echo", "mcp__fake__added"} <= updated
    assert len(updated) == len(registry.definitions()) + 1


@pytest.mark.parametrize("narrowed", [False, True])
def test_update_keeps_the_executor_and_result_limit_of_the_hosts_registry(started, narrowed):
    class Policy(ToolRegistry):  # a host's own rule, which no tool may pass, one the server adds later included
        def execute(self, call, *args, **options):
            if call["function"]["name"] != "mcp__fake__echo":
                return {"role": "tool", "tool_call_id": call["id"], "content": "refused by the host"}
            return super().execute(call, *args, **options)
    server = started(trusted=True)
    servers = McpServers([server])
    class McpTools(Hook):  # as docs/phase5-mcp.md shows it
        def before_request(self, request):
            return replace(request, tools=servers.update(request.tools))
    registry = Policy(servers.tools(), max_result_bytes=8)
    if narrowed:
        registry = registry.only([tool.name for tool in registry])
    server.call("grow", {})
    calls = [("mcp__fake__data", {}), ("mcp__fake__added", {}), ("mcp__fake__echo", {"text": "x" * 20})]
    run = Agent(model="offline", tools=registry, hooks=[McpTools()], compact_at=None,
                client=ScriptedClient(sequence_chat([calls, "done"]))).run("Go", approve=lambda call: True)
    data, added, echo = [message["content"] for message in run.messages if message["role"] == "tool"]
    assert data == added == "refused by the host"
    assert "bytes omitted" in echo


def test_update_can_acquire_the_first_tools_of_an_initially_empty_server(started):
    server = started(env={"FAKE_EMPTY": "1"})
    servers = McpServers([server])
    registry = ToolRegistry(servers.tools())
    assert registry.definitions() == []
    server.call("grow", {})
    updated = servers.update(registry)
    assert [tool.name for tool in updated] == ["mcp__fake__added"]
    assert [tool.name for tool in servers.update(updated)] == ["mcp__fake__added"]
    assert list(servers.update(updated.only([]))) == []  # explicit removal stays in force


@pytest.mark.parametrize("extension", [False, True], ids=["hook", "extension"])
def test_live_mcp_discovery_keeps_new_tools_deferred_and_removes_disabled_matches(started, extension):
    from agent.ext.scale.skills import Catalog
    server = started(trusted=True)
    servers = McpServers([server])
    catalog = Catalog(servers.tools, always=['mcp__fake__echo'])
    class Refresh(Hook):
        def before_request(self, request):
            return replace(request, tools=servers.update(request.tools))
    seen, asked = [], []
    added = ('call_tool', {'name': 'mcp__fake__added', 'arguments': {}})
    script = sequence_chat([[('mcp__fake__echo', {'text': 'start'})], [('find_tools', {'query': 'added'})],
                            [added], [('find_tools', {'query': 'echo'})], [added], 'done'])
    def chat(**kwargs):
        seen.append([t['function']['name'] for t in kwargs.get('tools', [])])
        if len(seen) == 1:
            server.call('grow', {})  # announced after this request's snapshot
        if len(seen) == 4:
            server.disabled_tools.add('added')
        return script(**kwargs)
    # As an extension the catalog wraps the registry before the hooks; the refreshed one update() builds is wrapped too.
    setup = ({'extensions': [catalog], 'hooks': [Refresh()]} if extension else
             {'tools': [*servers.tools(), catalog.search_tool()], 'hooks': [Refresh(), catalog.hook()]})
    run = Agent(model='offline', compact_at=None, client=ScriptedClient(chat), **setup).run(
        'Go', approve=lambda call: asked.append(call['function']['name']) or True)
    # The new tool is never offered: it is found, then called through call_tool, and asked for by its own name.
    assert all('mcp__fake__added' not in names for names in seen) and all('call_tool' in names for names in seen)
    assert asked == ['mcp__fake__added']
    results = [m['content'] for m in run.messages if m['role'] == 'tool']
    # Once the server disables it, the registry no longer holds it, so call_tool cannot reach it.
    assert results[2] == 'called added' and '"error"' in results[4] and 'mcp__fake__added' in results[4]


def test_resources_are_listed_and_read(started):
    server = started()
    assert [resource["uri"] for resource in server.resources()] == ["note://readme", "note://logo"]
    assert server.read_resource("note://readme") == "Read me first."
    assert server.read_resource("note://logo") == "[binary resource note://logo]"
    with pytest.raises(McpError, match="no resource note://missing"):
        server.read_resource("note://missing")


def test_the_model_reads_resources_through_two_tools(started):
    servers = McpServers([started(trusted=True)])
    tools = ToolRegistry(servers.resource_tools())
    def call(name, arguments):
        message = tools.execute({"id": "1", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}}, lambda call: True)  # asked only when unknown
        return message["content"]
    listed = json.loads(call("list_mcp_resources", {}))
    assert listed[0] == {"server": "fake", "uri": "note://readme", "name": "readme", "mimeType": "text/plain"}
    assert call("read_mcp_resource", {"server": "fake", "uri": "note://readme"}) == "Read me first."
    assert "no MCP server other offers resources" in call("read_mcp_resource", {"server": "other", "uri": "x"})


def test_an_untrusted_servers_resources_are_read_only_after_approval(started):
    tools = ToolRegistry(McpServers([started()]).resource_tools())
    message = tools.execute({"id": "1", "type": "function", "function": {
        "name": "read_mcp_resource", "arguments": json.dumps({"server": "fake", "uri": "note://readme"})}})
    assert json.loads(message["content"])["error"]["type"] == "Rejected"


def test_a_server_without_resources_or_prompts_offers_none(started):
    servers = McpServers([started(env={"FAKE_PLAIN": 1})])
    assert servers.resource_tools() == [] and servers.prompts() == []


def test_prompts_are_listed_and_filled_in(started):
    servers = McpServers([started()])
    assert servers.prompts() == [("fake", {"name": "review", "description": "Review a file",
                                           "arguments": [{"name": "path", "required": True}]})]
    assert servers.get_prompt("fake", "review", {"path": "a.py"}) == [
        {"role": "user", "content": "Review a.py."}, {"role": "assistant", "content": "Which parts?"}]
    with pytest.raises(McpError, match="review needs a path"):
        servers.get_prompt("fake", "review")


def test_requests_from_the_server_are_answered_as_unsupported_except_ping(started):
    server = started()
    answer = server.call("ask", {})
    assert '"code": -32601' in answer and "roots/list is not supported" in answer
    pong = server.call("ask", {"method": "ping"})  # a server may end the session of a client that fails it
    assert pong == 'the client answered {"jsonrpc": "2.0", "id": "server-1", "result": {}}'


@pytest.mark.parametrize("env, error", [
    ({"FAKE_VERSION": "2099-01-01"}, "speaks protocol '2099-01-01'"),
    ({"FAKE_SILENT": "1"}, r"did not answer initialize within 0\.4\d* s"),  # after server/discover
])
def test_a_server_that_cannot_start_is_closed(env, error):
    server = StdioServer("fake", sys.executable, [FAKE], env=env, startup_timeout=0.5)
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
    ({"type": "sse", "url": "https://example.com/sse"}, "HTTP\\+SSE transport is deprecated"),
    ({"type": "http", "url": "https://example.com/mcp", "command": "x"}, "unknown fields: command"),
    ({"type": "http", "url": "ftp://example.com/mcp"}, "http or https URL"),
    ({"command": "x", "headers": {"A": "b"}}, "unknown fields: headers"),
    ({"command": "x", "timeout": 600000}, "unknown fields: timeout"),
    ({"type": "http", "url": "https://example.com/mcp", "env_vars": ["A"]}, "unknown fields: env_vars"),
    ({"command": "x", "env_vars": "A"}, "env_vars must list variable names"),
    ({"args": []}, "command"),
])
def test_invalid_server_entries_are_rejected(tmp_path, spec, error):
    path = tmp_path / "mcp.json"
    path.write_text(json.dumps({"mcpServers": {"bad": spec}}))
    with pytest.raises(ConfigError, match=error):
        McpServers.from_file(path)


def test_a_stdio_server_inherits_only_safe_variables_and_those_named(started, monkeypatch):
    monkeypatch.setenv("FAKE_API_KEY", "secret-3")
    monkeypatch.setenv("FAKE_PASSED", "yes")
    monkeypatch.delenv("FAKE_MISSING", raising=False)
    server = started(env_vars=["FAKE_PASSED", "FAKE_MISSING"], env={"FAKE_SET": "1"})
    names = json.loads(server.call("environ", {}))
    assert {"PATH", "HOME", "FAKE_PASSED", "FAKE_SET"} <= set(names)
    assert "FAKE_API_KEY" not in names and "FAKE_MISSING" not in names


def test_variables_in_a_file_are_expanded_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("FAKE_DIR", "/opt/fake")
    monkeypatch.setenv("FAKE_EMPTY", "")
    monkeypatch.setenv("FAKE_TOKEN", "secret-2")
    monkeypatch.delenv("FAKE_UNSET", raising=False)
    path = tmp_path / "mcp.json"
    path.write_text(json.dumps({"mcpServers": {
        "local": {"command": "${FAKE_DIR}/bin/server", "args": ["--level=${FAKE_UNSET:-info}"],
                  "env": {"A": "${FAKE_EMPTY:-fallback}", "B": "${FAKE_EMPTY}", "C": "$FAKE_DIR"},
                  "cwd": "${FAKE_DIR}"},
        "web": {"type": "http", "url": "https://${FAKE_UNSET:-mcp.example.com}/mcp",
                "headers": {"Authorization": "Bearer ${FAKE_TOKEN}"}}}}))
    local, web = McpServers.from_file(path).servers
    assert local.command == "/opt/fake/bin/server" and local.args == ["--level=info"]
    assert local.env == {"A": "fallback", "B": "", "C": "$FAKE_DIR"}  # only the braced form is expanded
    assert local.cwd == "/opt/fake"
    assert web.url == "https://mcp.example.com/mcp" and web.headers == {"Authorization": "Bearer secret-2"}
    path.write_text(json.dumps({"mcpServers": {"local": {"command": "x", "args": ["${FAKE_UNSET}"]}}}))
    with pytest.raises(ConfigError, match="FAKE_UNSET is not set and has no default"):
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


def test_threads_share_a_server_that_handles_one_message_at_a_time(started):
    # Calls and answers larger than a pipe holds: the server waits for its answer to be read while the next call
    # waits for the server to read it.
    server, answers = started(env={"FAKE_SERIAL": 1}), []
    words = "x" * 200_000
    threads = [threading.Thread(target=lambda: answers.append(server.call("echo", {"text": words})), daemon=True)
               for _ in range(8)]
    for thread in threads:
        thread.start()
    deadline = time.monotonic() + 15
    for thread in threads:
        thread.join(max(0, deadline - time.monotonic()))
    if any(thread.is_alive() for thread in threads):
        server._process.kill()  # or closing it would wait with them
    assert len(answers) == 8 and all(answer == words for answer in answers)


def test_a_server_that_stopped_reading_delays_neither_a_timeout_nor_close(started, monkeypatch):
    monkeypatch.setattr("agent.mcp.stdio.CLOSE_WAIT", 0.3)
    server = started(env={"FAKE_SERIAL": 1}, call_timeout=0.3)
    began = time.monotonic()
    with pytest.raises(McpError, match="did not answer tools/call"):
        server.call("slow", {"seconds": 8})  # until this is done it reads nothing more
    with pytest.raises(McpError, match="did not answer tools/call within 0.3 s"):
        server.call("echo", {"text": "x" * 200_000})  # more than the pipe holds
    server.close()
    assert time.monotonic() - began < 4 and server._process.poll() is not None


def test_a_server_is_ended_where_there_are_no_process_groups_as_on_windows(started, monkeypatch):
    monkeypatch.delattr(os, "killpg")
    monkeypatch.setattr("agent.mcp.stdio.signal", SimpleNamespace(SIGTERM=signal.SIGTERM))  # and no SIGKILL
    monkeypatch.setattr("agent.mcp.stdio.CLOSE_WAIT", 0.3)
    idle, busy = started(), started(env={"FAKE_SERIAL": 1}, call_timeout=0.3)
    with pytest.raises(McpError, match="did not answer"):
        busy.call("slow", {"seconds": 60})  # it will not notice that its stdin is closed
    for server in (idle, busy):
        server.close()
        assert server._process.poll() is not None


def test_a_request_that_cannot_be_written_fails_at_once(started, monkeypatch):
    monkeypatch.setattr("agent.mcp.stdio.CLOSE_WAIT", 0.3)
    server = started(env={"FAKE_SERIAL": 1})
    assert server.call("hang_up", {}) == "hung up"
    for _ in range(2):
        with pytest.raises(McpError, match="cannot write to MCP server fake"):
            server.call("echo", {"text": "hi"})


def test_a_request_to_a_server_closed_at_that_moment_fails_rather_than_waits(started, monkeypatch):
    server = started()
    running = server._running
    def closed_right_after():
        found = running()
        server.close()
        return found
    monkeypatch.setattr(server, "_running", closed_right_after)
    with pytest.raises(McpError, match="exited|was closed"):
        McpServer._request(server, "tools/list", {}, timeout=2)  # past the restart, which asks _running() too


# ---- Streamable HTTP ----

def lowered(headers):
    return {name.lower(): value for name, value in headers.items()}  # header names ignore case


class FakeHttp:
    """A Streamable HTTP MCP server on localhost that records what it receives.

    Tools: echo answers with JSON; stream answers on an SSE stream after a notification;
    ask sends the client a request first; drop ends its stream after a primed event
    and answers on the resumed one; slow never answers; expire ends the session once;
    raw sends its `answer` argument as the whole response.
    With `broken` set, notifications get 200 and a body that is not JSON instead of 202.
    Each GET for announcements gets the next of `streams`, whole responses, and then 405.
    """

    def __init__(self, broken=False):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        self.received, self.sessions, self.expired, self.broken = [], 0, set(), broken
        self.streams = []
        self.answered = threading.Event()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_DELETE(self):
                fake.received.append(("DELETE", lowered(self.headers), None))
                self._send(200, b"")

            def do_GET(self):
                fake.received.append(("GET", lowered(self.headers), None))
                if self.headers.get("Last-Event-ID") == "drop-1":
                    return self._events([("drop-2", fake.result(fake.dropped, "resumed"))])
                if fake.streams:
                    return self._raw(fake.streams.pop(0))
                self._send(405, b"")

            def do_POST(self):
                message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                fake.received.append(("POST", lowered(self.headers), message))
                session = self.headers.get("MCP-Session-Id")
                if session in fake.expired:
                    return self._send(404, b"")
                if session is None and message.get("method") not in (None, "initialize"):  # as the TypeScript SDK
                    return self._send(400, json.dumps({"jsonrpc": "2.0", "id": None, "error": {
                        "code": -32000, "message": "Bad Request: Server not initialized"}}).encode())
                if message.get("method") != "initialize" and not self.headers.get("MCP-Protocol-Version"):
                    return self._send(400, b"missing MCP-Protocol-Version")
                if "id" not in message or "method" not in message:  # a notification or our response
                    if fake.broken and "method" in message:
                        return self._send(200, b"{not json")
                    if message.get("id") == "server-1":
                        fake.answered.set()
                    return self._send(202, b"")
                method, params = message["method"], message.get("params") or {}
                if method == "initialize":
                    fake.sessions += 1
                    body = {"jsonrpc": "2.0", "id": message["id"], "result": {
                        "protocolVersion": "2025-11-25", "capabilities": {"tools": {}},
                        "serverInfo": {"name": "fake-http", "version": "1"}}}
                    return self._send(200, json.dumps(body).encode(), session=f"s{fake.sessions}")
                if method == "tools/list":
                    tools = [{"name": name, "inputSchema": {"type": "object"}}
                             for name in ("echo", "stream", "ask", "drop", "slow", "expire")]
                    return self._json({"jsonrpc": "2.0", "id": message["id"], "result": {"tools": tools}})
                tool = params.get("name")
                if tool == "echo":
                    return self._json(fake.result(message["id"], json.dumps(params.get("arguments"))))
                if tool == "stream":
                    note = {"jsonrpc": "2.0", "method": "notifications/progress",
                            "params": {"progressToken": 1, "progress": 1}}
                    return self._events([("1", None), (None, note), ("2", fake.result(message["id"], "streamed"))])
                if tool == "ask":
                    ask = {"jsonrpc": "2.0", "id": "server-1", "method": "sampling/createMessage", "params": {}}
                    return self._events([(None, ask)], then=lambda: fake.answered.wait(5) and
                                        [(None, fake.result(message["id"], "asked"))])
                if tool == "drop":
                    fake.dropped = message["id"]
                    return self._events([("drop-1", None)], retry=50)  # then the connection closes
                if tool == "expire" and session not in fake.expired and fake.sessions == 1:
                    fake.expired.add(session)
                    return self._send(404, b"")
                if tool == "expire":
                    return self._json(fake.result(message["id"], f"in session {session}"))
                if tool == "slow":
                    return self._events([("slow-1", None)], then=lambda: time.sleep(3) or [])
                if tool == "gateway":
                    return self._send(502, b"<html><body><h1>502 Bad Gateway</h1></body></html>", kind="text/html")
                if tool == "refuse":
                    return self._send(403, b"this token cannot call refuse", kind="text/plain")
                if tool == "raw":
                    return self._raw(params["arguments"]["answer"])

            def _raw(self, answer):
                self.wfile.write(answer.encode())
                self.close_connection = True

            def _send(self, status, body, session=None, kind="application/json"):
                self.send_response(status)
                if session:
                    self.send_header("MCP-Session-Id", session)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _json(self, body):
                self._send(200, json.dumps(body).encode())

            def _events(self, events, then=None, retry=None):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Connection", "close")
                self.end_headers()
                def write(batch):
                    for event, body in batch:
                        lines = ([f"id: {event}"] if event else []) + ([f"retry: {retry}"] if retry else [])
                        lines.append(f"data: {json.dumps(body) if body is not None else ''}")
                        self.wfile.write(("\n".join(lines) + "\n\n").encode())
                        self.wfile.flush()
                write(events)
                if then is not None:
                    write(then() or [])
                self.close_connection = True

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/mcp"
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    @staticmethod
    def result(id, text):
        return {"jsonrpc": "2.0", "id": id, "result": {"content": [{"type": "text", "text": text}]}}

    def posted(self, method=None):
        return [(headers, message) for verb, headers, message in self.received
                if verb == "POST" and (method is None or message.get("method") == method)]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def http():
    fakes = []
    def start(**options):
        fake = FakeHttp()
        server = HttpServer("web", fake.url, **options)
        fakes.append((fake, server))
        server.start()
        return fake, server
    yield start
    for fake, server in fakes:
        server.close()
        fake.close()


def test_an_http_server_shakes_hands_keeps_the_session_and_ends_it(http):
    fake, server = http()
    assert server.protocol_version == "2025-11-25" and server.server_info["name"] == "fake-http"
    assert server.call("echo", {"x": 1}) == '{"x": 1}'
    discover, first, *later = fake.posted()  # a 2026-07-28 request first, refused by this older server
    assert discover[1]["method"] == "server/discover" and discover[0]["mcp-protocol-version"] == "2026-07-28"
    assert "mcp-session-id" not in first[0] and first[1]["method"] == "initialize"
    for headers, message in later:  # the session and the negotiated version on every later request
        assert headers["mcp-session-id"] == "s1" and headers["mcp-protocol-version"] == "2025-11-25"
        assert "application/json" in headers["accept"] and "text/event-stream" in headers["accept"]
    methods = [message.get("method") for _, message in later]
    assert methods == ["notifications/initialized", "tools/list", "tools/call"]
    server.close()
    assert fake.received[-1][0] == "DELETE" and fake.received[-1][1]["mcp-session-id"] == "s1"


def test_an_http_answer_may_be_a_stream_with_messages_before_the_response(http):
    fake, server = http()
    assert server.call("stream", {}) == "streamed"
    assert server.call("ask", {}) == "asked"  # after the client answered the server's own request
    [(_, reply)] = [(h, m) for h, m in fake.posted() if m.get("id") == "server-1"]
    assert reply["error"]["code"] == -32601


def test_a_dropped_stream_is_resumed_with_the_last_event_id(http):
    fake, server = http()
    assert server.call("drop", {}) == "resumed"
    [(verb, headers, _)] = [entry for entry in fake.received if entry[0] == "GET"]
    assert headers["last-event-id"] == "drop-1"


def test_an_ended_session_is_started_again_and_the_call_retried(http):
    fake, server = http()
    assert server.call("expire", {}) == "in session s2"
    assert [message["method"] for _, message in fake.posted("initialize")] == ["initialize", "initialize"]


def test_an_http_call_times_out_or_is_cancelled_with_a_notification(http):
    from agent.tools.registry import _cancel
    fake, server = http(call_timeout=0.3)
    with pytest.raises(McpError, match="did not answer tools/call"):
        server.call("slow", {})
    cancel = threading.Event()
    threading.Timer(0.2, cancel.set).start()
    token = _cancel.set(cancel)  # as while the tool runs in a cancelled run
    try:
        with pytest.raises(Cancelled):
            server.call("slow", {})
    finally:
        _cancel.reset(token)
    reasons = [message["params"]["reason"] for _, message in fake.posted("notifications/cancelled")]
    assert reasons == ["timed out", "the run was cancelled"]


def test_an_unreadable_answer_to_a_notification_fails_as_an_mcp_error(http):
    fake = FakeHttp(broken=True)
    try:
        with pytest.raises(McpError, match="unreadable answer"):  # to notifications/initialized
            HttpServer("web", fake.url).start()
    finally:
        fake.close()
    fake, server = http(call_timeout=0.3)
    fake.broken = True
    with pytest.raises(McpError, match="did not answer tools/call within 0.3 s"):  # its cancel is not
        server.call("slow", {})                                                      # what fails


JSON_HEAD = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
EVENTS_HEAD = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n"
CUT_CHUNK = "Transfer-Encoding: chunked\r\n\r\n40\r\n: of 64 bytes, a few"


@pytest.mark.parametrize("answer, error", [
    (JSON_HEAD + "Content-Length: 500\r\n\r\n{", "unreadable answer"),
    (EVENTS_HEAD + CUT_CHUNK, "unreadable answer"),
    (JSON_HEAD + "Content-Length: 400000\r\n\r\n" + "[" * 200_000 + "]" * 200_000, "unreadable answer"),
    ("HTTP/1.1 503 Busy\r\nContent-Type: text/plain\r\n" + CUT_CHUNK, "answered HTTP 503$"),
    ("HTTP/1.1 503 Busy\r\nContent-Type: application/json\r\n\r\n" + "[" * 65_536, "answered HTTP 503"),
    ("HTP/1.1 200 OK\r\n\r\n", "cannot reach"),
    ("HTTP/1.1 307 Moved\r\nLocation: /mcp/\r\nContent-Length: 0\r\n\r\n", "redirected to http://127.0.0.1:.*/mcp/"),
], ids=["short body", "short chunk", "nested too deep", "short error", "error nested too deep", "no status line",
        "redirect"])
def test_an_answer_that_cannot_be_used_fails_its_call_at_once(http, answer, error):
    fake, server = http(call_timeout=5)
    with pytest.raises(McpError, match=error):  # and not "did not answer", once the timeout is over
        server.call("raw", {"answer": answer})


def test_a_listen_stream_that_is_cut_off_is_opened_again(http, monkeypatch):
    monkeypatch.setattr("agent.mcp.http.LISTEN_RETRY", (0.01,))
    fake, server = http()
    note = json.dumps({"jsonrpc": "2.0", "method": "notifications/tools/list_changed"})
    fake.streams = [EVENTS_HEAD + CUT_CHUNK, EVENTS_HEAD + f"\r\ndata: {note}\n\n"]
    monkeypatch.setattr(server, "capabilities", {"tools": {"listChanged": True}})
    server._listen()
    deadline = time.monotonic() + 5
    while not server.changed and time.monotonic() < deadline:
        time.sleep(0.01)
    assert server.changed


def test_ctrl_c_is_not_replaced_by_an_unreadable_answer_to_its_cancel(http, monkeypatch):
    fake, server = http(call_timeout=10)
    fake.broken = True
    def interrupt():
        raise KeyboardInterrupt  # Ctrl+C while the call waits
    monkeypatch.setattr("agent.mcp.server.cancel_requested", interrupt)
    call = {"id": "c1", "type": "function", "function": {"name": "mcp__web__slow", "arguments": "{}"}}
    with pytest.raises(KeyboardInterrupt):  # as a tool error, the run would go on
        ToolRegistry(server.tools()).execute(call, approve=lambda call: True)
    assert fake.posted("notifications/cancelled")


def test_a_bearer_token_comes_from_the_environment(http, monkeypatch):
    monkeypatch.setenv("FAKE_MCP_TOKEN", "secret-1")
    fake, server = http(bearer_token_env_var="FAKE_MCP_TOKEN", headers={"X-Team": "a"})
    headers, _ = fake.posted("initialize")[0]
    assert headers["authorization"] == "Bearer secret-1" and headers["x-team"] == "a"
    monkeypatch.delenv("FAKE_MCP_TOKEN")
    with pytest.raises(McpError, match="FAKE_MCP_TOKEN is not set"):
        server.call("echo", {})


def test_an_http_error_quotes_a_text_body_but_not_a_web_page(http):
    fake, server = http()
    with pytest.raises(McpError) as error:
        server.call("gateway", {})
    assert str(error.value) == "MCP server web answered HTTP 502"
    with pytest.raises(McpError, match="HTTP 403: this token cannot call refuse"):
        server.call("refuse", {})


def test_http_servers_are_read_from_a_claude_style_file(tmp_path):
    fake = FakeHttp()
    try:
        path = tmp_path / "mcp.json"
        path.write_text(json.dumps({"mcpServers": {"web": {"type": "http", "url": fake.url, "trusted": True}}}))
        with McpServers.from_file(path) as servers:
            assert "mcp__web__echo" in {tool.name for tool in servers.tools()}
    finally:
        fake.close()


# ---- protocol 2026-07-28 ----

META_VERSION = "io.modelcontextprotocol/protocolVersion"


def test_a_2026_server_is_found_with_discover_and_every_request_carries_the_metadata(started, tmp_path):
    log = tmp_path / "log.jsonl"
    server = started(env={"FAKE_MODERN": 1, "FAKE_LOG": log})
    assert server.modern and server.protocol_version == "2026-07-28"
    assert server.server_info == {"name": "fake-modern", "version": "2"} and "resources" in server.capabilities
    assert server.call("echo", {"text": "hi"}) == "hi" and server.read_resource("note://readme") == "Read me first."
    messages = logged(log)
    methods = [message.get("method") for message in messages]
    assert "initialize" not in methods and "notifications/initialized" not in methods
    assert methods[:2] == ["server/discover", "tools/list"] and "subscriptions/listen" in methods
    assert all(message["params"]["_meta"][META_VERSION] == "2026-07-28" for message in messages if "id" in message)


def test_a_2026_server_announces_a_new_tool_list_on_its_listen_request(started):
    server = started(env={"FAKE_MODERN": 1})
    assert server.call("grow", {}) == "grown"
    deadline = time.monotonic() + 5
    while not server.changed and time.monotonic() < deadline:
        time.sleep(0.01)
    assert server.refresh() and "mcp__fake__added" in by_name(server)


def test_a_2026_server_without_a_version_this_client_speaks_is_not_reached(started):
    with pytest.raises(McpError, match="does not speak protocol 2026-07-28: .*Unsupported protocol version"):
        started(env={"FAKE_MODERN": "unsupported"})


def test_a_result_that_asks_for_input_fails_the_call(started):
    with pytest.raises(McpError, match=r"asked for input to tools/call \(elicitation/create\), which this client"):
        started(env={"FAKE_MODERN": 1}).call("needs_input", {})


class FakeModernHttp:
    """A 2026-07-28 Streamable HTTP server: no sessions; it checks the headers against the body as servers must.

    Tools: echo; where, whose region argument is mirrored in Mcp-Param-Region; slow, which streams and waits;
    and two whose x-mcp-header marks break the rules, which the client must leave out.
    """

    TOOLS = [
        {"name": "echo", "inputSchema": {"type": "object"}},
        {"name": "where", "inputSchema": {"type": "object", "properties": {
            "region": {"type": "string", "x-mcp-header": "Region"},
            "query": {"type": "object", "properties": {"limit": {"type": "integer", "x-mcp-header": "Limit"}}}}}},
        {"name": "slow", "inputSchema": {"type": "object"}},
        {"name": "in_items", "inputSchema": {"type": "object", "properties": {"rows": {
            "type": "array", "items": {"type": "string", "x-mcp-header": "Row"}}}}},
        {"name": "a_number", "inputSchema": {"type": "object", "properties": {
            "ratio": {"type": "number", "x-mcp-header": "Ratio"}}}},
    ]

    def __init__(self, versions=("2026-07-28",)):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        self.received, self.versions, self.tools = [], list(versions), list(FakeModernHttp.TOOLS)
        self.listener, self.listening = None, threading.Event()  # the open subscriptions/listen stream
        self.slow_headers, self.slow_started = None, threading.Event()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_DELETE(self):
                fake.received.append(("DELETE", lowered(self.headers), None))
                self._reply(405, None)

            def do_POST(self):
                message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                headers = lowered(self.headers)
                fake.received.append(("POST", headers, message))
                if "id" not in message:
                    return self._reply(202, None)
                id, method, params = message["id"], message["method"], message.get("params") or {}
                version = (params.get("_meta") or {}).get(META_VERSION)
                if method == "server/discover" and version not in fake.versions:
                    return self._error(400, id, -32022, "Unsupported protocol version", {"supported": fake.versions})
                problem = fake.mismatch(headers, message)
                if problem:
                    return self._error(400, id, -32020, f"Header mismatch: {problem}")
                if method == "server/discover":
                    return self._result(id, {"supportedVersions": fake.versions,
                                             "capabilities": {"tools": {"listChanged": True}},
                                             "ttlMs": 0, "cacheScope": "public", "_meta": {
                                                 "io.modelcontextprotocol/serverInfo": {"name": "modern-http"}}})
                if method == "tools/list":
                    return self._result(id, {"tools": fake.tools, "ttlMs": 0, "cacheScope": "public"})
                if method == "subscriptions/listen":  # held open: announcements go out on it
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    fake.listener = self.wfile
                    fake.listening.set()
                    try:
                        while True:
                            self.wfile.write(b": still listening\n\n")
                            self.wfile.flush()
                            time.sleep(0.05)
                    except OSError:
                        fake.received.append(("CLOSED-LISTEN", headers, message))
                    return
                if method == "tools/call" and params["name"] == "grow":
                    fake.tools.append({"name": "added", "inputSchema": {"type": "object"}})
                    note = {"jsonrpc": "2.0", "method": "notifications/tools/list_changed"}
                    fake.listener.write(f"data: {json.dumps(note)}\n\n".encode())
                    fake.listener.flush()
                    return self._result(id, {"content": [{"type": "text", "text": "grown"}]})
                if method == "tools/call" and params["name"] == "silent":  # a stream that sends nothing
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    self.wfile.flush()
                    time.sleep(3)
                    return
                if method == "tools/call" and params["name"] == "slow":
                    fake.slow_started.set()
                    if fake.slow_headers is not None:
                        fake.slow_headers.wait(5)
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    try:
                        for _ in range(50):  # until the client closes the stream, its cancel
                            self.wfile.write(b": still working\n\n")
                            self.wfile.flush()
                            time.sleep(0.05)
                    except OSError:
                        fake.received.append(("CLOSED", headers, message))
                    return
                if method == "tools/call":
                    return self._result(id, {"content": [{"type": "text", "text": json.dumps(params["arguments"])}]})
                return self._error(404, id, -32601, f"Method not found: {method}")

            def _result(self, id, result):
                self._reply(200, {"jsonrpc": "2.0", "id": id, "result": {"resultType": "complete", **result}})

            def _error(self, status, id, code, text, data=None):
                error = {"code": code, "message": text, **({"data": data} if data else {})}
                self._reply(status, {"jsonrpc": "2.0", "id": id, "error": error})

            def _reply(self, status, body):
                payload = json.dumps(body).encode() if body is not None else b""
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/mcp"
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    @staticmethod
    def mismatch(headers, message):
        """What a server must reject: headers missing, or not saying what the body says."""
        import base64
        def decoded(value):
            if value and value.startswith("=?base64?") and value.endswith("?="):
                return base64.b64decode(value[9:-2]).decode()
            return value
        params = message.get("params") or {}
        if headers.get("mcp-protocol-version") != (params.get("_meta") or {}).get(META_VERSION):
            return "MCP-Protocol-Version"
        if headers.get("mcp-method") != message["method"]:
            return "Mcp-Method"
        if message["method"] == "tools/call":
            if decoded(headers.get("mcp-name")) != params["name"]:
                return "Mcp-Name"
            arguments = params.get("arguments") or {}
            if params["name"] == "where" and decoded(headers.get("mcp-param-region")) != arguments.get("region"):
                return "Mcp-Param-Region"
        return None

    def posted(self):
        """What was posted, without the listen stream, which a thread of its own opens at any moment."""
        return [(headers, message) for verb, headers, message in self.received
                if verb == "POST" and message.get("method") != "subscriptions/listen"]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def modern_http():
    fakes = []
    def start(versions=("2026-07-28",), **options):
        fake = FakeModernHttp(versions)
        fakes.append(fake)
        server = HttpServer("web", fake.url, **options)
        server.start()
        fakes.append(server)
        return fake, server
    yield start
    for each in reversed(fakes):
        each.close()


def test_a_2026_http_server_gets_the_body_in_its_headers(modern_http):
    fake, server = modern_http()
    assert server.modern and server.server_info == {"name": "modern-http"}
    assert server.call("echo", {"x": 1}) == '{"x": 1}'
    assert [message["method"] for _, message in fake.posted()] == ["server/discover", "tools/list", "tools/call"]
    for headers, message in fake.posted():
        assert headers["mcp-protocol-version"] == "2026-07-28" and headers["mcp-method"] == message["method"]
        assert "mcp-session-id" not in headers
    assert fake.posted()[-1][0]["mcp-name"] == "echo"
    server.close()
    assert [verb for verb, _, _ in fake.received].count("DELETE") == 0  # no session to end


@pytest.mark.parametrize("region, sent", [("us-west1", "us-west1"), ("東京", "=?base64?5p2x5Lqs?="),
                                          (" padded ", "=?base64?IHBhZGRlZCA=?=")])
def test_marked_arguments_are_mirrored_in_headers(modern_http, region, sent):
    fake, server = modern_http()
    server.call("where", {"region": region, "query": {"limit": 5}})
    headers = fake.posted()[-1][0]
    assert headers["mcp-param-region"] == sent and headers["mcp-param-limit"] == "5"
    server.call("where", {"query": {}})
    assert "mcp-param-region" not in fake.posted()[-1][0]  # absent, so no header


def test_tools_whose_header_marks_break_the_rules_are_left_out(modern_http):
    _, server = modern_http()
    assert set(by_name(server)) == {"mcp__web__echo", "mcp__web__where", "mcp__web__slow"}
    assert server.rejected == {"in_items": "x-mcp-header outside a chain of properties",
                               "a_number": "x-mcp-header 'Ratio' marks a 'number', not a string, integer or boolean"}


def test_a_2026_http_call_is_cancelled_by_closing_its_stream(modern_http):
    fake, server = modern_http(call_timeout=0.3)
    with pytest.raises(McpError, match="did not answer tools/call within 0.3 s"):
        server.call("slow", {})
    deadline = time.monotonic() + 5
    while not any(verb == "CLOSED" for verb, _, _ in fake.received) and time.monotonic() < deadline:
        time.sleep(0.02)
    assert any(verb == "CLOSED" for verb, _, _ in fake.received)
    assert not any(message.get("method") == "notifications/cancelled" for _, message in fake.posted())


@pytest.mark.parametrize("cancelled", [False, True])
def test_a_late_http_stream_is_closed_after_its_request_was_abandoned(modern_http, cancelled):
    from agent.tools.registry import cancellation
    fake, server = modern_http(call_timeout=0.3)
    fake.slow_headers = threading.Event()
    cancel, errors = threading.Event(), []
    def call():
        with cancellation(cancel):
            try:
                server.call("slow", {})
            except (McpError, Cancelled) as error:
                errors.append(error)
    thread = threading.Thread(target=call)
    thread.start()
    try:
        assert fake.slow_started.wait(5)
        if cancelled:
            cancel.set()
        thread.join(2)
        assert not thread.is_alive() and len(errors) == 1
        assert isinstance(errors[0], Cancelled if cancelled else McpError)
    finally:
        fake.slow_headers.set()
    deadline = time.monotonic() + 2
    while not any(verb == "CLOSED" for verb, _, _ in fake.received) and time.monotonic() < deadline:
        time.sleep(0.02)
    assert any(verb == "CLOSED" for verb, _, _ in fake.received)


def test_a_2026_http_server_without_a_version_this_client_speaks_is_not_reached(modern_http):
    with pytest.raises(McpError, match="does not speak protocol 2026-07-28: .*Unsupported protocol version"):
        modern_http(versions=("2027-01-01",))



def test_an_older_server_that_exits_on_discover_starts_with_initialize(started, tmp_path):
    log = tmp_path / "log"
    server = started(env={"FAKE_STRICT": 1, "FAKE_LOG": log})
    assert server.legacy and not server.modern and server.restarts == 0  # not counted as a restart
    assert server.call("echo", {"text": "hi"}) == "hi"
    methods = [message.get("method") for message in logged(log)]
    assert methods[:3] == ["server/discover", "initialize", "notifications/initialized"]  # two processes


@pytest.mark.parametrize("env", [{"FAKE_DEAF": 1}, {"FAKE_EMPTY": 1}])
def test_a_discover_that_gets_no_discover_result_falls_back_to_initialize(started, monkeypatch, env):
    monkeypatch.setattr(StdioServer, "discover_wait", 0.3)
    server = started(env=env)
    assert server.legacy and server.protocol_version == "2025-11-25" and server.call("echo", {"text": "x"}) == "x"


def test_header_values_are_plain_only_when_printable_ascii():
    from agent.mcp.http import _header_value
    assert _header_value("us-west1") == "us-west1"
    assert _header_value("=?base64?literal?=") == "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?="  # the spec's example
    assert _header_value("a\tb") == "=?base64?YQli?="  # a tab is a control character
    assert _header_value("line1\nline2") == "=?base64?bGluZTEKbGluZTI=?="


def test_a_header_name_marked_twice_ignoring_case_is_refused():
    from agent.mcp.http import _mirrored
    schema = {"type": "object", "properties": {"a": {"type": "string", "x-mcp-header": "Region"},
                                                "b": {"type": "string", "x-mcp-header": "region"}}}
    with pytest.raises(ValueError, match="is used twice"):
        _mirrored(schema)


def test_a_2026_http_cancel_does_not_wait_for_a_silent_stream(modern_http):
    fake, server = modern_http(call_timeout=0.3)
    started = time.monotonic()
    with pytest.raises(McpError, match="did not answer tools/call"):
        server.call("silent", {})
    assert time.monotonic() - started < 1.5



def test_a_form_a_2026_server_asks_for_is_answered_through_elicit(started, tmp_path):
    log, asked = tmp_path / "log", []
    def elicit(server, params):
        asked.append((server, params["message"], list(params["requestedSchema"]["properties"])))
        return {"action": "accept", "content": {"name": "Ada"}}
    server = started(env={"FAKE_MODERN": 1, "FAKE_LOG": log}, elicit=elicit)
    assert server.call("needs_input", {}) == "hello Ada, state s1"
    assert asked == [("fake", "Who are you?", ["name"])]
    calls = [m for m in logged(log) if m.get("method") == "tools/call"]
    assert "inputResponses" not in calls[0]["params"] and calls[1]["params"]["requestState"] == "s1"
    assert calls[0]["id"] != calls[1]["id"]
    assert calls[1]["params"]["_meta"]["io.modelcontextprotocol/clientCapabilities"] == {"elicitation": {"form": {}}}


def test_a_declined_form_reaches_the_server(started):
    server = started(env={"FAKE_MODERN": 1}, elicit=lambda server, params: {"action": "decline"})
    assert server.call("needs_input", {}) == "you chose to decline"


def test_a_server_that_keeps_asking_is_stopped(started):
    server = started(env={"FAKE_MODERN": 1}, elicit=lambda server, params: {"action": "accept", "content": {}})
    with pytest.raises(McpError, match="asked for input to tools/call more than 5 times"):
        server.call("asks_forever", {})



def test_a_2026_http_server_announces_a_new_tool_list_on_the_listen_stream(modern_http):
    fake, server = modern_http()
    assert fake.listening.wait(5)
    [listen] = [message for verb, _, message in fake.received
                if verb == "POST" and message.get("method") == "subscriptions/listen"]
    assert listen["params"]["notifications"] == {"toolsListChanged": True}
    assert server.call("grow", {}) == "grown"
    deadline = time.monotonic() + 5
    while not server.changed and time.monotonic() < deadline:
        time.sleep(0.02)
    assert server.refresh() and "mcp__web__added" in by_name(server)
    server.close()
    deadline = time.monotonic() + 5
    while not any(verb == "CLOSED-LISTEN" for verb, _, _ in fake.received) and time.monotonic() < deadline:
        time.sleep(0.02)
    assert any(verb == "CLOSED-LISTEN" for verb, _, _ in fake.received)  # close() ends the stream


def test_an_older_http_server_without_a_message_stream_is_asked_once(http, monkeypatch):
    fake, server = http()
    monkeypatch.setattr(server, "capabilities", {"tools": {"listChanged": True}})
    server._listen()
    time.sleep(0.5)
    gets = [verb for verb, headers, _ in fake.received if verb == "GET" and "last-event-id" not in headers]
    assert gets == ["GET"]  # it answered 405, so it is not asked again



def test_the_model_answers_a_server_that_asks_to_sample_it(started, tmp_path):
    log, asked = tmp_path / "log", []
    def sample(server, params):
        asked.append((server, params["systemPrompt"], params["messages"][0]["content"]["text"]))
        return {"role": "assistant", "content": {"type": "text", "text": "teal"}, "model": "m", "stopReason": "endTurn"}
    server = started(env={"FAKE_MODERN": 1, "FAKE_LOG": log}, sample=sample, roots=[{"uri": "file:///work"}])
    assert server.call("needs_sample", {}) == "the model said teal"
    assert asked == [("fake", "Answer in one word.", "Name a color.")]
    assert server.call("needs_roots", {}) == "file:///work"
    capabilities = [m for m in logged(log) if m.get("method") == "tools/call"][0]["params"]["_meta"][
        "io.modelcontextprotocol/clientCapabilities"]
    assert capabilities == {"sampling": {}, "roots": {}}  # no elicit, so no elicitation


def test_what_the_client_does_not_offer_fails_the_call(started):
    server = started(env={"FAKE_MODERN": 1}, elicit=lambda server, params: {"action": "decline"})
    with pytest.raises(McpError, match=r"\(sampling/createMessage\), which this client does not provide"):
        server.call("needs_sample", {})
