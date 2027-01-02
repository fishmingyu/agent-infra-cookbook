# Request routing, extensions and saved configuration

An agent decides its model before building a request. Extensions contribute context,
then context control compacts history if needed, transforms build the final messages,
and read-only checks decide whether to send them. The offline
[request pipeline example](../../examples/48_request_pipeline.py) discovers a tool,
uses it on the next request and restores its activation after reopening a session.

```python
from agent import Agent
from agent.ext.evaluation.observability import Budget, Trace
from agent.ext.scale.skills import Catalog

agent = Agent(
    model="small",
    route=lambda view: "large" if view.usage else None,
    summary_model="small",
    extensions=[Catalog(tools), Budget(20_000), Trace()],
)
```

## One model decision

`route(RouteView)` returns a model name or `None` for the default. Its view has
`default_model`, the caller's `context`, response `usage` and `compaction_usage`.
Container values are read-only snapshots. One decision covers compaction, rebuilt
requests and the one overflow retry. The next logical request makes a new decision.
A recovered prepared generation keeps its recorded decision. `Request.limits` is
the selected model's fixed `ModelLimits`, not a lookup function.

`agent.set_model(name, session=session)` checks that session before accepting a
new default. It compacts when needed; if the remaining view cannot fit, it raises
`ContextLimitExceeded` and retains the previous default. Without `session`, the
check waits until the next session request. `compact_on_switch=True` attempts a
summary whenever `set_model` changes the default to another model. Routing affects one request; it does not
change the default. A run restores settings into its own agent copy, so another
session sharing the configured `Agent` keeps its settings.

`summary_model` selects the transcript summarizer and its input/output limits;
`None` uses the default model. The summary input window and generation window
are planned separately: a smaller summarizer does not shrink the retained
generation budget. Durable jobs freeze both windows for cold revalidation. The CLI
exposes `--summary-model`. A cached-prefix
summary retains the **original request's model**, tool definitions and prefix,
and uses that model's limits. Its transcript fallback uses `summary_model`.
Compaction markers record the summary model used and the context snapshot.

Summary accounting is `AgentResult.compaction_usage`; `compactions` remains a
reading alias for older callers. New evaluation/child records write
`compaction_usage`. `Trial.from_record()` and child-record readers accept the
former saved key. Generation usage remains in `usage`.

## Extension stages

Pass each extension once through `Agent(extensions=[...])`. An `Extension` has a
unique `name`, positive `version`, an `order` (default 50), and a `security` flag.
Equal orders retain registration order. Override only the roles it needs:

| Role | Contract |
| --- | --- |
| `prompt(view)` | Text to append as a named system section, or `None` |
| `tools(view)` | Tools this extension owns |
| `registry(tools, view)` | The registry the request runs with, given the one with every extension's tools added; return it, or one built on it that offers or resolves differently, never one that holds more. Asked again with the registry each hook returns, before the next hook sees it, since a hook may build one, as `McpServers.update()` does: return a registry you already built on as it is |
| `allowed_tools(view)` | Permitted names, or `None` for no additional restriction |
| `transform(messages, view)` | A new list of conversation messages |
| `check(request, view)` | `None` to send, a reason to stop, or an exception |
| `allow_call(call, view)` | `None` to run a tool, or a refusal reason. Not asked for an entry point the registry keeps (`kept()`); asked for the call it resolves to |
| `observe(event)` | Observe dispatch/check, committed tool and compaction events; optionally return an audit entry |
| `initial_state()` | The initial whole JSON state (default `{}`) |
| `request(action, value, state)` | Return the replacement whole JSON state for an owned action |
| `migrate(old_version, state)` | Optional explicit migration of saved state |

`ExtensionView` provides read-only `context`, full canonical `history`, chosen
`model`, fixed `limits`, the extension's own `state`, usage and final
`input_tokens` (`size` is its alias). Checks see a frozen `RequestView`: system, complete messages,
tool definitions, model, parameters and limits. They cannot mutate `Run` or a
live registry. Caller-supplied Python handles remain trusted objects; immutable
views freeze containers rather than trying to clone host services.

The order is:

1. Route and resolve that model's limits.
2. Gather ordered prompt sections and tools once for this logical request.
3. Intersect every `allowed_tools` set, including after legacy hooks. A later
   contribution cannot restore a prohibited name. Each `registry()` is asked
   again after every hook, so the next hook and this intersection see its registry.
4. Prepare context and compact history against the selected model.
5. Apply ordered transforms. If their growth triggers compaction, rebuild from
   the new prepared view and apply transforms again, without stacking old output.
6. Run final checks with context control's calibrated input size, including tool
   schemas. Send, and observe the dispatch. A provider overflow permits one
   compact/rebuild/check/retry, retaining the same route.

Tool guards run before approval and are inherited by nested executors through
`run_guard()`. `after_tool` remains available for provenance and masking. A failed
guard refuses the call; a failed final check stops before provider I/O. Traces
observe dispatches, not every rebuilt request. Compaction observations happen
only after storage succeeds; an observer failure leaves the committed state on
`error.run`.

`Memory`, `Catalog`, `Capabilities`, `Budget` and `Trace` supply adapters when
passed in `extensions`. The CLI uses these roles for memory and MCP discovery;
MCP lists refresh before catalog selection. `Catalog` keeps activation in typed
extension state, so compaction cannot forget a successful discovery receipt.
`Budget` checks spending at the end, after compaction, and leaves the numbers it
checked in the run's audit. Context windows belong to context control. Legacy Hook
APIs still work: changing `request.model`, `Budget(choose=...)` and
`Budget(windows=...)` issue `DeprecationWarning` during this compatibility release.
Move routing to `route` and spending to an extension.

## Owned changes and whole batches

An extension-owned tool can request a state change:

```python
from agent.tools.registry import run_context

run_context().request("skills.activate", ["sql_query"])
```

The action namespace must match the owner. Ordinary tools receive the original
caller context and cannot request extension changes. An owned handler receives a
context proxy with `.request`; `.value` is the original caller object when passing
it to another host API. Mapping access still reads the caller context. Nested
registry execution resets ownership; built-in scope and capability callbacks
receive the original logical context.

Changes are queued while the batch runs. Every call in that batch still uses the
request's original tool registry and committed state. After all results exist,
conversation and whole state records publish in **one session write**. Failure
leaves the previous state authoritative. A failed handler discards its queued
changes. Durable tool checkpoints retain pending state alongside the saved tool
result; recovery restores it without rerunning a known effect and strips the
internal envelope before publishing conversation messages.

## Full session log

`session.get_items()` remains the conversation projection. `get_log()` also
returns these typed configuration entries, in append order:

| Role | Recorded value |
| --- | --- |
| `model` | Default model after a checked switch |
| `context` | SHA-256 addresses for full tool definitions and prompt configuration, plus the chosen model |
| `state` | Extension name and its complete state value |
| `extensions` | Enabled names, versions and security flags |

Prompt snapshots hold the base prompt, ordered extension sections and the final
system text. Canonical finite JSON gives each immutable snapshot its address;
identical content is stored once. JSON session files have an optional snapshots
map; SQLite, durable and branch sessions use a snapshots table. Missing, altered
or malformed referenced snapshots are rejected at the storage boundary.

Configuration is recorded before the first request that uses it, including a
summary started during preparation. Final hook changes update the context
snapshot before generation dispatch. Configuration entries never reach provider
messages, token estimates, transcripts or summaries. Compaction changes only the
conversation projection. Forking or rewinding selects configuration from that
same log point. Branches share immutable snapshots by content address.

A cold `resume()` loads configuration, restores default model/base prompt and
extension state, reconciles the manifest, then validates runtime control.
Reinstall tool functions and extension implementations in Python; serialized
schemas do not restore executable handlers. Pending tool definitions and prepared
requests still undergo their existing exact-policy checks. Current extension
sections replace a frozen view's sections before that check, so a removed section
cannot survive through a prepared-request replay. A new user turn uses
the currently configured base prompt/default and records any changes. Legacy
sessions with no configuration records start with the current configuration.

Changing the extension set while work is unfinished stops with `ConfigError` for
host reconciliation. At an idle new turn, a changed set is recorded and disabled
saved state produces a notice. A version change needs `migrate`, otherwise it
stops. Removing an extension whose saved `security` flag is true requires
`confirm_extension_removal(name, state)` to return exactly `True`; this is a host
callback, not a model tool approval. Disabled state remains in the historical log.

`ControlCheckpoint` owns runtime position, sizing, pending summaries and frozen
prepared requests. Its configuration references point into session records;
prompt/tool bodies are not a second authoritative configuration there.
`RequestJournal` remains optional wire evidence. Session/control recovery does
not require installing that journal.
