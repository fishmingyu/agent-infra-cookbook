"""The Docker backend: one long-lived container per policy, commands through docker exec."""

import os
import re
import subprocess
import time

import pytest

from agent.tools.shell.command import run
from agent.tools.shell.sandbox import COMMAND_MARKER, DEFAULT_DOCKER_IMAGE, DOCKER_LABEL, Docker, Policy, choose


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
    monkeypatch.setattr("agent.tools.shell.sandbox.subprocess.run", fake)
    return fake


def test_the_container_is_started_once_and_reused(tmp_path, docker):
    sandbox, policy, ws = Docker(), Policy(tmp_path), str(tmp_path)
    first = sandbox.wrap(["/bin/sh", "-c", "ls"], policy, timeout=10)
    second = sandbox.wrap(["/bin/sh", "-c", "pwd"], policy, timeout=2.5)
    assert [call[1] for call in docker.calls] == ["run", "inspect"]
    # A second later than the host's own timeout, which therefore always reports it; whole seconds for busybox.
    assert first[:3] + first[4:] == ["docker", "exec", "-e", "-w", ws, "c1", "timeout", "-s", "KILL", "11",
                                     "/bin/sh", "-c", "ls"]
    assert second[-4:] == ["4", "/bin/sh", "-c", "pwd"]
    markers = [first[3], second[3]]  # one per command, inherited by what it starts
    assert all(marker.startswith(f"{COMMAND_MARKER}=") for marker in markers) and markers[0] != markers[1]


def test_stopping_a_command_kills_only_the_processes_with_its_marker(tmp_path, docker):
    sandbox, policy = Docker(), Policy(tmp_path)
    wrapped = sandbox.wrap(["/bin/sh", "-c", "sleep 60"], policy, timeout=60)
    sandbox.stop_command(wrapped)
    stop = docker.calls[-1]
    assert stop[:5] == ["docker", "exec", "c1", "/bin/sh", "-c"] and wrapped[3] in stop[5]
    assert [call[1] for call in docker.calls].count("stop") == 0  # the container keeps running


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


def test_a_git_directory_opened_to_commits_is_mounted_with_its_locks(tmp_path, docker):
    main, linked = tmp_path / "main", tmp_path / "linked"
    entry = main / ".git" / "worktrees" / "linked"
    for directory in (entry, linked):
        directory.mkdir(parents=True)
    (main / ".git" / "config").touch()
    (entry / "commondir").write_text("../..\n")
    (entry / "gitdir").write_text(f"{linked}/.git\n")
    (linked / ".git").write_text(f"gitdir: {entry}\n")
    hidden = main / ".git" / "config"
    for workspace in (main, linked):
        docker.calls.clear()
        Docker().wrap(["true"], Policy(workspace, writable=True, git=True, deny_read=(hidden,)), timeout=1)
        args = docker.calls[0]
        mounts = [arg for flag, arg in zip(args, args[1:]) if flag == "-v"]
        # Of the worktrees, which are locked, only the workspace's own entry is open, but for its commondir.
        own = ["/worktrees/linked"] * (workspace == linked)
        kept = [f"{main}/.git{name}" for name in ("", "/info", *own)]
        assert [arg for arg in mounts[1:] if not arg.endswith(":ro")] == [f"{path}:{path}" for path in kept]
        locked = [f"{main}/.git/{name}" for name in ("hooks", "info/attributes", "modules", "worktrees")]
        assert {f"{path}:{path}:ro" for path in locked} <= set(mounts) and f"{main}/.git:{main}/.git:ro" not in mounts
        assert (f"{entry}/commondir:{entry}/commondir:ro" in mounts) is (workspace == linked)
        assert mounts.index(f"{main}/.git/worktrees:{main}/.git/worktrees:ro") < len(mounts) - len(own)  # before own
        assert f"/dev/null:{hidden}:ro" in mounts and f"{hidden}:{hidden}:ro" not in mounts
        assert (f"{linked}/.git:{linked}/.git:ro" in mounts) is (workspace == linked)


def test_only_a_protected_name_that_is_a_real_path_is_mounted(tmp_path, docker):
    # A mount follows links, so a name that is a link, or lies under one, is left as a missing name is, wherever
    # it leads: out of the workspace, inside it, or above .claude/commands.
    real, host = tmp_path / "real", tmp_path / "host"
    (real / "config" / "claude" / "commands").mkdir(parents=True)
    host.mkdir()
    (real / ".git").mkdir()
    (real / ".vscode").symlink_to(host)
    (real / ".idea").symlink_to(real / "config")
    (real / ".claude").symlink_to(real / "config" / "claude")
    ws = tmp_path / "ws"
    ws.symlink_to(real)  # the workspace named by a link: the container mounts it by that name
    Docker().wrap(["true"], Policy(ws, writable=True), timeout=1)
    assert [arg for arg in docker.calls[0] if arg.endswith(":ro")] == [f"{ws}/.git:{ws}/.git:ro"]


def test_a_protected_name_at_or_under_a_hidden_path_is_left_to_the_mount_that_hides_it(tmp_path, docker):
    # Docker mounts deeper paths last: a read-only mount of .claude/commands would uncover it under a hidden
    # .claude, and one of .vscode would stand on the same mount point as the tmpfs that hides it.
    (tmp_path / ".vscode").mkdir()
    (tmp_path / ".claude" / "commands").mkdir(parents=True)
    policy = Policy(tmp_path, writable=True, deny_read=(tmp_path / ".vscode", tmp_path / ".claude"))
    Docker().wrap(["true"], policy, timeout=1)
    ws, args = str(tmp_path), docker.calls[0]
    assert contains(args, ["--tmpfs", f"{ws}/.vscode:ro"]) and contains(args, ["--tmpfs", f"{ws}/.claude:ro"])
    commands = f"{ws}/.claude/commands"
    assert f"{ws}/.vscode:{ws}/.vscode:ro" not in args and f"{commands}:{commands}:ro" not in args


def test_hidden_paths_in_a_workspace_named_by_a_link_are_covered(tmp_path, docker):
    real = tmp_path / "real"
    (real / "secrets").mkdir(parents=True)
    (real / ".env").write_text("TOKEN=x\n")
    ws = tmp_path / "ws"
    ws.symlink_to(real)  # deny_read is resolved, the workspace is not: both name what the container sees by ws
    Docker().wrap(["true"], Policy(ws, deny_read=(ws / ".env", ws / "secrets")), timeout=1)
    args = docker.calls[0]
    assert contains(args, ["-v", f"/dev/null:{ws}/.env:ro"]) and contains(args, ["--tmpfs", f"{ws}/secrets:ro"])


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
    monkeypatch.setattr("agent.tools.shell.sandbox.subprocess.run",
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
def test_saved_output_is_readable_but_not_writable_in_the_container(tmp_path):
    sandbox, policy = Docker(), Policy(tmp_path, writable=True)
    try:
        out = run("python3 -c \"print('row ' * 5000)\"", sandbox, policy, save_output=True)["stdout"]
        saved = re.search(r"all of it is in (\S+) ", out).group(1)
        # The directory is a mount point: it cannot be renamed or removed to put one of the command's own there.
        script = (f"wc -c < {saved}; (echo x > .agent-output/new) 2>/dev/null || echo output-protected; "
                  "(mv .agent-output moved && mkdir .agent-output) 2>/dev/null || echo move-refused; "
                  "(rm -rf .agent-output && mkdir .agent-output) 2>/dev/null || echo remove-refused")
        result = run(script, sandbox, policy)
        assert result["stdout"].split() == ["20001", "output-protected", "move-refused", "remove-refused"], result
        assert (tmp_path / saved).exists() and not (tmp_path / "moved").exists()
    finally:
        sandbox.close()


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_an_interrupt_stops_the_command_but_not_the_container(tmp_path, monkeypatch):
    sandbox, marker = Docker(), tmp_path / "late"
    real_wait = subprocess.Popen.wait
    interrupts = []

    def wait(self, timeout=None):
        if timeout is not None and not interrupts and self.args[1] == "exec":  # the command, not docker inspect
            interrupts.append(True)
            time.sleep(1)  # let the command start in the container
            raise KeyboardInterrupt
        return real_wait(self) if timeout is None else real_wait(self, timeout)

    try:
        policy = Policy(tmp_path, writable=True)
        run("true", sandbox, policy)  # start the container before patching
        container = sandbox._container
        monkeypatch.setattr(subprocess.Popen, "wait", wait)
        with pytest.raises(KeyboardInterrupt):
            run(f"sleep 3; touch {marker}", sandbox, policy)
        monkeypatch.undo()
        time.sleep(3)
        assert not marker.exists()  # stopped in the container, not left to its timeout
        running = subprocess.run(["docker", "inspect", "-f", "{{.State.Running}}", container],
                                 capture_output=True, text=True).stdout.strip()
        assert running == "true"  # other agents may still use it
    finally:
        sandbox.close()


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_what_a_command_leaves_in_the_container_stops_when_it_exits(tmp_path):
    # Killing the host's group ends docker exec only; the marker finds the rest, even what left its group with setsid.
    sandbox, marker = Docker(), tmp_path / "late"
    try:
        result = run(f"setsid sh -c 'sleep 1; touch {marker}' >/dev/null 2>&1 </dev/null & sleep 0.3; echo started",
                     sandbox, Policy(tmp_path, writable=True))
        assert result["stdout"] == "started\n", result
        time.sleep(1.5)
        assert not marker.exists()
    finally:
        sandbox.close()


@pytest.mark.skipif(not os.path.isdir("/proc/self"), reason="needs /proc, as inside a Linux container")
def test_the_stop_script_kills_only_processes_with_the_marker():
    from agent.tools.shell.sandbox import stop_script
    env = {**os.environ, COMMAND_MARKER: "marked-1"}
    marked = subprocess.Popen(["/bin/sh", "-c", "sleep 30 & wait"], env=env)
    other = subprocess.Popen(["sleep", "30"], env={**os.environ, COMMAND_MARKER: "marked-2"})
    try:
        time.sleep(0.3)
        subprocess.run(["/bin/sh", "-c", stop_script(f"{COMMAND_MARKER}=marked-1")], timeout=10)
        assert marked.wait(5) is not None  # it and its child carry the marker
        assert other.poll() is None
    finally:
        for process in (marked, other):
            process.kill()
            process.wait()


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_links_at_missing_protected_names_reach_nothing_after_a_restart(tmp_path):
    # A command links missing protected names to a host directory, into a hidden directory and at it, then stops
    # its container (kill 1 ends docker-init). The next command's container must start and show none of them.
    host, ws = tmp_path / "host", tmp_path / "ws"
    host.mkdir()
    (ws / "secrets" / "sub").mkdir(parents=True)
    (host / "id_rsa").write_text("host-secret\n")
    (ws / "secrets" / "sub" / "key").write_text("hidden-secret\n")
    sandbox, policy = Docker(), Policy(ws, writable=True, deny_read=(ws / "secrets",))
    try:
        run(f"ln -s {host} .vscode && ln -s secrets/sub .idea && ln -s secrets .gitmodules && kill 1", sandbox, policy)
        for _ in range(100):
            if not sandbox._running():
                break
            time.sleep(0.1)
        assert not sandbox._running()
        result = run("cat .vscode/id_rsa .idea/key .gitmodules/sub/key 2>/dev/null; echo started", sandbox, policy)
        assert result["stdout"].split() == ["started"], result
        assert (ws / ".vscode").is_symlink()  # the links are still there: only mounts through them are refused
    finally:
        sandbox.close()


@pytest.mark.skipif(not _image_present(), reason=f"docker with {DEFAULT_DOCKER_IMAGE} is not available")
def test_a_git_directory_opened_to_commits_keeps_its_locks_in_the_container(tmp_path):
    # The image has no git, so this checks the files: what git writes to commit, and what stays locked.
    git = tmp_path / ".git"
    (git / "objects").mkdir(parents=True)
    (git / "config").write_text("[core]\n")
    (git / "HEAD").write_text("ref: refs/heads/main\n")
    sandbox = Docker()
    script = "\n".join(f"({command}) 2>/dev/null && echo yes || echo no" for command in (
        "echo x > .git/objects/new", "echo x > .git/HEAD.lock && mv .git/HEAD.lock .git/HEAD",
        "echo x > .git/config", "echo x > .git/hooks/pre-commit", "echo x > .git/info/attributes",
        "mv .git old", "mv .git/info .git/old", "mkdir .git/worktrees/new"))
    policy = Policy(tmp_path, writable=True, git=True)
    try:
        result = run(script, sandbox, policy)
        (git / "worktrees/later").mkdir()  # a worktree added outside the sandbox, after the container started
        (git / "worktrees/later/commondir").write_text("../..\n")
        later = run("echo x > .git/worktrees/later/commondir", sandbox, policy)
    finally:
        sandbox.close()
    assert result["stdout"].split() == ["yes", "yes", "no", "no", "no", "no", "no", "no"], result
    assert later["exit_code"] != 0 and (git / "worktrees/later/commondir").read_text() == "../..\n"
    assert (git / "config").read_text() == "[core]\n" and os.listdir(git / "hooks") == []
