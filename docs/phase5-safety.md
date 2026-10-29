# Phase 5: Sandbox & Safety

Let the model use tools with side effects, within limits: ask a person before
marked calls run, keep the web tools away from internal addresses, and run
shell commands in a sandbox.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.08_safety
```

Scripted replies make three calls in a temporary workspace. Without a sandbox
every command needs approval, and the example's `approve` callback allows
everything but `rm`:

```text
Sandbox: none; every command needs approval
[tool 1] run_command {"command": "echo hello > notes.txt && cat notes.txt"}
  approved: yes
  -> {"exit_code": 0, "stdout": "hello\n", "stderr": "", "timed_out": false}
[tool 2] run_command {"command": "rm notes.txt"}
  approved: no
  -> {"error": {"type": "Rejected", "message": "rejected by user"}}
[tool 3] get_text {"url": "http://169.254.169.254/latest/meta-data/"}
  -> {"error": {"type": "BlockedAddressError", "message": "169.254.169.254 is a link-local or cloud metadata address"}}
answer: run_command exited 0; run_command was Rejected; get_text was BlockedAddressError.
notes.txt still exists: True
```

The model receives the rejection and the refusal as tool results and answers
from them. With `--sandbox bwrap` (Linux, `sudo apt install bubblewrap`) or
`--sandbox docker`, both commands run inside the sandbox without asking, so
`notes.txt` is deleted; the metadata address is refused either way.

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

| Sandbox | Isolation | Needs approval |
| --- | --- | --- |
| `none` | none | every command |
| `bwrap`, `seatbelt`, `docker` | writes outside the workspace, host sockets and, by default, the network | only when the whole network is allowed |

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

The CLI offers `run_command` too: `--sandbox`, `--workspace`, `--write`,
`--network`, `--allow-domain` and `--docker-image` configure it, and it asks
`Approve tool N? [y/N]` before a call that needs approval.

## Boundaries

- Approval shows a call as the model sent it. It is only as careful as the
  person who reads it.
- Under bubblewrap, no command can open a Unix socket, so programs that need
  one fail with `Operation not permitted`: Docker and SSH agent clients, and
  Python's `multiprocessing` with the `forkserver` start method, the default
  on Linux since Python 3.14. Pipes and `socketpair()` keep working. Programs
  that build a sandbox of their own, such as Chromium or rootless Podman,
  cannot create the namespaces they need. The filter covers x86_64 and
  aarch64; elsewhere bwrap is not available.
- Inside a sandbox every file is readable, including `.env` in the workspace
  and `~/.ssh`, unless it is hidden with `--deny-read` (`Policy.deny_read`).
  Nothing is hidden by default, as in sandbox-runtime. What a command prints
  reaches the model provider.
- An allowed domain is trusted with everything the command can read: a
  command allowed to reach `github.com` can upload `~/.ssh` to a gist. Allow
  hosts that only serve downloads where you can. HTTP, HTTPS and git over
  SSH go through the proxy, other protocols do not; Docker has no domain
  allowlist.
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
Next: [Phase 5: Evaluation](phase5-evaluation.md); further extensions are listed
in the [roadmap](../ROADMAP.md).
