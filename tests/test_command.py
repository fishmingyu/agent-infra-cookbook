"""run_command with the none backend: limits, environment and output."""

import json
import shlex
import subprocess
import sys
import time

import pytest

from agent import command
from agent.command import command_tool, run
from agent.sandbox import Policy, Sandbox
from agent.tools import ToolRegistry

pytestmark = pytest.mark.skipif(not command.AVAILABLE, reason="needs /bin/sh")


@pytest.fixture
def policy(tmp_path):
    return Policy(tmp_path)


def test_a_command_runs_in_the_workspace(policy):
    result = run("pwd -P; echo out; echo err >&2; exit 3", Sandbox(), policy)
    assert result == {"exit_code": 3, "stdout": f"{policy.workspace.resolve()}\nout\n", "stderr": "err\n",
                      "timed_out": False}


def test_a_timeout_kills_the_command_and_what_it_started(policy):
    marker = policy.workspace / "late"
    started = time.monotonic()
    result = run(f"(sleep 1; touch {marker}) & sleep 30", Sandbox(), policy, timeout=0.3)
    assert result["timed_out"] and result["exit_code"] is None
    assert time.monotonic() - started < 5
    time.sleep(1.5)
    assert not marker.exists()


def test_background_processes_do_not_outlive_the_command(policy):
    marker = policy.workspace / "late"
    started = time.monotonic()
    result = run(f"(sleep 1; touch {marker}) & echo started", Sandbox(), policy)
    assert result["stdout"] == "started\n" and not result["timed_out"]
    assert time.monotonic() - started < 1
    time.sleep(1.5)
    assert not marker.exists()


def test_an_interrupt_kills_the_command_and_closes_the_sandbox(policy, monkeypatch):
    marker = policy.workspace / "late"
    closed = []

    class Recorder(Sandbox):
        def close(self):
            closed.append(True)  # Docker stops its container: killing docker exec leaves the command running

    def wait(self, timeout=None):
        if timeout is not None:
            raise KeyboardInterrupt  # Ctrl+C while the command runs
        return real_wait(self)

    real_wait = subprocess.Popen.wait
    monkeypatch.setattr(subprocess.Popen, "wait", wait)
    with pytest.raises(KeyboardInterrupt):
        run(f"sleep 1; touch {marker}", Recorder(), policy)
    assert closed == [True]
    time.sleep(1.5)
    assert not marker.exists()


def test_long_output_keeps_its_start_and_end(policy):
    script = shlex.quote("print('a' * 50000 + 'END')")
    out = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy)["stdout"]
    assert out.startswith("a" * 100) and out.endswith("END\n")
    assert "\n[... 34004 bytes omitted ...]\n" in out  # 50004 bytes, of which 8000 + 8000 are kept
    assert len(out.encode()) < command.OUTPUT_LIMIT + 100


def test_a_flood_of_output_stays_bounded(policy):
    result = run("yes", Sandbox(), policy, timeout=1)
    assert result["timed_out"]
    assert len(result["stdout"].encode()) < command.OUTPUT_LIMIT + 100


def test_invalid_output_bytes_are_replaced(policy):
    assert run("printf 'ok\\377'", Sandbox(), policy)["stdout"] == "ok�"


def test_stdin_is_empty(policy):
    assert run("cat", Sandbox(), policy, timeout=5) == {"exit_code": 0, "stdout": "", "stderr": "",
                                                         "timed_out": False}


def test_credentials_are_not_passed_to_commands(policy, monkeypatch):
    for name in ("OPENROUTER_API_KEY", "MY_SECRET", "github_token", "MONKEY"):  # *KEY* matches MONKEY, as in Codex
        monkeypatch.setenv(name, "hidden")
    monkeypatch.setenv("KEEP_ME", "visible")
    out = run("env", Sandbox(), policy)["stdout"]
    assert "hidden" not in out and "KEEP_ME=visible" in out


@pytest.mark.parametrize("line, timeout", [
    ("", 10), ("   ", 10), ("echo\0x", 10), (["ls"], 10),
    ("ls", 0), ("ls", 121), ("ls", True), ("ls", "5"), ("ls", float("inf")),
])
def test_invalid_arguments_are_refused(policy, line, timeout):
    with pytest.raises(ValueError):
        run(line, Sandbox(), policy, timeout=timeout)


def test_the_wrapped_argv_is_what_runs(policy):
    class Echo(Sandbox):
        def wrap(self, argv, policy, *, timeout):
            return ["/bin/echo", "wrapped", argv[2], str(timeout)]
    assert run("ls", Echo(), policy, timeout=7)["stdout"] == "wrapped ls 7\n"


def test_the_tool_needs_approval_without_isolation(policy):
    tool = command_tool(Sandbox(), policy)
    assert tool.name == "run_command" and tool.needs_approval is True
    assert "without a sandbox" in tool.description
    tools = ToolRegistry([tool])
    call = {"id": "c", "type": "function", "function": {
        "name": "run_command", "arguments": json.dumps({"command": "echo hi"})}}
    assert json.loads(tools.execute(call)["content"])["error"]["type"] == "Rejected"
    assert json.loads(tools.execute(call, lambda c: True)["content"])["stdout"] == "hi\n"


@pytest.mark.parametrize("network, needs", [(False, False), (True, True)])
def test_isolated_commands_need_approval_only_with_network(tmp_path, network, needs):
    class Isolated(Sandbox):
        name = "test"
        isolated = True
    tool = command_tool(Isolated(), Policy(tmp_path, network=network))
    assert tool.needs_approval is needs
    assert ("approves each command" in tool.description) is needs


def test_commands_need_a_posix_system(policy, monkeypatch):
    monkeypatch.setattr("agent.command.AVAILABLE", False)
    with pytest.raises(OSError, match="POSIX"):
        command_tool(Sandbox(), policy)
    with pytest.raises(OSError, match="POSIX"):
        run("ls", Sandbox(), policy)
