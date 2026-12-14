"""Where a shell command runs: a sandbox wraps the command's argv before it starts.

A backend turns ["/bin/sh", "-c", command] into the argv that runs it under its
restrictions, as Codex and Anthropic's sandbox-runtime do:

    none      the argv as it is
    bwrap     bubblewrap on Linux
    seatbelt  sandbox-exec on macOS
    docker    a long-lived container

Inside bwrap and Seatbelt the whole file system stays readable, as in Codex;
Docker sees only the image and the workspace. Writes and the network follow a
Policy. Under bwrap a seccomp filter refuses Unix sockets, as in Codex and
sandbox-runtime (see agent/tools/shell/seccomp.py); Docker applies its default filter.

The network is off, on, or limited to Policy.domains. With domains, bwrap and
Seatbelt keep the command off the network except for a proxy on the host that
checks each request's host (see agent/tools/shell/proxy.py), as sandbox-runtime does.
"""

import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from dataclasses import dataclass
from pathlib import Path

from agent.tools.shell import seccomp
from agent.tools.shell.proxy import DomainProxy, normalize_domain, proxy_env
from agent.tools.web import private_allowed


@dataclass(frozen=True)
class Policy:
    workspace: Path         # where commands start; the only place they may write
    writable: bool = False  # False is Codex's read-only mode; True its workspace-write
    network: bool = False   # True reaches every host
    domains: tuple[str, ...] = ()  # without network, reach only these, such as "pypi.org" or "*.github.com"
    deny_read: tuple[Path, ...] = ()  # files and directories commands can neither read nor write
    git: bool = False       # with writable, commands may commit: .git is writable except its GIT_LOCKED paths

    def __post_init__(self):
        if not isinstance(self.workspace, Path) or not self.workspace.is_absolute():
            raise ValueError("workspace must be an absolute Path")
        if not self.workspace.is_dir():
            raise ValueError(f"workspace {self.workspace} is not a directory")
        if not isinstance(self.writable, bool) or not isinstance(self.network, bool):
            raise ValueError("writable and network must be bools")
        if not isinstance(self.domains, (tuple, list)):
            raise ValueError("domains must be a tuple of domain names")
        object.__setattr__(self, "domains", tuple(dict.fromkeys(normalize_domain(d) for d in self.domains)))
        if self.network and self.domains:
            raise ValueError("network=True already reaches every domain; give domains without it")
        if not isinstance(self.deny_read, (tuple, list)):
            raise ValueError("deny_read must be a tuple of paths")
        hidden = []
        for path in self.deny_read:
            if not isinstance(path, Path) or not path.is_absolute():
                raise ValueError(f"deny_read paths must be absolute Paths, not {path!r}")
            path = Path(os.path.realpath(path))  # bwrap and Seatbelt work on resolved paths
            if self.workspace.is_relative_to(path):
                raise ValueError(f"deny_read cannot hide the workspace or a directory above it: {path}")
            hidden.append(path)
        object.__setattr__(self, "deny_read", tuple(dict.fromkeys(hidden)))
        if self.git:
            directory = git_directory(self.workspace)
            if not self.writable or directory is None:
                raise ValueError("git=True needs a writable workspace with a .git directory of its own, or a linked "
                                 "worktree that its repository lists, and no link at a path git=True keeps locked")
            if any(Path(os.path.realpath(directory)).is_relative_to(path) for path in self.deny_read):
                raise ValueError(f"deny_read hides {directory}, where git=True lets commands commit")


class Sandbox:
    """No sandbox: commands run as they are, so each one needs approval."""

    name = "none"
    isolated = False         # True when the backend confines writes and network access
    filters_domains = False  # True when it can limit the network to Policy.domains
    _proxy = None
    _proxy_lock = threading.Lock()  # subagents can start commands from several threads

    def available(self) -> bool:
        return True

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        """The argv that runs `argv` here; `timeout` is for backends that enforce it themselves."""
        return list(argv)

    def stop_command(self, wrapped: list[str]) -> None:
        """Stop what `wrapped` started where killing its host process group does not reach,
        as in a container, leaving the sandbox's other commands running. Nothing to do here."""

    def close(self) -> None:
        """Release what the backend holds, such as a container or a domain proxy."""
        if self._proxy is not None:
            self._proxy.close()
            self._proxy = None

    def _proxy_for(self, policy: Policy) -> DomainProxy:
        """The proxy for the policy's domains: started on first use, replaced when they change."""
        wanted = (policy.domains, private_allowed())
        with self._proxy_lock:
            if self._proxy is None or (self._proxy.domains, self._proxy.allow_private) != wanted:
                Sandbox.close(self)
                self._proxy = DomainProxy(policy.domains)
            return self._proxy


# Unix sockets live here: session buses, docker.sock, and on WSL the interop that starts
# Windows programs outside any Linux sandbox. A read-only mount does not stop connect() on
# a socket; the seccomp filter does, and hiding these directories is a second layer.
HIDDEN_DIRS = (Path("/run"), Path("/var/run"), Path("/mnt/wslg"))
SANDBOX_EXEC = "/usr/bin/sandbox-exec"  # never one found on PATH, where another program could stand in
# Where run_command saves a stream it cuts: one name at the workspace's top, so that under bubblewrap and Docker it
# is a mount point itself, which a command can neither rename nor swap for a directory of its own.
OUTPUT_DIR = ".agent-output"
# Files a writable workspace keeps read-only, because something outside the sandbox runs, loads
# or writes them: git hooks and config, shell profiles, editor tasks, agent and MCP configuration,
# and the output run_command saves. sandbox-runtime's always-blocked paths, with Codex's .codex;
# all of .git, as in Codex.
PROTECTED = (".git", ".codex", ".vscode", ".idea", ".claude/commands", ".claude/agents", ".mcp.json",
             ".gitconfig", ".gitmodules", ".ripgreprc", ".bashrc", ".bash_profile", ".zshrc", ".zprofile",
             ".profile", OUTPUT_DIR)
# What stays read-only in a git directory that Policy.git opens: the programs git runs, the files it finds their
# names in, commondir, which sends git to another directory for both, and worktrees, where each linked worktree has
# a commondir of its own. Someone outside the sandbox runs git here and in those worktrees.
GIT_LOCKED = ("hooks", "config", "config.worktree", "info/attributes", "modules", "commondir", "worktrees")
HELPERS = Path(__file__).parent  # bridge.py and seccomp.py, which bubblewrap runs before the command
BRIDGE = HELPERS / "bridge.py"
SECCOMP = HELPERS / "seccomp.py"
BRIDGE_PORT = 3128  # where bridge.py listens inside bubblewrap's network namespace


def _hidden_dirs() -> list[str]:
    return [str(path) for path in HIDDEN_DIRS if path.is_dir() and not path.is_symlink()]


def _resolv_conf() -> list[str]:
    """Mounts that keep /etc/resolv.conf readable when it points into a hidden directory."""
    target = Path(os.path.realpath("/etc/resolv.conf"))
    if target.is_file() and any(target.is_relative_to(path) for path in HIDDEN_DIRS):
        return ["--ro-bind", str(target), str(target)]
    return []


def _worktree_entry(workspace: Path) -> Path | None:
    """The directory in its repository's .git/worktrees that the .git file of a linked worktree names.

    Whoever wrote the file may have named any directory, so it counts only when it is one of a worktrees directory
    and lists this worktree. None otherwise, and for a repository that lies inside its own worktree, where a
    command could move the repository aside and make another.
    """
    dot_git = workspace / ".git"
    try:
        entry = Path(os.path.realpath(workspace / dot_git.read_text().removeprefix("gitdir:").strip()))
        listed = os.path.realpath(entry / (entry / "gitdir").read_text().strip())
    except (OSError, ValueError):
        return None
    if (entry.parent.name != "worktrees" or listed != os.path.realpath(dot_git)
            or entry.is_relative_to(os.path.realpath(workspace))):
        return None
    return entry


def git_directory(workspace: Path) -> Path | None:
    """The directory commands must write to commit in `workspace`: its .git or, in a linked worktree, its repository's.

    None when there is no such directory at the top of the workspace, as in a submodule or a repository made with
    --separate-git-dir, or when .git or a GIT_LOCKED path in it is a link, which no lock would hold.
    """
    dot_git = directory = workspace / ".git"
    if dot_git.is_symlink():
        return None
    if not dot_git.is_dir():
        entry = _worktree_entry(workspace)
        if entry is None:
            return None
        directory = entry.parent.parent
    real = os.path.realpath(directory)
    linked = any(os.path.realpath(directory / name) != os.path.join(real, name) for name in GIT_LOCKED)
    return None if linked else directory


def _locks(workspace: Path, git: bool) -> tuple[list[Path], list[Path]]:
    """What a command may not write in a writable workspace, and the directories it may write in but not move.

    The first are the PROTECTED paths. With `git`, the git directory is open except for its GIT_LOCKED paths. A
    linked worktree's own entry under the locked worktrees is open too, except for its commondir and
    config.worktree; the other worktrees' entries, and those added later, stay locked. A lock holds a path and not
    what is there, so the second are the git directory, which comes first, and the open directories in it that
    lead to a lock: a command that moved .git away could make another.
    """
    locked = [workspace / name for name in PROTECTED]
    directory = git_directory(workspace) if git else None
    if directory is None:
        return locked, []
    inside, kept = [directory / name for name in GIT_LOCKED], [directory, directory / "info"]
    if directory != workspace / ".git":
        entry = _worktree_entry(workspace)
        inside += [entry / "commondir", entry / "config.worktree"]
        kept.append(entry)
    return [path for path in locked if path != directory] + inside, kept


def _lock_mounts(policy: Policy) -> tuple[list[tuple[Path, bool]], list[Path]]:
    """`_locks()` as bubblewrap and Docker can apply them over a writable workspace: the paths to mount over
    themselves, in order, each with whether it is read-only, and those of them that stay writable, which are mounted
    since a mount point cannot be moved. In the git directory a directory comes before what is in it.

    Only paths that exist can be mounted over: creating the rest would leave
    empty files in the workspace. Seatbelt refuses them whether or not they exist.
    In a git directory the hooks, modules, worktrees and info/attributes that are missing
    are created, as git treats an empty one as none; an empty commondir would break the
    repository, so a missing one is left open.
    A mount follows links, so only a real path is mounted, with no link from the
    workspace down: through a .vscode a command linked to ~/.ssh before its
    container restarted, Docker would mount ~/.ssh. A link there is left as a
    missing name is, since the command can replace it anyway. A path at or under
    a hidden one is left to the mount that hides it, which a deeper mount would
    uncover in Docker.
    """
    if not policy.writable:
        return [], []
    locked, kept = _locks(policy.workspace, policy.git)
    inside = sorted(path for path in {*locked, *kept} if kept and path.is_relative_to(kept[0]))
    if kept:
        for name in ("hooks", "modules", "info", "worktrees"):
            (kept[0] / name).mkdir(exist_ok=True)
        if not (kept[0] / "info/attributes").exists():
            (kept[0] / "info/attributes").touch()

    def mountable(path: Path) -> bool:
        base = policy.workspace if path.is_relative_to(policy.workspace) else kept[0]
        real = Path(os.path.realpath(base), path.relative_to(base))
        return (os.path.realpath(path) == str(real) and os.path.exists(path)
                and not any(real.is_relative_to(hidden) for hidden in policy.deny_read))

    order = [path for path in locked if path not in inside] + inside
    return [(path, path in locked) for path in order if mountable(path)], list(filter(mountable, kept))


def _deny_read_mounts(policy: Policy) -> list[str]:
    """Mounts that cover each hidden path, after the workspace that may hold it.

    A directory becomes an empty read-only tmpfs and a file reads as /dev/null,
    as in sandbox-runtime; a path that does not exist has nothing to hide.
    """
    args = []
    for path in policy.deny_read:
        if path.is_dir():
            args += ["--tmpfs", str(path), "--remount-ro", str(path)]
        elif path.exists():
            args += ["--ro-bind", "/dev/null", str(path)]
    return args


def _helper_mounts(*mounted: Path) -> list[str]:
    """Read-only mounts, last of all, of this package and the Python that runs its helpers.

    The fresh /tmp would hide them if they live there, and a writable workspace
    that holds them, such as this project's own checkout or its .venv, would let
    a command rewrite the code that installs the next command's seccomp filter.
    A path that holds one of the `mounted` paths, such as the workspace, is left
    alone, since mounting it again would cover them.
    """
    paths = {Path(os.path.realpath(path)) for path in (HELPERS, sys.prefix, sys.base_prefix,
                                                        os.path.dirname(os.path.realpath(sys.executable)))}
    kept = [path for path in sorted(paths) if not any(other.is_relative_to(path) for other in mounted)]
    return [arg for path in kept for arg in ("--ro-bind", str(path), str(path))]


def _succeeds(argv: list[str]) -> bool:
    try:
        return subprocess.run(argv, capture_output=True, timeout=30).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


class Bubblewrap(Sandbox):
    """bubblewrap, with the mounts and namespaces Codex uses.

    The root is read-only, /tmp is a fresh tmpfs, and the workspace is mounted
    after it: read-only, or writable with the PROTECTED paths that exist read-only,
    so that a command cannot plant git hooks or editor tasks. With Policy.git the
    git directory is mounted writable, its locked paths read-only. New user, PID
    and IPC namespaces; a network namespace with only a loopback interface unless
    the policy allows the network.

    Unix sockets lead out of any sandbox, so seccomp.py starts the command
    under a filter that refuses them, and /run, /var/run and /mnt/wslg are
    hidden as well. The first process runs as PID 1 (--as-pid-1), so that no
    process without the filter, such as bubblewrap's own init, shares the
    namespace with the command.

    With domains, the proxy's Unix socket is mounted in and bridge.py, started
    before the filter and unreadable to the command, serves it on
    127.0.0.1:3128 inside the namespace. Hidden paths are covered after the
    workspace, and this package and the Python that runs these helpers are
    mounted read-only after everything else.
    """

    name = "bwrap"
    isolated = True
    filters_domains = True

    def __init__(self, binary: str = "bwrap"):
        self.binary = binary

    def available(self) -> bool:
        path = shutil.which(self.binary)  # user namespaces can be disabled even where bwrap is installed
        # The probe mounts /dev as wrap() does: a Python built without getrandom reads /dev/urandom as it starts.
        return (sys.platform.startswith("linux") and path is not None and seccomp.supported()
                and _succeeds([path, "--ro-bind", "/", "/", "--dev", "/dev", "--unshare-user", "--",
                               sys.executable, "-I", str(SECCOMP), "--", "true"]))

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        workspace = str(policy.workspace)
        args = [self.binary, "--new-session", "--die-with-parent",
                "--ro-bind", "/", "/", "--dev", "/dev", "--tmpfs", "/tmp"]
        # Later mounts cover earlier ones: the workspace comes after the /tmp that may hold it,
        # and the hidden directories after a workspace that may hold them.
        args += ["--bind" if policy.writable else "--ro-bind", workspace, workspace]
        if Path("/dev").is_relative_to(policy.workspace):
            # A workspace that holds /dev, such as /, covers the minimal /dev with the host's, whose devices a user
            # namespace cannot open; a Python that reads /dev/urandom as it starts would die.
            args += ["--dev", "/dev"]
        mounts, kept = _lock_mounts(policy)
        for path, read_only in mounts:
            args += ["--ro-bind" if read_only else "--bind", str(path), str(path)]
        for path in _hidden_dirs():
            args += ["--tmpfs", path]
        args += _resolv_conf()
        argv = [sys.executable, "-I", str(HELPERS / "seccomp.py"), "--", *argv]
        mounted = [policy.workspace, *kept[:1]]
        if policy.domains:
            # After the hidden directories and /tmp, either of which may hold it.
            socket_path = self._proxy_for(policy).unix_path()
            mounted.append(socket_path.parent)
            args += ["--ro-bind", str(socket_path.parent), str(socket_path.parent)]
            for name, value in proxy_env(f"http://127.0.0.1:{BRIDGE_PORT}").items():
                args += ["--setenv", name, value]
            argv = [sys.executable, "-I", str(HELPERS / "bridge.py"), str(socket_path), str(BRIDGE_PORT), "--", *argv]
        args += _deny_read_mounts(policy)
        args += _helper_mounts(*mounted)
        args += ["--unshare-user", "--unshare-pid", "--unshare-ipc"]
        if not policy.network:
            args.append("--unshare-net")
        return args + ["--as-pid-1", "--proc", "/proc", "--chdir", workspace, "--cap-drop", "ALL", "--", *argv]


# Adapted from Codex's seatbelt_base_policy.sbpl and seatbelt_network_policy.sbpl
# (Apache-2.0), which follow Chrome's sandbox policies.
_SEATBELT_BASE = """(version 1)
(deny default)
(allow process-exec)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow file-write-data (require-all (path "/dev/null") (vnode-type CHARACTER-DEVICE)))
(allow sysctl-read)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))
(allow ipc-posix-sem)
(allow pseudo-tty)
(allow file-read* file-write* file-ioctl (literal "/dev/ptmx"))
"""
# Everything is readable except hidden paths, each a DENY_READ_n parameter.
_SEATBELT_READ = """(allow file-read*{hidden})
"""
# The temporary directories are writable, except protected paths or a read-only workspace
# inside them: on macOS, mktemp -d and pytest put directories under TMP.
_SEATBELT_TMP = """(allow file-write*
  (require-all (subpath (param "{tmp}")){protected}{read_only}{hidden}))
"""
_SEATBELT_READ_ONLY = ' (require-not (subpath (param "WORKSPACE")))'
_SEATBELT_WORKSPACE = """(allow file-write*
  (require-all (subpath (param "{root}")){protected}{hidden}))
"""
_SEATBELT_NETWORK = """(allow network-outbound)
(allow network-inbound)
(allow system-socket)
(allow mach-lookup
  (global-name "com.apple.bsd.dirhelper")
  (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.SecurityServer")
  (global-name "com.apple.networkd")
  (global-name "com.apple.ocspd")
  (global-name "com.apple.trustd.agent")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.SystemConfiguration.configd"))
"""


def seatbelt_profile(policy: Policy, proxy_port: int | None = None, locks=None) -> str:
    """A deny-by-default profile; paths arrive as -D parameters, never as profile text.

    With `proxy_port`, the only connections allowed go to that port on localhost. `locks` is what `_locks()`
    returned for the parameters, when the caller passes those too.
    """
    locked, kept = locks or _locks(policy.workspace, policy.git)

    def excluded(root: Path | None = None) -> str:  # what a rule that opens `root` leaves out: not the locks above it
        return "".join([f' (require-not (subpath (param "PROTECTED_{i}")))' for i, path in enumerate(locked)
                        if root is None or not root.is_relative_to(path)]
                       + [f' (require-not (literal (param "KEPT_{i}")))' for i in range(len(kept))])

    read_only = "" if policy.writable else _SEATBELT_READ_ONLY
    hidden = "".join(f' (require-not (subpath (param "DENY_READ_{i}")))' for i in range(len(policy.deny_read)))
    protected = excluded()
    profile = _SEATBELT_BASE + _SEATBELT_READ.format(hidden=f" (require-all{hidden})" if hidden else "")
    profile += "".join(_SEATBELT_TMP.format(tmp=tmp, protected=protected, read_only=read_only, hidden=hidden)
                       for tmp in ("TMP", "SYSTEM_TMP"))
    if policy.writable:
        profile += _SEATBELT_WORKSPACE.format(root="WORKSPACE", protected=protected, hidden=hidden)
        # The git directory, KEPT_0, has a rule of its own, as a linked worktree's is outside the workspace, and so
        # has that worktree's entry, which lies under the locked worktrees.
        for i, root in enumerate(kept):
            if i == 0 or excluded(root) != protected:
                profile += _SEATBELT_WORKSPACE.format(root=f"KEPT_{i}", protected=excluded(root), hidden=hidden)
    if policy.network:
        profile += _SEATBELT_NETWORK
    elif proxy_port is not None:
        profile += f'(allow network-outbound (remote ip "localhost:{int(proxy_port)}"))\n'
    return profile


class Seatbelt(Sandbox):
    """sandbox-exec with a profile adapted from Codex.

    Reads are allowed except of hidden paths; writes only to the temporary
    directories and, when writable, the workspace, and the git directory that
    Policy.git opens, never PROTECTED, GIT_LOCKED or hidden paths, whether or
    not they exist yet; the network only when allowed, or
    only the domain proxy's port when the policy has domains.
    """

    name = "seatbelt"
    isolated = True
    filters_domains = True

    def available(self) -> bool:
        return sys.platform == "darwin" and os.access(SANDBOX_EXEC, os.X_OK)

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        workspace = os.path.realpath(policy.workspace)  # Seatbelt matches resolved paths: /tmp is /private/tmp
        locked, kept = locks = _locks(Path(workspace), policy.git)
        params = {"WORKSPACE": workspace, "TMP": os.path.realpath(tempfile.gettempdir()), "SYSTEM_TMP": "/private/tmp",
                  **{f"PROTECTED_{i}": str(path) for i, path in enumerate(locked)},
                  **{f"KEPT_{i}": str(path) for i, path in enumerate(kept)},
                  **{f"DENY_READ_{i}": str(path) for i, path in enumerate(policy.deny_read)}}
        port = self._proxy_for(policy).tcp_port() if policy.domains else None
        if port is not None:  # sandbox-exec cannot set variables, so env does
            argv = ["/usr/bin/env", *(f"{name}={value}" for name, value
                                      in proxy_env(f"http://127.0.0.1:{port}").items()), *argv]
        return [SANDBOX_EXEC, "-p", seatbelt_profile(policy, port, locks),
                *(f"-D{key}={value}" for key, value in params.items()), "--", *argv]


DEFAULT_DOCKER_IMAGE = "python:3.12-slim"
COMMAND_MARKER = "AGENT_INFRA_COOKBOOK_COMMAND"  # an environment variable naming each command in a container
DOCKER_LABEL = "agent-infra-cookbook"


class Docker(Sandbox):
    """One long-lived container per policy; each command runs in it with docker exec.

    As in the OpenAI Agents SDK, the container is started once instead of for
    every command. The workspace is mounted at the same path, as LangChain does,
    so absolute paths agree. The root file system is read-only, capabilities are
    dropped, and the network is off unless the policy allows it. The image must
    provide /bin/sh and timeout: the timeout is enforced inside the container,
    since killing docker exec does not stop the process it started. A container
    left behind when Python is killed carries the label agent-infra-cookbook=1.
    """

    name = "docker"
    isolated = True

    def __init__(self, image: str = DEFAULT_DOCKER_IMAGE, binary: str = "docker"):
        self.image = image
        self.binary = binary
        self._container = None
        self._policy = None
        self._lock = threading.RLock()  # subagents can start commands from several threads

    def available(self) -> bool:
        return shutil.which(self.binary) is not None and _succeeds([self.binary, "version"])

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        with self._lock:
            if self._container is None or policy != self._policy or not self._running():
                self.close()
                self._container = self._start(policy)
                self._policy = policy
        # A second after the host gives up, so the host always reports the timeout;
        # whole seconds, since busybox timeout takes no fractions. The marker, inherited
        # by everything the command starts, lets stop_command() find it in the container.
        return [self.binary, "exec", "-e", f"{COMMAND_MARKER}={uuid.uuid4().hex}", "-w", str(policy.workspace),
                self._container, "timeout", "-s", "KILL", str(math.ceil(timeout) + 1), *argv]

    def stop_command(self, wrapped: list[str]) -> None:
        """Kill the processes in the container that carry this command's marker: killing docker exec
        does not stop them, and stopping the container would stop other agents' commands too."""
        marker = next((value for value in wrapped if value.startswith(f"{COMMAND_MARKER}=")), None)
        container = self._container
        if marker is None or container is None:
            return
        subprocess.run([self.binary, "exec", container, "/bin/sh", "-c", stop_script(marker)],
                       capture_output=True, timeout=30)

    def close(self) -> None:
        super().close()
        with self._lock:
            if self._container is not None:
                subprocess.run([self.binary, "stop", "-t", "0", self._container], capture_output=True, timeout=60)
                self._container = None

    def _running(self) -> bool:
        result = subprocess.run([self.binary, "inspect", "-f", "{{.State.Running}}", self._container],
                                capture_output=True, text=True, timeout=60)
        return result.stdout.strip() == "true"

    def _start(self, policy: Policy) -> str:
        workspace = str(policy.workspace)
        args = [self.binary, "run", "-d", "--rm", "--init", "--label", f"{DOCKER_LABEL}=1",
                "--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--pids-limit", "256", "--memory", "1g",
                "--user", f"{os.getuid()}:{os.getgid()}",
                "-v", f"{workspace}:{workspace}" + ("" if policy.writable else ":ro"), "-w", workspace]
        mounts, kept = _lock_mounts(policy)
        for path, read_only in mounts:
            args += ["-v", f"{path}:{path}" + (":ro" if read_only else "")]
        root = Path(os.path.realpath(policy.workspace))
        for path in policy.deny_read:  # resolved; the container sees nothing else of the host
            if path.is_relative_to(root):
                inside = policy.workspace / path.relative_to(root)  # where the container, given the workspace, sees it
            elif kept and path.is_relative_to(kept[0]):  # in a linked worktree's repository, mounted as it is named
                inside = path
            else:
                continue
            if path.is_dir():
                args += ["--tmpfs", f"{inside}:ro"]
            elif path.exists():
                args += ["-v", f"/dev/null:{inside}:ro"]
        if not policy.network:
            args += ["--network", "none"]
        result = subprocess.run([*args, self.image, "sleep", "infinity"], capture_output=True, text=True,
                                timeout=600)  # may pull the image first
        if result.returncode != 0:
            raise OSError(f"cannot start a {self.image} container: {result.stderr.strip()}")
        return result.stdout.strip()


def stop_script(marker: str) -> str:
    """A /bin/sh script that kills every process whose environment holds `marker`, read from /proc."""
    return ('for f in /proc/[0-9]*/environ; do '
            f'if tr "\\0" "\\n" < "$f" 2>/dev/null | grep -qx "{marker}"; then '
            'p=${f#/proc/}; kill -KILL "${p%/environ}"; fi; '
            'done 2>/dev/null; true')


def choose(name: str = "auto", *, docker_image: str = DEFAULT_DOCKER_IMAGE) -> Sandbox:
    """The sandbox called `name`; "auto" picks bwrap or Seatbelt when available, else none.

    Docker is never picked automatically: it needs a running daemon and an image.
    A named backend that is not available is an error, never a silent fallback.
    """
    backends = {"none": Sandbox, "bwrap": Bubblewrap, "seatbelt": Seatbelt,
                "docker": lambda: Docker(docker_image)}
    if name == "auto":
        for candidate in (Bubblewrap(), Seatbelt()):
            if candidate.available():
                return candidate
        return Sandbox()
    if name not in backends:
        raise ValueError(f"unknown sandbox {name!r}; use auto or one of: {', '.join(backends)}")
    sandbox = backends[name]()
    if not sandbox.available():
        raise ValueError(f"the {name} sandbox is not available here")
    return sandbox
