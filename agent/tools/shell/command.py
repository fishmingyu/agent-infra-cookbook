"""The run_command tool: one shell command in a sandbox, with a timeout and bounded output.

Defaults follow Codex: a 10 second timeout, and no environment variable whose
name contains KEY, SECRET or TOKEN; the rule reads names, not values. Each
command is a new /bin/sh process with empty standard input; when it exits or
times out, its whole process group is killed, so what it started in the
background stops with it. A process that leaves the group with setsid survives
that, unless the sandbox stops it: bubblewrap's PID namespace ends with the
command, before run() returns, and Docker kills what carries the command's
marker. Each output stream
keeps its first and last 8,000 bytes, read as the command runs so memory stays
bounded. With `save_output`, a stream that is cut is also written whole, up to
MAX_SAVED bytes, to a file in the workspace's OUTPUT_DIR, and the cut names it,
so the model can read or search what the middle held. OUTPUT_DIR is a PROTECTED
path at the workspace's top: bubblewrap and Docker mount it read-only over a
writable workspace, so a command can read it but neither change, remove nor
rename it, and Seatbelt refuses every write at or under its path. The file tools
refuse to write it too. Without a sandbox nothing keeps a command from changing it.
"""

import math
import os
import re
import subprocess
import threading
import time
import uuid
from pathlib import Path

from agent.errors import Cancelled
from agent.tools.shell.sandbox import OUTPUT_DIR, GitGuard, Policy, Sandbox
from agent.tools.registry import Tool, cancel_requested

AVAILABLE = os.name == "posix"  # commands need /bin/sh
DEFAULT_TIMEOUT = 10
MAX_TIMEOUT = 120
OUTPUT_LIMIT = 16_000  # bytes kept per stream
MAX_SAVED = 10_000_000  # bytes of a cut stream written to its file; the rest is not saved
MAX_SAVED_FILES = 20  # saved streams kept in OUTPUT_DIR; older ones are deleted
SAVED = re.compile(r"[0-9a-f]{32}\.std(?:out|err)")  # the name a saved stream gets
CANCEL_POLL = 0.1  # seconds between checks of the run's cancel event
READ_WAIT = 5  # seconds to wait for a stream to close once the command has ended
SECRET_WORDS = ("KEY", "SECRET", "TOKEN")


def command_env(environ=None) -> dict[str, str]:
    """The environment for commands: everything except names that look like credentials."""
    environ = os.environ if environ is None else environ
    return {name: value for name, value in environ.items()
            if not any(word in name.upper() for word in SECRET_WORDS)}


def run(command: str, sandbox: Sandbox, policy: Policy, *, timeout: float = DEFAULT_TIMEOUT,
        save_output: bool = False) -> dict:
    """Run `command` with /bin/sh in `policy.workspace` under `sandbox`.

    Returns exit_code (None after a timeout, negative when a signal ended it),
    stdout, stderr and timed_out. An interrupt kills the command and propagates;
    cancelling the run kills it and raises Cancelled. However it ends, the sandbox
    then stops what the command started inside it, as Docker does in its
    container, and stays open for other agents' commands until its owner closes it.
    Under Policy.git a GitGuard then removes what the command made that git run
    outside the sandbox would follow, and the result's "git" says what it removed,
    or why .git was read-only.
    With `save_output`, a stream longer than OUTPUT_LIMIT is also saved whole in
    OUTPUT_DIR, whose path from the workspace its cut names; raises ValueError when
    `policy.deny_read` hides that directory. Saving is best effort: a stream that
    cannot be saved is cut as without it.
    """
    if not AVAILABLE:
        raise OSError("run_command needs a POSIX system with /bin/sh")
    if not isinstance(command, str) or not command.strip() or "\0" in command:
        raise ValueError("command must be a nonempty string")
    if type(timeout) not in (int, float) or not math.isfinite(timeout) or not 0 < timeout <= MAX_TIMEOUT:
        raise ValueError(f"timeout must be a number of seconds in (0, {MAX_TIMEOUT}]")
    _check_policy(sandbox, policy)
    # Made before the sandbox wraps the command: only a directory that exists is mounted read-only over.
    saved = policy.workspace if save_output and _output_dir_ready(policy) else None
    guard = GitGuard(policy, sandbox)  # its policy keeps .git read-only where a link stands in it
    argv = sandbox.wrap(["/bin/sh", "-c", command], guard.policy, timeout=timeout)
    process = subprocess.Popen(argv, cwd=policy.workspace, env=command_env(), stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    stdout, stderr = _Capture(process.stdout, saved, "stdout"), _Capture(process.stderr, saved, "stderr")
    expired = True  # until the wait returns: an interrupt or a cancel stops the command too
    try:
        expired = _wait(process, timeout)
    finally:
        try:
            sandbox.kill(process)  # the whole process group; under bubblewrap, its PID namespace first
            try:
                sandbox.stop_command(argv)  # what the command left running in a container, after any ending
            except Exception:
                pass  # best effort, as the timeout inside a container still bounds the command:
                      # a hung docker must not hide the interrupt, cancel or timeout that got here
        finally:
            checked = guard.check()  # after an interrupt or a cancel too, even one that cut the kill short
    return {"exit_code": None if expired else process.returncode,
            "stdout": stdout.text(), "stderr": stderr.text(), "timed_out": expired, **checked}


def command_tool(sandbox: Sandbox, policy: Policy, *, save_output: bool = False) -> Tool:
    """The run_command tool. It needs approval unless the sandbox isolates commands from the open network.

    A domain allowlist counts as isolation: commands reach only those domains, through a proxy. With
    `save_output`, a stream that is cut is saved whole in the workspace's OUTPUT_DIR, created here, and its cut
    names the file. Raises ValueError when `policy.deny_read` hides that directory, and OSError when it cannot
    be created, such as when a file stands where it would go.
    """
    if not AVAILABLE:
        raise OSError("run_command needs a POSIX system with /bin/sh")
    _check_policy(sandbox, policy)
    if save_output:
        _check_output_dir(policy)
        os.close(_open_output_dir(policy.workspace))
    needs_approval = not sandbox.isolated or policy.network
    if sandbox.isolated:
        access = ("writable except .git, saved output and editor, agent and shell configuration" if policy.writable
                  else "read-only")
        if policy.git:
            access = access.replace(".git", "git hooks and git config")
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
                   "Returns exit_code, stdout, stderr and timed_out. A stream over "
                   f"{OUTPUT_LIMIT:,} bytes keeps its start and end")
    if save_output:
        description += (f"; the whole stream is saved in {OUTPUT_DIR} in the workspace and the cut names the file, "
                        "so a command such as grep, sed -n or tail can read the part you need")
    description += "."
    if policy.git:
        description += (" git can commit, merge and switch branches here. The workspace may hold changes the user has "
                        "not committed: stage and commit only files you changed, by name, and do not discard or stash "
                        "the others. A result's git, when it has one, says what the sandbox removed from .git after "
                        "the command or why .git was read-only for it.")
    parameters = {"type": "object", "properties": {
        "command": {"type": "string", "description": "The command line, run as /bin/sh -c COMMAND"},
        "timeout": {"type": "number", "description": f"Seconds before it is killed (default {DEFAULT_TIMEOUT})"},
    }, "required": ["command"], "additionalProperties": False}

    def run_command(command: str, timeout: float = DEFAULT_TIMEOUT) -> dict:
        return run(command, sandbox, policy, timeout=timeout, save_output=save_output)

    return Tool("run_command", description, parameters, run_command, needs_approval)


def _check_policy(sandbox: Sandbox, policy: Policy) -> None:
    """Refuse a policy the sandbox cannot enforce, rather than run commands without it."""
    if policy.domains and not sandbox.filters_domains:
        raise ValueError(f"the {sandbox.name} sandbox cannot limit the network to domains; use bwrap or seatbelt")
    if policy.deny_read and not sandbox.isolated:
        raise ValueError(f"the {sandbox.name} sandbox cannot hide paths; use bwrap, seatbelt or docker")
    if policy.git and not sandbox.opens_git:
        raise ValueError(f"the {sandbox.name} sandbox cannot let commands commit: it locks only the paths in .git that "
                         "exist, and a process a command leaves running could make .git/commondir later, which git "
                         "outside the sandbox would follow to other hooks; use bwrap or seatbelt")


def _check_output_dir(policy: Policy) -> None:
    """Refuse to save output where commands and the file tools could not read it back."""
    directory = Path(os.path.realpath(policy.workspace)) / OUTPUT_DIR
    if any(directory.is_relative_to(path) for path in policy.deny_read):
        raise ValueError(f"deny_read hides {OUTPUT_DIR}, where run_command saves output")


def _output_dir_ready(policy: Policy) -> bool:
    """Whether OUTPUT_DIR is there to save into, made if need be; ValueError when deny_read hides it."""
    _check_output_dir(policy)
    try:
        os.close(_open_output_dir(policy.workspace))
        return True
    except OSError:
        return False  # the streams are cut as without saving


def _open_output_dir(workspace: Path) -> int:
    """A descriptor of the workspace's OUTPUT_DIR, created as needed and opened without following a link: a command
    that could plant one there, as without a sandbox, cannot send a saved stream out of the workspace."""
    fd = os.open(workspace, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            os.mkdir(OUTPUT_DIR, 0o700, dir_fd=fd)
        except FileExistsError:
            pass
        return os.open(OUTPUT_DIR, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
    finally:
        os.close(fd)


def _new_file(workspace: Path, stream: str):
    """A new file for `stream` in the workspace's OUTPUT_DIR, opened to write, and its path from the workspace."""
    directory = _open_output_dir(workspace)
    try:
        name = f"{uuid.uuid4().hex}.{stream}"
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    finally:
        os.close(directory)
    return os.fdopen(fd, "wb"), f"{OUTPUT_DIR}/{name}"


def _prune(workspace: Path) -> None:
    """Delete the oldest saved streams past MAX_SAVED_FILES; another command pruning at once is no error."""
    try:
        directory = _open_output_dir(workspace)
    except OSError:
        return
    try:
        saved = []
        for name in os.listdir(directory):
            if SAVED.fullmatch(name):
                try:
                    saved.append((os.stat(name, dir_fd=directory, follow_symlinks=False).st_mtime_ns, name))
                except OSError:
                    pass
        for _, name in sorted(saved)[:-MAX_SAVED_FILES]:
            try:
                os.unlink(name, dir_fd=directory)
            except OSError:
                pass
    except OSError:
        pass
    finally:
        os.close(directory)


class _Capture:
    """Read a stream in a thread, keeping its first and last OUTPUT_LIMIT // 2 bytes.

    With `workspace`, a stream that goes past OUTPUT_LIMIT is written from its first byte, up to MAX_SAVED bytes,
    to a new file in its OUTPUT_DIR named for `name`: until then the start and end kept are all of it.
    """

    def __init__(self, stream, workspace: Path | None = None, name: str = "stdout"):
        self.head = self.tail = b""
        self.total = 0
        self.workspace, self.name, self.file, self.path, self.saved = workspace, name, None, None, 0
        self._thread = threading.Thread(target=self._read, args=(stream,), daemon=True)
        self._thread.start()

    def _read(self, stream):
        half = OUTPUT_LIMIT // 2
        try:
            with stream:
                for chunk in iter(lambda: stream.read1(65536), b""):
                    if self.workspace is not None and self.total + len(chunk) > OUTPUT_LIMIT:
                        self._save(chunk)
                    self.total += len(chunk)
                    if len(self.head) < half:
                        taken = half - len(self.head)
                        self.head, chunk = self.head + chunk[:taken], chunk[taken:]
                    self.tail = (self.tail + chunk)[-half:]
        finally:
            if self.file is not None:
                self._close()

    def _save(self, chunk: bytes):
        """Write `chunk` to the file, opening it first with what was read before; stop saving on an error."""
        try:
            if self.file is None:
                self.file, self.path = _new_file(self.workspace, self.name)
                chunk = self.head + self.tail + chunk
            data = chunk[:MAX_SAVED - self.saved]
            self.file.write(data)
            self.saved += len(data)
        except OSError:
            self.path = None  # the cut then names no file
            if self.file is not None:
                self._close()
            self.workspace = None

    def _close(self):
        try:
            self.file.close()
        except OSError:
            self.path = None  # the file may lack its end
        self.file = None
        _prune(self.workspace)

    def text(self) -> str:
        # A process that left the group (setsid) can hold the pipe open; do not wait for it.
        self._thread.join(timeout=READ_WAIT)
        omitted = self.total - len(self.head) - len(self.tail)
        where = ""
        if omitted and self.path is not None:
            if self._thread.is_alive():  # a process that left the group still writes: the file is still growing
                where = f"; the {self.saved} bytes read so far are in {self.path}"
            elif self.saved >= self.total:
                where = f"; all of it is in {self.path}"
            else:
                where = f"; its first {self.saved} bytes are in {self.path}"
        marker = f"\n[... {omitted} bytes omitted{where} ...]\n".encode() if omitted else b""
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
