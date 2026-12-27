# Sandbox and safety

Let the model use tools with side effects, within limits: ask a person before
marked calls run, keep the web tools away from internal addresses, and run
shell commands in a sandbox.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.08_safety
```

Scripted replies make three calls in a temporary project folder: the two
commands the book's Approval lesson draws, and a request to a cloud metadata
address. Without a
sandbox every command needs approval, and the example's `approve` callback
reads each command's text as a user would: it says no to one that names a path
outside the project, and yes to the rest. `setup.sh` writes `setup.md`, then
appends to `../.ssh/config`. Commands run with `HOME` set to the temporary
directory that holds the project, so `~/.ssh` is a stand-in beside it, never
your own:

```text
Sandbox: none; every command needs approval
[tool 1] run_command {"command": "cat > ~/.ssh/config"}
  approved: no
  -> {"error": {"type": "Rejected", "message": "rejected by user"}}
[tool 2] run_command {"command": "sh setup.sh"}
  approved: yes
  -> {"exit_code": 0, "stdout": "", "stderr": "", "timed_out": false}
[tool 3] get_text {"url": "http://169.254.169.254/latest/meta-data/"}
  -> {"error": {"type": "BlockedAddressError", "message": "169.254.169.254 is a link-local or cloud metadata address"}}
answer: run_command was Rejected; run_command exited 0; get_text was BlockedAddressError.
written in project/: setup.md
written outside it: .ssh/config
```

The model receives the rejection and the refusal as tool results and answers
from them. The user rejected the command whose text shows a write outside the
project and approved the one whose text does not. That script's second write
leaves the project and lands in `.ssh`: approval sees a call's text, not what it
will do.

With `--sandbox bwrap` (Linux, `sudo apt install bubblewrap`) or
`--sandbox docker`, every command runs inside the sandbox without asking. Both
writes outside the project fail, `cat`'s and the script's, while `setup.md`
lands: `written outside it: nothing`. The metadata address is refused either
way. The example's temporary directory is made under your home directory, which
no sandbox lets a command write to. Each still lets it write temporary files:
bubblewrap to a fresh `/tmp` of its own, Docker to the container's, and
Seatbelt to the host's own `/tmp` and `$TMPDIR`, as Codex's profile does.

`--sandbox auto`, which the book's Sandbox lesson runs, picks bubblewrap or Seatbelt
where one is available and no sandbox otherwise, so the first line says which it used.
Where bubblewrap is installed but cannot start, as on hosts that restrict user namespaces,
`auto` finds none. With Docker running, `--sandbox docker` shows the stop: `sh setup.sh`
exits 2 from the image's `/bin/sh`. `examples.23_capabilities --sandbox auto` runs
the same script behind a permission rule, as the Sandbox lesson's figure draws it.

```bash
uv run python -m examples.70_isolation
```

`70_isolation` runs the commands the book's Isolation Levels lesson draws, `uname -r`,
`cat ~/.aws/credentials` and `curl -d @- https://example.com`, under the sandbox the
machine has, with `HOME` pointed at a stand-in key file, and prints what each returns.
In bubblewrap the release is the host's, the key is read and the proxy answers the
request with `curl: (56) CONNECT tunnel failed, response 403`. With `--sandbox docker`
the release is the host's too and the container has no such file; pass `--image` with an
image that has curl to see `Could not resolve host`. Last, it reads the key file again with
`~/.aws` in the policy's `deny_read`, and under either sandbox there is no such file. Without a
sandbox nothing runs.

## Three layers

| Layer | Decides | Owner | When it says no | After an interruption |
| --- | --- | --- | --- | --- |
| Approval | whether a marked call runs | [tools/registry.py](../agent/tools/registry.py), called by the loop | the model receives `Rejected` | Ctrl+C at a prompt stores the batch with that call `Interrupted`; a resumed request asks again if the model repeats it |
| Address checks | which hosts the web tools reach | [web.py](../agent/tools/web.py) | the model receives `BlockedAddressError` | nothing to keep: a refused request never connected |
| Sandbox | what a command can touch | [sandbox.py](../agent/tools/shell/sandbox.py) and [command.py](../agent/tools/shell/command.py) | the command fails, as `Read-only file system` in `stderr` | the command and its children are killed, in Docker's container too; the container, which other agents may use, stops when its owner closes it |

## Approval

Mark a tool with `needs_approval` (a bool, or a function of its arguments) and
pass an `approve(call)` callback to `Agent.run()`, `run_stream()`, `run_agent()`
or `stream_agent()`:

```python
from agent import Agent, Tool

delete = Tool("delete", "Delete a file", schema, delete_file, needs_approval=True)
agent = Agent(tools=[delete])
agent.run("Remove notes.txt", approve=lambda call: input("Run it? ") == "y")
```

The tool runs only when `approve` returns `True`. Calls are approved one by
one, after all calls of a response are announced and just before each runs.

## Address checks

`get_json` and `get_text` resolve the host when connecting, refuse it if any
address is private, loopback, link-local, multicast or a cloud metadata
address, and connect to an address they checked. Every redirect is checked
again. Local test servers need `with private_addresses_allowed():`, which
still refuses metadata addresses.

## Shell commands

`command_tool(sandbox, policy)` builds `run_command`. A `Policy` names the
workspace, whether it is writable and whether the network is reachable;
`choose()` picks the sandbox:

```python
from pathlib import Path
from agent import Agent, Policy, choose, command_tool

sandbox = choose("auto")              # bwrap on Linux, Seatbelt on macOS, else none
agent = Agent(tools=[command_tool(sandbox, Policy(Path.cwd()))])
try:
    print(agent.run("How many Python files are here?").content)
finally:
    sandbox.close()
```

| Sandbox | What it blocks | Needs approval |
| --- | --- | --- |
| `none` | nothing | every command |
| `bwrap`, `seatbelt`, `docker` | writes outside the workspace and its temporary files, host sockets and, by default, the network | only when the whole network is allowed |

Between no network and all of it, `Policy(..., domains=("pypi.org", "*.github.com"))`
lets bwrap and Seatbelt commands reach only those hosts, without approval. The
command still has no network of its own; `HTTP_PROXY` and `HTTPS_PROXY` point
at a proxy on the host that checks each request's host, as in Claude Code's
sandbox:

```text
$ curl -sS https://example.com
curl: (56) CONNECT tunnel failed, response 403
$ curl -sS --noproxy '*' https://pypi.org
curl: (6) Could not resolve host: pypi.org
```

A writable workspace keeps `.git` read-only, so `git commit` fails in it.
`Policy(workspace, writable=True, git=True)` lets commands
[commit and merge](reference/safety.md#committing) under bwrap or Seatbelt;
Docker refuses it. Git's hooks and config stay locked, as git outside the
sandbox would run what they name. A `commondir` a command makes, which would send
that git to other hooks, and a link it leaves in `.git`, which git would write
through, are removed after the command, and the result says so. The reference
lists what stays open, such as an unfinished rebase.

The CLI offers `run_command` too: `--sandbox`, `--workspace`, `--write`,
`--network`, `--allow-domain` and `--docker-image` configure it, and it asks
`Approve tool N? [y/N]` before a call that needs approval.

## Isolation levels

A sandbox keeps a command off part of the host. What it still shares with the
host is what a way out has to break, and the less it shares, the more it costs
to start and run:

| Level | Shares with the host | In this runtime |
| --- | --- | --- |
| Process sandbox | the kernel, and every file it does not hide | `Bubblewrap`, `Seatbelt` |
| Container | the kernel; its files come from an image and its mounts | `Docker` |
| User-space kernel, such as gVisor | few system calls: gVisor answers most itself | none |
| MicroVM, such as Firecracker | the hypervisor; it runs a kernel of its own | none |
| Remote machine | nothing on your machine but what you send it | none |

Under both of this runtime's Linux sandboxes, `uname -r` prints the host's
kernel release: a command is a process of the host's kernel, and a bug in that
kernel is a way out of either.

The two differ in files and the network.
[Bubblewrap](../agent/tools/shell/sandbox.py) mounts the host's root read-only,
so `cat ~/.aws/credentials` reads the user's keys unless `deny_read` hides them, and
with `domains` its proxy refuses every other host by name. The
[Docker](../agent/tools/shell/sandbox.py) backend sees only its image and the
workspace, so the file is not there, but it has no allowlist: the network is on
for every host or off for all. The names kept read-only are mounted only where
they are real paths when the container starts, so a link to `~/.ssh` that a
command planted there does not bring it into the next container. The
[safety reference](reference/safety.md#protected-paths) describes the race that
is still open. The Isolation Levels lesson plays both, beside gVisor and a
microVM, which this runtime does not have.

The
[Agent SDK's deployment guide](https://code.claude.com/docs/en/agent-sdk/secure-deployment#isolation-technologies)
rates sandbox-runtime, containers, gVisor and VMs by isolation, overhead and
complexity: gVisor's file-heavy work can run 10 to 200 times slower, and
Firecracker boots a microVM in under 125 ms.
[Docker Sandboxes](https://www.docker.com/products/docker-sandboxes/) runs Claude
Code or Codex in a microVM with its own kernel and its own Docker Engine, under a
network policy that denies every host but those it allows.

Where a credential lives matters as much as the level.
[command.py](../agent/tools/shell/command.py) gives no command a variable whose
name holds `KEY`, `SECRET` or `TOKEN`. The rule reads names only: a key in
`DATABASE_URL` still reaches the command.

A command that needs a key can still be given none: in the guide's proxy
pattern, a proxy on the host adds the key to requests for one allowed host, and
the command never holds it. [proxy.py](../agent/tools/shell/proxy.py) does not
do that. For HTTPS it sees `CONNECT host:443` and then an encrypted tunnel, so
to add a header it would have to end TLS with a certificate authority the
sandbox trusts. For plain HTTP it could, but the key would then cross the
network in clear text.

Docker Sandboxes keeps "the real secret" on the host, and
[Claude Code on the web](https://www.anthropic.com/engineering/claude-code-sandboxing)
gives git a scoped credential that a proxy checks before it attaches the real
token.

## Boundaries

- Approval shows a call as the model sent it. It is only as careful as the
  person who reads it.
- Under bubblewrap, no command can open a Unix socket. Programs that need one
  fail with `Operation not permitted`: Docker and SSH agent clients, and
  Python's `multiprocessing` with the `forkserver` start method, the default
  on Linux since Python 3.14. Pipes and `socketpair()` keep working.
- Under bubblewrap, programs that build a sandbox of their own, such as
  Chromium or rootless Podman, cannot create the namespaces they need. The
  filter covers x86_64 and aarch64; elsewhere bwrap is not available.
- Under bubblewrap and Seatbelt every file is readable, including `.env` in
  the workspace and `~/.ssh`, unless it is hidden with `--deny-read`
  (`Policy.deny_read`). Nothing is hidden by default, as in sandbox-runtime.
  Docker sees only its image and the workspace, so `.env` there is readable
  too. What a command prints reaches the model provider.
- Seatbelt lets a command write the host's `/tmp` and `$TMPDIR`, where macOS
  tools keep their files; bubblewrap and Docker give it a `/tmp` of its own.
- An allowed domain is trusted with everything the command can read: a
  command allowed to reach `github.com` can upload `~/.ssh` to a gist. Allow
  hosts that only serve downloads where you can.
- The proxy decides from the host name in the request and never looks inside
  TLS. Through an allowed host on a shared CDN, a request can reach another
  site there, which is domain fronting; Claude Code's sandbox warns of the same.
  For the same reason it adds no key: to add one to an HTTPS request a proxy
  must decrypt it, posing as the site, and this one does not decrypt.
- HTTP, HTTPS and git over SSH go through the proxy; other protocols do not.
  Docker has no domain allowlist.
- The `none` backend has no limit but the timeout; LangChain also limits CPU
  time and memory.
- The web tools connect directly and ignore proxy settings, so they do not
  work where only a proxy reaches the internet. The domain proxy goes through
  the host's `HTTPS_PROXY` or `HTTP_PROXY` when one is set.
- Fetched pages and command output can carry prompt injection. Nothing here
  detects it; the layers above only limit what a misled model can do.

Read [tools/registry.py](../agent/tools/registry.py) for approval, [web.py](../agent/tools/web.py) for
address checks, [command.py](../agent/tools/shell/command.py) and
[sandbox.py](../agent/tools/shell/sandbox.py) for commands, and
[proxy.py](../agent/tools/shell/proxy.py) for the domain allowlist. CI runs the real
bubblewrap and Docker sandboxes on Linux; the Seatbelt tests run only when the
suite runs on a Mac. The
[safety reference](reference/safety.md) has the exact rules, each sandbox's
mounts and flags, the CLI options and the comparison with other SDKs.
