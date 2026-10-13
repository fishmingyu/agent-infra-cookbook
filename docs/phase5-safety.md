# Phase 5: Sandbox & Safety

Tools with side effects need limits. This phase adds them as independent
layers, each modeled on what mainstream agents do.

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
`"needs_approval": true`. Without a callback, or when it returns anything
but `True`, the tool does not run and the model receives
`{"error": {"type": "Rejected", "message": "rejected by user"}}`, the wording
Codex uses, so that it can try another way. Invalid arguments are reported
without asking.

`run_agent()`, `stream_agent()` and the `Agent` run methods accept `approve`.
All calls of a response are announced first; each is then approved just
before it runs, and a rejection is stored with the other results of its
batch. An exception from `approve`, such as Ctrl+C at a prompt, propagates
and the batch is not stored, so a resumed request asks again.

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
form and some multicast addresses public.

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
contains `KEY`, `SECRET` or `TOKEN`, and empty standard input. When the shell
exits or the time is up, its whole process group is killed, so nothing it
started in the background outlives it, and a `cd` or `export` lasts one
command; Anthropic's bash tool and LangChain keep one shell running instead.
Each output stream keeps its first and last 8,000 bytes. The model receives
`{"exit_code": ..., "stdout": ..., "stderr": ..., "timed_out": ...}`; a
sandbox refusal shows up in `stderr`, such as `Read-only file system`.
Unlike in Codex, the model cannot ask to run a refused command outside the
sandbox; only a wider policy lets it through.

A sandbox only wraps the command's argv. The `none` backend runs it as it is,
so every command needs approval. With a sandbox, a command runs without
approval only while the network is off: every file is readable inside the
sandbox, so a command with network access could send `.env` or `~/.ssh`
away. Claude Code's sandbox prevents that with a proxy and a domain
allowlist; here approval stands in for it. On Windows, which has no
`/bin/sh`, `run_command` is not available.

### bubblewrap and Seatbelt

`choose("auto")` picks bubblewrap on Linux when it can create user namespaces
(`sudo apt install bubblewrap`), Seatbelt on macOS, and otherwise `none`.
Naming a backend that is not available is an error, not a silent fallback.

bubblewrap mounts the root read-only, gives the command a fresh `/tmp`, and
mounts the workspace after it: read-only, or writable with `.git` read-only so
that a command cannot plant git hooks. It creates new user, PID and IPC
namespaces, drops all capabilities and removes the network unless the policy
allows it, as Codex does. It also hides `/run`, `/var/run` and `/mnt/wslg`. A
read-only mount does not stop a program from connecting to a Unix socket, and
the sockets there lead out of the sandbox: a session bus can start commands on
the host (`systemd-run --user`), `docker.sock` can start containers, and WSL's
interop starts Windows programs such as `cmd.exe`, which no Linux sandbox
confines. `/etc/resolv.conf` stays readable.

Seatbelt runs `/usr/bin/sandbox-exec`, never one found on `PATH`, with a
deny-by-default profile adapted from Codex: reads are allowed, writes go only
to the temporary directories and, when writable, the workspace except `.git`,
and the network only when allowed. Paths are passed as `-D` parameters rather
than written into the profile. The profile is tested as text only; this
project has not run it on macOS.

### Docker

`choose("docker")` runs commands in one long-lived container per policy,
started on the first command and stopped by `sandbox.close()`, as the OpenAI
Agents SDK keeps a container for a session (LangChain keeps a shell in one).
The workspace is mounted at the same path: read-only, or writable with `.git`
read-only. The root is read-only with a fresh `/tmp`; capabilities are dropped,
privileges cannot be raised, processes and memory are limited, commands run
with your user ID, and `--network none` applies unless the network is allowed.
Host environment variables are not passed in. `auto` never picks Docker.

The timeout is enforced inside the container with `timeout -s KILL`, because
stopping `docker exec` does not stop what it started, so the image must
provide `/bin/sh` and `timeout` (Debian-based images and busybox do). A
container that stopped, for example after running out of memory, is replaced
on the next command. A container left behind when Python is killed carries a
label:

```bash
docker rm -f $(docker ps -aq --filter label=agent-infra-cookbook=1)
```

## In the CLI

`python -m agent` offers `run_command`:

| Option | Default | Meaning |
|---|---|---|
| `--sandbox auto\|bwrap\|seatbelt\|docker\|none` | `auto` | `none` asks before every command |
| `--workspace DIR` | current directory | where commands start |
| `--write` | off | let commands write to the workspace, except `.git` |
| `--network` | off | let commands reach the network; each then needs approval |
| `--docker-image IMAGE` | `python:3.12-slim` | for `--sandbox docker` |

It says where commands run when it starts, for example
`Commands run in bwrap: workspace /home/me/project read-only, no network.`
A call that needs approval is shown before it runs:

```text
[tool 1] run_command({"command": "rm -rf build"})
Approve tool 1? [y/N] n
[tool 1] run_command -> {"error": {"type": "Rejected", "message": "rejected by user"}}
```

Only `y` or `yes` approves; anything else, an empty line or the end of input
rejects. The sandbox is closed when the CLI exits, Ctrl+C included.

## Safety boundaries

- Approval shows a call as the model sent it. It is only as careful as the
  person who reads it.
- There is no system call filter (seccomp). Codex and sandbox-runtime use one
  on Linux to refuse connections to Unix sockets; here only the directories
  above are hidden, so a socket elsewhere, such as in the workspace or the
  home directory, can still be reached.
- Inside a sandbox every file is readable, including `.env` in the workspace
  and `~/.ssh`; only writes are confined. What a command prints reaches the
  model provider.
- Command network access is all or nothing. sandbox-runtime routes it through
  a proxy with a domain allowlist; here a command with network access needs
  approval instead.
- The `none` backend has no limit but the timeout; LangChain also limits CPU
  time and memory.
- The web tools connect directly and ignore proxy settings, so they do not
  work where only a proxy reaches the internet.
- Fetched pages can carry prompt injection. Nothing here detects it; the
  layers above only limit what a misled model can do.
