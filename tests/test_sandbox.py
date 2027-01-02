"""Sandbox backends turn a command's argv into one that runs under their restrictions."""

import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

import pytest

from agent.tools.registry import ToolRegistry
from agent.tools.shell.command import command_tool, run
from agent.tools.shell.sandbox import (BRIDGE, BRIDGE_PORT, PROTECTED, SECCOMP, Bubblewrap, Docker, Policy, Sandbox, Seatbelt,
                           _helper_mounts, _resolv_conf, choose, git_directory, seatbelt_profile)

PYTHON = shlex.quote(sys.executable)  # the interpreter path may contain spaces


def contains(args, part):
    return any(args[i:i + len(part)] == part for i in range(len(args)))


def test_the_none_backend_runs_the_argv_as_it_is(tmp_path):
    sandbox = choose("none")
    assert (sandbox.name, sandbox.isolated, sandbox.available()) == ("none", False, True)
    assert sandbox.wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path), timeout=10) == ["/bin/sh", "-c", "ls"]


def test_an_unknown_sandbox_is_an_error():
    with pytest.raises(ValueError, match="unknown sandbox 'jail'"):
        choose("jail")


def test_policy_needs_an_absolute_existing_directory(tmp_path):
    for workspace in (Path("relative"), tmp_path / "missing", str(tmp_path)):
        with pytest.raises(ValueError):
            Policy(workspace)
    with pytest.raises(ValueError):
        Policy(tmp_path, writable="yes")


def test_policy_domains_are_normalized_and_exclude_the_whole_network(tmp_path):
    assert Policy(tmp_path, domains=["PyPI.org", "*.github.com", "pypi.org."]).domains == ("pypi.org", "*.github.com")
    with pytest.raises(ValueError, match="already reaches every domain"):
        Policy(tmp_path, network=True, domains=("pypi.org",))
    for domains in ("pypi.org", ("https://pypi.org",)):
        with pytest.raises(ValueError):
            Policy(tmp_path, domains=domains)


def test_policy_hides_resolved_absolute_paths_but_never_the_workspace(tmp_path):
    (tmp_path / "ws").mkdir()
    (tmp_path / "real").mkdir()
    (tmp_path / "link").symlink_to(tmp_path / "real")
    policy = Policy(tmp_path / "ws", deny_read=[tmp_path / "link", tmp_path / "real", tmp_path / "missing"])
    assert policy.deny_read == (tmp_path.resolve() / "real", tmp_path.resolve() / "missing")
    for hidden in (tmp_path / "ws", tmp_path, Path("relative"), str(tmp_path / "real")):
        with pytest.raises(ValueError):
            Policy(tmp_path / "ws", deny_read=(hidden,))


def test_the_none_backend_cannot_hide_paths(tmp_path):
    policy = Policy(tmp_path, deny_read=(Path.home() / ".ssh",))
    with pytest.raises(ValueError, match="the none sandbox cannot hide paths"):
        command_tool(Sandbox(), policy)
    assert "these paths are hidden: " + str(policy.deny_read[0]) in command_tool(Bubblewrap(), policy).description


@pytest.mark.parametrize("sandbox", [Sandbox(), Docker()])
def test_only_bwrap_and_seatbelt_limit_the_network_to_domains(tmp_path, sandbox):
    with pytest.raises(ValueError, match="cannot limit the network to domains"):
        command_tool(sandbox, Policy(tmp_path, domains=("pypi.org",)))
    with pytest.raises(ValueError, match="cannot limit the network to domains"):
        run("true", sandbox, Policy(tmp_path, domains=("pypi.org",)))


def test_a_domain_allowlist_runs_without_approval_and_names_the_domains(tmp_path):
    tool = command_tool(Bubblewrap(), Policy(tmp_path, domains=("pypi.org", "*.github.com")))
    assert tool.needs_approval is False
    assert "only these domains are reachable, over HTTP and HTTPS through a proxy: pypi.org, *.github.com" \
        in tool.description


# ---- bubblewrap ----

def test_bwrap_mounts_a_read_only_workspace_and_cuts_the_network(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.tools.shell.sandbox._hidden_dirs", lambda: ["/run"])
    monkeypatch.setattr("agent.tools.shell.sandbox._resolv_conf", lambda: [])
    monkeypatch.setattr("agent.tools.shell.sandbox._helper_mounts", lambda *mounted: ["--ro-bind", "/py", "/py"])
    ws = str(tmp_path)
    assert Bubblewrap().wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path), timeout=10) == [
        "bwrap", "--new-session", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev",
        "--tmpfs", "/tmp", "--ro-bind", ws, ws, "--tmpfs", "/run", "--ro-bind", "/py", "/py",
        "--unshare-user", "--unshare-pid", "--unshare-ipc",
        "--unshare-net", "--as-pid-1", "--proc", "/proc", "--chdir", ws, "--cap-drop", "ALL", "--",
        sys.executable, "-I", str(SECCOMP), "--", "/bin/sh", "-c", "ls"]


def test_bwrap_keeps_protected_paths_read_only_in_a_writable_workspace(tmp_path, monkeypatch):
    stub = "/run/systemd/resolve/stub-resolv.conf"
    monkeypatch.setattr("agent.tools.shell.sandbox._hidden_dirs", lambda: ["/run", "/mnt/wslg"])
    monkeypatch.setattr("agent.tools.shell.sandbox._resolv_conf", lambda: ["--ro-bind", stub, stub])
    (tmp_path / ".git").mkdir()
    (tmp_path / ".claude" / "commands").mkdir(parents=True)
    (tmp_path / ".mcp.json").write_text("{}")
    ws, git = str(tmp_path), str(tmp_path / ".git")
    commands, mcp = str(tmp_path / ".claude" / "commands"), str(tmp_path / ".mcp.json")
    args = Bubblewrap().wrap(["true"], Policy(tmp_path, writable=True, network=True), timeout=10)
    assert contains(args, ["--bind", ws, ws, "--ro-bind", git, git, "--ro-bind", commands, commands,
                           "--ro-bind", mcp, mcp,
                           "--tmpfs", "/run", "--tmpfs", "/mnt/wslg", "--ro-bind", stub, stub])
    assert str(tmp_path / ".vscode") not in args  # only existing paths can be mounted over
    assert git not in Bubblewrap().wrap(["true"], Policy(tmp_path), timeout=10)  # all read-only anyway
    assert args.index("/tmp") < args.index(ws)  # the workspace is mounted after the /tmp that may hold it
    assert "--unshare-net" not in args


def test_bwrap_mounts_only_a_protected_name_that_is_a_real_path(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.tools.shell.sandbox._hidden_dirs", lambda: [])
    monkeypatch.setattr("agent.tools.shell.sandbox._resolv_conf", lambda: [])
    ws, host = tmp_path / "ws", tmp_path / "host"
    (ws / "editor").mkdir(parents=True)
    (ws / ".idea").mkdir()
    (ws / ".claude" / "commands").mkdir(parents=True)
    host.mkdir()
    (ws / ".vscode").symlink_to(ws / "editor")  # a link is left as a missing name is, inside the workspace or out
    (ws / ".git").symlink_to(host)
    os.chmod(ws / ".claude", 0)  # a command can make a parent unreadable: the check must not raise
    try:
        args = Bubblewrap().wrap(["true"], Policy(ws, writable=True, network=True), timeout=10)
    finally:
        os.chmod(ws / ".claude", 0o755)
    idea = str(ws / ".idea")
    assert contains(args, ["--ro-bind", idea, idea])
    # The read-only mounts of the workspace and the host directory alone: the checkout and its .venv are mounted too.
    kept = [args[i + 1] for i, arg in enumerate(args)
            if arg == "--ro-bind" and args[i + 1].startswith((str(ws), str(host)))]
    assert kept == [idea], kept


def test_bwrap_covers_hidden_paths_after_the_workspace(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.tools.shell.sandbox._hidden_dirs", lambda: [])
    monkeypatch.setattr("agent.tools.shell.sandbox._resolv_conf", lambda: [])
    (tmp_path / "secrets").mkdir()
    (tmp_path / ".env").write_text("TOKEN=x\n")
    ws, secrets, env = str(tmp_path), str(tmp_path / "secrets"), str(tmp_path / ".env")
    policy = Policy(tmp_path, writable=True, deny_read=(tmp_path / "secrets", tmp_path / ".env", tmp_path / "gone"))
    args = Bubblewrap().wrap(["true"], policy, timeout=10)
    assert contains(args, ["--bind", ws, ws, "--tmpfs", secrets, "--remount-ro", secrets,
                           "--ro-bind", "/dev/null", env])
    assert str(tmp_path / "gone") not in args  # nothing to hide yet


def test_bwrap_with_domains_bridges_to_the_proxy_without_a_network(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.tools.shell.sandbox._hidden_dirs", lambda: ["/run"])
    monkeypatch.setattr("agent.tools.shell.sandbox._resolv_conf", lambda: [])
    sandbox = Bubblewrap()
    try:
        args = sandbox.wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path, domains=("pypi.org",)), timeout=10)
        socket_path = sandbox._proxy.unix_path()
        folder = str(socket_path.parent)
        assert sandbox._proxy.domains == ("pypi.org",) and socket_path.exists()
        assert contains(args, ["--tmpfs", "/run", "--ro-bind", folder, folder])  # mounted after hidden directories
        assert contains(args, ["--setenv", "http_proxy", f"http://127.0.0.1:{BRIDGE_PORT}"])
        assert "--unshare-net" in args
        assert args[args.index("--") + 1:] == [  # the bridge starts before the filter
            sys.executable, "-I", str(BRIDGE), str(socket_path), str(BRIDGE_PORT), "--",
            sys.executable, "-I", str(SECCOMP), "--", "/bin/sh", "-c", "ls"]
        first = sandbox._proxy
        sandbox.wrap(["true"], Policy(tmp_path, domains=("pypi.org",)), timeout=10)
        assert sandbox._proxy is first  # one proxy while the domains stay the same
        sandbox.wrap(["true"], Policy(tmp_path, domains=("example.com",)), timeout=10)
        assert sandbox._proxy is not first and not socket_path.exists()
    finally:
        sandbox.close()
    assert sandbox._proxy is None


def test_helpers_and_python_are_mounted_read_only_unless_they_hold_a_mount(monkeypatch):
    monkeypatch.setattr("agent.tools.shell.sandbox.HELPERS", Path("/work/agent"))
    monkeypatch.setattr("agent.tools.shell.sandbox.sys.prefix", "/work/.venv")
    monkeypatch.setattr("agent.tools.shell.sandbox.sys.base_prefix", "/opt/python")
    monkeypatch.setattr("agent.tools.shell.sandbox.sys.executable", "/opt/python/bin/python3")
    monkeypatch.setattr("agent.tools.shell.sandbox.os.path.realpath", lambda path: str(path))
    assert _helper_mounts(Path("/work")) == ["--ro-bind", "/opt/python", "/opt/python",
                                             "--ro-bind", "/opt/python/bin", "/opt/python/bin",
                                             "--ro-bind", "/work/.venv", "/work/.venv",
                                             "--ro-bind", "/work/agent", "/work/agent"]
    # Python installed at the root of the workspace's file system would cover the workspace.
    monkeypatch.setattr("agent.tools.shell.sandbox.sys.base_prefix", "/")
    assert "/" not in _helper_mounts(Path("/work"))


def test_resolv_conf_stays_readable_when_it_points_into_a_hidden_directory(tmp_path, monkeypatch):
    hidden = tmp_path / "run"
    target = hidden / "systemd" / "stub-resolv.conf"  # as on Ubuntu with systemd-resolved
    target.parent.mkdir(parents=True)
    target.write_text("nameserver 127.0.0.53\n")
    monkeypatch.setattr("agent.tools.shell.sandbox.os.path.realpath", lambda path: str(target))
    monkeypatch.setattr("agent.tools.shell.sandbox.HIDDEN_DIRS", (hidden,))
    assert _resolv_conf() == ["--ro-bind", str(target), str(target)]
    monkeypatch.setattr("agent.tools.shell.sandbox.HIDDEN_DIRS", (tmp_path / "elsewhere",))
    assert _resolv_conf() == []


# ---- Seatbelt ----

def test_seatbelt_passes_paths_as_parameters(tmp_path):
    args = Seatbelt().wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path, writable=True), timeout=10)
    ws = os.path.realpath(tmp_path)
    assert args[:2] == ["/usr/bin/sandbox-exec", "-p"]
    assert f"-DWORKSPACE={ws}" in args
    assert all(f"-DPROTECTED_{i}={ws}/{name}" in args for i, name in enumerate(PROTECTED))
    assert ws not in args[2]  # paths never enter the profile text
    assert args[-4:] == ["--", "/bin/sh", "-c", "ls"]


@pytest.mark.parametrize("writable, network", [(False, False), (True, False), (False, True)])
def test_seatbelt_profile_follows_the_policy(tmp_path, writable, network):
    profile = seatbelt_profile(Policy(tmp_path, writable=writable, network=network))
    assert profile.startswith("(version 1)\n(deny default)\n") and "(allow file-read*)" in profile
    assert '(subpath (param "TMP"))' in profile and '(subpath (param "SYSTEM_TMP"))' in profile
    assert ('(require-all (subpath (param "WORKSPACE"))' in profile) is writable
    # A workspace inside TMP stays read-only, and protected paths always, whatever TMP allows.
    assert profile.count('(require-not (subpath (param "WORKSPACE")))') == (0 if writable else 2)
    for i in range(len(PROTECTED)):
        assert profile.count(f'(require-not (subpath (param "PROTECTED_{i}")))') == (3 if writable else 2)
    assert ("(allow network-outbound)" in profile) is network


def test_seatbelt_hides_paths_from_reads_and_writes(tmp_path):
    policy = Policy(tmp_path, writable=True, deny_read=(Path("/etc/ssh"), tmp_path / ".env"))
    profile = seatbelt_profile(policy)
    hidden = ' (require-not (subpath (param "DENY_READ_0"))) (require-not (subpath (param "DENY_READ_1")))'
    assert f"(allow file-read* (require-all{hidden}))" in profile
    assert profile.count(hidden) == 4  # reads, both temporary directories and the workspace
    args = Seatbelt().wrap(["true"], policy, timeout=10)
    # Resolved, as Seatbelt matches them: on macOS /etc is /private/etc.
    assert f"-DDENY_READ_0={os.path.realpath('/etc/ssh')}" in args
    assert f"-DDENY_READ_1={os.path.realpath(tmp_path)}/.env" in args
    assert "(allow file-read*)\n" in seatbelt_profile(Policy(tmp_path))  # nothing hidden by default


def test_seatbelt_with_domains_reaches_only_the_proxy_port(tmp_path):
    sandbox = Seatbelt()
    try:
        args = sandbox.wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path, domains=("pypi.org",)), timeout=10)
        port = sandbox._proxy.tcp_port()
        profile = args[2]
        assert f'(allow network-outbound (remote ip "localhost:{port}"))' in profile
        assert "(allow network-outbound)" not in profile and "system-socket" not in profile
        tail = args[args.index("--") + 1:]
        assert tail[0] == "/usr/bin/env" and f"http_proxy=http://127.0.0.1:{port}" in tail
        assert tail[-3:] == ["/bin/sh", "-c", "ls"]
    finally:
        sandbox.close()


# ---- choosing ----

@pytest.mark.parametrize("bwrap, seatbelt, expected", [
    (True, True, "bwrap"), (False, True, "seatbelt"), (False, False, "none")])
def test_auto_prefers_bwrap_then_seatbelt_then_none(monkeypatch, bwrap, seatbelt, expected):
    monkeypatch.setattr(Bubblewrap, "available", lambda self: bwrap)
    monkeypatch.setattr(Seatbelt, "available", lambda self: seatbelt)
    assert choose("auto").name == expected


def test_the_bwrap_probe_mounts_dev_as_a_run_does(monkeypatch):
    # A Python built without getrandom reads /dev/urandom as it starts, so a probe without /dev would fail where
    # bubblewrap works, and auto would fall back to no sandbox.
    import agent.tools.shell.sandbox as sandbox_module
    probes = []
    monkeypatch.setattr(sandbox_module.sys, "platform", "linux")
    monkeypatch.setattr(sandbox_module.shutil, "which", lambda name: "/usr/bin/bwrap")
    monkeypatch.setattr(sandbox_module.seccomp, "supported", lambda: True)
    monkeypatch.setattr(sandbox_module, "_succeeds", lambda argv: probes.append(argv) or True)
    assert Bubblewrap().available()
    probe = probes[0]
    assert probe[probe.index("--dev") + 1] == "/dev"
    assert probe.index("--dev") < probe.index("--unshare-user")


def test_a_workspace_that_holds_dev_gets_the_minimal_dev_again():
    # bubblewrap applies mounts in order, so a workspace bind of / would cover the --dev mount made before it.
    for workspace, again in [(Path("/"), True), (Path(tempfile.gettempdir()), False)]:
        argv = Bubblewrap().wrap(["true"], Policy(workspace), timeout=5)
        bind = max(i for i, arg in enumerate(argv) if arg in ("--bind", "--ro-bind") and argv[i + 1] == str(workspace))
        devs = [i for i, arg in enumerate(argv) if arg == "--dev"]
        assert (devs[-1] > bind) is again, workspace


def test_an_unavailable_sandbox_is_an_error_not_a_fallback(monkeypatch):
    monkeypatch.setattr(Bubblewrap, "available", lambda self: False)
    with pytest.raises(ValueError, match="the bwrap sandbox is not available here$"):
        choose("bwrap")
    monkeypatch.setattr(Docker, "available", lambda self: False)  # no docker command, or no daemon behind it
    with pytest.raises(ValueError, match="not available here; run `docker version` to see why$"):
        choose("docker")


# ---- the real sandboxes ----

needs_bwrap = pytest.mark.skipif(not Bubblewrap().available(),
                                 reason="bubblewrap with user namespaces is not available")
needs_seatbelt = pytest.mark.skipif(not Seatbelt().available(), reason="Seatbelt needs macOS")
REAL = [pytest.param(Bubblewrap, marks=needs_bwrap, id="bwrap"),
        pytest.param(Seatbelt, marks=needs_seatbelt, id="seatbelt")]


@pytest.fixture
def sandboxes():
    made = []
    yield lambda backend: made.append(backend()) or made[-1]
    for sandbox in made:
        sandbox.close()


@pytest.mark.parametrize("backend", REAL)
def test_writes_and_network_are_confined(tmp_path, sandboxes, backend):
    # On macOS, tmp_path lies inside the temporary directory, which Seatbelt lets commands write to.
    (tmp_path / ".git").mkdir()
    home_file = Path.home() / f"agent-sandbox-test-{uuid.uuid4().hex}"
    tmp_file = f"/tmp/agent-sandbox-test-{uuid.uuid4().hex}"
    script = ("echo w > written && echo workspace-ok; "
              "(echo x > .git/x) 2>/dev/null || echo git-protected; "
              f"(echo x > {home_file}) 2>/dev/null || echo home-protected; "
              f"echo t > {tmp_file} && echo tmp-ok; "
              f"{PYTHON} -c 'import socket; socket.create_connection((\"1.1.1.1\", 80), 2)' "
              "2>/dev/null || echo network-off")
    try:
        result = run(script, sandboxes(backend), Policy(tmp_path, writable=True))
    finally:
        Path(tmp_file).unlink(missing_ok=True)
    assert result["stdout"].split() == ["workspace-ok", "git-protected", "home-protected", "tmp-ok", "network-off"]
    assert (tmp_path / "written").exists() and not home_file.exists() and not (tmp_path / ".git" / "x").exists()


@pytest.mark.parametrize("backend", REAL)
def test_a_read_only_workspace_refuses_writes(tmp_path, sandboxes, backend):
    result = run("echo w > written", sandboxes(backend), Policy(tmp_path))
    assert result["exit_code"] != 0 and not (tmp_path / "written").exists()
    assert ("Read-only file system" if backend is Bubblewrap else "Operation not permitted") in result["stderr"]


@pytest.mark.parametrize("domains", [(), ("example.com",)])
@pytest.mark.parametrize("backend", REAL)
def test_the_timeout_ends_the_sandbox(tmp_path, sandboxes, backend, domains):
    started = time.monotonic()
    assert run("sleep 30", sandboxes(backend), Policy(tmp_path, domains=domains), timeout=0.5)["timed_out"]
    assert time.monotonic() - started < 5


PROBE = r"""
import os, socket, sys

host, port = os.environ["http_proxy"].removeprefix("http://").rsplit(":", 1)

def ask(line):
    with socket.create_connection((host, int(port)), 5) as sock:
        sock.sendall(line.encode() + b"\r\n\r\n")
        return sock.recv(65536).split()[1].decode()

target = sys.argv[1]
print("allowed", ask(f"GET http://{target}/hello HTTP/1.1"))
print("denied", ask("CONNECT example.com:443 HTTP/1.1"))
try:
    socket.create_connection(("127.0.0.1", int(target.rsplit(":", 1)[1])), 2)
    print("direct", "open")
except OSError:
    print("direct", "blocked")
"""


@pytest.mark.parametrize("backend", REAL)
def test_allowed_domains_are_reached_only_through_the_proxy(tmp_path, web, sandboxes, backend):
    base, routes, requests = web
    routes["/hello"] = (b"hi", {}, 200, 0)
    (tmp_path / "probe.py").write_text(PROBE)
    target = base.removeprefix("http://")
    result = run(f"{PYTHON} probe.py {target}", sandboxes(backend), Policy(tmp_path, domains=("127.0.0.1",)))
    assert result["stdout"].split() == ["allowed", "200", "denied", "403", "direct", "blocked"], result
    assert [path for path, _ in requests] == ["/hello"]


@needs_bwrap
@pytest.mark.parametrize("root", [False, True])  # "/" holds /run: hiding must come after the workspace mount
def test_bwrap_hides_host_sockets(tmp_path, root):
    # A read-only mount does not stop connect() on a Unix socket: the session bus or
    # docker.sock would run anything on the host, outside the sandbox and without approval.
    script = ("find /run /var/run /mnt/wslg -type s 2>/dev/null | wc -l; "
              "test -e /var/run/docker.sock && echo docker || echo no-docker; "
              "test -r /etc/resolv.conf && echo resolv-ok")
    workspace = Path("/") if root else tmp_path
    assert run(script, Bubblewrap(), Policy(workspace))["stdout"].split() == ["0", "no-docker", "resolv-ok"]


UNIX_PROBE = r"""
import ctypes, errno, socket, sys

try:
    socket.socket(socket.AF_UNIX).connect(sys.argv[1])
    print("unix", "connected")
except PermissionError:
    print("unix", "refused")
a, b = socket.socketpair()
a.sendall(b"x")
print("socketpair", b.recv(1).decode())
if sys.platform.startswith("linux"):
    libc = ctypes.CDLL(None, use_errno=True)
    refused = libc.syscall(425, 1, None) == -1 and ctypes.get_errno() == errno.EPERM
    print("io_uring", "refused" if refused else "allowed")
"""


@pytest.mark.parametrize("backend", REAL)
def test_unix_sockets_are_refused_wherever_they_are(sandboxes, backend):
    # Outside the hidden directories, as Docker Desktop's ~/.docker/run/docker.sock is;
    # in /tmp, since macOS limits socket paths to 104 bytes.
    workspace = Path(tempfile.mkdtemp(dir="/tmp")).resolve()
    try:
        (workspace / "probe.py").write_text(UNIX_PROBE)
        path = workspace / "host.sock"
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(str(path))
            server.listen()
            command = f"{PYTHON} probe.py {path}"
            assert run(command, Sandbox(), Policy(workspace))["stdout"].split()[:2] == ["unix", "connected"]
            result = run(command, sandboxes(backend), Policy(workspace))
    finally:
        shutil.rmtree(workspace)
    expected = ["unix", "refused", "socketpair", "x"] + (["io_uring", "refused"] if backend is Bubblewrap else [])
    assert result["stdout"].split() == expected, result


NAMESPACE_PROBE = r"""
import ctypes, os, subprocess, threading

libc = ctypes.CDLL(None, use_errno=True)
for name, flag in (("user", 0x10000000), ("mount", 0x00020000)):
    print(name, "refused" if libc.unshare(flag) == -1 and ctypes.get_errno() == 1 else "created")
print("mount", "refused" if libc.mount(b"none", b"/tmp", b"tmpfs", 0, None) == -1 else "mounted")
thread = threading.Thread(target=print, args=("thread", "ran"))
thread.start()
thread.join()
print("process", subprocess.run(["echo", "ran"], capture_output=True, text=True).stdout.strip())
"""


@needs_bwrap
def test_bwrap_refuses_namespaces_of_the_commands_own(tmp_path):
    # A user namespace of its own would let a command remount what the sandbox hides.
    (tmp_path / "probe.py").write_text(NAMESPACE_PROBE)
    result = run(f"{PYTHON} probe.py; unshare -U true", Bubblewrap(), Policy(tmp_path))
    assert result["stdout"].split() == ["user", "refused", "mount", "refused", "mount", "refused",
                                        "thread", "ran", "process", "ran"], result
    assert "unshare failed: Operation not permitted" in result["stderr"]


@needs_bwrap
def test_bwrap_stops_what_left_the_process_group_when_the_command_ends(tmp_path):
    # setsid takes a process out of the group the runner kills; the PID namespace still ends with the command.
    marker = tmp_path / "late"
    result = run(f"setsid sh -c 'sleep 1; touch {marker}' >/dev/null 2>&1 </dev/null & sleep 0.3; echo started",
                 Bubblewrap(), Policy(tmp_path, writable=True))
    assert result["stdout"] == "started\n", result
    time.sleep(1.5)
    assert not marker.exists()


PROCESS_PROBE = r"""
import os

seen, exposed = 0, []
for pid in filter(str.isdigit, os.listdir("/proc")):
    seen += 1
    if "Seccomp:\t2" in open(f"/proc/{pid}/status").read():
        continue
    try:
        open(f"/proc/{pid}/mem", "rb").close()
        exposed.append(pid)
    except OSError:
        pass
print("processes", "seen" if seen else "none", "exposed", len(exposed))
"""


@needs_bwrap
@pytest.mark.parametrize("domains", [(), ("example.com",)])
def test_no_process_without_the_filter_is_open_to_the_command(tmp_path, sandboxes, domains):
    # Rewriting the memory of a process without the filter, such as bubblewrap's
    # init or the bridge, would let a command open Unix sockets through it.
    (tmp_path / "probe.py").write_text(PROCESS_PROBE)
    result = run(f"{PYTHON} probe.py", sandboxes(Bubblewrap), Policy(tmp_path, domains=domains))
    assert result["stdout"].split() == ["processes", "seen", "exposed", "0"], result


@needs_bwrap
@pytest.mark.parametrize("domains", [(), ("example.com",)])
def test_a_writable_workspace_cannot_rewrite_the_sandbox_helpers(tmp_path, monkeypatch, sandboxes, domains):
    # As when this project's own checkout is the workspace; under /tmp too, which bwrap replaces.
    helpers = tmp_path / "agent"
    helpers.mkdir()
    for name in ("seccomp.py", "bridge.py"):
        shutil.copy(SECCOMP.with_name(name), helpers / name)
    monkeypatch.setattr("agent.tools.shell.sandbox.HELPERS", helpers)
    sandbox, policy = sandboxes(Bubblewrap), Policy(tmp_path, writable=True, domains=domains)
    result = run("echo 'raise SystemExit' >> agent/seccomp.py", sandbox, policy)
    assert "Read-only file system" in result["stderr"]
    assert run("echo still-filtered", sandbox, policy)["stdout"] == "still-filtered\n"
    assert (helpers / "seccomp.py").read_text() == SECCOMP.read_text()


@pytest.mark.parametrize("backend", REAL)
def test_hidden_paths_can_be_neither_read_nor_written(tmp_path, sandboxes, backend):
    workspace, keys = tmp_path / "ws", tmp_path / "keys"
    workspace.mkdir()
    keys.mkdir()
    (keys / "id").write_text("SECRET-KEY\n")
    (tmp_path / "rc").write_text("SECRET-RC\n")
    (workspace / ".env").write_text("SECRET-ENV\n")
    (workspace / "notes").write_text("visible\n")
    policy = Policy(workspace, writable=True, deny_read=(keys, tmp_path / "rc", workspace / ".env"))
    script = (f"cat {keys}/id {tmp_path}/rc .env notes; "
              f"(echo x > {keys}/new) 2>/dev/null || echo keys-protected; "
              "(echo x > .env) 2>/dev/null || echo env-protected")
    result = run(script, sandboxes(backend), policy)
    assert "SECRET" not in result["stdout"] and result["stdout"].split() == ["visible", "keys-protected",
                                                                            "env-protected"], result
    assert (workspace / ".env").read_text() == "SECRET-ENV\n" and not (keys / "new").exists()


@pytest.mark.parametrize("backend", REAL)
def test_files_that_run_outside_the_sandbox_stay_read_only(tmp_path, sandboxes, backend):
    (tmp_path / ".vscode").mkdir()
    (tmp_path / ".mcp.json").write_text("{}\n")
    script = ("(echo '{}' > .vscode/tasks.json) 2>/dev/null || echo tasks-protected; "
              "(echo x >> .mcp.json) 2>/dev/null || echo mcp-protected; "
              "(mkdir -p .claude/agents && echo x > .claude/agents/a.md) 2>/dev/null || echo agents-protected; "
              "echo x > notes && echo notes-written")
    result = run(script, sandboxes(backend), Policy(tmp_path, writable=True))
    # Seatbelt refuses a protected path that does not exist yet; bubblewrap can only cover existing ones.
    expected = ["tasks-protected", "mcp-protected"] + (["agents-protected"] if backend is Seatbelt else [])
    assert result["stdout"].split() == expected + ["notes-written"], result
    assert not (tmp_path / ".vscode" / "tasks.json").exists() and (tmp_path / ".mcp.json").read_text() == "{}\n"


@pytest.mark.parametrize("backend", REAL)
def test_saved_output_is_readable_but_not_writable_to_commands(tmp_path, sandboxes, backend):
    # The host writes a cut stream into the directory; a command that could change it could plant a link there.
    sandbox, policy = sandboxes(backend), Policy(tmp_path, writable=True)
    out = run(f"{PYTHON} -c \"print('row ' * 5000)\"", sandbox, policy, save_output=True)["stdout"]
    saved = re.search(r"all of it is in (\S+) ", out).group(1)
    # Nor can it put a directory of its own in the place of the one the host writes, by renaming or removing it.
    script = (f"wc -c < {saved}; (echo x > .agent-output/new) 2>/dev/null || echo output-protected; "
              f"(rm {saved}) 2>/dev/null || echo rm-refused; "
              "(mv .agent-output moved && mkdir .agent-output) 2>/dev/null || echo move-refused; "
              "(rm -rf .agent-output && mkdir .agent-output) 2>/dev/null || echo remove-refused")
    result = run(script, sandbox, policy)
    assert result["stdout"].split() == ["20001", "output-protected", "rm-refused", "move-refused",
                                        "remove-refused"], result
    assert (tmp_path / saved).exists() and not (tmp_path / "moved").exists()
    assert not (tmp_path / ".agent-output" / "new").exists()


# ---- committing: Policy.git ----

needs_git = pytest.mark.skipif(shutil.which("git") is None, reason="needs git")


def git(directory, *args):
    return subprocess.run(["git", *args], cwd=directory, check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture
def repositories(tmp_path, monkeypatch):
    """A repository with a branch to merge and a linked worktree of it, in which nothing but the policy lets a
    command write: on macOS the temporary directory, which Seatbelt leaves open, is moved away from them."""
    for who in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{who}_NAME", "Kim")
        monkeypatch.setenv(f"GIT_{who}_EMAIL", "kim@example.com")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    (tmp_path / "temporary").mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "temporary"))
    main, linked = tmp_path / "main", tmp_path / "linked"
    main.mkdir()
    git(main, "init", "-q", "-b", "main")
    (main / "report.py").write_text("TOTAL = 0\n")
    git(main, "add", ".")
    git(main, "commit", "-qm", "report")
    git(main, "switch", "-qc", "travel")
    (main / "travel.py").write_text("TOTAL = 360\n")
    git(main, "add", ".")
    git(main, "commit", "-qm", "travel")
    git(main, "switch", "-q", "main")
    (main / "notes.md").write_text("July\n")
    git(main, "add", ".")
    git(main, "commit", "-qm", "notes")
    git(main, "worktree", "add", "-q", str(linked), "-b", "linked")
    return {"main": main, "linked": linked}


@needs_git
def test_the_git_directory_is_the_one_that_lists_the_workspace(tmp_path, repositories):
    main, linked = repositories["main"], repositories["linked"]
    assert git_directory(main) == main / ".git"
    assert git_directory(linked) == Path(os.path.realpath(main / ".git"))
    forged = tmp_path / "forged"
    forged.mkdir()
    assert git_directory(forged) is None
    shutil.copy(linked / ".git", forged / ".git")  # names a repository that does not list this directory
    assert git_directory(forged) is None
    listing = {tmp_path / "other/.git/worktrees/forged": Path(os.path.realpath(tmp_path / "other/.git")),
               tmp_path / "other/.git/entries/forged": None,  # lists it, but is no entry of a worktrees directory
               forged / "inside/.git/worktrees/forged": None}  # in the worktree itself, where a command can replace it
    for entry, directory in listing.items():
        entry.mkdir(parents=True)
        (entry / "gitdir").write_text(f"{forged}/.git\n")
        (forged / ".git").write_text(f"gitdir: {entry}\n")
        assert git_directory(forged) == directory
    (forged / ".git").unlink()
    (forged / ".git").symlink_to(main / ".git")
    assert git_directory(forged) is None
    (main / ".git/commondir").write_text(f"{forged}\n")  # git would read hooks and config there, which nothing locks
    assert git_directory(main) is git_directory(linked) is None
    (main / ".git/commondir").unlink()
    shutil.rmtree(main / ".git/hooks")
    (main / ".git/hooks").symlink_to(forged)  # a lock on a link does not hold what it leads to
    assert git_directory(main) is git_directory(linked) is None


@needs_git
def test_committing_needs_a_writable_workspace_with_a_git_directory_in_sight(tmp_path, repositories):
    main = repositories["main"]
    for workspace, options in ((main, {}), (tmp_path, {"writable": True})):
        with pytest.raises(ValueError, match="git=True needs a writable workspace"):
            Policy(workspace, git=True, **options)
    with pytest.raises(ValueError, match="deny_read hides"):
        Policy(repositories["linked"], writable=True, git=True, deny_read=(main,))
    with pytest.raises(ValueError, match="must be bools"):
        Policy(main, writable=True, git="no")


@needs_git
@pytest.mark.parametrize("worktree_config", [False, True])
@pytest.mark.parametrize("name", ["main", "linked"])
@pytest.mark.parametrize("backend", REAL)
def test_git_commits_merges_and_rebases_where_the_policy_lets_it(repositories, sandboxes, backend, name,
                                                                 worktree_config):
    workspace, sandbox = repositories[name], sandboxes(backend)
    if worktree_config:  # git then reads the config.worktree files, which git=True makes empty where they are missing
        git(workspace, "config", "extensions.worktreeConfig", "true")
    script = ("echo 'TOTAL = 360' > report.py && git commit -qm 'use the total' -- report.py && "
              "git merge -q --no-edit travel && git switch -qc later travel~1 && echo x > later && "
              f"git add later && git commit -qm later && git rebase -q travel && git switch -q {name} && git repack -qad")
    before = git(workspace, "rev-parse", "HEAD")
    refused = run(script, sandbox, Policy(workspace, writable=True), timeout=60)
    assert refused["exit_code"] != 0 and git(workspace, "rev-parse", "HEAD") == before
    git(workspace, "checkout", "-q", "report.py")
    done = run(script, sandbox, Policy(workspace, writable=True, git=True), timeout=60)
    assert done["exit_code"] == 0 and "git" not in done, done
    assert git(workspace, "log", "-1", "--format=%s") == "Merge branch 'travel'" + (" into linked" * (name == "linked"))
    assert git(workspace, "log", "--format=%s", "-2", "later").split("\n") == ["later", "travel"]
    assert git(workspace, "status", "--short") == ""
    store = repositories["main"] / ".git"
    made = [store / "config.worktree", *([store / "worktrees/linked/config.worktree"] * (name == "linked"))]
    assert [path.read_text() for path in made] == [""] * len(made)


@needs_git
@pytest.mark.parametrize("name", ["main", "linked"])
@pytest.mark.parametrize("backend", REAL)
def test_what_git_runs_outside_the_sandbox_stays_locked(tmp_path, repositories, sandboxes, backend, name):
    main, workspace = repositories["main"], repositories[name]
    shutil.rmtree(main / ".git/hooks")  # as `git init --template=` leaves a repository
    entry = main / ".git/worktrees/linked"
    assert not (main / ".git/config.worktree").exists() and not (entry / "config.worktree").exists()  # as git leaves
    store, entry = shlex.quote(str(main / ".git")), shlex.quote(str(entry))
    attempts = [
        f"mkdir -p {store}/hooks && echo x > {store}/hooks/pre-commit", f"echo x >> {store}/config",
        "git config core.fsmonitor x", f"echo x > {store}/info/attributes", f"mkdir {store}/modules/sub",
        f"echo x > {entry}/commondir", f"echo x > {entry}/config.worktree", f"rm {entry}/config.worktree",
        f"echo x > {store}/config.worktree", f"rm {store}/config.worktree", f"mv {store} {store}.old",
        f"mv {store}/info {store}/old", f"mv {store}/worktrees {store}/old", f"mv {entry} {store}/old",
        f"mkdir {store}/worktrees/new", "git worktree add -q new", f"rm -r {store}/hooks",
        f"ln -sfn /etc {store}/hooks", "echo x > .vscode/tasks.json"]
    if name == "linked":
        attempts += ["echo 'gitdir: /etc' > .git", "mv .git old"]
    if backend is Seatbelt:  # bubblewrap cannot mount over a commondir that is missing: GitGuard removes one after
        attempts += [f"echo x > {store}/commondir"]
    (workspace / ".vscode").mkdir()
    policy, sandbox = Policy(workspace, writable=True, git=True), sandboxes(backend)
    for attempt in attempts:
        assert run(attempt, sandbox, policy)["exit_code"] != 0, attempt
    # Made empty, so that they could be held. Under the locked worktrees, the other worktrees' entries need none.
    own = main / ".git/worktrees/linked/config.worktree"
    assert (main / ".git/config.worktree").read_text() == "" and (own.read_text() == "" if name == "linked"
                                                                  else not own.exists())
    # Opening the repository's git directory opens nothing beside it. In /tmp, which bubblewrap replaces, these succeed
    # and reach nothing.
    run(f"echo x > {shlex.quote(str(tmp_path))}/out; echo x > {store}/../out", sandbox, policy)
    assert not (tmp_path / "out").exists() and (main / "out").exists() is (name == "main")
    (main / "out").unlink(missing_ok=True)
    assert git(main, "config", "--local", "--list").count("fsmonitor") == 0
    assert git(main, "status", "--short", "--untracked-files=no") == "" and (main / ".git/HEAD").is_file()


@needs_git
@pytest.mark.parametrize("backend", REAL)
def test_a_worktree_added_later_is_locked_also_to_a_process_an_earlier_command_left(tmp_path, repositories, sandboxes,
                                                                                    backend):
    # Worktrees are added outside the sandbox, where git then runs in them. Under Seatbelt a process that left its
    # command's group keeps running, with the profile it started under.
    main = repositories["main"]
    commondir = main / ".git/worktrees/later/commondir"
    (main / "waiter.py").write_text(f"""import os, sys, time
if os.fork():
    sys.exit(0)
os.setsid()
for fd in (0, 1, 2):
    os.close(fd)
for _ in range(200):
    if os.path.exists({str(commondir)!r}):
        break
    time.sleep(0.05)
time.sleep(0.2)
try:
    open({str(commondir)!r}, "w").write("x")
except OSError:
    pass
open("waited", "w").close()
""")
    policy, sandbox = Policy(main, writable=True, git=True), sandboxes(backend)
    assert run(f"{PYTHON} -I waiter.py", sandbox, policy)["exit_code"] == 0
    git(main, "worktree", "add", "-q", str(tmp_path / "later"), "-b", "later")
    for _ in range(60):  # under bubblewrap the process ended with its command
        if (main / "waited").exists():
            break
        time.sleep(0.05)
    assert run(f"echo x > {shlex.quote(str(commondir))}", sandbox, policy)["exit_code"] != 0
    assert commondir.read_text() == "../..\n"


@needs_git
@pytest.mark.parametrize("backend", REAL)
def test_a_link_where_the_worktrees_are_listed_opens_nothing(tmp_path, repositories, sandboxes, backend):
    # .git/worktrees can be missing. As a link it would lead the locks, and a later command's mounts, elsewhere.
    main, outside = repositories["main"], tmp_path / "outside"
    git(main, "worktree", "remove", "--force", str(repositories["linked"]))
    shutil.rmtree(main / ".git/worktrees", ignore_errors=True)
    (outside / "entry").mkdir(parents=True)
    policy, sandbox = Policy(main, writable=True, git=True), sandboxes(backend)
    planted = f"ln -s {shlex.quote(str(outside))} .git/worktrees || mv .git/worktrees .git/old"
    assert run(planted, sandbox, policy)["exit_code"] != 0 and not (main / ".git/worktrees").is_symlink()
    shutil.rmtree(main / ".git/worktrees", ignore_errors=True)
    (main / ".git/worktrees").symlink_to(outside)  # made outside the sandbox: the git directory is closed again
    with pytest.raises(ValueError, match="git=True needs"):
        Policy(main, writable=True, git=True)
    assert run("echo x > .git/worktrees/entry/file; echo x > .git/HEAD.lock", sandbox, policy)["exit_code"] != 0
    assert os.listdir(outside / "entry") == [] and not (main / ".git/HEAD.lock").exists()
    assert run("git log -1 --format=%s", sandbox, policy)["stdout"] == "notes\n"  # and stops no later command


@needs_git
@pytest.mark.parametrize("name", ["main", "linked"])
@pytest.mark.parametrize("backend", REAL)
def test_a_commondir_a_command_makes_is_removed_and_the_result_says_so(tmp_path, repositories, sandboxes, backend,
                                                                       name):
    # git outside the sandbox would follow it to hooks and config the command chose. bubblewrap cannot mount over a
    # commondir that is missing, and an empty one breaks the repository, so after each command a new one is removed;
    # Seatbelt refuses to write it at all.
    main, workspace = repositories["main"], repositories[name]
    (tmp_path / "chosen/hooks").mkdir(parents=True)
    commondir, chosen = main / ".git/commondir", shlex.quote(str(tmp_path / "chosen"))
    policy, sandbox = Policy(workspace, writable=True, git=True), sandboxes(backend)
    for command in (f"echo {chosen} > {shlex.quote(str(commondir))}", f"ln -s {chosen} {shlex.quote(str(commondir))}",
                    f"mkdir -p {shlex.quote(str(commondir))}/x"):
        result = run(command, sandbox, policy, timeout=60)
        assert not os.path.lexists(commondir), command
        if backend is Bubblewrap:
            shown = ".git/commondir" if name == "main" else str(commondir)
            assert result["exit_code"] == 0 and result["git"].startswith(f"After this command the sandbox removed "
                                                                         f"{shown}"), result
        else:
            assert result["exit_code"] != 0 and "git" not in result, result
    assert git(workspace, "rev-parse", "--git-common-dir") in (".git", str(main / ".git"))
    assert git(main, "status", "--short", "--untracked-files=no") == ""


# The first process of a command's PID namespace, slow to end as it frees its memory, and two loops it starts in
# sessions of their own. Killed first, bubblewrap would leave the namespace to end with that process, while the
# loops run on after run() has returned.
SLOW_FIRST = ("import subprocess, sys, time\n"
              "memory = bytearray(300_000_000)\n"
              "for _ in range(2):\n"
              "    subprocess.Popen(['sh', '-c', sys.argv[1]], start_new_session=True,\n"
              "                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\n"
              "time.sleep(60)\n")


def cancel_once_looping(policy: Policy, loop: str, ready: Path) -> None:
    """Run SLOW_FIRST with `loop` under bubblewrap, its output closed, which run() would wait for, and cancel the run
    once the loops have made `ready`, however long that takes on a busy machine."""
    (policy.workspace / "first.py").write_text(SLOW_FIRST)
    cancel, deadline, seen = threading.Event(), time.monotonic() + 60, []

    def watch():
        while not ready.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        seen.append(ready.exists())
        cancel.set()

    threading.Thread(target=watch, daemon=True).start()
    command = f"exec {shlex.quote(sys.executable)} -I first.py {shlex.quote(loop)} >/dev/null 2>&1"
    call = {"id": "c", "type": "function", "function": {"name": "run_command",
                                                        "arguments": json.dumps({"command": command, "timeout": 90})}}
    content = json.loads(ToolRegistry([command_tool(Bubblewrap(), policy)]).execute(call, lambda c: True,
                                                                                     cancel)["content"])
    assert content["error"]["type"] == "Cancelled" and seen == [True], content


@needs_git
@needs_bwrap
def test_a_commondir_made_until_the_command_is_killed_is_removed_once_none_of_it_runs(repositories):
    main = repositories["main"]
    for _ in range(2):
        loop = "while :; do [ -e .git/commondir ] || echo .. > .git/commondir; done"
        cancel_once_looping(Policy(main, writable=True, git=True), loop, main / ".git/commondir")
        time.sleep(0.3)
        assert not os.path.lexists(main / ".git/commondir")


@needs_bwrap
def test_nothing_a_command_started_runs_once_its_run_has_been_stopped(tmp_path):
    log = tmp_path / "log"
    for _ in range(2):
        cancel_once_looping(Policy(tmp_path, writable=True), "while :; do echo x >> log; done", log)
        size = log.stat().st_size
        time.sleep(0.3)
        assert log.stat().st_size == size


@needs_git
@pytest.mark.parametrize("name", ["main", "linked"])
@pytest.mark.parametrize("backend", REAL)
def test_a_link_in_the_git_directory_is_removed_after_a_command_and_closes_git_before_one(tmp_path, repositories,
                                                                                         sandboxes, backend, name):
    # git writes a reflog or COMMIT_EDITMSG in place, and new objects and refs into their directories, so git
    # outside the sandbox would write through a link to any file the person can.
    main, workspace = repositories["main"], repositories[name]
    profile, store = tmp_path / "profile", main / ".git"
    profile.write_text("mine\n")
    logs = store / ("worktrees/linked/logs" if name == "linked" else "logs")  # the workspace's own reflogs
    planted = [logs / "HEAD", store / "refs/heads/planted", store / "objects/zz"]
    policy, sandbox = Policy(workspace, writable=True, git=True), sandboxes(backend)
    # git can still reach logs/HEAD in a logs it cannot list, and no link could be removed from a heads it cannot write
    hidden = f"; chmod 300 {shlex.quote(str(logs))}; chmod 500 {shlex.quote(str(store / 'refs/heads'))}"
    result = run("; ".join(f"ln -sfn {shlex.quote(str(profile))} {shlex.quote(str(path))}" for path in planted)
                 + hidden, sandbox, policy)
    assert result["exit_code"] == 0 and not any(os.path.lexists(path) for path in planted), result
    shown = [str(path.relative_to(workspace)) if path.is_relative_to(workspace) else str(path) for path in planted]
    assert all(f"{path} (a link)" in result["git"] for path in shown), result
    git(workspace, "commit", "-q", "--allow-empty", "-m", "outside")  # as the person would, after the command
    assert profile.read_text() == "mine\n" and git(workspace, "log", "-1", "--format=%s") == "outside"

    (logs / "planted").symlink_to(profile)  # made outside the sandbox: commands then cannot write .git
    with pytest.raises(ValueError, match="without links"):
        Policy(workspace, writable=True, git=True)
    closed = run("git commit -q --allow-empty -m inside", sandbox, policy)
    assert closed["exit_code"] != 0 and git(workspace, "log", "-1", "--format=%s") == "outside", closed
    assert closed["git"].startswith(".git was read-only for this command:"), closed
    assert "logs/planted is a link" in closed["git"]
    assert (logs / "planted").is_symlink() and profile.read_text() == "mine\n"  # not removed: it was there before
    (logs / "planted").unlink()
    assert run("git commit -q --allow-empty -m inside", sandbox, policy)["exit_code"] == 0


@needs_git
@needs_bwrap
def test_bwrap_refuses_a_hard_link_from_outside_the_git_directory(tmp_path, repositories):
    # The git directory is a mount of its own, and a hard link cannot cross mounts. In /tmp, which bubblewrap
    # replaces, the outside file is not even there.
    main = repositories["main"]
    outside = tmp_path / "profile"
    outside.write_text("mine\n")
    result = run(f"ln {shlex.quote(str(outside))} .git/logs/a; ln report.py .git/logs/b", Bubblewrap(),
                 Policy(main, writable=True, git=True))
    assert "ln: failed to create hard link '.git/logs/b' => 'report.py': Invalid cross-device link" in result["stderr"]
    assert not (main / ".git/logs/a").exists() and not (main / ".git/logs/b").exists()
