"""The Docker backend: one long-lived container per policy, commands through docker exec."""

import os
import subprocess
import time

import pytest

from agent.command import run
from agent.sandbox import DEFAULT_DOCKER_IMAGE, DOCKER_LABEL, Docker, Policy, choose


def contains(args, part):
    return any(args[i:i + len(part)] == part for i in range(len(args)))


class FakeDocker:
    """Records docker commands and answers like a docker CLI."""

    def __init__(self):
        self.calls, self.running, self.started = [], True, 0

    def __call__(self, args, **kwargs):
        self.calls.append(args)
        if args[1] == "run":
            self.started += 1
            self.running = True
            return subprocess.CompletedProcess(args, 0, f"c{self.started}\n", "")
        if args[1] == "inspect":
            return subprocess.CompletedProcess(args, 0, "true\n" if self.running else "false\n", "")
        return subprocess.CompletedProcess(args, 0, "", "")


@pytest.fixture
def docker(monkeypatch):
    fake = FakeDocker()
    monkeypatch.setattr("agent.sandbox.subprocess.run", fake)
    return fake


def test_the_container_is_started_once_and_reused(tmp_path, docker):
    sandbox, policy, ws = Docker(), Policy(tmp_path), str(tmp_path)
    first = sandbox.wrap(["/bin/sh", "-c", "ls"], policy, timeout=10)
    second = sandbox.wrap(["/bin/sh", "-c", "pwd"], policy, timeout=2.5)
    assert [call[1] for call in docker.calls] == ["run", "inspect"]
    # A second later than the host's own timeout, which therefore always reports it; whole seconds for busybox.
    assert first == ["docker", "exec", "-w", ws, "c1", "timeout", "-s", "KILL", "11", "/bin/sh", "-c", "ls"]
    assert second[-4:] == ["4", "/bin/sh", "-c", "pwd"]


def test_run_arguments_follow_a_read_only_offline_policy(tmp_path, docker):
    (tmp_path / ".git").mkdir()
    Docker("alpine:3").wrap(["true"], Policy(tmp_path), timeout=1)
    ws, args = str(tmp_path), docker.calls[0]
    for part in (["--network", "none"], ["-v", f"{ws}:{ws}:ro"], ["-w", ws], ["--read-only"],
                 ["--tmpfs", "/tmp"], ["--cap-drop", "ALL"], ["--security-opt", "no-new-privileges"],
                 ["--user", f"{os.getuid()}:{os.getgid()}"], ["--label", f"{DOCKER_LABEL}=1"],
                 ["--rm", "--init"], ["alpine:3", "sleep", "infinity"]):
        assert contains(args, part), part
    assert not any(arg.endswith("/.git:ro") for arg in args)  # nothing to protect in a read-only workspace


def test_a_writable_workspace_keeps_protected_paths_read_only(tmp_path, docker):
    (tmp_path / ".git").mkdir()
    (tmp_path / ".vscode").mkdir()
    Docker().wrap(["true"], Policy(tmp_path, writable=True, network=True), timeout=1)
    ws, args = str(tmp_path), docker.calls[0]
    assert contains(args, ["-v", f"{ws}:{ws}"]) and contains(args, ["-v", f"{ws}/.git:{ws}/.git:ro"])
    assert contains(args, ["-v", f"{ws}/.vscode:{ws}/.vscode:ro"]) and f"{ws}/.idea:{ws}/.idea:ro" not in args
    assert "--network" not in args


def test_hidden_paths_in_the_workspace_are_covered(tmp_path, docker):
    (tmp_path / "secrets").mkdir()
    (tmp_path / ".env").write_text("TOKEN=x\n")
    outside = tmp_path.parent / "elsewhere"  # the container sees no host path outside the workspace anyway
    Docker().wrap(["true"], Policy(tmp_path, deny_read=(tmp_path / "secrets", tmp_path / ".env", outside)), timeout=1)
    ws, args = str(tmp_path), docker.calls[0]
    assert contains(args, ["--tmpfs", f"{ws}/secrets:ro"]) and contains(args, ["-v", f"/dev/null:{ws}/.env:ro"])
    assert not any(str(outside) in arg for arg in args)


def test_a_new_policy_or_a_stopped_container_starts_a_new_one(tmp_path, docker):
    sandbox = Docker()
    sandbox.wrap(["true"], Policy(tmp_path), timeout=1)
    sandbox.wrap(["true"], Policy(tmp_path, writable=True), timeout=1)
    docker.running = False  # for example, killed for running out of memory
    args = sandbox.wrap(["true"], Policy(tmp_path, writable=True), timeout=1)
    assert [call[1] for call in docker.calls] == ["run", "stop", "run", "inspect", "stop", "run"]
    assert "c3" in args


def test_close_stops_the_container_once(tmp_path, docker):
    sandbox = Docker()
    sandbox.wrap(["true"], Policy(tmp_path), timeout=1)
    sandbox.close()
    sandbox.close()
    assert [call[1] for call in docker.calls] == ["run", "stop"]


def test_a_container_that_cannot_start_is_reported(tmp_path, monkeypatch):
    monkeypatch.setattr("agent.sandbox.subprocess.run",
                        lambda args, **kwargs: subprocess.CompletedProcess(args, 125, "", "Unable to find image\n"))
    with pytest.raises(OSError, match="cannot start a nope:1 container: Unable to find image"):
        Docker("nope:1").wrap(["true"], Policy(tmp_path), timeout=1)


def test_choose_passes_the_image(monkeypatch):
    monkeypatch.setattr(Docker, "available", lambda self: True)
    assert choose("docker", docker_image="alpine:3").image == "alpine:3"


def _image_present() -> bool:
    return Docker().available() and subprocess.run(
        ["docker", "image", "inspect", DEFAULT_DOCKER_IMAGE], capture_output=True).returncode == 0


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_docker_confines_writes_and_network_and_cleans_up(tmp_path):
    (tmp_path / ".git").mkdir()
    sandbox, policy = Docker(), Policy(tmp_path, writable=True)
    try:
        script = ("echo w > written && echo workspace-ok; "
                  "(echo x > .git/x) 2>/dev/null || echo git-protected; "
                  "(echo x > /etc/x) 2>/dev/null || echo root-protected; "
                  "echo t > /tmp/t && echo tmp-ok; "
                  "python3 -c 'import socket; socket.create_connection((\"1.1.1.1\", 80), 2)' "
                  "2>/dev/null || echo network-off")
        result = run(script, sandbox, policy)
        assert result["stdout"].split() == ["workspace-ok", "git-protected", "root-protected", "tmp-ok", "network-off"]
        assert (tmp_path / "written").stat().st_uid == os.getuid()
        started = time.monotonic()
        assert run("sleep 30", sandbox, policy, timeout=1)["timed_out"]
        assert time.monotonic() - started < 10
        container = sandbox._container
    finally:
        sandbox.close()
    for _ in range(50):  # --rm removes the stopped container shortly after
        listed = subprocess.run(["docker", "ps", "-aq", "--no-trunc", "--filter", f"label={DOCKER_LABEL}=1"],
                                capture_output=True, text=True).stdout.split()
        if container not in listed:
            break
        time.sleep(0.2)
    assert container not in listed


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_an_interrupt_stops_the_command_in_the_container(tmp_path, monkeypatch):
    sandbox = Docker()
    real_wait = subprocess.Popen.wait
    interrupts = []

    def wait(self, timeout=None):
        if timeout is not None and not interrupts and self.args[1] == "exec":  # the command, not docker inspect
            interrupts.append(True)
            time.sleep(1)  # let the command start in the container
            raise KeyboardInterrupt
        return real_wait(self) if timeout is None else real_wait(self, timeout)

    try:
        run("true", sandbox, Policy(tmp_path))  # start the container before patching
        container = sandbox._container
        monkeypatch.setattr(subprocess.Popen, "wait", wait)
        with pytest.raises(KeyboardInterrupt):
            run("sleep 60", sandbox, Policy(tmp_path))
        monkeypatch.undo()
        running = subprocess.run(["docker", "inspect", "-f", "{{.State.Running}}", container],
                                 capture_output=True, text=True).stdout.strip()
        assert running != "true"  # stopped (or already removed), so the command is gone
    finally:
        sandbox.close()
