"""run_command with the none backend: limits, environment and output."""

import json
import os
import re
import shlex
import subprocess
import sys
import time

import pytest

from agent.tools.shell import command
from agent.tools.shell.command import command_tool, run
from agent.tools.shell.sandbox import Policy, Sandbox
from agent.tools.registry import ToolRegistry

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


def test_an_interrupt_kills_the_command_but_keeps_the_sandbox(policy, monkeypatch):
    marker = policy.workspace / "late"
    closed = []

    class Recorder(Sandbox):
        def close(self):
            closed.append(True)

    def wait(self, timeout=None):
        if timeout is not None:
            raise KeyboardInterrupt  # Ctrl+C while the command runs
        return real_wait(self)

    real_wait = subprocess.Popen.wait
    monkeypatch.setattr(subprocess.Popen, "wait", wait)
    with pytest.raises(KeyboardInterrupt):
        run(f"sleep 1; touch {marker}", Recorder(), policy)
    assert closed == []  # other agents may still use it; its owner closes it
    time.sleep(1.5)
    assert not marker.exists()


def test_long_output_keeps_its_start_and_end(policy):
    script = shlex.quote("print('a' * 50000 + 'END')")
    out = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy)["stdout"]
    assert out.startswith("a" * 100) and out.endswith("END\n")
    assert "\n[... 34004 bytes omitted ...]\n" in out  # 50004 bytes, of which 8000 + 8000 are kept
    assert len(out.encode()) < command.OUTPUT_LIMIT + 100


def _saved(text: str) -> str:
    """The file a cut names, from the workspace."""
    match = re.search(r"; all of it is in (\S+) \.\.\.\]", text)
    assert match, text
    return match.group(1)


def test_a_cut_stream_is_saved_whole_and_its_cut_names_the_file(policy):
    script = shlex.quote("print('a' * 50000 + 'END')")
    out = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy, save_output=True)["stdout"]
    assert out.startswith("a" * 100) and out.endswith("END\n") and "\n[... 34004 bytes omitted; " in out
    saved = _saved(out)
    assert re.fullmatch(r"\.agent-output/[0-9a-f]{32}\.stdout", saved)
    assert (policy.workspace / saved).read_text() == "a" * 50000 + "END\n"
    assert len(out.encode()) < command.OUTPUT_LIMIT + 120


def test_a_stream_that_fits_leaves_no_file(policy):
    result = run("echo short; echo also short >&2", Sandbox(), policy, save_output=True)
    assert result["stdout"] == "short\n" and result["stderr"] == "also short\n"
    assert list((policy.workspace / command.OUTPUT_DIR).iterdir()) == []


def test_each_cut_stream_gets_its_own_file(policy):
    script = shlex.quote("import sys; print('o' * 20000); print('e' * 20000, file=sys.stderr)")
    result = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy, save_output=True)
    out, err = _saved(result["stdout"]), _saved(result["stderr"])
    assert out.endswith(".stdout") and err.endswith(".stderr")
    assert (policy.workspace / err).read_text() == "e" * 20000 + "\n"


def test_a_saved_stream_stops_at_its_cap(policy, monkeypatch):
    monkeypatch.setattr(command, "MAX_SAVED", 20000)
    script = shlex.quote("print('a' * 50000 + 'END')")
    out = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy, save_output=True)["stdout"]
    match = re.search(r"; its first 20000 bytes are in (\S+) \.\.\.\]", out)
    assert match and (policy.workspace / match.group(1)).read_text() == "a" * 20000


def test_a_stream_still_open_names_what_was_read_so_far(policy, monkeypatch):
    # A process that left the group can hold the pipe after the command ends: its file is still growing.
    monkeypatch.setattr(command, "READ_WAIT", 0.3)
    read, write = os.pipe()
    capture = command._Capture(os.fdopen(read, "rb"), policy.workspace, "stdout")
    try:
        os.write(write, b"a" * 20000)
        text = capture.text()
    finally:
        os.close(write)
    assert re.search(r"; the 20000 bytes read so far are in \.agent-output/[0-9a-f]{32}\.stdout \.\.\.\]", text), text
    assert "all of it" not in text
    capture._thread.join(5)


def test_only_the_newest_saved_streams_are_kept(policy, monkeypatch):
    monkeypatch.setattr(command, "MAX_SAVED_FILES", 2)
    script = shlex.quote("print('a' * 20000)")
    names = [_saved(run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), policy, save_output=True)["stdout"])
             for _ in range(3)]
    left = sorted(path.name for path in (policy.workspace / command.OUTPUT_DIR).iterdir())
    assert left == sorted(name.rsplit("/", 1)[1] for name in names[1:])


def test_a_link_where_the_output_goes_is_not_followed(tmp_path):
    workspace, outside = tmp_path / "workspace", tmp_path / "outside"
    workspace.mkdir()
    outside.mkdir()
    (workspace / ".agent-output").symlink_to(outside)
    with pytest.raises(OSError):
        command_tool(Sandbox(), Policy(workspace), save_output=True)
    # A link planted after the tool was made: the stream is cut as without saving, and nothing lands outside.
    script = shlex.quote("print('a' * 20000)")
    out = run(f"{shlex.quote(sys.executable)} -c {script}", Sandbox(), Policy(workspace), save_output=True)["stdout"]
    assert "\n[... 4001 bytes omitted ...]\n" in out and list(outside.iterdir()) == []


def test_saving_where_deny_read_hides_the_output_is_refused(tmp_path):
    class Isolated(Sandbox):
        isolated = True

    policy = Policy(tmp_path, deny_read=(tmp_path / ".agent-output",))
    with pytest.raises(ValueError, match="deny_read hides .agent-output"):
        command_tool(Isolated(), policy, save_output=True)
    with pytest.raises(ValueError, match="deny_read hides .agent-output"):
        run("true", Isolated(), policy, save_output=True)
    assert not (tmp_path / ".agent-output").exists()


def test_the_tool_says_where_cut_output_is_saved(policy):
    assert "saved in .agent-output" not in command_tool(Sandbox(), policy).description
    tool = command_tool(Sandbox(), policy, save_output=True)
    assert "the whole stream is saved in .agent-output in the workspace" in tool.description
    assert (policy.workspace / command.OUTPUT_DIR).is_dir()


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
    for name in ("OPENROUTER_API_KEY", "MY_SECRET", "github_token", "MONKEY"):  # *KEY* matches MONKEY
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


def test_the_model_is_told_when_git_can_commit(tmp_path):
    class Isolated(Sandbox):
        isolated = True

    (tmp_path / ".git").mkdir()
    for git in (True, False):
        told = command_tool(Isolated(), Policy(tmp_path, writable=True, git=git)).description
        assert ("git can commit" in told and "not committed: stage and commit only files you changed" in told) is git
        assert ("writable except git hooks and git config," in told) is git
        assert ("writable except .git," in told) is not git


def test_commands_need_a_posix_system(policy, monkeypatch):
    monkeypatch.setattr("agent.tools.shell.command.AVAILABLE", False)
    with pytest.raises(OSError, match="POSIX"):
        command_tool(Sandbox(), policy)
    with pytest.raises(OSError, match="POSIX"):
        run("ls", Sandbox(), policy)


def test_cancelling_the_run_kills_the_command_but_keeps_the_sandbox(policy):
    import threading
    marker = policy.workspace / "late"
    closed, cancel = [], threading.Event()

    class Recorder(Sandbox):
        def close(self):
            closed.append(True)

    tools = ToolRegistry([command_tool(Recorder(), policy)])
    call = {"id": "c", "type": "function", "function": {
        "name": "run_command", "arguments": json.dumps({"command": f"sleep 1; touch {marker}"})}}
    threading.Timer(0.2, cancel.set).start()
    started = time.monotonic()
    error = json.loads(tools.execute(call, lambda c: True, cancel)["content"])["error"]  # no sandbox: approve
    assert error["type"] == "Cancelled" and time.monotonic() - started < 0.8
    assert closed == []  # other agents may still be running commands in it
    time.sleep(1.5)
    assert not marker.exists()


def test_threads_share_one_domain_proxy(policy, monkeypatch):
    import threading
    from agent.tools.shell import sandbox as sandboxes
    started = []

    class Proxy:
        def __init__(self, domains):
            self.domains, self.allow_private = domains, False
            started.append(self)
            time.sleep(0.05)  # widen the window in which a second thread could start another

        def close(self):
            pass

    monkeypatch.setattr(sandboxes, "DomainProxy", Proxy)
    box, wanted = Sandbox(), Policy(policy.workspace, domains=("example.com",))
    threads = [threading.Thread(target=box._proxy_for, args=(wanted,)) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(started) == 1


@pytest.mark.parametrize("ending", ["finished", "timed_out", "interrupted", "cancelled"])
def test_the_sandbox_stops_what_a_command_left_inside_it(policy, monkeypatch, ending):
    import threading
    stopped = []

    class Recorder(Sandbox):
        def stop_command(self, wrapped):
            stopped.append(wrapped)  # Docker kills it in the container; killing docker exec would not

    command, cancel = ("true", None) if ending == "finished" else ("sleep 5", threading.Event())
    if ending == "interrupted":
        real_wait = subprocess.Popen.wait
        def wait(self, timeout=None):
            if timeout is not None:
                raise KeyboardInterrupt
            return real_wait(self)
        monkeypatch.setattr(subprocess.Popen, "wait", wait)
    if ending == "cancelled":
        threading.Timer(0.2, cancel.set).start()
    tools = ToolRegistry([command_tool(Recorder(), policy)])
    call = {"id": "c", "type": "function", "function": {"name": "run_command", "arguments": json.dumps(
        {"command": command, "timeout": 0.3 if ending == "timed_out" else 10})}}
    if ending == "interrupted":
        with pytest.raises(KeyboardInterrupt):
            tools.execute(call, lambda c: True, cancel)
    else:
        tools.execute(call, lambda c: True, cancel)
    # After a normal exit too: a server it left in the background would otherwise run on in the container.
    assert stopped == [["/bin/sh", "-c", command]]


def test_a_failing_stop_does_not_hide_the_interrupt(policy, monkeypatch):
    class Broken(Sandbox):
        def stop_command(self, wrapped):
            raise subprocess.TimeoutExpired(["docker", "exec"], 30)  # a hung docker daemon

    real_wait = subprocess.Popen.wait
    def wait(self, timeout=None):
        if timeout is not None:
            raise KeyboardInterrupt
        return real_wait(self)
    monkeypatch.setattr(subprocess.Popen, "wait", wait)
    tools = ToolRegistry([command_tool(Broken(), policy)])
    call = {"id": "c", "type": "function", "function": {"name": "run_command", "arguments": '{"command": "sleep 5"}'}}
    with pytest.raises(KeyboardInterrupt):
        tools.execute(call, lambda c: True)
