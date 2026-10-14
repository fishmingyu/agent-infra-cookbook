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
sandbox-runtime (see agent/seccomp.py); Docker applies its default filter.

The network is off, on, or limited to Policy.domains. With domains, bwrap and
Seatbelt keep the command off the network except for a proxy on the host that
checks each request's host (see agent/proxy.py), as sandbox-runtime does.
"""

import math
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from agent import seccomp
from agent.proxy import DomainProxy, normalize_domain, proxy_env
from agent.web import _allow_private


@dataclass(frozen=True)
class Policy:
    workspace: Path         # where commands start; the only place they may write
    writable: bool = False  # False is Codex's read-only mode; True its workspace-write
    network: bool = False   # True reaches every host
    domains: tuple[str, ...] = ()  # without network, reach only these, such as "pypi.org" or "*.github.com"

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


class Sandbox:
    """No sandbox: commands run as they are, so each one needs approval."""

    name = "none"
    isolated = False         # True when the backend confines writes and network access
    filters_domains = False  # True when it can limit the network to Policy.domains
    _proxy = None

    def available(self) -> bool:
        return True

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        """The argv that runs `argv` here; `timeout` is for backends that enforce it themselves."""
        return list(argv)

    def close(self) -> None:
        """Release what the backend holds, such as a container or a domain proxy."""
        if self._proxy is not None:
            self._proxy.close()
            self._proxy = None

    def _proxy_for(self, policy: Policy) -> DomainProxy:
        """The proxy for the policy's domains: started on first use, replaced when they change."""
        wanted = (policy.domains, _allow_private.get())
        if self._proxy is None or (self._proxy.domains, self._proxy.allow_private) != wanted:
            Sandbox.close(self)
            self._proxy = DomainProxy(policy.domains)
        return self._proxy


# Unix sockets live here: session buses, docker.sock, and on WSL the interop that starts
# Windows programs outside any Linux sandbox. A read-only mount does not stop connect() on
# a socket; the seccomp filter does, and hiding these directories is a second layer.
HIDDEN_DIRS = (Path("/run"), Path("/var/run"), Path("/mnt/wslg"))
SANDBOX_EXEC = "/usr/bin/sandbox-exec"  # never one found on PATH, where another program could stand in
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
    after it: read-only, or writable with .git read-only so that a command cannot
    plant git hooks. New user, PID and IPC namespaces; a network namespace with
    only a loopback interface unless the policy allows the network.

    Unix sockets lead out of any sandbox, so seccomp.py starts the command
    under a filter that refuses them, and /run, /var/run and /mnt/wslg are
    hidden as well. The first process runs as PID 1 (--as-pid-1), so that no
    process without the filter, such as bubblewrap's own init, shares the
    namespace with the command.

    With domains, the proxy's Unix socket is mounted in and bridge.py, started
    before the filter and unreadable to the command, serves it on
    127.0.0.1:3128 inside the namespace. This package and the Python that runs
    these helpers are mounted read-only after everything else.
    """

    name = "bwrap"
    isolated = True
    filters_domains = True

    def __init__(self, binary: str = "bwrap"):
        self.binary = binary

    def available(self) -> bool:
        path = shutil.which(self.binary)  # user namespaces can be disabled even where bwrap is installed
        return (sys.platform.startswith("linux") and path is not None and seccomp.supported()
                and _succeeds([path, "--ro-bind", "/", "/", "--unshare-user", "--",
                               sys.executable, "-I", str(SECCOMP), "--", "true"]))

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        workspace = str(policy.workspace)
        args = [self.binary, "--new-session", "--die-with-parent",
                "--ro-bind", "/", "/", "--dev", "/dev", "--tmpfs", "/tmp"]
        # Later mounts cover earlier ones: the workspace comes after the /tmp that may hold it,
        # and the hidden directories after a workspace that may hold them.
        args += ["--bind" if policy.writable else "--ro-bind", workspace, workspace]
        git = policy.workspace / ".git"
        if policy.writable and git.exists():
            args += ["--ro-bind", str(git), str(git)]
        for path in _hidden_dirs():
            args += ["--tmpfs", path]
        args += _resolv_conf()
        argv = [sys.executable, "-I", str(HELPERS / "seccomp.py"), "--", *argv]
        mounted = [policy.workspace]
        if policy.domains:
            # After the hidden directories and /tmp, either of which may hold it.
            socket_path = self._proxy_for(policy).unix_path()
            mounted.append(socket_path.parent)
            args += ["--ro-bind", str(socket_path.parent), str(socket_path.parent)]
            for name, value in proxy_env(f"http://127.0.0.1:{BRIDGE_PORT}").items():
                args += ["--setenv", name, value]
            argv = [sys.executable, "-I", str(HELPERS / "bridge.py"), str(socket_path), str(BRIDGE_PORT), "--", *argv]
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
(allow file-read*)
"""
# The temporary directories are writable, except a .git or read-only workspace inside them:
# on macOS, mktemp -d and pytest put directories under TMP.
_SEATBELT_TMP = """(allow file-write*
  (require-all (subpath (param "{tmp}")) (require-not (subpath (param "GIT"))){read_only}))
"""
_SEATBELT_READ_ONLY = ' (require-not (subpath (param "WORKSPACE")))'
_SEATBELT_WORKSPACE = """(allow file-write*
  (require-all (subpath (param "WORKSPACE")) (require-not (subpath (param "GIT")))))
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


def seatbelt_profile(policy: Policy, proxy_port: int | None = None) -> str:
    """A deny-by-default profile; paths arrive as -D parameters, never as profile text.

    With `proxy_port`, the only connections allowed go to that port on localhost.
    """
    read_only = "" if policy.writable else _SEATBELT_READ_ONLY
    profile = _SEATBELT_BASE + "".join(_SEATBELT_TMP.format(tmp=tmp, read_only=read_only)
                                       for tmp in ("TMP", "SYSTEM_TMP"))
    if policy.writable:
        profile += _SEATBELT_WORKSPACE
    if policy.network:
        profile += _SEATBELT_NETWORK
    elif proxy_port is not None:
        profile += f'(allow network-outbound (remote ip "localhost:{int(proxy_port)}"))\n'
    return profile


class Seatbelt(Sandbox):
    """sandbox-exec with a profile adapted from Codex.

    Reads are allowed; writes only to the temporary directories and, when
    writable, the workspace, never .git; the network only when allowed, or only
    the domain proxy's port when the policy has domains.
    """

    name = "seatbelt"
    isolated = True
    filters_domains = True

    def available(self) -> bool:
        return sys.platform == "darwin" and os.access(SANDBOX_EXEC, os.X_OK)

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        workspace = os.path.realpath(policy.workspace)  # Seatbelt matches resolved paths: /tmp is /private/tmp
        params = {"WORKSPACE": workspace, "GIT": os.path.join(workspace, ".git"),
                  "TMP": os.path.realpath(tempfile.gettempdir()), "SYSTEM_TMP": "/private/tmp"}
        port = self._proxy_for(policy).tcp_port() if policy.domains else None
        if port is not None:  # sandbox-exec cannot set variables, so env does
            argv = ["/usr/bin/env", *(f"{name}={value}" for name, value
                                      in proxy_env(f"http://127.0.0.1:{port}").items()), *argv]
        return [SANDBOX_EXEC, "-p", seatbelt_profile(policy, port),
                *(f"-D{key}={value}" for key, value in params.items()), "--", *argv]


DEFAULT_DOCKER_IMAGE = "python:3.12-slim"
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

    def available(self) -> bool:
        return shutil.which(self.binary) is not None and _succeeds([self.binary, "version"])

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        if self._container is None or policy != self._policy or not self._running():
            self.close()
            self._container = self._start(policy)
            self._policy = policy
        # A second after the host gives up, so the host always reports the timeout;
        # whole seconds, since busybox timeout takes no fractions.
        return [self.binary, "exec", "-w", str(policy.workspace), self._container,
                "timeout", "-s", "KILL", str(math.ceil(timeout) + 1), *argv]

    def close(self) -> None:
        super().close()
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
        git = policy.workspace / ".git"
        if policy.writable and git.exists():
            args += ["-v", f"{git}:{git}:ro"]
        if not policy.network:
            args += ["--network", "none"]
        result = subprocess.run([*args, self.image, "sleep", "infinity"], capture_output=True, text=True,
                                timeout=600)  # may pull the image first
        if result.returncode != 0:
            raise OSError(f"cannot start a {self.image} container: {result.stderr.strip()}")
        return result.stdout.strip()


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
