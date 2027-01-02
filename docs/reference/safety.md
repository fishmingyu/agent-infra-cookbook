# Safety reference

For the walkthrough, start with [Sandbox and safety](../phase5-safety.md).

## Approval

A tool marked `needs_approval` runs only when an `approve(call)` callback
returns `True`:

```python
from agent import Agent, Tool

delete = Tool("delete", "Delete a file", schema, delete_file, needs_approval=True)
agent = Agent(tools=[delete])
agent.run("Remove notes.txt", approve=lambda call: input("Run it? ") == "y")
```

`needs_approval` is a bool, or a function of the parsed arguments that
decides each call, as in the OpenAI Agents SDK. In `tools.json` it is
`"needs_approval": true`. When the callback returns anything but `True`, the
tool does not run and the model receives
`{"error": {"type": "Rejected", "message": "rejected by user"}}`, the wording
Codex uses, so that it can try another way; a callback that returns a string
gives that as the reason instead.

Without a callback, as in an evaluation, no one was asked, and the message
says so: "this call needs approval, and no one can approve calls in this run".
A [subagent](../phase5-subagents.md#approve-a-childs-calls)'s calls are asked
from the parent's thread when `Subagents` has `approve`, and get that message
when it has none. Invalid arguments are reported without asking.

`run_agent()`, `stream_agent()` and the `Agent` run methods accept `approve`.
All calls of a response are announced first; each is then approved just
before it runs, and a rejection is stored with the other results of its
batch. An exception from `approve` propagates. For Ctrl+C at a prompt the
batch is first stored with that call and the later ones `Interrupted`; any other
exception stores no part of it. A resumed request asks again if the model
repeats the call.

The OpenAI Agents SDK instead interrupts the run and resumes it from saved
state once someone decides; a synchronous callback keeps the loop simple.

## Address checks

`get_json` and `get_text` reach only public addresses. When connecting, the
host name is resolved and every address it resolves to is checked; the
connection then goes to an address that was checked, so a DNS answer cannot
change between the check and the connection (DNS rebinding). Each redirect
opens a new connection, checked the same way. Gemini CLI and LangChain do the
same.

Refused are the host names `localhost`, `*.localhost`, `*.local` and
`*.internal`; addresses that are not global (private, loopback, carrier-grade
NAT, documentation and others, as `ipaddress` defines them); multicast; and
link-local and cloud metadata addresses such as `169.254.169.254`. An IPv4
address inside an IPv6 one (`::ffff:127.0.0.1`, NAT64 `64:ff9b::7f00:1`,
6to4 `2002:7f00:1::`) is checked as IPv4: `is_global` alone calls the NAT64
form and some multicast addresses public. The answer of `is_global` also depends
on the Python version, so the ranges it has got wrong (`192.0.0.0/24`, local-use
NAT64 `64:ff9b:1::/48`, documentation `3fff::/20`, SRv6 `5f00::/16`, site-local
`fec0::/10`) are refused by name.

A refusal raises `BlockedAddressError`, which the model receives as feedback:

```json
{"error": {"type": "BlockedAddressError", "message": "10.0.0.5 (resolved from intranet.example) is not a public address"}}
```

Local test servers need private addresses:

```python
from agent import get_text, private_addresses_allowed

with private_addresses_allowed():
    get_text("http://127.0.0.1:8000/")
```

Link-local and metadata addresses stay blocked even then, as in LangChain.
Proxy settings such as `HTTPS_PROXY` are ignored: a proxy would resolve the
target where it cannot be checked.

The OpenAI and Anthropic SDKs have no such code: their web tools run on the
provider's servers. For hosted shell containers, OpenAI limits the network
with a domain allowlist instead.

## Shell commands

`command_tool(sandbox, policy)` builds `run_command`, which runs one command
with `/bin/sh -c` in `policy.workspace`:

```python
from pathlib import Path
from agent import Agent, Policy, choose, command_tool

sandbox = choose("auto")
policy = Policy(Path.cwd(), writable=False, network=False)
agent = Agent(tools=[command_tool(sandbox, policy)])
try:
    print(agent.run("How many Python files are here?").content)
finally:
    sandbox.close()
```

Each command is a new process with Codex's defaults: a 10 second timeout
(the model may ask for up to 120), no environment variable whose name
contains `KEY`, `SECRET` or `TOKEN`, and empty standard input. The variable
rule reads names only: a password in `DATABASE_URL`, or a key in `.env`, still
reaches the command, and only a hidden path keeps a file from it.

When the shell exits or the time is up, its whole process group is killed, so
what it started in the background stops with it. Each command gets a shell of its
own, so a `cd` or `export` lasts one command; Anthropic's bash tool and LangChain
keep one shell running instead. A process that leaves the group with `setsid` is
not killed with it:

- Under bubblewrap it stops anyway, as the command is the first process of a PID
  namespace of its own and the kernel ends the namespace with it. bubblewrap
  exits only once that first process has, and the kernel lets it go only once
  every other process of the namespace is gone. To kill a command, the sandbox
  therefore stops bubblewrap, kills the namespace's first process and waits for
  bubblewrap, so nothing the command started runs once the call has returned.
  Killing bubblewrap first would leave the namespace to end a moment later, while
  its first process frees its memory.
- Under Docker, killing the group ends only `docker exec`, so after every command
  the sandbox kills each process in the container that carries the command's
  marker, an environment variable passed on to what it starts.
- Without a sandbox, and under Seatbelt, such a process keeps running.

If the run is cancelled through its `cancel` event, the command's group is
killed within a tenth of a second and the call returns a `Cancelled` error; the
sandbox stays open for other agents' commands.

Each output stream keeps its first and last 8,000 bytes. The model receives
`{"exit_code": ..., "stdout": ..., "stderr": ..., "timed_out": ...}`, with a
`"git"` entry when [`git=True`](#committing) kept `.git` read-only for the
command or removed something from it after; a sandbox refusal shows up in
`stderr`, such as `Read-only file system`.
Unlike in Codex, the model cannot ask to run a refused command outside the
sandbox; only a wider policy lets it through.

### Saved output

`command_tool(sandbox, policy, save_output=True)`, which the CLI uses, also
writes a stream that is cut to a file, whole, as Pi's coding agent does
([A Visual Guide to Agent Harnesses](https://newsletter.maartengrootendorst.com/p/a-visual-guide-to-agent-harnesses)
walks through it). The file is in `.agent-output` in the workspace
(`OUTPUT_DIR`), under a name no one can guess, and the cut names it:

```text
[... 1984000 bytes omitted; all of it is in .agent-output/<id>.stdout ...]
```

The model can then search the middle the cut left out, with `grep`, `sed -n`
or `tail`, or `read_file` when it has the file tools. A stream that fits leaves
no file; a file holds at most the first 10,000,000 bytes, and the cut says so
when it holds less. When a process that left the command's group still holds
the stream open as the command returns, the cut says the file holds what was
read so far, since it is still growing. Only the newest 20 files are kept.

The runtime writes the file itself, outside the sandbox, so a link a command
planted there could send the write anywhere. `.agent-output` is therefore one of
the protected paths below, and a single name at the workspace's top. bubblewrap
and Docker mount it read-only over a writable workspace: a command can read the
saved files but cannot change or remove them, and since the directory is a mount
point it cannot rename it either, to put one of its own in its place. Seatbelt
refuses every write at or under its path. The file tools refuse to write it. The
directory is opened without following a link, and each file is created new.
Without a sandbox nothing keeps a command from changing the directory, but each
command needs approval there. `command_tool()` refuses a policy whose
`deny_read` hides the directory, since nothing could read the file back, and
raises `OSError` when it cannot make the directory, as in a workspace it may not
write or with a file where the directory goes.

[68_commands.py](../../examples/68_commands.py) runs each bound for real:

- a test's whole output;
- an export's 2,000,000 bytes of log, cut to their first and last 8,000, and
  saved whole in a file the cut names;
- a search of that file for a row from the middle;
- a 2 second test, killed under a limit of 1 and passed under 5;
- a token variable the command never sees.

A sandbox only wraps the command's argv. The `none` backend runs it as it is,
so every command needs approval. With a sandbox, a command runs without
approval unless it may reach the whole network: under bubblewrap and Seatbelt
every file is readable, and under Docker the workspace's, so a command with
network access could send `.env`, or outside Docker `~/.ssh`, anywhere. A domain
allowlist narrows where it could send them, as in Claude Code's sandbox; hiding
paths keeps them from being read at all. Both are described below. On Windows,
which has no `/bin/sh`, `run_command` is not available.

## Hidden paths

`Policy(workspace, deny_read=(Path.home() / ".ssh", Path.home() / ".zshrc"))`,
or `--deny-read PATH` in the CLI, keeps commands from reading or writing those
files and directories, as sandbox-runtime's `denyRead` does. Like it, nothing
is hidden by default; candidates are `~/.ssh`, `~/.aws`, `~/.config/gh`,
`~/.agent-infra-cookbook` with the MCP sign-ins, shell profiles that export API
keys, and `.env` files. Paths are absolute and
resolved, so hiding a symbolic link hides its target. The workspace and the
directories above it cannot be hidden, and the `none` backend refuses hidden
paths, since it cannot enforce them.

| Sandbox | A hidden directory | A hidden file |
|---|---|---|
| bwrap | an empty read-only tmpfs, mounted after the workspace | `/dev/null`, mounted read-only |
| Seatbelt | `file-read*` and `file-write*` refused beneath it | the same, for the file |
| Docker | an empty read-only tmpfs, inside the workspace | `/dev/null`, inside the workspace |

Docker covers only hidden paths inside the workspace, since a container sees
no other host path. Under bwrap a path that did not exist when the command
started is not covered, and a command reads an empty directory or file rather
than getting an error; Seatbelt answers `Operation not permitted`. The tool
description lists the hidden paths, so that the model knows why they look
empty. sandbox-runtime also lets `allowRead` re-allow paths inside a hidden
directory; here a directory is hidden whole.

A hidden path is covered where it was when the policy was made. In a writable
workspace, one below the top, such as `config/.env`, is a mount point, but its
parent `config` is not: a command can rename `config`, and then the path no
longer exists where the next command, or the next container, would cover it, so
the renamed copy reads in full. Hide a whole directory at the workspace's top,
or keep the workspace read-only, where hidden paths matter.

## Domain allowlist

`Policy(workspace, domains=(...))` lets commands reach only the listed hosts.
`example.com` matches that host, `*.example.com` its subdomains but not
`example.com` itself; case and a trailing dot do not matter, and ports are not
restricted. `network=True` with domains is an error, since it already reaches
every host. Only bwrap and Seatbelt support it; `command_tool()` refuses
domains with `none`, which cannot confine anything, and with Docker.

The command gets no network of its own. Instead a proxy on the host,
[proxy.py](../../agent/tools/shell/proxy.py), reads the host from each request
before connecting. It starts on the first command and stops with
`sandbox.close()`. It reads `CONNECT host:port` for HTTPS and other tunnels, and
`GET http://host/...` for plain HTTP, which it forwards with `Connection: close`
so that every request is checked.

An allowed host is reached through the same address checks as the web tools, so
a domain that resolves to a private or metadata address is still refused. Other
requests get `403 Forbidden` with a one-line reason. `HTTP_PROXY`, `HTTPS_PROXY`
and `ALL_PROXY` point at the proxy, in upper and lower case, since curl reads only
the lower-case `http_proxy`. `NO_PROXY` keeps `localhost` inside the sandbox. A
program that ignores these variables cannot connect at all.

How the command reaches the proxy differs:

| Sandbox | Route to the proxy |
|---|---|
| bwrap | The network namespace has only a loopback interface. The proxy also listens on a Unix socket in a private temporary directory, mounted read-only into the sandbox; [bridge.py](../../agent/tools/shell/bridge.py) starts first in the sandbox, before the seccomp filter, listens on `127.0.0.1:3128` and copies each connection to that socket, as sandbox-runtime does with socat. |
| Seatbelt | The proxy listens on a free port on `127.0.0.1`, and the profile allows `network-outbound` to `localhost` on that port only. |

Allowing a domain trusts it with everything a command can read. A command
allowed to reach `github.com` or `pastebin.com` can upload files there; package
indexes and download hosts are the safer kind. The proxy decides from the host
name in `CONNECT` or the request line and never looks inside TLS. Through an
allowed host that a CDN serves, a request can name another site on the same CDN
inside the tunnel and reach it: this is
[domain fronting](https://en.wikipedia.org/wiki/Domain_fronting). Claude Code's
[sandbox docs](https://code.claude.com/docs/en/sandboxing) warn of the same. Only
a proxy that ends TLS would see it.

HTTP and HTTPS go through the proxy, and so does git over SSH: as in
sandbox-runtime, `GIT_SSH_COMMAND` makes ssh reach the server through a
`CONNECT` tunnel (`nc -X connect`, which needs OpenBSD netcat, as macOS and
Ubuntu ship it), so `--allow-domain github.com` covers `git@github.com:...`
too. Other protocols, DNS included, have no route; sandbox-runtime also runs
a SOCKS proxy for those.

Where the host reaches the internet only through a proxy, the domain proxy
picks it up when it starts: `HTTPS_PROXY` for `CONNECT`, and `HTTP_PROXY` for
plain HTTP. It honors `NO_PROXY`, and sends credentials in the proxy URL as
`Proxy-Authorization`, as sandbox-runtime's `parentProxy` does. That
parent resolves names, so it owns the address policy for what goes through it:
the allowlist still applies first, but the private-address checks do not.
Only `http://` parent proxies are supported. A refusal from the parent
reaches the command as `502 Bad Gateway` with the parent's answer.

## bubblewrap and Seatbelt

`choose("auto")` picks bubblewrap on Linux when it can create user namespaces
(`sudo apt install bubblewrap`), Seatbelt on macOS, and otherwise `none`.
Naming a backend that is not available is an error, not a silent fallback.
`Bubblewrap.available()` starts the seccomp helper under bubblewrap with the
same `/dev` a run mounts, since a Python built without `getrandom` reads
`/dev/urandom` as it starts; without it, the probe failed where bubblewrap
works and `auto` fell back to `none`. For the same reason `wrap()` mounts `/dev`
again after a workspace that holds it, such as `/`, whose bind would otherwise
cover the minimal `/dev` with the host's.

bubblewrap mounts the root read-only, gives the command a fresh `/tmp`, and
mounts the workspace after it: read-only, or writable with its protected
paths read-only (see below). It creates new user, PID and IPC
namespaces, drops all capabilities and removes the network unless the policy
allows it, as Codex does. `/etc/resolv.conf` stays readable.

A read-only mount does not stop a program from connecting to a Unix socket,
and some sockets lead out of any sandbox:

- a session bus can start commands on the host (`systemd-run --user`);
- `docker.sock` can start containers;
- WSL's interop starts Windows programs such as `cmd.exe`.

As in Codex and sandbox-runtime, the command therefore starts under a seccomp filter,
[seccomp.py](../../agent/tools/shell/seccomp.py), that makes `socket(AF_UNIX, ...)` fail
with `EPERM`, wherever the socket is:

| System call | Under the filter |
|---|---|
| `socket` with `AF_UNIX` | `EPERM` |
| `socket` with any other family | allowed; the network namespace decides |
| `socketpair` | allowed, for pipes between related processes |
| `io_uring_setup`, `io_uring_enter`, `io_uring_register` | `EPERM`, since io_uring can create sockets without `socket()` |
| `unshare` and `clone` with `CLONE_NEWUSER` or `CLONE_NEWNS` | `EPERM` |
| `setns`, `mount`, `umount2`, `pivot_root`, `open_tree`, `move_mount`, `fsopen`, `fsconfig`, `fsmount`, `fspick`, `mount_setattr` | `EPERM` |
| `clone3` | `ENOSYS`: its flags are in memory the filter cannot read, and libc falls back to `clone` |
| x32 system calls on x86_64 | `EPERM` |
| another architecture's system calls, such as 32-bit code | the process is killed |
| everything else | allowed |

The namespace rows follow sandbox-runtime: a command with a user and mount
namespace of its own could unmount what the sandbox mounted over `/run` or a
hidden path. Programs that build their own sandbox, such as Chromium,
Electron, rootless Podman or a nested bubblewrap, fail with
`Operation not permitted`.

seccomp sees a system call's number and integer arguments, not the memory they
point to, so it cannot tell one socket path from another. The filter is
installed with `PR_SET_NO_NEW_PRIVS` in a small Python launcher that then
becomes the command; everything the command starts inherits it, and nothing
can remove it. Only x86_64 and aarch64 are supported, as in sandbox-runtime;
elsewhere `Bubblewrap.available()` is false, so `auto` falls back to `none`
and every command needs approval.

A process without the filter in the same namespace would be a way around it:
a command could rewrite its memory through `/proc/PID/mem` and open sockets
from inside it. So the first process runs as PID 1 (`--as-pid-1`) instead of
under bubblewrap's own init. The domain allowlist's bridge needs a Unix socket
and starts before the filter, so it makes itself non-dumpable: without
`CAP_SYS_PTRACE`, which the sandbox drops, nothing can then trace it or open
its memory. `/run`, `/var/run` and `/mnt/wslg` stay hidden as a second layer.

The launcher and the bridge run from this package before the filter is in
place, so the package and the Python that runs them are mounted read-only
after every other mount. A writable workspace that holds them, such as this
project's own checkout or a `.venv` inside the workspace, cannot be used to
rewrite them for the next command. bubblewrap's fresh `/tmp` cannot hide them
either, and commands cannot install packages into that Python.

Docker applies its default seccomp profile. Seatbelt's deny-by-default profile
refuses Unix socket connections like any other, unless the whole network is
allowed.

Seatbelt runs `/usr/bin/sandbox-exec`, never one found on `PATH`, with a
deny-by-default profile adapted from Codex:

- reads are allowed;
- writes go only to the temporary directories and, when writable, to the
  workspace except its protected paths;
- the network is reached only when allowed.

The temporary directories are the host's own `$TMPDIR` and `/tmp`, not fresh ones
as under bubblewrap, so what a command writes there outlives it and other programs
can read it. Paths are passed as `-D` parameters rather than written into the
profile. On macOS, `mktemp -d` and pytest create directories inside the temporary
directory, so its write rule excludes protected paths and a read-only workspace.
CI runs only on Linux, so the real profile is tested only when the suite runs on a
Mac.

## Protected paths

Some files in a workspace are run or loaded later outside the sandbox: git
hooks run on the next commit, `.vscode/tasks.json` can run when the folder
opens, `.mcp.json` and `.claude/commands` configure agents, and a shell
profile runs in every terminal. A writable workspace therefore keeps these
read-only, the paths sandbox-runtime always blocks plus Codex's `.codex`, and
`.agent-output`, where the runtime writes [saved output](#saved-output):

| Kind | Paths in the workspace |
|---|---|
| Git | `.git` (all of it, as in Codex, unless the policy has [`git=True`](#committing)), `.gitconfig`, `.gitmodules` |
| Editors | `.vscode`, `.idea` |
| Agents | `.claude/commands`, `.claude/agents`, `.codex`, `.mcp.json`, `.agent-output` |
| Shells and tools | `.bashrc`, `.bash_profile`, `.zshrc`, `.zprofile`, `.profile`, `.ripgreprc` |

Seatbelt refuses them whether or not they exist, so a command cannot create
`.vscode/tasks.json` in a workspace without `.vscode`. bubblewrap and Docker
can only mount over paths that exist. Creating the others to mount over them
would leave empty files in the workspace, so there a command can still create
a protected path that was missing. sandbox-runtime also looks for these names
in subdirectories, up to three levels deep; here only the workspace's top
level is checked.

A mount follows links, so only a protected name that is a real path is
mounted: it exists, and nothing from the workspace down to it is a link. A link
at a protected name, or above one, as `.claude` is above `.claude/commands`, is
left as a missing name is: a command can replace it, as it can create a missing
one, so what it leads to is not kept read-only either. A name at or under a
hidden path is left to the mount that hides it, since Docker would mount the
deeper path last and uncover it. Before this, a command could link a missing
`.vscode` to `~/.ssh`, or into a hidden directory of the workspace, and stop
its container with `kill 1`: the next container mounted what the link led to.
[test_docker_sandbox.py](../../tests/test_docker_sandbox.py) runs both against
a real container. A name below the top, `.claude/commands` or `.claude/agents`,
is a mount point, but its parent `.claude` is not: a command can rename `.claude`
and make a new one, with commands of its own in it. Only a single name at the
top, as `.agent-output` is, cannot be moved aside.

The check and the mount are two steps. Between them, another command writing
the same workspace at the same moment, such as one started by an async tool or
a second sandbox on the same directory, can swap a checked directory for a link,
and the mount then follows it. Closing that would take mounts made from open
file descriptors, which neither Docker nor this runtime's bubblewrap arguments
use. Within one Docker sandbox the container is stopped before a new one
starts, so its own commands cannot race its restart.

## Committing

`Policy(workspace, writable=True, git=True)` opens `.git`, so that commands can
add, commit, merge, rebase, stash and switch branches. The workspace must have a
`.git` directory of its own or be a linked worktree. For anything else the
policy raises `ValueError`: a submodule, a repository made with
`--separate-git-dir`, one that lies inside its own worktree, one where a
path in the table below is a link, one whose git directory holds a `commondir`,
and one with a link, or a directory it cannot read, anywhere in the part of
`.git` it opens. Docker refuses it,
as [below](#not-under-docker). Writes stay on this machine: without the network,
`git push` and `git fetch` reach no server.

Opening `.git` is a risk because someone runs git in the same folder outside
the sandbox: the person, their editor or another agent. Git then runs programs
that files in `.git` name. These stay locked:

| Path in the git directory | What git takes from it |
|---|---|
| `hooks` | programs it runs on a commit, merge or checkout |
| `config`, `config.worktree` | settings that name programs, such as `core.fsmonitor` and filters |
| `info/attributes` | which files a filter runs on |
| `modules` | the hooks and config of each submodule |
| `commondir` | another directory to read hooks and config from |
| `worktrees` | for each linked worktree, a `commondir` and a `config.worktree` of its own |

A lock holds a path, not the files there, so no command can rename `.git` or a
directory between it and a lock: otherwise it could move `.git` aside and make a
new one with its own hooks.

In a linked worktree `.git` is a file that names a directory under `worktrees`
in the repository's own `.git`, and the commits go to that repository.
`git=True` opens that repository's `.git`, with the same locks, and nothing
beside it. Of `worktrees` it opens the worktree's own directory, without its
`commondir` and `config.worktree`. The file alone is not believed: the
repository must list the worktree. Commands in one worktree can move the
branches that all of them share.

The lock is on `worktrees` and not on a list of them, so a worktree added
outside the sandbox while commands run, as each task of an
[orchestrator](orchestrator-agent.md) gets one, is locked from the start.

### What run_command checks around each command

Seatbelt refuses a locked path whether or not it exists. bubblewrap locks a
path by mounting it over itself, and can mount only what exists, so before each
command the missing `hooks`, `modules`, `worktrees`, `info/attributes` and
`config.worktree` are made empty, and in a linked worktree its entry's
`config.worktree`: git reads an empty one as none. Git fails in a repository
whose `commondir` is empty, so a missing one, as an ordinary repository has,
cannot be held that way. After the command, once nothing it started runs, a
`commondir`, or any other locked path, that is there now and was missing before
is removed, and the result's `"git"` says so. Nothing it started runs then
because bubblewrap ends with the command's PID namespace, as
[above](#shell-commands), also when the command is killed. A `commondir` that is
already there when a command starts, as when the process that ran the last one
was killed before its check, keeps `.git` read-only for the command, and
`"git"` asks for the person to look.

Git run outside the sandbox also follows a link in the open part of `.git`. It
writes a reflog under `logs`, and `COMMIT_EDITMSG`, in place, and makes files
under `refs` and `objects`, so through a link there a commit would write any file
the person can. Before each command, `run_command` looks for links in the part
of `.git` that is open, and in a linked worktree's entry; where there is one,
the command runs with `.git` read-only and its `"git"` names the link and asks
for the person to remove it. After a command, each link in that part is removed,
which leaves what it led to, and `"git"` names it. The scan reads directories
with `os.scandir` and follows no link. It skips the locked directories, so a hook
that is a link stays. A directory that a command made unreadable or read-only
first gets back its owner's permission to read, write and search it: git still
reaches `logs/HEAD` in a `logs` it can search but not list. Each directory is
opened from the top of the git directory without following a link at its name,
and read only if it is the one its parent listed, so a command still running in
the same workspace, such as a subagent's, cannot swap one for a link that leads
the scan, and its removals, outside `.git`. A path too long to open that way is
passed over: git names it from the top too and cannot open it either. A
directory the scan still cannot read, such as one someone else owns, is named in
`"git"`: before a command it keeps `.git` read-only, and after one the scan goes
on with the others and asks for the person to be told. A new `commondir` is
removed all the same, also when the scan is interrupted. On
this repository's `.git`, with about 6,000 entries, the scan takes about 8
milliseconds, and it runs twice for each command.

Under bubblewrap the git directory is a mount of its own, and the kernel refuses
a hard link across mounts, so a command cannot link a file from outside into it.

What stays open:

- **An unfinished rebase, cherry-pick or revert, with the options stored with
  it.** A command can stop one and leave `exec` lines in its list of steps, in
  `.git/rebase-merge/` or `.git/sequencer/`, beside options such as a merge
  strategy. `git rebase --continue` or `git cherry-pick --continue` outside the
  sandbox runs them; `git status` shows that one is in progress.
- **`objects/info/alternates`.** It points git at another object store, from
  which git then reads objects. It runs nothing.
- **The time a command runs.** The check comes after the command, so git run
  outside the sandbox while it runs follows a `commondir` or a link that the
  command has made and not yet removed.
- **An interrupt while a command is killed.** A second Ctrl+C during the wait
  for bubblewrap ends the wait. The check still runs, but a process of the
  namespace that has not ended yet can write after it. A `commondir` left then
  keeps `.git` read-only for later commands, and the policy refuses it.
- **What a process left running under Seatbelt does later.** A process that left
  its command's group keeps running, with the profile it started under, so it
  can make a link in `.git` after the check that followed its command. The next
  command's check finds it and runs that command with `.git` read-only, but git
  run outside the sandbox before that follows it. Whether the profile lets a
  command make a hard link in `.git` to a file outside the workspace is not
  tested.
- **What a commit holds.** A command can commit a file it may not write, such
  as `.vscode/tasks.json`, without writing it. `git restore` or a checkout
  outside the sandbox then writes the file.
- **Hooks in the working files.** With `core.hooksPath` set to a directory of the
  workspace, as husky does, or a hook that is a link into the workspace, the
  hooks are files a command may edit.
- **Repositories inside the workspace.** Only the one at the top is locked.
- **Work that is not committed, and history.** `git reset --hard` discards the
  person's changes and `git branch -D` drops commits that were not pushed. No
  sandbox tells these from a commit. `run_command`'s description asks the model
  to commit only its own files, by name, and to leave the others alone.

What the locks cost:

- `git config` fails. A command that also writes `config` prints an error and
  does the rest, such as `git switch` to a remote branch, which cannot record
  what it tracks.
- `git worktree add` and `prune` fail. `git worktree remove` deletes the
  worktree's files when it may write them, and leaves its entry.
- `git gc` reports an error, and fails in git 2.43, as it cannot expire the other
  worktrees' reflogs. `git repack` works.
- `git branch -m` on a branch that another worktree has checked out renames the
  branch and leaves that worktree's `HEAD` at the old name.
- The empty files and directories made to hold the locks stay in `.git`.

### Not under Docker

`command_tool` and `run_command` refuse `git=True` with Docker, with a
`ValueError`. A lock in a container holds only a path that exists, as under
bubblewrap, but the container outlives its commands: `stop_command()` finds what a
command left in it by an environment variable, which the command can drop with
`env -i`. Such a process could make `.git/commondir` at any later time, so no
check after a command could know that `.git` stays as it found it. Use bwrap or
seatbelt to commit.

The [file tools](workspace.md) never write in `.git`, whatever the policy. The
CLI does not offer `git=True`.

## Docker

`choose("docker")` runs commands in one long-lived container, started on the
first command and stopped by `sandbox.close()`, as the OpenAI Agents SDK keeps a
container for a session (LangChain keeps a shell in one). A command under
another policy stops that container, with whatever still runs in it, and starts
the next. Commands that run at the same time under two policies, such as an
agent's and its [done check](verification.md)'s, need a sandbox object each.
The workspace is mounted at the same path: read-only, or writable with its
protected paths read-only. The root is read-only with a fresh `/tmp`; capabilities are dropped,
privileges cannot be raised, processes and memory are limited, commands run
with your user ID, and `--network none` applies unless the network is allowed.
Host environment variables are not passed in. `auto` never picks Docker.

It needs the `docker` command and a daemon that answers it. When `choose("docker")`
says the sandbox is not available, run `docker version`: it says whether the
command is missing, the daemon is not running or your user may not reach it.

The timeout is enforced inside the container with `timeout -s KILL`, because
stopping `docker exec` does not stop what it started, so the image must
provide `/bin/sh` and `timeout` (Debian-based images and busybox do). A
container that stopped, for example after running out of memory, is replaced
on the next command.

Each `docker exec` passes the command a marker variable, inherited by what it
starts. When a command exits, or is interrupted, cancelled or timed out, a second
`docker exec` kills the container's processes that carry its marker, since
killing `docker exec` alone does not stop them. The container stays up for other
agents' commands until `close()`. A process that clears its environment escapes
the marker, and once the command has ended it runs until the container stops.

A container left behind when Python is killed carries a label:

```bash
docker rm -f $(docker ps -aq --filter label=agent-infra-cookbook=1)
```

## CLI

`python -m agent` offers `run_command`:

| Option | Default | Meaning |
|---|---|---|
| `--sandbox auto\|bwrap\|seatbelt\|docker\|none` | `auto` | `none` asks before every command |
| `--workspace DIR` | current directory | where commands start |
| `--write` | off | let commands write to the workspace, except its protected paths |
| `--network` | off | let commands reach the network; each then needs approval |
| `--allow-domain DOMAIN` | none | let commands reach `DOMAIN` (or `*.DOMAIN`) through the proxy, without approval; repeatable; bwrap and Seatbelt |
| `--deny-read PATH` | none | keep commands from reading or writing `PATH`, such as `~/.ssh`; repeatable; not with `none` |
| `--docker-image IMAGE` | `python:3.12-slim` | for `--sandbox docker` |

It says where commands run when it starts, for example
`Commands run in bwrap: workspace /home/me/project read-only, no network.`
A stream it cuts is saved in the workspace's `.agent-output`, as
[Saved output](#saved-output) describes, so add that directory to `.gitignore`.
Where it cannot make the directory, or `--deny-read` hides it, the CLI says why
in one line, such as
`Long command output is cut without being saved: [Errno 13] Permission denied: '.agent-output'.`,
and commands run with their output cut as before.
A call that needs approval is shown before it runs:

```text
[tool 1] run_command({"command": "rm -rf build"})
Approve tool 1? [y/N] n
[tool 1] run_command -> {"error": {"type": "Rejected", "message": "rejected by user"}}
```

Only `y` or `yes` approves; anything else, an empty line or the end of input
rejects. The sandbox is closed when the CLI exits, Ctrl+C included.
