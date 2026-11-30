"""The run_command tool: one shell command in a sandbox, with a timeout and bounded output.

Defaults follow Codex: a 10 second timeout, and no environment variable whose
name contains KEY, SECRET or TOKEN; the rule reads names, not values. Each
command is a new /bin/sh process with empty standard input; when it exits or
times out, its whole process group is killed, so what it started in the
background stops with it. A process that leaves the group with setsid survives
that, unless the sandbox stops it: bubblewrap's PID namespace ends with the
command, and Docker kills what carries the command's marker. Each output stream
keeps its first and last 8,000 bytes, read as the command runs so memory stays
bounded.
"""

import math
import os
import signal
import subprocess
import threading
import time

from agent.errors import Cancelled
from agent.tools.shell.sandbox import Policy, Sandbox
from agent.tools.registry import Tool, cancel_requested

AVAILABLE = os.name == "posix"  # commands need /bin/sh
DEFAULT_TIMEOUT = 10
MAX_TIMEOUT = 120
OUTPUT_LIMIT = 16_000  # bytes kept per stream
CANCEL_POLL = 0.1  # seconds between checks of the run's cancel event
SECRET_WORDS = ("KEY", "SECRET", "TOKEN")


def command_env(environ=None) -> dict[str, str]:
    """The environment for commands: everything except names that look like credentials."""
    environ = os.environ if environ is None else environ
    return {name: value for name, value in environ.items()
            if not any(word in name.upper() for word in SECRET_WORDS)}


def run(command: str, sandbox: Sandbox, policy: Policy, *, timeout: float = DEFAULT_TIMEOUT) -> dict:
    """Run `command` with /bin/sh in `policy.workspace` under `sandbox`.

    Returns exit_code (None after a timeout, negative when a signal ended it),
    stdout, stderr and timed_out. An interrupt kills the command and propagates;
    cancelling the run kills it and raises Cancelled. However it ends, the sandbox
    then stops what the command started inside it, as Docker does in its
    container, and stays open for other agents' commands until its owner closes it.
    """
    if not AVAILABLE:
        raise OSError("run_command needs a POSIX system with /bin/sh")
    if not isinstance(command, str) or not command.strip() or "\0" in command:
        raise ValueError("command must be a nonempty string")
    if type(timeout) not in (int, float) or not math.isfinite(timeout) or not 0 < timeout <= MAX_TIMEOUT:
        raise ValueError(f"timeout must be a number of seconds in (0, {MAX_TIMEOUT}]")
    _check_policy(sandbox, policy)
    argv = sandbox.wrap(["/bin/sh", "-c", command], policy, timeout=timeout)
    process = subprocess.Popen(argv, cwd=policy.workspace, env=command_env(), stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    stdout, stderr = _Capture(process.stdout), _Capture(process.stderr)
    expired = True  # until the wait returns: an interrupt or a cancel stops the command too
    try:
        expired = _wait(process, timeout)
    finally:
        _kill_group(process)
        process.wait()
        try:
            sandbox.stop_command(argv)  # what the command left running in a container, after any ending
        except Exception:
            pass  # best effort, as the timeout inside a container still bounds the command:
                  # a hung docker must not hide the interrupt, cancel or timeout that got here
    return {"exit_code": None if expired else process.returncode,
            "stdout": stdout.text(), "stderr": stderr.text(), "timed_out": expired}


def command_tool(sandbox: Sandbox, policy: Policy) -> Tool:
    """The run_command tool. It needs approval unless the sandbox isolates commands from the open network.

    A domain allowlist counts as isolation: commands reach only those domains, through a proxy.
    """
    if not AVAILABLE:
        raise OSError("run_command needs a POSIX system with /bin/sh")
    _check_policy(sandbox, policy)
    needs_approval = not sandbox.isolated or policy.network
    if sandbox.isolated:
        access = "writable except .git and editor, agent and shell configuration" if policy.writable else "read-only"
        if policy.network:
            network = "the network is reachable"
        elif policy.domains:
            network = (f"only these domains are reachable, over HTTP and HTTPS through a proxy: "
                       f"{', '.join(policy.domains)}")
        else:
            network = "the network is unreachable"
        where = (f"in a {sandbox.name} sandbox: the workspace {policy.workspace} is {access}, "
                 f"other files are read-only and {network}")
        if policy.deny_read:
            where += f"; these paths are hidden: {', '.join(map(str, policy.deny_read))}"
    else:
        where = f"in {policy.workspace} without a sandbox"
    if needs_approval:
        where += "; the user approves each command"
    description = (f"Run a shell command with /bin/sh {where}. It times out after {DEFAULT_TIMEOUT} "
                   f"seconds unless you pass timeout (at most {MAX_TIMEOUT}). "
                   "Returns exit_code, stdout, stderr and timed_out.")
    parameters = {"type": "object", "properties": {
        "command": {"type": "string", "description": "The command line, run as /bin/sh -c COMMAND"},
        "timeout": {"type": "number", "description": f"Seconds before it is killed (default {DEFAULT_TIMEOUT})"},
    }, "required": ["command"], "additionalProperties": False}

    def run_command(command: str, timeout: float = DEFAULT_TIMEOUT) -> dict:
        return run(command, sandbox, policy, timeout=timeout)

    return Tool("run_command", description, parameters, run_command, needs_approval)


def _check_policy(sandbox: Sandbox, policy: Policy) -> None:
    """Refuse a policy the sandbox cannot enforce, rather than run commands without it."""
    if policy.domains and not sandbox.filters_domains:
        raise ValueError(f"the {sandbox.name} sandbox cannot limit the network to domains; use bwrap or seatbelt")
    if policy.deny_read and not sandbox.isolated:
        raise ValueError(f"the {sandbox.name} sandbox cannot hide paths; use bwrap, seatbelt or docker")


class _Capture:
    """Read a stream in a thread, keeping its first and last OUTPUT_LIMIT // 2 bytes."""

    def __init__(self, stream):
        self.head = self.tail = b""
        self.total = 0
        self._thread = threading.Thread(target=self._read, args=(stream,), daemon=True)
        self._thread.start()

    def _read(self, stream):
        half = OUTPUT_LIMIT // 2
        with stream:
            for chunk in iter(lambda: stream.read1(65536), b""):
                self.total += len(chunk)
                if len(self.head) < half:
                    taken = half - len(self.head)
                    self.head, chunk = self.head + chunk[:taken], chunk[taken:]
                self.tail = (self.tail + chunk)[-half:]

    def text(self) -> str:
        # A process that left the group (setsid) can hold the pipe open; do not wait for it.
        self._thread.join(timeout=5)
        omitted = self.total - len(self.head) - len(self.tail)
        marker = f"\n[... {omitted} bytes omitted ...]\n".encode() if omitted else b""
        return (self.head + marker + self.tail).decode("utf-8", errors="replace")


def _wait(process: subprocess.Popen, timeout: float) -> bool:
    """Wait for the command; True if it timed out. Raise Cancelled once its run is cancelled."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            process.wait(timeout=max(0, min(CANCEL_POLL, deadline - time.monotonic())))
            return False
        except subprocess.TimeoutExpired:
            if time.monotonic() >= deadline:
                return True
            if cancel_requested():
                raise Cancelled("the run was cancelled while this command ran; it was killed") from None


def _kill_group(process: subprocess.Popen) -> None:
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass  # the group is already gone
