"""Sandbox backends turn a command's argv into one that runs under their restrictions."""

import os
import sys
import time
import uuid
from pathlib import Path

import pytest

from agent.command import run
from agent.sandbox import Bubblewrap, Policy, Seatbelt, _resolv_conf, choose, seatbelt_profile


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


# ---- bubblewrap ----

def test_bwrap_mounts_a_read_only_workspace_and_cuts_the_network(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.sandbox._hidden_dirs", lambda: ["/run"])
    monkeypatch.setattr("agent.sandbox._resolv_conf", lambda: [])
    ws = str(tmp_path)
    assert Bubblewrap().wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path), timeout=10) == [
        "bwrap", "--new-session", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev",
        "--tmpfs", "/tmp", "--ro-bind", ws, ws, "--tmpfs", "/run", "--unshare-user", "--unshare-pid", "--unshare-ipc",
        "--unshare-net", "--proc", "/proc", "--chdir", ws, "--cap-drop", "ALL", "--", "/bin/sh", "-c", "ls"]


def test_bwrap_keeps_git_read_only_in_a_writable_workspace(tmp_path, monkeypatch):
    stub = "/run/systemd/resolve/stub-resolv.conf"
    monkeypatch.setattr("agent.sandbox._hidden_dirs", lambda: ["/run", "/mnt/wslg"])
    monkeypatch.setattr("agent.sandbox._resolv_conf", lambda: ["--ro-bind", stub, stub])
    (tmp_path / ".git").mkdir()
    ws, git = str(tmp_path), str(tmp_path / ".git")
    args = Bubblewrap().wrap(["true"], Policy(tmp_path, writable=True, network=True), timeout=10)
    assert contains(args, ["--bind", ws, ws, "--ro-bind", git, git,
                           "--tmpfs", "/run", "--tmpfs", "/mnt/wslg", "--ro-bind", stub, stub])
    assert args.index("/tmp") < args.index(ws)  # the workspace is mounted after the /tmp that may hold it
    assert "--unshare-net" not in args


def test_resolv_conf_stays_readable_when_it_points_into_a_hidden_directory(tmp_path, monkeypatch):
    hidden = tmp_path / "run"
    target = hidden / "systemd" / "stub-resolv.conf"  # as on Ubuntu with systemd-resolved
    target.parent.mkdir(parents=True)
    target.write_text("nameserver 127.0.0.53\n")
    monkeypatch.setattr("agent.sandbox.os.path.realpath", lambda path: str(target))
    monkeypatch.setattr("agent.sandbox.HIDDEN_DIRS", (hidden,))
    assert _resolv_conf() == ["--ro-bind", str(target), str(target)]
    monkeypatch.setattr("agent.sandbox.HIDDEN_DIRS", (tmp_path / "elsewhere",))
    assert _resolv_conf() == []


# ---- Seatbelt ----

def test_seatbelt_passes_paths_as_parameters(tmp_path):
    args = Seatbelt().wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path, writable=True), timeout=10)
    ws = os.path.realpath(tmp_path)
    assert args[:2] == ["/usr/bin/sandbox-exec", "-p"]
    assert f"-DWORKSPACE={ws}" in args and f"-DGIT={ws}/.git" in args
    assert ws not in args[2]  # paths never enter the profile text
    assert args[-4:] == ["--", "/bin/sh", "-c", "ls"]


@pytest.mark.parametrize("writable, network", [(False, False), (True, False), (False, True)])
def test_seatbelt_profile_follows_the_policy(tmp_path, writable, network):
    profile = seatbelt_profile(Policy(tmp_path, writable=writable, network=network))
    assert profile.startswith("(version 1)\n(deny default)\n") and "(allow file-read*)" in profile
    assert '(subpath (param "TMP"))' in profile and '(subpath (param "SYSTEM_TMP"))' in profile
    assert ('(require-all (subpath (param "WORKSPACE"))' in profile) is writable
    # A workspace inside TMP stays read-only, and .git always, whatever TMP allows.
    assert profile.count('(require-not (subpath (param "WORKSPACE")))') == (0 if writable else 2)
    assert profile.count('(require-not (subpath (param "GIT")))') == (3 if writable else 2)
    assert ("(allow network-outbound)" in profile) is network


# ---- choosing ----

@pytest.mark.parametrize("bwrap, seatbelt, expected", [
    (True, True, "bwrap"), (False, True, "seatbelt"), (False, False, "none")])
def test_auto_prefers_bwrap_then_seatbelt_then_none(monkeypatch, bwrap, seatbelt, expected):
    monkeypatch.setattr(Bubblewrap, "available", lambda self: bwrap)
    monkeypatch.setattr(Seatbelt, "available", lambda self: seatbelt)
    assert choose("auto").name == expected


def test_an_unavailable_sandbox_is_an_error_not_a_fallback(monkeypatch):
    monkeypatch.setattr(Bubblewrap, "available", lambda self: False)
    with pytest.raises(ValueError, match="the bwrap sandbox is not available here"):
        choose("bwrap")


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
              f"{sys.executable} -c 'import socket; socket.create_connection((\"1.1.1.1\", 80), 2)' "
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


@pytest.mark.parametrize("backend", REAL)
def test_the_timeout_ends_the_sandbox(tmp_path, sandboxes, backend):
    started = time.monotonic()
    assert run("sleep 30", sandboxes(backend), Policy(tmp_path), timeout=0.5)["timed_out"]
    assert time.monotonic() - started < 5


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
