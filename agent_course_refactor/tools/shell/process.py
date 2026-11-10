"""Provided: a command's process: its environment, bounded output, waiting and killing its group.

Lesson 19 · safety writes command.py, which runs a command through these.
"""

import os
import signal
import subprocess
import threading
import time

from agent.errors import Cancelled
from agent.tools.tool import cancel_requested


OUTPUT_LIMIT = 16_000  # bytes kept per stream
CANCEL_POLL = 0.1  # seconds between checks of the run's cancel event
SECRET_WORDS = ("KEY", "SECRET", "TOKEN")


def command_env(environ=None) -> dict[str, str]:
    """The environment for commands: everything except names that look like credentials."""
    environ = os.environ if environ is None else environ
    return {name: value for name, value in environ.items()
            if not any(word in name.upper() for word in SECRET_WORDS)}


class OutputCapture:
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


def wait_for(process: subprocess.Popen, timeout: float) -> bool:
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


def kill_group(process: subprocess.Popen) -> None:
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass  # the group is already gone
