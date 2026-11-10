"""Lesson 19 · safety: you write run, command_tool and _check_policy: approval decides whether a command
starts, and the sandbox decides what it can reach once it runs.

The run_command tool: one shell command in a sandbox, with a timeout and bounded output.

Defaults follow Codex: a 10 second timeout, and no environment variable whose
name contains KEY, SECRET or TOKEN. Each command is a new /bin/sh process with
empty standard input; when it exits or times out, its whole process group is
killed, so nothing it started outlives it. Each output stream keeps its first
and last 8,000 bytes, read as the command runs so memory stays bounded.
"""

import math
import os
import subprocess

from agent.tools.shell.sandbox import Policy, Sandbox
from agent.tools.tool import Tool
from agent.tools.shell.process import OutputCapture, command_env, kill_group, wait_for


AVAILABLE = os.name == "posix"  # commands need /bin/sh
DEFAULT_TIMEOUT = 10
MAX_TIMEOUT = 120


def run(command: str, sandbox: Sandbox, policy: Policy, *, timeout: float = DEFAULT_TIMEOUT) -> dict:
    """Run `command` with /bin/sh in `policy.workspace` under `sandbox`.

    Returns exit_code (None after a timeout, negative when a signal ended it),
    stdout, stderr and timed_out. An interrupt kills the command and propagates;
    cancelling the run kills it and raises Cancelled. Either way, and after a
    timeout, the sandbox stops what the command started inside it, as Docker does
    in its container, and stays open for other agents' commands until its owner
    closes it.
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
    stdout, stderr = OutputCapture(process.stdout), OutputCapture(process.stderr)
    expired = True  # until the wait returns: an interrupt or a cancel stops the command too
    try:
        expired = wait_for(process, timeout)
    finally:
        kill_group(process)
        process.wait()
        if expired:
            try:
                sandbox.stop_command(argv)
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
