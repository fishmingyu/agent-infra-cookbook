"""Where a shell command runs: a sandbox wraps the command's argv before it starts.

A backend turns ["/bin/sh", "-c", command] into the argv that runs it under its
restrictions, as Codex and Anthropic's sandbox-runtime do. The base class is the
"none" backend: the argv runs as it is. A Policy says where commands start,
whether that workspace is writable and whether the network is reachable.
"""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Policy:
    workspace: Path         # where commands start; the only place they may write
    writable: bool = False  # False is Codex's read-only mode; True its workspace-write
    network: bool = False

    def __post_init__(self):
        if not isinstance(self.workspace, Path) or not self.workspace.is_absolute():
            raise ValueError("workspace must be an absolute Path")
        if not self.workspace.is_dir():
            raise ValueError(f"workspace {self.workspace} is not a directory")
        if not isinstance(self.writable, bool) or not isinstance(self.network, bool):
            raise ValueError("writable and network must be bools")


class Sandbox:
    """No sandbox: commands run as they are, so each one needs approval."""

    name = "none"
    isolated = False  # True when the backend confines writes and network access

    def available(self) -> bool:
        return True

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        """The argv that runs `argv` here; `timeout` is for backends that enforce it themselves."""
        return list(argv)

    def close(self) -> None:
        """Release what the backend holds, such as a container."""


def choose(name: str = "auto") -> Sandbox:
    """The sandbox called `name`; "auto" picks the first available one that isolates, else none.

    A named backend that is not available is an error, never a silent fallback.
    """
    backends = {"none": Sandbox}
    if name == "auto":
        return Sandbox()
    if name not in backends:
        raise ValueError(f"unknown sandbox {name!r}; use auto or one of: {', '.join(backends)}")
    sandbox = backends[name]()
    if not sandbox.available():
        raise ValueError(f"the {name} sandbox is not available here")
    return sandbox
