"""An MCP server this process starts, talking one JSON-RPC message per line over its stdin and stdout."""

import json
import os
import queue
import signal
import subprocess
import threading
import time

from agent.mcp.cache import fingerprint
from agent.mcp.server import CLOSE_WAIT, McpError, McpServer, Pending

STDERR_KEPT = 4000  # bytes of the server's stderr kept for error messages
MAX_RESTARTS = 3  # times a server that exited is started again, before it counts as gone
# the variables a server inherits, besides those its env_vars names
INHERITED_ENV_VARS = (("APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PATHEXT",
                       "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE")
                      if os.name == "nt" else
                      ("HOME", "LOGNAME", "PATH", "SHELL", "USER", "__CF_USER_TEXT_ENCODING", "LANG", "LC_ALL",
                       "TERM", "TMPDIR", "TZ"))


class StdioServer(McpServer):
    """A server started from `command` and `args`, in a process group of its own.

    It inherits only a few variables of this process's environment, such as PATH
    and HOME, and those named in `env_vars`; `env` adds more. So API keys reach a
    server only when the configuration says so. A server that exits on its own is
    started again by the next request, at most `max_restarts` times; the request it
    was answering fails. See `McpServer` for the other options.
    """

    def __init__(self, name: str, command: str, args: list[str] = (), *, env: dict | None = None,
                 env_vars: list[str] = (), cwd: str | None = None, max_restarts: int = MAX_RESTARTS, **options):
        super().__init__(name, **options)
        if type(max_restarts) is not int or max_restarts < 0:
            raise ValueError(f"MCP server {name} max_restarts must be a whole number, 0 or more")
        if not isinstance(command, str) or not command:
            raise ValueError(f"MCP server {name} needs a command")
        if not all(isinstance(arg, str) for arg in args):
            raise ValueError(f"MCP server {name} args must be strings")
        if env is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
            raise ValueError(f"MCP server {name} env must map strings to strings")
        if not isinstance(env_vars, (list, tuple)) or not all(isinstance(var, str) and var for var in env_vars):
            raise ValueError(f"MCP server {name} env_vars must list variable names")
        self.command, self.args, self.env, self.env_vars, self.cwd = command, list(args), env, list(env_vars), cwd
        self.max_restarts, self.restarts = max_restarts, 0
        self._closed = False  # by close(), after which a request does not start it again
        self._restarting = threading.Lock()  # held during a restart, which other requests wait for
        self._restarter: int | None = None  # the thread restarting it, whose own requests go straight through
        self._process: subprocess.Popen | None = None
        self._outgoing = queue.SimpleQueue()  # (line, the request it carries or None) for _write; None ends it
        self._ended = False  # its stdout closed: it exited, or is about to
        self._stderr = b""
        self._threads: list[threading.Thread] = []

    def start(self) -> None:
        self._closed = False
        super().start()

    def fingerprint(self) -> str:
        """The command, arguments, directory and environment this server starts with, hashed."""
        return fingerprint({"type": "stdio", "command": self.command, "args": self.args,
                            "cwd": os.path.abspath(self.cwd or os.getcwd()), "env": self.env or {},
                            "inherited": {var: os.environ.get(var) for var in self.env_vars}})

    def close(self) -> None:
        """Close stdin, wait, then end the server's process group with SIGTERM and SIGKILL; on Windows, the server."""
        self._closed = True
        self._stop()

    def _request(self, method: str, params: dict, *, timeout: float) -> dict:
        if self._restarter != threading.get_ident():
            with self._restarting:  # a restart in progress finishes its handshake before this is sent
                if self._process is not None and not self._closed and not self._running():
                    self._restart()
        return super()._request(method, params, timeout=timeout)

    def _restart(self) -> None:
        """Start a server that exited again, with its handshake, and list its tools on the next refresh().

        Called with `_restarting` held. A restart that fails stops the new process but does not close
        the server, so a later request may try again, up to `max_restarts`.
        """
        if self.restarts >= self.max_restarts:
            return  # it is gone: the request reports that it is not running
        self.restarts += 1
        self._restarter = threading.get_ident()
        try:
            self._stop()
            self._open()
            try:
                self._connect(time.monotonic() + self.startup_timeout)
            except BaseException:
                self._stop()
                raise
            if self._closed:  # close() came while it restarted: it stays closed
                self._stop()
                raise McpError(f"MCP server {self.name} was closed")
            self.changed = True  # the new process may offer other tools
        finally:
            self._restarter = None

    def _stop(self) -> None:
        process = self._process
        if process is None:
            return
        self._outgoing.put(None)  # _write closes stdin, once it has written what came before
        for name in (None, "SIGTERM", "SIGKILL"):
            if name is not None:
                _signal_group(process, name)
            try:
                process.wait(CLOSE_WAIT)
                break
            except subprocess.TimeoutExpired:
                continue
        _signal_group(process, "SIGKILL")  # anything the server started in its group
        for thread in self._threads:
            thread.join(CLOSE_WAIT)  # each closes its pipe at end of file
        self._fail_pending(f"MCP server {self.name} was closed")

    def _open(self) -> None:
        self._stderr, self._ended = b"", False
        inherited = {var: os.environ[var] for var in (*INHERITED_ENV_VARS, *self.env_vars) if var in os.environ}
        try:
            self._process = subprocess.Popen([self.command, *self.args], cwd=self.cwd,
                                             env={**inherited, **(self.env or {})},
                                             stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                             stderr=subprocess.PIPE, start_new_session=True)
        except OSError as error:
            raise McpError(f"cannot start MCP server {self.name}: {error}") from error
        self._outgoing = queue.SimpleQueue()
        self._threads = [threading.Thread(target=self._read, name=f"mcp-{self.name}", daemon=True),
                         threading.Thread(target=self._drain_stderr, name=f"mcp-{self.name}-stderr", daemon=True),
                         threading.Thread(target=self._write, name=f"mcp-{self.name}-stdin", daemon=True)]
        for thread in self._threads:
            thread.start()

    def _running(self) -> bool:
        return self._process is not None and not self._ended and self._process.poll() is None

    def _reopen(self) -> None:
        self._stop()
        self._open()

    def _send(self, message: dict, timeout: float | None = None) -> None:
        self._post(message, None, timeout)

    def _post(self, message: dict, pending: Pending | None, timeout: float | None) -> None:
        line = json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n"
        self._outgoing.put((line.encode("utf-8", errors="replace"), pending))

    def _write(self) -> None:
        """Write the queued lines one after the other, then close stdin; a request that cannot be written fails.

        A write waits while the server does not read. Waiting here, in a thread of its own, it holds up neither
        the reader, which the server may be waiting for, nor a timeout, a cancel or close().
        """
        stdin = self._process.stdin
        for line, pending in iter(self._outgoing.get, None):
            try:
                stdin.write(line)
                stdin.flush()
            except OSError as error:
                if pending is not None:
                    pending.fail(McpError(f"cannot write to MCP server {self.name}: {error}{self._log_tail()}"))
        try:
            stdin.close()
        except OSError:
            pass  # the server is gone, and what it did not read with it

    def _log_tail(self) -> str:
        tail = self._stderr.decode("utf-8", errors="replace").strip()
        return f"; its stderr ends: {tail[-500:]}" if tail else ""

    def _read(self) -> None:
        """Hand what each line on stdout holds to `_dispatch_all`; when it closes, fail what still waits."""
        with self._process.stdout as stdout:
            for line in stdout:
                try:
                    message = json.loads(line)
                except (ValueError, RecursionError):  # RecursionError: nested too deep to decode
                    continue  # the spec forbids anything but MCP messages on stdout; skip it
                self._dispatch_all(message)
        self._ended = True
        self._threads[1].join(CLOSE_WAIT)  # read the end of its log before reporting the exit
        self._fail_pending(f"MCP server {self.name} exited{self._log_tail()}")

    def _drain_stderr(self) -> None:
        """Keep the end of the server's log; a full pipe would block the server."""
        with self._process.stderr as stderr:
            for chunk in iter(lambda: stderr.read1(4096), b""):
                self._stderr = (self._stderr + chunk)[-STDERR_KEPT:]


def _signal_group(process: subprocess.Popen, name: str) -> None:
    """Send the signal of that name to the server's process group; on Windows, which has no such groups and no
    SIGKILL, end the server itself."""
    try:
        if hasattr(os, "killpg"):
            os.killpg(process.pid, getattr(signal, name))
        else:
            process.kill()
    except (ProcessLookupError, PermissionError):
        pass  # it is gone
