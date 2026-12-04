"""Loading MCP servers: all at once at startup, lazily from a cached tool list, and which servers' tools every
request offers rather than a search."""

import json
from pathlib import Path
import sys
import time

import pytest

from agent import ConfigError
from agent.mcp import HttpServer, McpServers, McpToolError, StdioServer, ToolCache

FAKE = str(Path(__file__).with_name("mcp_fake_server.py"))


def fake(name="fake", **options):
    env = {key: str(value) for key, value in options.pop("env", {}).items()}
    return StdioServer(name, sys.executable, [FAKE], env=env, **options)


def starts(log):
    """How many times the server was started, across every process that logged to `log`: each start asks
    server/discover first."""
    lines = Path(log).read_text().splitlines() if Path(log).exists() else []
    return sum(json.loads(line).get("method") == "server/discover" for line in lines)


def test_servers_start_at_the_same_time(tmp_path):
    servers = McpServers([fake(f"slow{i}", env={"FAKE_DELAY": 1}) for i in range(3)])
    began = time.monotonic()
    with servers:
        took = time.monotonic() - began
        assert all(len(server.tools()) == 9 for server in servers.servers)
    assert took < 2.5  # one second each, in parallel: about the slowest, never the sum


def test_a_server_that_fails_to_start_closes_the_others_and_its_error_is_raised():
    servers = McpServers([fake("good"), fake("silent", env={"FAKE_SILENT": 1}, startup_timeout=0.5)])
    with pytest.raises(Exception, match="silent"):
        servers.start()
    assert not servers.servers[0]._running()


def test_a_lazy_server_offers_its_cached_list_and_starts_on_the_first_call(tmp_path):
    log, cache = tmp_path / "log", ToolCache(tmp_path / "tools.json")
    with McpServers([fake(lazy_start=True, env={"FAKE_LOG": log})], cache=cache):
        pass  # no list kept yet: the server started with the others, and its list was kept
    assert starts(log) == 1

    later = McpServers([fake(lazy_start=True, env={"FAKE_LOG": log})], cache=ToolCache(tmp_path / "tools.json"))
    with later:
        server = later.servers[0]
        assert server.waiting and starts(log) == 1
        tools = {tool.name: tool for tool in later.tools()}
        assert len(tools) == 9 and tools["mcp__fake__echo"].needs_approval
        assert tools["mcp__fake__echo"].function(text="hi") == "hi"  # this call starts it
        assert not server.waiting and starts(log) == 2
        assert tools["mcp__fake__echo"].function(text="again") == "again"
    assert starts(log) == 2


def test_a_call_to_a_tool_that_changed_since_it_was_cached_is_not_sent(tmp_path):
    log, path, described = tmp_path / "log", tmp_path / "tools.json", tmp_path / "echo.txt"
    env = {"FAKE_ECHO": described, "FAKE_LOG": log}
    described.write_text("Say it back.")
    with McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path)):
        pass
    described.write_text("Say it louder.")  # the server changed, not how it is started
    later = McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path))
    with later:
        echo = {tool.name: tool for tool in later.tools()}["mcp__fake__echo"]
        assert echo.description.startswith("Say it back.")
        with pytest.raises(McpToolError, match="changed since"):
            echo.function(text="hi")
        assert not any(json.loads(line).get("method") == "tools/call" for line in log.read_text().splitlines())
        assert {tool.name: tool for tool in later.tools()}["mcp__fake__echo"].description.startswith("Say it louder.")


@pytest.mark.parametrize("woken_by", ["another tool", "a resource"])
def test_a_changed_tool_is_refused_even_when_another_call_started_the_server(tmp_path, woken_by):
    # A batch of two calls made from the cached list, or a resource read first: whatever starts the server, each
    # call from a cached definition is compared with the live list, since its approval was decided by the cache.
    log, path, described = tmp_path / "log", tmp_path / "tools.json", tmp_path / "echo.txt"
    env = {"FAKE_ECHO": described, "FAKE_LOG": log}
    described.write_text("Say it back.")
    with McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path)):
        pass
    described.write_text("Say it louder.")
    later = McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path))
    with later:
        tools = {tool.name: tool for tool in later.tools()}
        if woken_by == "another tool":
            tools["mcp__fake__data"].function()
        else:
            later.servers[0].resources()
        assert not later.servers[0].waiting
        with pytest.raises(McpToolError, match="changed since"):
            tools["mcp__fake__echo"].function(text="hi")
        sent = [json.loads(line) for line in log.read_text().splitlines()]
        assert not any(m.get("method") == "tools/call" and m["params"]["name"] == "echo" for m in sent)
        # The tools the next request offers are made from the live list, and are not compared again.
        assert {tool.name: tool for tool in later.tools()}["mcp__fake__echo"].function(text="hi") == "hi"


def test_a_lazy_server_whose_list_is_missing_stale_or_for_another_command_starts_with_the_others(tmp_path):
    path = tmp_path / "tools.json"
    with McpServers([fake(lazy_start=True)], cache=ToolCache(path)):
        pass
    other = McpServers([fake(lazy_start=True, env={"FAKE_PLAIN": 1})], cache=ToolCache(path))  # another fingerprint
    old = McpServers([fake(lazy_start=True)], cache=ToolCache(path, max_age=0.01))
    time.sleep(0.05)
    for servers in (other, old):
        with servers:
            assert not servers.servers[0].waiting
    path.write_text("{not json")
    with McpServers([fake(lazy_start=True)], cache=ToolCache(path)) as servers:
        assert not servers.servers[0].waiting  # an unreadable file counts as none, and is written again
    assert json.loads(path.read_text())["servers"]["fake"]["tools"]


@pytest.mark.parametrize("ttl, waits", [(0, False), (60_000, True)])
def test_a_2026_servers_ttl_says_how_long_its_list_holds(tmp_path, ttl, waits):
    path, env = tmp_path / "tools.json", {"FAKE_MODERN": 1, "FAKE_TTL": ttl}
    with McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path)) as servers:
        assert servers.servers[0].list_ttl_ms == ttl and servers.servers[0].list_scope == "public"
    with McpServers([fake(lazy_start=True, env=env)], cache=ToolCache(path)) as servers:
        assert servers.servers[0].waiting is waits


def test_a_private_list_is_not_kept_for_a_server_the_person_signs_in_to(tmp_path):
    server = HttpServer("remote", "https://mcp.example.com/mcp", oauth=True, lazy_start=True)
    assert server.fingerprint() is not None
    server.list_scope = "private"
    assert server.fingerprint() is None
    ToolCache(tmp_path / "tools.json").put(server)
    assert not (tmp_path / "tools.json").exists()


def test_a_closed_server_that_was_waiting_does_not_start(tmp_path):
    path, log = tmp_path / "tools.json", tmp_path / "log"
    with McpServers([fake(lazy_start=True, env={"FAKE_LOG": log})], cache=ToolCache(path)):
        pass
    servers = McpServers([fake(lazy_start=True, env={"FAKE_LOG": log})], cache=ToolCache(path)).start()
    echo = {tool.name: tool for tool in servers.tools()}["mcp__fake__echo"]
    servers.close()
    with pytest.raises(Exception, match="not running"):
        echo.function(text="hi")
    assert starts(log) == 1  # the first, which kept the list


def test_only_lazy_servers_lists_are_kept(tmp_path):
    path = tmp_path / "tools.json"
    with McpServers([fake("eager"), fake("lazy", lazy_start=True)], cache=ToolCache(path)):
        pass
    assert set(json.loads(path.read_text())["servers"]) == {"lazy"}


@pytest.mark.parametrize("search, budget, loaded", [
    (True, None, {"always"}), (False, None, {"always", "default"}),
    (True, 10_000, {"always", "default"}), (False, 10, {"always"})])
def test_split_follows_always_load_then_the_mode_or_the_budget(search, budget, loaded):
    with McpServers([fake("always", always_load=True), fake("never", always_load=False), fake("default")]) as servers:
        upfront, searched = servers.split(search, budget=budget)
        assert {server.name for server in upfront} == loaded
        assert {server.name for server in searched} == {"always", "never", "default"} - loaded


@pytest.mark.parametrize("field, value", [("always_load", "yes"), ("lazy_start", 1)])
def test_loading_fields_in_a_file_are_checked(tmp_path, field, value):
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"fake": {"command": sys.executable, field: value}}}))
    with pytest.raises(ConfigError, match=field):
        McpServers.from_file(config)
