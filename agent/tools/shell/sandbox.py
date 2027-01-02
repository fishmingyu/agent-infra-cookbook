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

import errno
import math
import os
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import uuid
from dataclasses import dataclass, replace
from pathlib import Path

from agent.tools.shell import seccomp
from agent.tools.shell.proxy import DomainProxy, normalize_domain, proxy_env
from agent.tools.web import private_allowed


@dataclass(frozen=True)
class Policy:
    workspace: Path         # where commands start; with writable, the one place they may write besides temp folders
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
        if not all(isinstance(flag, bool) for flag in (self.writable, self.network, self.git)):
            raise ValueError("writable, network and git must be bools")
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
            found = _git(self.workspace)
            if not self.writable or found is None:
                raise ValueError("git=True needs a writable workspace with a .git directory of its own, or a linked "
                                 "worktree that its repository lists, with no commondir in that directory and no "
                                 "link at a path git=True keeps locked")
            directory = found[0]
            if any(Path(os.path.realpath(directory)).is_relative_to(path) for path in self.deny_read):
                raise ValueError(f"deny_read hides {directory}, where git=True lets commands commit")
            links, _, unread = git_links(*found)
            if unread:
                raise ValueError(f"git=True needs a git directory it can read for links: {unread}")
            if links:
                raise ValueError(f"git=True needs a git directory without links, which git outside the sandbox "
                                 f"would follow: {links[0]} is one")


class Sandbox:
    """No sandbox: commands run as they are, so each one needs approval."""

    name = "none"
    isolated = False         # True when the backend confines writes and network access
    filters_domains = False  # True when it can limit the network to Policy.domains
    opens_git = True         # False when Policy.git's locks fail a process a command started, while it runs
    _proxy = None
    _proxy_lock = threading.Lock()  # subagents can start commands from several threads

    def available(self) -> bool:
        return True

    def wrap(self, argv: list[str], policy: Policy, *, timeout: float) -> list[str]:
        """The argv that runs `argv` here; `timeout` is for backends that enforce it themselves."""
        return list(argv)

    def kill(self, process: subprocess.Popen) -> None:
        """Kill `process`, which runs a command this sandbox wrapped, with its whole process group, and wait for it."""
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass  # the group is already gone
        process.wait()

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
# a commondir of its own. Someone outside the sandbox runs git here and in those worktrees. Of a linked worktree's
# own entry under worktrees, which is open to its commands, WORKTREE_LOCKED stays read-only.
GIT_LOCKED = ("hooks", "config", "config.worktree", "info/attributes", "modules", "commondir", "worktrees")
WORKTREE_LOCKED = ("commondir", "config.worktree")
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


def _git(workspace: Path) -> tuple[Path, Path | None] | None:
    """`git_directory(workspace)` and, in a linked worktree, its own entry under that directory's worktrees."""
    dot_git = directory = workspace / ".git"
    entry = None
    if dot_git.is_symlink():
        return None
    if not dot_git.is_dir():
        entry = _worktree_entry(workspace)
        if entry is None:
            return None
        directory = entry.parent.parent
    real = Path(os.path.realpath(directory))
    if any(os.path.realpath(path) != str(real / path.relative_to(directory)) for path in _git_locked(directory, entry)):
        return None
    if os.path.lexists(directory / "commondir"):
        return None  # git reads hooks and config from where it points, which no lock here holds
    return directory, entry


def git_directory(workspace: Path) -> Path | None:
    """The directory commands must write to commit in `workspace`: its .git or, in a linked worktree, its repository's.

    None when there is no such directory at the top of the workspace, as in a submodule or a repository made with
    --separate-git-dir, when .git or a path GIT_LOCKED or WORKTREE_LOCKED names is a link, which no lock would hold,
    and when the directory holds a commondir, which would send git to hooks and config that no lock holds.
    """
    found = _git(workspace)
    return found and found[0]


def _git_locked(directory: Path, entry: Path | None) -> list[Path]:
    """The paths that stay read-only in an open git directory and in a linked worktree's own entry in it."""
    return [directory / name for name in GIT_LOCKED] + [entry / name for name in WORKTREE_LOCKED if entry]


def git_links(directory: Path, entry: Path | None = None, *, repair: bool = False,
              remove: bool = False) -> tuple[list[Path], list[Path], str]:
    """The symbolic links in the part of `directory` that Policy.git opens and in a linked worktree's own `entry`;
    with `remove`, those of them that could not be removed, as the others are; and what could not be read, or "".

    git writes some files there in place, such as a reflog or COMMIT_EDITMSG, and makes files in its directories, so
    through a link git run outside the sandbox would write wherever it leads. The locked directories are not read, as
    no command can write there. Each directory is opened from the top without following a link at its name, and read
    with os.scandir only once it is the directory its parent listed, so that one a command still running swapped for
    a link leads the scan nowhere. One that cannot be read is named in what is returned last, and the scan goes on
    with the others. A path too long to open from the top is passed over, since git, which names it from the top
    too, cannot open it either. With `repair`, each directory first gets back its owner's permission to read, write
    and search it: git reaches a path in one that a command made unreadable, and a link in one it made read-only
    could not be removed.
    """
    skipped = {os.path.relpath(path, directory) for path in _git_locked(directory, None)}
    found, left, unread = [], [], []
    for top in filter(None, (directory, entry)):
        try:
            if repair:
                _repair(str(top))
            root = os.open(top, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except OSError as error:
            unread.append(f"{top}: {error.strerror}")
            continue
        try:
            listed = os.fstat(root)
            stack = [(".", (listed.st_dev, listed.st_ino))]
            while stack:
                relative, expected = stack.pop()
                try:
                    fd = os.open(relative, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root)
                except FileNotFoundError:
                    continue  # removed since its parent was read
                except OSError as error:
                    if error.errno != errno.ENAMETOOLONG:
                        unread.append(f"{top / relative}: {error.strerror}")
                    continue
                try:
                    opened = os.fstat(fd)
                    if (opened.st_dev, opened.st_ino) != expected:
                        unread.append(f"{top / relative}: changed while it was read")
                        continue
                    with os.scandir(fd) as items:
                        for item in items:
                            path = item.name if relative == "." else f"{relative}/{item.name}"
                            if not (item.is_symlink() or item.is_dir(follow_symlinks=False)) or (
                                    top == directory and path in skipped):
                                continue
                            try:
                                mode = os.stat(item.name, dir_fd=fd, follow_symlinks=False)
                                if stat.S_ISDIR(mode.st_mode) and repair:
                                    _repair(item.name, fd)
                            except FileNotFoundError:
                                continue  # removed since the directory was listed
                            except OSError as error:
                                unread.append(f"{top / path}: {error.strerror}")
                                continue
                            if stat.S_ISDIR(mode.st_mode):
                                stack.append((path, (mode.st_dev, mode.st_ino)))
                            elif stat.S_ISLNK(mode.st_mode):
                                found.append(top / path)
                                try:
                                    if remove:
                                        os.unlink(item.name, dir_fd=fd)
                                except FileNotFoundError:
                                    pass
                                except OSError:
                                    left.append(top / path)
                except OSError as error:
                    unread.append(f"{top / relative}: {error.strerror}")
                finally:
                    os.close(fd)
        finally:
            os.close(root)
    return sorted(found), left, "; ".join(unread[:3]) + (f" and {len(unread) - 3} more" if len(unread) > 3 else "")


def _repair(name: str, dir_fd: int | None = None) -> None:
    """Give the directory `name` its owner's permission to read, write and search it; a link there raises OSError.

    The directory is opened without following a link, so that one swapped in for it changes nothing elsewhere:
    where the system has O_PATH, chmod goes through the descriptor, and elsewhere chmod does not follow links."""
    if not hasattr(os, "O_PATH"):
        mode = os.stat(name, dir_fd=dir_fd, follow_symlinks=False).st_mode
        if not stat.S_ISDIR(mode):
            raise NotADirectoryError(errno.ENOTDIR, "not a directory", name)
        if mode & 0o700 != 0o700:
            os.chmod(name, stat.S_IMODE(mode) | 0o700, dir_fd=dir_fd, follow_symlinks=False)
        return
    fd = os.open(name, os.O_PATH | os.O_NOFOLLOW | os.O_DIRECTORY, dir_fd=dir_fd)
    try:
        mode = os.fstat(fd).st_mode
        if mode & 0o700 != 0o700:
            os.chmod(f"/proc/self/fd/{fd}", stat.S_IMODE(mode) | 0o700)
    finally:
        os.close(fd)


def _make_locked(directory: Path, entry: Path | None) -> None:
    """Make the locked paths that are missing in an open git directory, and a worktree entry's config.worktree,
    empty, so that bubblewrap can mount over them: git reads an empty one as none. Not commondir, as git fails
    where it is empty, nor config, which git makes in every repository. A file is made only where no name
    stands, not even a link."""
    for name in ("hooks", "modules", "info", "worktrees"):
        (directory / name).mkdir(exist_ok=True)
    for path in (directory / "info/attributes", directory / "config.worktree",
                 *([entry / "config.worktree"] if entry else [])):
        try:
            os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644))
        except FileExistsError:
            pass


def _locks(workspace: Path, git: bool) -> tuple[list[Path], list[Path]]:
    """What a command may not write in a writable workspace, and the directories it may write in but not move.

    The first are the PROTECTED paths. With `git`, the git directory is open except for its GIT_LOCKED paths. A
    linked worktree's own entry under the locked worktrees is open too, except for its WORKTREE_LOCKED paths;
    the other worktrees' entries, and those added later, stay locked. A lock holds a path and not
    what is there, so the second are the git directory, which comes first, and the open directories in it that
    lead to a lock: a command that moved .git away could make another.
    """
    locked = [workspace / name for name in PROTECTED]
    found = _git(workspace) if git else None
    if found is None:
        return locked, []
    directory, entry = found
    kept = [directory, directory / "info", *([entry] if entry else [])]
    return [path for path in locked if path != directory] + _git_locked(directory, entry), kept


def _lock_mounts(policy: Policy, git: bool) -> tuple[list[tuple[Path, bool]], list[Path]]:
    """`_locks()` as bubblewrap and Docker can apply them over a writable workspace: the paths to mount over
    themselves, in order, each with whether it is read-only, and those of them that stay writable, which are mounted
    since a mount point cannot be moved. In the git directory a directory comes before what is in it.

    Only paths that exist can be mounted over: creating the rest would leave
    empty files in the workspace. Seatbelt refuses them whether or not they exist.
    In a git directory the locked paths that are missing are made empty first, as
    git reads an empty one as none; an empty commondir would break the repository,
    so a missing one is left open, and GitGuard removes one that a command makes.
    A mount follows links, so only a real path is mounted, with no link from the
    workspace down: through a .vscode a command linked to ~/.ssh before its
    container restarted, Docker would mount ~/.ssh. A link there is left as a
    missing name is, since the command can replace it anyway. A path at or under
    a hidden one is left to the mount that hides it, which a deeper mount would
    uncover in Docker.
    """
    if not policy.writable:
        return [], []
    found = _git(policy.workspace) if git else None
    if found is not None:
        _make_locked(*found)
    locked, kept = _locks(policy.workspace, git)
    inside = sorted(path for path in {*locked, *kept} if kept and path.is_relative_to(kept[0]))

    def mountable(path: Path) -> bool:
        base = policy.workspace if path.is_relative_to(policy.workspace) else kept[0]
        real = Path(os.path.realpath(base), path.relative_to(base))
        return (os.path.realpath(path) == str(real) and os.path.exists(path)
                and not any(real.is_relative_to(hidden) for hidden in policy.deny_read))

    order = [path for path in locked if path not in inside] + inside
    return [(path, path in locked) for path in order if mountable(path)], list(filter(mountable, kept))


class GitGuard:
    """What run_command checks around one command under Policy.git, for the git that later runs outside the
    sandbox in the same repository and follows what it finds in the git directory.

    Made before the command. A link in the open part of the git directory, or a git directory that git=True can
    no longer open, closes .git for this command: `policy`, the one to wrap it with, then has git=False. Both scans
    first give each directory there back to its owner (see git_links()). Otherwise
    the locked paths that are missing are made empty, since bubblewrap can mount only over what exists, and those
    still missing, a commondir, are noted. `check()`, called once nothing the command started runs, removes such a
    path that is there now and every link in the open part, and returns {"git": what it removed, what it could not,
    or why .git was read-only} for the command's result, or {} when there is nothing to say. The noted paths are
    removed even when the scan cannot read every directory, or is interrupted. Without git=True, or with a sandbox
    that does not isolate commands, it does nothing.
    """

    def __init__(self, policy: Policy, sandbox: Sandbox):
        self.policy, self.found, self.missing, self.closed = policy, None, [], ""
        if not (policy.git and sandbox.isolated):
            return
        found, links, why = _git(policy.workspace), [], ""
        if found:
            links, _, unread = git_links(*found, repair=True)
            why = unread and f"the git directory could not be read to look for links ({unread})"
        if found is None:
            why = ("git=True cannot open it now: .git or a path in it that stays locked is a link, the git directory "
                   "holds a commondir, which git run outside the sandbox would follow, or the repository no longer "
                   "lists this worktree. Ask the user to look")
        elif links:
            one = len(links) == 1
            why = (f"{_shown(links, policy.workspace)} {'is a link' if one else 'are links'}, which git run outside "
                   f"the sandbox would follow. Ask the user to remove {'it' if one else 'them'}")
        if why:
            self.policy, self.closed = replace(policy, git=False), f".git was read-only for this command: {why}."
            return
        _make_locked(*found)
        self.found = found
        self.missing = [path for path in _git_locked(*found) if not os.path.lexists(path)]

    def check(self) -> dict:
        if self.found is None:
            return {"git": self.closed} if self.closed else {}
        links, left, unread, made = [], [], "", []
        try:
            links, left, unread = git_links(*self.found, repair=True, remove=True)
        finally:  # also when the scan is interrupted
            for path in self.missing:  # after the scan, which gave the directories it read back to their owner
                try:
                    if path.is_dir() and not path.is_symlink():
                        shutil.rmtree(path)
                    else:
                        path.unlink()
                    made.append(path)
                except FileNotFoundError:
                    pass  # not made, or a link the scan removed
                except OSError:
                    left.append(path)
        said, removed = [], sorted([*made, *(path for path in links if path not in left)])
        if removed:
            said.append(f"After this command the sandbox removed {_shown(removed, self.policy.workspace, links)}: git "
                        "run outside the sandbox follows a commondir to the hooks and config it names, and a link to "
                        "wherever it leads.")
        if left:
            said.append(f"It could not remove {_shown(left, self.policy.workspace, links)}: tell the user to remove "
                        f"{'it' if len(left) == 1 else 'them'} before git runs here again.")
        if unread:
            said.append(f"Some of the git directory could not be read ({unread}), so a link git run outside the "
                        "sandbox would follow may be left there: tell the user.")
        return {"git": " ".join(said)} if said else {}


def _shown(paths: list[Path], workspace: Path, links: list[Path] = ()) -> str:
    """`paths` for the model: from the workspace when it holds them, each in `links` marked as a link."""
    return ", ".join((str(path.relative_to(workspace)) if path.is_relative_to(workspace) else str(path))
                     + (" (a link)" if path in links else "") for path in paths)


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


def _children(pid: int) -> list[int]:
    """The processes whose parent is `pid`, read from /proc."""
    found = []
    for name in os.listdir("/proc"):
        if name.isdigit():
            try:
                with open(f"/proc/{name}/stat", "rb") as file:  # the parent follows the name, which may hold ")"
                    if int(file.read().rsplit(b")", 1)[1].split()[1]) == pid:
                        found.append(int(name))
            except (OSError, IndexError, ValueError):
                pass  # it has ended
    return found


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
    namespace with the command. The kernel ends every process of the namespace
    before its first one, which bubblewrap waits for, so once bubblewrap has
    exited by itself nothing the command started runs (see kill()).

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

    def kill(self, process: subprocess.Popen) -> None:
        """Kill the first process of the command's PID namespace, and let bubblewrap exit once it has, before the
        process group is killed.

        Killed first, bubblewrap would take the namespace down with it only afterwards (--die-with-parent), and a
        process of the command could still write while run_command goes on. While bubblewrap is stopped it cannot
        reap its child, so the pid read from /proc stays that child's. The wait for bubblewrap has no bound, as
        the kernel ends the namespace's processes before it lets bubblewrap reap its child; an interrupt ends it.
        """
        try:
            if process.poll() is None:
                os.kill(process.pid, signal.SIGSTOP)
                os.waitid(os.P_PID, process.pid, os.WEXITED | os.WSTOPPED | os.WNOWAIT)  # until it has stopped
                first = _children(process.pid)
                for pid in first:
                    os.kill(pid, signal.SIGKILL)
                os.kill(process.pid, signal.SIGCONT)
                if first:
                    process.wait()
        except OSError:
            pass
        finally:
            super().kill(process)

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
        mounts, kept = _lock_mounts(policy, policy.git)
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
    """One long-lived container; each command runs in it with docker exec.

    As in the OpenAI Agents SDK, the container is started once instead of for
    every command. A command under another policy stops it, with whatever still
    runs there, and starts the next, so commands that run at the same time under
    two policies need an object each. The workspace is mounted at the same path,
    as LangChain does, so absolute paths agree. The root file system is read-only, capabilities are
    dropped, and the network is off unless the policy allows it. The image must
    provide /bin/sh and timeout: the timeout is enforced inside the container,
    since killing docker exec does not stop the process it started. A container
    left behind when Python is killed carries the label agent-infra-cookbook=1.

    Policy.git is refused: a lock here holds only a path that exists, and a
    process a command leaves in the container, which can drop the marker
    stop_command() looks for, could make .git/commondir at any later time.
    """

    name = "docker"
    isolated = True
    opens_git = False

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
        mounts, _ = _lock_mounts(policy, False)  # .git whole, as Docker never opens it (opens_git)
        for path, _ in mounts:
            args += ["-v", f"{path}:{path}:ro"]
        root = Path(os.path.realpath(policy.workspace))
        for path in policy.deny_read:  # resolved; the container sees nothing else of the host
            if not path.is_relative_to(root):
                continue
            inside = policy.workspace / path.relative_to(root)  # where the container, given the workspace, sees it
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
        hint = "; run `docker version` to see why" if name == "docker" else ""
        raise ValueError(f"the {name} sandbox is not available here{hint}")
    return sandbox
