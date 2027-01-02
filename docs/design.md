# Design

The cookbook teaches the boundaries of an agent runtime: requests, execution,
storage, context and presentation. Each phase introduces one responsibility and
keeps its implementation available to read.

The [interactive learning path](learning-design.md) is a browser presentation
outside `agent/`. Its deterministic experiments illustrate these contracts;
they do not execute Python tools or provide evidence about a live model. Its
introduction, [Talk to an LLM](../book/learn/request.html), sends each request
to a scripted model in the page, so the book needs no server, key or network;
the page keeps no conversation and executes no tools. Each question links to its
chapter and its source on GitHub. See the [book reference](reference/learning-book.md)
for packaging and local state.

## Layers and ownership

The package is laid out by layer, and each layer imports only from the ones
below it. [test_layers.py](../tests/test_layers.py) fails when a module imports
upward or reaches into another module's private names.

```mermaid
flowchart TD
    CLI[cli: python -m agent] --> Ext[ext: memory, safety, scale, agents, long_running, workspace, evaluation, verification, improve, orchestration, scheduling, recovery, decisions]
    CLI --> MCP[mcp: stdio and HTTP servers]
    Ext --> Runtime[runtime: Agent]
    Runtime --> Loop[loop]
    Runtime --> Context[context: sessions, branches, compaction, configuration, control]
    Loop --> Model[model: client, parsing, streaming]
    Loop --> Tools[tools: registry, web, shell]
    MCP --> Tools
    Context --> Model
    Model --> Vocabulary[errors, messages, http]
    Tools --> Vocabulary
    MCP --> Vocabulary
    Context --> Vocabulary
```

Arrows show imports and calls. Nothing calls up: the loop learns about storage
and compaction only through the hooks the runtime passes it, listed under
[Runtime hooks](reference/agent-loop.md#runtime-hooks), and the runtime learns
about subagents only through its tools and its `inbox`.

| Layer | Owns | Source |
| --- | --- | --- |
| Vocabulary | Error types; typed entries (`notice`, `compaction`, `branch_summary`, `input`) and their model projection; `strict_json()`, which reads stored records back; the shared HTTP opener and error map | [errors.py](../agent/errors.py), [messages.py](../agent/messages.py), [http.py](../agent/http.py) |
| Model | HTTP requests and retries, per-attempt observation and opt-in raw capture, response extraction, SSE accumulation, `respond()`, and separate native typed-decision transport and validation | [model/](../agent/model/) |
| Tools | Schemas, approval, argument decoding and bounded results; the web tools and their address checks; `run_command` and its sandboxes; the workspace file tools and their path checks | [tools/](../agent/tools/) |
| MCP | The protocol client: the handshake, requests matched by id, timeouts, cancellation and restarts; the stdio and Streamable HTTP transports; OAuth; `.mcp.json`; servers started together, or lazily from a cached tool list, and which servers' tools are offered upfront; a server's tools as registry tools, kept current, its resources and prompts | [mcp/](../agent/mcp/) |
| Context | Validated conversation storage and typed configuration records, the SQLite `transaction()` that journals share, immutable branch ancestry, source-bound handoffs, control checkpoints, and the model view with summaries of older turns | [context/](../agent/context/) |
| Loop | One run: model requests, stop rules, sequential tool batches, recording and progress events; the `Request` that hooks change and the tool calls they refuse or rewrite; the ruling of a `done_check` on an answer before it is stored | [loop.py](../agent/loop.py) |
| Runtime | What stays the same between runs, and per run the loop, its session and context control | [runtime.py](../agent/runtime.py) |
| Extensions | Background subagents and tools, and template swarms over the subagents; handoffs over one conversation; agents served and reached over A2A; versioned evaluation; memory and discovery; verified plans and programs; durable approvals, phases, child/input journals, owned descendants, model steps and native decision results; verified swarm dispatch, worker coordination, agent teams, capabilities, budgets, request/response evidence, durable trace carriers, workspace checkpoints and layers; search indexes; always-on agents; prompts and skills kept from scored runs, the instructions that propose a prompt rewritten in turn, and code evolved against a grader out of its reach; coding tasks validated before their trials, with each patch graded on a fresh copy; a command of the application's own that rules on each final answer; outside harnesses driven as worker processes. One package for each kind of work: `memory`, `safety`, `scale`, `agents`, `long_running`, `workspace`, `evaluation`, `verification`, `improve`, `orchestration`, and the untaught `scheduling`, `recovery` and `decisions` | [ext/](../agent/ext/) |
| Presentation | Assembling an agent from options, terminal input, commands and event rendering | [cli.py](../agent/cli.py) |

Tool handlers contain task-specific behavior. The loop calls the registry without
knowing whether a function adds numbers or reads an HTTP response. The CLI consumes
events without owning tool execution. Dependencies stay explicit through function
arguments, constructors and the file loader.

Schema deferral belongs to the function-calling extension, not the MCP protocol.
`Catalog` accepts local tools or a callable reading cached MCP registrations,
keeps named tools resident and derives other selections from conversation
receipts. The CLI refreshes MCP discovery before narrowing model-visible
definitions. With request hooks, automatic context control initially estimates
schemas after selection, then retains the last selected estimate; manual
compaction reserves the configured registry. Native Anthropic inline references
expand searched definitions inside the conversation; this adapter keeps its `tools`
array fixed, returns found definitions in the search result and runs them through
`call_tool`. See [tool discovery and context loading](reference/tool-discovery.md).

When a server starts, and which servers' tools wait for a search, belong to the
MCP layer: `McpServers.start()` starts servers together and leaves a server with
`lazy_start` waiting on a cached list, and `split()` names the servers a `Catalog`
should search. Each call made from a cached definition is checked against the
list the server gives once it starts. See [load servers eagerly or lazily](phase5-mcp.md#load-servers-eagerly-or-lazily).

### Where checks belong

A value is checked once, where it crosses into code that trusts it. Those
crossings are where trust changes or an invariant must hold:

| Boundary | What is checked | Where |
| --- | --- | --- |
| Model output into the program | Response structure, characters cut in half, tool calls, finish reason, a final answer against its output schema and the application's done check | [model/](../agent/model/), [loop.py](../agent/loop.py) |
| Model into a tool | Tool name, JSON arguments, approval; each handler checks its own values | [tools/registry.py](../agent/tools/registry.py) |
| A tool into the world | Public addresses, sandbox policy, the domain proxy, workspace paths and protected files | [tools/web.py](../agent/tools/web.py), [tools/shell/](../agent/tools/shell/), [tools/files.py](../agent/tools/files.py) |
| History into storage | Whole batches, every call with its result, markers between batches | [context/session.py](../agent/context/session.py) |
| A journal's records back into the program | JSON with no key twice and no number that is not finite, then the journal's own digests and shapes | `strict_json()` in [messages.py](../agent/messages.py), and the journals that call it |
| Other processes and servers | Timeouts, retries, cancellation, unreadable answers; requests an A2A server receives; a harness's events, the session id it reports before that id goes onto a command line, and the first word of a reviewer's answer | [model/client.py](../agent/model/client.py), [mcp/](../agent/mcp/), [ext/agents/a2a.py](../agent/ext/agents/a2a.py), [ext/orchestration/harness.py](../agent/ext/orchestration/harness.py), [ext/orchestration/integrate.py](../agent/ext/orchestration/integrate.py) |
| Files and options | tools.json, models.json, .mcp.json, the MCP tool cache, task files, an orchestrator's tasks, its record and its file of asks, CLI options | the loaders that read them |

Arguments from Python code inside these boundaries are not type-checked again;
type hints document them. A setting is still checked when a wrong value would
fail silently, such as `max_turns=0`, which would make no request at all.

### Extension ownership

The [asynchronous-tools extension](phase7-async-tools.md) uses the existing tool
registry and inbox. Wrapped calls produce immediate receipts; completion notices
enter only before a subsequent request. Original guards and approval precede
dispatch. A completion filter owns later result redaction because `after_tool`
sees the receipt. Worker threads never mutate a `Run` or a session. Pending jobs
are pool state, separate from the run record, and do not survive process exit.

The [durable extension](phase8-durable.md) implements `ToolCheckpoint` through a
`DurableSession`. The loop journals validated intent before dispatch, checked
results per call, and recovers a pending batch before requesting another model
response. Session publication atomically retires the pending checkpoint. A
recovered dispatch rebuilds current request policy and retains the original
offered capability boundary. The extension never reaches into loop or session
private state. External effects remain a separate transaction.

The [phase journal](reference/task-phases.md) lives beside that tool journal in
the extension layer. It persists JSON phase state, deadlines, revisions and
results. The host invokes one phase at a time; the callback runs after a durable
running claim and outside the transaction. A sleep ends the invocation. Reopen
does not recover work automatically; interrupted phases require explicit host
recovery and original/current replay consent. Version mismatches block dispatch.
It can compose `DurableSession.submit/resume` without changing the loop, but the
two journals do not share a transaction or reconstruct lost model attempts.

The [phase scheduler](reference/phase-scheduler.md) composes that journal through
public task factories and exact-revision dispatch. Persistent reservations bound
local worker capacity across connections. `DurableTasks.advance` commits an
optional invocation identity atomically with the running claim and started
event; recovery requires that token, not merely revision+1. Every worker opens
and closes its own task connection. Task checkpoints and scheduler receipts
have a separate transaction gap; explicit stopped-owner reconciliation collects
the progress made or uses the task's bounded original/current recovery contract.
Opening, wake and inspection never run or recover phases. Cancellation commits
intent before signaling, while local close only signals/joins invocations.

[Owned dependency waits](reference/dependency-waits.md) extend the same phase
journal with immutable admitted parent edges, parked wait sets, checked
invocation-end evidence and held terminal outcomes. Waits release their handler;
the scheduler's explicit poll publishes settled selections before dispatch.

The selection and next ready checkpoint share one task transaction. Cancellation
alone is not settlement: invocations must end and owned descendants must join.
An owner-aware cycle check includes both wait and live child edges. `TaskGraph`
uses its caller's task transaction and read/save hooks; it invokes no handler.

The `ChildTask` bridge binds real accepted child/model inputs through public
APIs. Those component journals, phase claims, capacity and spend remain separate;
this does not restore a complete mixed-journal graph or provide cross-host work.

[Durable summary jobs](reference/compaction-jobs.md) compose these mechanisms
in the extension layer. Workers receive a frozen source snapshot, plan and
prepared prefix/transcript requests, and own separate child/model records. The job store
commits the child/input binding before model activation. Publication runs
on the source Session's coordinating thread; the context-layer receipt protocol
commits a typed marker and its source-bound disposition together. The enclosing
task checkpoint remains separate. A task write fence serializes publication
against cancellation; known source receipts can be collected after task recovery
without another model request.

The optional [automatic adapter](reference/automatic-durable-summaries.md)
connects Agent thresholds through the context-layer `SummaryDriver` protocol.
The runtime freezes its plan/prefix, records a handle before scheduling,
and collects on the source thread. Version-two model control preserves that
handle and report-consumption state; only an exact owned source receipt can
close the publication/control gap. Prepared generations and pending tool batches
retain their original history point. Arbitrary hook state remains separate work.

`CompactionJobs.jobs()` discovers checked admissions in order, including
terminal outcomes, without running current clients/guards or recovering work.
A host selects the source identity before using guarded continuation;
matching text or a saved result does not grant source publication authority.

The [child journal](reference/children.md) separates persistent membership from
each activation. Accepted inputs queue before host dispatch. Each activation
uses its `DurableSession`; its outcome and parent outbox entry commit together
under a revision fence. The parent inbox uses structured notice ids and durable
session history as acknowledgment evidence. Reads never dispatch work. The host
owns bounded scheduling, current run context and stopping old invocations before
recovery; journal fencing cannot stop external effects.

The [model-step journal](reference/model-steps.md) correlates an accepted
child input with full-history points, generation/summary purposes and physical
response receipts. The runtime's optional `ModelOrigin` carries that identity
through a client factory, never through provider parameters. Summary snapshots
are frozen before worker dispatch. The child journal's `client_scope` binds the
current configured client to its Session and activation revision, ending
before outcome publication. Model-step recovery reuses known output or holds
unknown work; original/current model retry consent and physical attempt limits
remain distinct from child replay, tool replay and token reconciliation.

The [input journal](reference/interactive-inputs.md) belongs to extensions. It
persists immutable user admission, selection prefixes, activation epochs and
history-backed delivery receipts. Its owned DurableSession uses the loop's
`inputs(phase)` seam: steering before a request, follow-up after a final answer
that stands, always after complete tool recovery. Queue acknowledgment and
history are separate transactions; exact receipt/prefix reconciliation closes
that gap. Typed `input` entries start user turns and project without provider
metadata. Recovery fences queue ownership; hosts must still stop old external
execution.

The [child tree](reference/child-tree.md) composes public child/branch journals.
It owns stable ancestry and names, immutable per-input reply targets, one shared
persistent activation pool and target-specific delivery receipts. It reserves
child identities before cross-log admission, binds descendant tools to the
invocation's Event and slot revision, and injects tools through
`ToolRegistry.with_tools` so custom execution policy remains in force. A per-run
inbox override lets ChildJournal bind delivery to its owned DurableSession.
Subtree closure fences admission and caller authority; stopped-owner recovery
reconciles held capacity without inventing usage or external-effect certainty.

The [branch journal](reference/branches.md) belongs to context. Immutable message
nodes retain their original batch boundaries; named cursor writes compare a
pinned head/revision inside the transaction. Branch-summary intents freeze a
source delta and target point before a host model call. Returned bodies are
captured before summary validation, while client observers retain their own
prior admission/accounting responsibilities. Known evidence is recovered without
replay; a missing body stays uncertain. Atomic publication appends one typed
`branch_summary` and updates its target cursor and job together.

A branch summary is context metadata, distinct from a compaction marker or a
user request. Model projection strips its provenance fields and labels the text
untrusted. Resume and compaction use the canonical conversation's meaningful
tail, so notes neither create a new turn nor hide the latest completed answer.
Branch-summary usage lives on its explicit job and configured ledger, not an
unrelated generative Run. Current authority and environment state remain host-owned.

The [swarm dispatch bridge](reference/swarm-dispatch.md) owns fixed persistent
worker reservations and dispatch identities. It consumes public Board readiness,
claim/publication receipts and ChildJournal admission/activation. Each cross-log
handoff is recoverable without a distributed transaction. Model context contains
frozen task/dependency evidence; model output cannot grant publication authority.
The Board alone verifies and releases dependencies. Cancellation/expiry do not
free slots; started work needs explicit recovery after its owner stops. Replay
intersects enclosing task, frozen dispatch and original/current child consent.

The [agent team](reference/agent-team.md) composes the same Board with one
thread and one in-memory Session per teammate. The host binds every sender and
owner; mail reaches a member through the loop's `inbox` before its next request,
or starts an idle member's next run with `Agent.resume`, and is acknowledged only
when the recipient's Session holds its typed `notice` record. A message is never
an approval: teammates' calls are asked from the lead's thread. The team adds
tools through a request hook and `registry.with_tools()`, and the loop and
runtime are unchanged. Its threads and Sessions do not survive a restart; the
child journal and child tree are the durable path.

An [always-on runner](phase22-always-on.md) wakes one agent the way a message
wakes an idle teammate: a schedule tick, an event code puts on it, or a
finished child through `Subagents(on_finish=...)` stores a `notice` with a
`wake` record and resumes the agent on its session, one run at a time. The loop
and runtime are unchanged; the runner owns its queue and clock, and the session
owns everything that survives.

The [harness driver](reference/harness-driver.md) runs no loop of this package.
It starts an outside harness in a process group of its own for one turn, reads
its JSON events through an adapter and returns a `Turn` whose status comes from
those events, never from the exit code. The harness owns its conversation; the
driver keeps only the session id the harness reports, checked before it is
passed back to resume. A worker's log holds the launch before the process and
the end after it, so a turn with no end reads as unknown, and no other turn
starts on that log until `recover()` has closed it. It does once neither a
process nor a process group is found under the id the old turn recorded, or on
the host's word, which a turn that recorded no id always needs.
The log is one worker's transcript: claims, revisions and outboxes stay with the
Board, the swarm dispatch bridge and the child journal.

[`run_tasks()`](reference/worker-tasks.md) puts several such workers on one git
repository. Each task gets a worktree and a branch, at most `cap` turns run at
once on threads, and every decision is made in the calling thread: after a
completed turn it asks git which paths differ from the task's starting commit,
holds them against the task's `writes`, and commits, sends the task back or
refuses it. Its record holds a task's start and its end; the turns stay in
each worker's own log. A worker reaches the orchestrator through one command,
[`ask`](reference/worker-asks.md), which is a file both sides append to: the
worker's process writes a question and ends its turn, and the calling thread
parks the task, frees its slot, and sends the answer as the next turn's
prompt. A question for another task goes to that task's worker once it is
done, as a turn in its session. [`integrate()`](reference/merge-queue.md) then takes the branches of
the tasks that are done, one at a time and in the calling thread: a review by
another harness in a new session, a merge into a branch of the queue's own
that is committed only once the paths it changes are the task's `writes` and
the host's check has passed on it, and, for a candidate that is stopped, one
more turn of its owner with what stopped it.
It keeps no file: a branch with no commit the queue's branch lacks is merged.
A [`Conversation`](reference/harness-conversation.md) is the orchestrator's
own record of questions and answers across several workers. Each harness's
session stays with that harness; the conversation sends a worker the turns
after the last one its session completed, and all of them to a worker with no
session. [`Orchestrator`](reference/orchestrator-agent.md) returns these four as
tools for an `Agent`, the one a person talks to. A tool checks what the model
wrote and calls the function; the task list the model writes is kept in a
file in the form `read_tasks()` reads.

## Three views of one run

| View | Purpose | Lifetime |
| --- | --- | --- |
| Progress events | Show text fragments, announced calls and completed results | Current iterator; consumers may stop reading |
| Session history | Keep user messages, completed assistant/tool batches and compaction markers | Memory or disk, depending on the backend |
| Model context | Select history for the next request, prepend the current system prompt, and let hooks change the request | Rebuilt before each request |

These views have different completion rules. A text fragment can appear before
the response is validated. A `tool_call` event announces a call before execution.
With a session, a `tool_result` event is emitted only after the whole batch has
been handed to storage. Saving display events would lose the recovery rules.
The [event contract](reference/agent-loop.md#event-contract) defines the ordering.

Compaction appends a marker to history. `model_view()` derives the summary and
retained messages without deleting the stored conversation. The runtime then
adds its system prompt. A session also stores typed configuration records (the
model, prompt and tool snapshots, and enabled extensions; see
[Request ownership and session configuration](#request-ownership-and-session-configuration)).
It keeps no failed model attempts, so a saved session is not a complete audit of
every request; the [request evidence journal](reference/request-evidence.md) keeps those.

An automatic summary may reuse a frozen request prefix while running on a
background thread. Its messages and tool schemas are copied before dispatch;
only the session's caller stores the resulting marker. Prefix and fallback
usage belongs to the first collecting run once, and survives a failed store
without another provider request. A cancelled wait leaves that summary pending.

Run the [observation recipe](recipes/observe-and-store.md) to see these views
change during the same offline task.

## Contracts to preserve

1. **Validate before effects.** Check the complete batch's call structure and IDs,
   and the response finish state, before any handler runs. Each handler validates
   its argument values. Calls on the last allowed model turn are left unexecuted.
2. **Record whole batches.** Store the assistant message with all its tool results
   before requesting the next response. When Ctrl+C stops a batch, store it with
   the results that finished and an `Interrupted` result for every other call, so
   each call keeps a result. With a tool checkpoint, persistence succeeds before
   extending `Run.messages` or publishing checked results. Without one, a failed
   save leaves the executed batch on `error.run`, even when storage lacks it.
   An optional tool checkpoint can hold partial work separately; only whole
   batches enter conversation history. This gives
   recovery a complete boundary; it does not
   guarantee exactly-once external effects.
   An answer that a check sends back is one batch with the notice that says why.
   One that is kept although its [done check](phase28-done-check.md) did not
   pass is one batch with its mark, the notice that says so. The mark comes
   first, since a conversation that ends with an answer counts as answered.
3. **Preserve replay data.** Keep the full assistant message, including opaque
   reasoning fields. Normalized display text is insufficient for replay. Only
   half a character, which no session can store, is replaced as the message is read.
4. **Keep execution modes consistent.** Synchronous and streaming runs share one
   loop and produce equivalent completed history for equivalent responses.
5. **Keep persistence explicit.** JSON saves are snapshots; SQLite commits each
   batch. Loading a session never replays tool calls. File-based setup imports
   the configured handler modules.
6. **Call down, never up.** A layer imports only from the layers below it, and
   a lower layer learns about a higher one only through the hooks it is given.
   A run's record lives on its `Run`; an error that stops a run carries it as
   `error.run` instead of copies of its fields.
7. **Keep request changes separate from history.** A hook changes what one request sends; the
   history, the result and errors hold what happened, and the next request is
   built from them again. Tool hooks change history only as the result of the
   call they refused or rewrote. Hooks observe the current run's cancellation
   event, including when a child inherited the parent's thread context. The loop
   checks cancellation after request preparation and before dispatch, including
   an overflow retry. A cancelled summary wait retains even an already finished
   pending result for later collection.

The checks are in [test_loop.py](../tests/test_loop.py),
[test_loop_stream.py](../tests/test_loop_stream.py),
[test_hooks.py](../tests/test_hooks.py),
[test_done_check.py](../tests/test_done_check.py),
[test_session.py](../tests/test_session.py),
[test_compaction.py](../tests/test_compaction.py) and
[test_layers.py](../tests/test_layers.py).

## Extension points

| Goal | Use | Contract |
| --- | --- | --- |
| Add a tool | `Tool`, `ToolRegistry`, or a trusted `config/tools.json` entry | Validate handler values and define its timeout and effects |
| Extend or exchange a request's tool set | `registry.with_tools(tools)`, `registry.holding(tools)` | Keep the source executor, result limit and restricted visibility; do not replace a custom execution boundary with a plain registry |
| Add a storage backend | Subclass `Session` and implement its four methods; override the context report methods to keep it across restarts. A backend that outlives the process also overrides `get_log()`, `put_snapshot()` and `get_snapshot()`: without them a [reopened session](reference/sessions.md#configuration-alongside-conversation) is refused or loses its configuration | Copy returned history, validate batches, and store each batch completely or not at all; serve one caller at a time, in any thread |
| Fork model context and transfer evidence | `BranchJournal`, its pinned `BranchSession` handles and explicit summary preparation/publication | Share immutable complete prefixes; preserve source/ancestor and preparation/publication points; no environment rollback or source tool replay |
| Build another interface | Consume `Agent.run_stream()` or `stream_agent()` | Render progress; let the runtime record session messages |
| Supply scripted model responses | A `ScriptedClient`, as `Agent(client=...)` or a run's `client=` | Its functions return raw Chat Completions JSON for `chat()` and SSE lines for `chat_stream()` |
| Send requests elsewhere | Any `ModelClient`: `chat()`, `chat_stream()` and `context_window()`, which gives the window, optionally `limits()` | Return the raw text an OpenAI-compatible API would send; report a model's limits as `ModelLimits`, `None` where unknown |
| Add news between requests | `Agent(inbox=...)`, returning `notice()` entries | Return each entry once; it is stored before the next request and sent as a user message |
| Own local descendants across branches | [ChildTree](reference/child-tree.md), ChildJournal and BranchJournal | Stable ancestry, shared capacity, current invocation authority and per-input reply destinations; the host owns dispatch and physical-stop recovery |
| Admit steering and later user work | `Loop.inputs(phase)`, supplied per Agent run; [InputJournal](reference/interactive-inputs.md) | One selected input per request; follow-up waits for a final answer that stands; no batch splitting or budget reset |
| Require a person's approval | `needs_approval` on a `Tool`, and `approve=` on a run | Return `True` only for an explicit yes; anything else rejects the call |
| Change what one request sends | A `Hook` with `before_request()`, as `Agent(hooks=...)` or a run's `hooks=` | Return a request built with `replace()`; never change the lists and dicts it holds |
| Guard or rewrite tool calls | A `Hook` with `before_tool()` or `after_tool()` | Refuse with a reason the model can act on; keep the tool message's `tool_call_id` |
| Run one tool through another | A registry whose `resolve(call)` returns another call with the same id, from a hook's `before_request()` or an extension's `registry()`, which is asked before the hooks and again after each one | Never raise; checks, approval, `after_tool` and the audit see the resolved call, the conversation keeps the model's; a registry that keeps an entry point names it in `kept()` |
| Get an answer a program can read | `output_schema=` on a run, then `run.output` | Keep to the keywords the check covers; a model that cannot follow a schema needs a `response_format` of its own |
| Hold each final answer to a check of your own | `done_check=` on an `Agent` or a run: a [`DoneCheck(command, sandbox, policy)`](phase28-done-check.md), or a function from an `AnswerView` to a `Verdict` | Keep the command's files out of reach of the agent's tools; a refused answer costs a turn, and one that still fails in the last round is kept; read `run.check["status"]`, since `content` is never rewritten and only `verified` is a pass; let an answer that claims nothing through |
| Keep facts between conversations | `Memory`, with `memory.tools()` in the registry and `memory.hook()` in the hooks | Give each person a `scope`; persist the id counter across deletions; ask before saves when the model reads untrusted text |
| Tell hooks and tools whom a run is for | `context=` on a run, read as `request.context` and `run_context()` | Pass it on every run, a resumed one too; it is not stored |
| Read and change a project's files | `file_tools(workspace, before_write=..., hidden=...)` | Resolve every path inside the workspace and refuse protected and hidden ones; bound each read and search; replace only text that occurs once |
| Undo the file tools' changes | `Checkpoints(workspace, store)`, its `save` as `before_write`, `mark()` before a run and `close()` after it, `restore()` | Copy each file before its first change in a checkpoint, outside the workspace; changes made by commands, or written into a layer, are not saved; leave what a person changed after the run |
| Keep the file tools' changes apart until a commit | `Overlay(workspace, store)` as `file_tools(..., layer=...)`, then `diff()`, `commit()` or `discard()` | Check paths against the workspace as before, then read through the layer and write to its upper copy outside the workspace; a delete is a whiteout; commit checks every file the workspace changed since the layer touched it before writing any; commands still write the workspace itself |
| Add a sandbox backend | Subclass `Sandbox` and implement `wrap()`, `kill()` if killing the host process group does not end the command at once, and `stop_command()` if it does not stop it at all | Confine writes and network as the `Policy` says; set `isolated` only if it does, `filters_domains` only if it routes `Policy.domains` through the proxy, and `opens_git` to False when a lock `Policy.git` needs would fail a process a command started while that process runs, as Docker's, which hold only paths that exist, fail one left in the container |
| Evaluate an agent | A task file, `load_tasks()` and `run_eval()`, with `grade=` for a grader of your own and `fixture=` for scripted trials | Give every task a check of its answer or a grader, and every task in a file a check; try the grader on agents whose grade is known; name the source in the report, since a fixture run tests the harness, not a model |
| Improve the system prompt from failed trials | `optimize(agent, search, held_out, lineage=...)` and `read_lineage()` | Keep the splits apart and every held-out task out of the proposer's reach; keep a candidate only if every task is scored with it and with the current prompt, search rises and held-out does not fall; write every candidate to the lineage |
| Improve the instructions that write the rewrites | [`improve_proposer(agent, search, held_out, exam)`](phase29-recursive-improvement.md) | Give every proposer the same starting agent and the same rounds; score it on an exam no proposer reads; let the one kept last write the next; report a final score on tasks that chose nothing |
| Keep a skill learned from a run | `draft_skill(trial, staging, grade=...)`, `admit(skill, root, build, held_out, approve=...)` and `Catalog(tools, installed(root))` | Draft only from a trial the environment grader confirms; replay held-out tasks with and without it and refuse a regression, or a task either run left without a score, before asking; show the person the skill's text; never point a Catalog at staging |
| Use tools from MCP servers | `StdioServer`, `HttpServer` or `McpServers.from_file()`, then `tools()` and `resource_tools()` into the registry, and `update()` in a hook; `oauth=` for a server that needs a sign-in | Set timeouts per server; mark a server trusted only if its annotations may decide approval; `close()` when done |
| Load MCP servers eagerly or lazily | `always_load` and `lazy_start` per server, `McpServers(..., cache=ToolCache(path))`, and `split(search, budget=)` to choose what a `Catalog` searches | Decide the split once per conversation; send a call made from a cached definition only if the running server lists the tool as the cache did; honor a server's `ttlMs` and keep a `private` list only for the authorization that fetched it |
| Pass the conversation between agents | A `Role` for each agent in `Handoffs(roles, start=...)`, connected as `Agent(tools=handoffs.tools(), extensions=[handoffs])` | One active agent in extension state, changed only by its transfer tool and visible after the whole batch is stored; its instructions and tools replace the last one's over the same history; the first transfer of a batch counts; bound transfers per user request with `max_handoffs` |
| Serve or reach an agent over A2A | [`A2AServer(agent, name=..., description=...)`](phase26-remote-agents.md) and `RemoteAgent(url)`, which is a child for `Subagents` | Check every request where it arrives and refuse what A2A 1.0 does not allow with its errors; one task at a time per context's Session; treat a remote answer, and its card, as untrusted text; the remote side approves its own calls, so `Subagents(approve=...)` sees none of them; send a token only to the card's origin, over https or loopback; serve on loopback unless the network should reach the agent, with `public_url` for the card when it does |
| Delegate to other agents | `Subagent` entries in `Subagents`, connected as `Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)` | Give each child what it needs in its task; make shared tools safe to call from several threads; pass `approve` to ask about children's calls from the parent's thread; a message to a running child goes through its loop's `inputs`, before its next request; `on_finish` tells code outside the loop that a child stopped; `close()` when done |
| Keep an agent running with no one at the keyboard | [`AlwaysOn(agent, session, task, every=...)`](phase22-always-on.md), `put()` from webhooks, watchers or `Subagents(on_finish=...)`, and `serve()` or `wait()`/`step()` | One run at a time; an event during a run waits for the next and joins it with the others waiting; store each wake as a `notice` with its `wake` record, and the inbox, before `Agent.resume`; keep what a wake could not store for the next one, which only a new event or a tick starts; nothing to store runs nothing; nothing is kept on disk, so durability comes from the session |
| Run one task over a list of items | [`Swarm(subagents)`](reference/agent-swarm.md), its `tools()` beside the subagent tools, with `inbox=subagents.finished` | Check the template and items before any child starts; share `max_running` with every other child; collect each child with `wait()` so no notice repeats it; return one bounded row per item, in item order; cancel the rest on a timeout or a cancelled run |
| Run a lead with named teammates | `Team(board, [Subagent(...)])`, `team.tools()` in the lead's tools and `team.run(lead, prompt, session=...)` | Name members from the Board's workers; deliver mail through each member's inbox before a request and acknowledge it once its Session holds it; ask teammates' approvals from the lead's thread; `close()` when done; nothing survives a restart |
| Overlap tools with inference | `AsyncTools(tools)`, its `tools()` in the parent registry and `finished` as `Agent.inbox` | Preserve original approval and guards before dispatch; consume task receipts and completion notices separately; filter completions, respect dependencies and close the pool; no native token interruption |
| Recover durable tools | `DurableSession.submit(request_id, prompt)`, then `resume(agent)` | Journal intent and checked results; reuse cached output, retry only replay-safe attempts; preserve input admission and whole history atomically; one owner, no external exactly-once guarantee |
| Associate model results with an interrupted input | `ModelJournal.activate_child(...)`, then explicit `recover_child(...)` after stopping the owner | Bind the Session, full-history point and purpose; freeze body/route/policy; retain bounded physical identities and existing observers; hold unknown work without resolving spend or tool authority |
| Restore foreground context decisions | `ModelJournal(..., runtime_control=True)` before the first activation | Persist prefix/fallback and logical turn state; check a prepared generation and a restored last request against current policy, and continue a frozen summary prefix as its model step recorded it; revalidate window and history; keep response, tool and accounting boundaries independent |
| Resume a scheduled task phase | `DurableTasks`, host-installed `Workflow`, `Continue`, `Complete` and `Failed` | Persist phase state and deadline; explicit one-phase advance, bounded safe recovery and revision-fenced host reconciliation; no timer daemon |
| Wait for owned or external task dependencies | `submit(owner=...)`, `Wait`, `wait_record`, `reconcile_dependencies`; optional `ChildTask` bridge | Immutable owner edges, exact selected outcomes, owner-aware cycle refusal, held parent results and checked cancellation joins; component recovery and paid attempts remain independent |
| Dispatch background phases with durable capacity | `PhaseScheduler`, a fresh `open_tasks(cancel)` factory, `poll` and `wake` | Reserve before dispatch; bind the running claim with a task-side token; retain cold slots until explicit stopped-owner reconciliation; keep external effects and model spend independent |
| Schedule durable summaries and publish on the source owner | `CompactionJobs.prepare/poll/recover/apply`, source publication protocol | Freeze both stages and child/input ownership; retain known model evidence; atomically commit source marker plus receipt under a task cancellation fence; preserve independent accounting |
| Reconstruct final model request bodies | `RequestJournal.observer(...)` as a supported client's `on_attempt` | Persist body and attempt evidence before dispatch; keep physical retries in a logical series; separate transport facts from usage validation and recover without replay |
| Preserve native decision results | `DecisionJournal`, `DecisionDefinition` and native complete-body capture | Freeze input/taxonomy; save raw response before observers; recover under a revision fence without replaying known outputs; keep usage reconciliation and tool authority separate |
| Persist a child's accepted work and results | `ChildJournal`, `ChildDefinition`, bounded host dispatch, `inbox(parent_session)` | Stable membership, ordered inputs and one active input per child; conservative recovery and revisioned outcomes; acknowledge outbox ids after durable parent storage |
| Trace cold workers and physical attempts | `TraceJournal`, `TraceHook` and a wrapped `on_attempt` observer | Save parent carriers before new child admission; bind retries to one logical series; keep shared-work links distinct; trace recovery never replays work or settles budgets |
| Dispatch verified dependent work | `swarm_dispatch.Swarm` over `Board` and `ChildJournal` | Persistent slot capacity, recoverable claim/admission/publication receipts and exact child inputs; join before release, intersect replay consent and keep unknown effects blocked |
| Drive a harness as a worker | [`Worker(harness, cwd, log)`](phase27-orchestration.md) with `ClaudeCode`, `Codex`, `Antigravity`, `Cookbook` or `Scripted`, its `send()`, `interrupt()` and `recover()`; `drive()` for one turn | One process for each turn, the prompt on standard input; only a final event completes a turn; keep the session id the harness reports and resume it; interrupt the whole process group; never start a turn while the end of any turn in the log is unknown |
| Run tasks on one repository, a worker for each | [`run_tasks(tasks, repo, root, worker, record)`](reference/worker-tasks.md) with `Task` and `read_tasks()`; `on_change` for each turn that starts and each task that ends | A worktree and a branch for each task; after every completed turn, hold the paths that differ from the task's starting commit against its `writes`, and commit only when none is outside; never merge into the branch the repository has checked out; write a task's start and its end to the record before going on |
| Let a worker ask and go on from the answer | [`Asks(file)`](reference/worker-asks.md) with `mcp()`, `program()` and `env()` for the harness, `answer()` for the host, and `run_tasks(asks=...)` | The worker asks and ends its turn; park the task and free its place; send the answers as the next prompt in the same session; mark an answer delivered only once that turn completed; compare paths only after a turn with nothing asked; send a question for another task only to a worker whose task is done |
| Merge the branches of tasks that are done | [`integrate(tasks, repo, root, worker, check)`](reference/merge-queue.md) with `review` for a reviewer's `Worker`; `on_change` for each station and each end | One candidate at a time; run the check on the merge before it is committed, and reset the queue's worktree before each merge; send what stopped a candidate to its owner's session, never repair it; hold the paths each merge changes against the task's `writes`; merge into the queue's branch only, never into the one the repository has checked out; a review starts a new session each time |
| Pass one conversation between harnesses | [`Conversation(file, workers)`](reference/harness-conversation.md) with `send(name, question)`, `prompt()` and `cursor()` | Record a turn after it has ended, whichever harness ran it; carry only completed turns, and only those after the last turn the worker's session completed; a worker with no session has seen nothing; bound what is carried and say how many turns were left out; one turn at a time |
| Let an agent decide what the workers do | [`Orchestrator(repo, root, worker, tasks, record)`](reference/orchestrator-agent.md) with `asks`, `check`, `review` and `talk`; its `tools()` for the lead `Agent` | The tools decide nothing: each checks the model's arguments, calls `run_tasks()`, `Asks.answer()`, `integrate()` or `Conversation.send()` and returns the result; keep the task list in a file; offer a tool only when what it needs was given; reach the person by ending the run |
| Change startup settings | Pass constructor arguments or `Agent.from_files()` overrides | Explicit values replace defaults; file loading is opt-in |
| Evolve code against a fixed grader | [`Search`](phase24-evolve-programs.md) over an `Archive` or a MAP-Elites `Elites` grid, with an `Evaluator`, its `Stage`s and `apply_diff`; `run(ledger=...)` for an allowance | Run every candidate in its own directory under a sandbox; grade in the host process from what the run printed, never from a file it wrote, and refuse a score that is nan or infinite; keep the grader's files, the lineage and the ledger in `hidden`, under a sandbox that can hide them; record every child in the lineage; compare searches at equal tokens; a fixture tests the harness, not a model |

The current transport speaks Chat Completions. Supporting another native protocol
needs a `ModelClient` that translates requests, responses, streams and errors to
that text. Compaction decides what the stored history becomes; hooks change only
what one request makes of it.

## Advanced extension contracts

The next mechanisms remain in `agent/ext/`. The loop knows only public hooks,
registry execution and `Run.audit`; it imports no extension module.

The registry's `perform()` returns a `ToolExecution`: the message and whether the
call failed or was truncated, independent of bounded text. It goes through a
registry's `execute()` override, so the loop and nested executors keep a custom
registry's boundary.

Nested executors pass `run_cancel()`, `run_context()` and `run_guard()`: an inner
call passes the executor's own check, then the running call's `before_tool` hooks.
Approval is never inherited: an inner call that needs it is refused unless the
executor has its own approver. Inherited request guards are bound to their
owning thread. Nested calls from a background worker are refused before any
inherited hook or executor check runs; start a child run with its own hooks and
record when background orchestration is needed.

| Mechanism | State and boundary |
| --- | --- |
| Skills/discovery | Bounded trusted files; what each request may call, from the successful searches in its conversation; only within current permissions |
| Plans | One owner, fixed DAG, verified prerequisite release, explicit bounded revision; no external rollback |
| Retrieval | Scoped SQLite revisions, provenance, expiry and tombstones before lexical ranking |
| Programs | Whole supported AST preflight; instruction/call/data budgets; no ambient Python execution |
| Approvals | Exact-call decision and release of not-started attempt in one journal transaction; trusted host resolution |
| Coordination | Bound workers, immutable dependencies, journaled claims and optional leases; persisted verification requirement, explicit uncertain-effect reconciliation and atomic artifact/task/attempt settlement |
| Capabilities | Trusted context chooses authority; argument checks precede effects; provenance is not enforcement |
| Workspace checkpoints | A copy of each file before its first change through the file tools, outside the workspace and written before the write; restore plans every step first, checking each name and copy as a write is checked against the state the earlier steps leave, follows no link, then writes each file once; a file a person changed between runs or after the last one keeps that change, as long as the app closes a checkpoint after each run; one process, any threads, one lock per store, kept where commands cannot write; command writes, and writes into a layer, are not saved; [checkpoints.py](../agent/ext/workspace/checkpoints.py) |
| Evaluation | Run-local audit, JSON environment snapshots after cleanup, independent graders and explicit usage estimates; a standard error that counts each task once, and each failed trial named by its record |
| Benchmark tasks | Each task validated before any trial (FAIL_TO_PASS fails and PASS_TO_PASS passes on the snapshot, the gold patch passes on every run, an empty patch does not resolve) and a rejected one never scored; the patch is the workspace against the snapshot, applied without its test files to a fresh copy outside the workspace with the hidden tests added, and run by the grader's own runner in the sandbox; an audit of the diff for what tests cannot see; [resolve.py](../agent/ext/evaluation/resolve.py) |
| Done checks | The application's command, under the sandbox it chose, on each final answer before it is stored; only the command's own exit code rules, and a check that could not run is no pass; rounds read from the stored conversation, so a resume goes on counting; the record of each ruling in `Run.audit`, and on `Run.check` unless the check only observes; [gate.py](../agent/ext/verification/gate.py) |
| Prompt optimization | The model proposes, `run_eval` on a fixed search and held-out split decides: kept only if every task has a score with both prompts, search rises and held-out does not fall; the proposer reads search failures alone; every candidate appended to a JSONL lineage; the agent's prompt restored; [optimize.py](../agent/ext/improve/optimize.py) |
| Proposer improvement | The version kept last writes the next instructions; each version starts from one agent, with the same splits and rounds, and is kept only if its agent passes more of an exam no version reads; the model and the tasks are the application's, and the rule is fixed in the code; [proposer.py](../agent/ext/improve/proposer.py) |
| Skills from experience | Drafts only from passed trials the environment grader confirms, into a staging root no Catalog reads; admission replays held-out tasks without and with the draft, refuses any regression, or a task without a score from both, before asking, then asks, with the skill's text, through the registry's approval rule; a Catalog reads only the admitted root; [experience.py](../agent/ext/improve/experience.py) |
| Decisions | Native closed questions and complete-body hooks in the model layer; host-owned abstention, labeled evaluation and durable response/result journal in extensions; no implicit action authority |
| Shared allowance | SQLite scope, atomic pre-dispatch reservations, cumulative usage lower bounds and revision-fenced host reconciliation; [budget.py](../agent/ext/evaluation/budget.py) |
| Response evidence | Outermost model observer; raw JSON/timed SSE before parsing; whole-payload and extent checks, complete-only exact-request offline replay, independent accounting and explicit stopped-owner revision recovery; [responses.py](../agent/ext/recovery/responses.py) |
| Model-step continuation | Child/input and Session binding, full-history/purpose identity, physical response linkage and explicit bounded recovery; reuse known output through current guards, keep tool checkpoints/accounting independent; [model_steps.py](../agent/ext/recovery/model_steps.py) |
| Durable summary publication | Frozen source/model requests, committed child/input binding, coordinator-only source publication and atomic source disposition; the final task checkpoint and physical accounting remain separate; [compaction_jobs.py](../agent/ext/recovery/compaction_jobs.py) |
| Automatic durable summaries | `SummaryDriver` binds runtime thresholds to independently owned jobs; versioned model control saves handles before scheduling and reports before publication; [background.py](../agent/ext/recovery/background.py) |

The [request evidence journal](reference/request-evidence.md) is an opt-in
extension at the model client's admission seam. It freezes final JSON bodies
and physical-attempt facts without changing conversation history or the next
request. The model layer owns optional series/outcome notifications and retries
only physical transport failures. The extension owns storage, bounded evidence,
body reconstruction and revisioned host recovery. Accounting and transport
notifications are both attempted; their independent journals do not share a
transaction, and neither replays a failed audit write automatically.

The [trace journal](reference/tracing.md) owns durable span identities, bounded
parent carriers and shared-work links. Its admission wrappers use a new-input-only
`ChildJournal.before_admit` callback under the child admission lock; trace storage
commits first and can retain an orphan intent if child admission fails. Activation
pins the expected input and restores its original parent without changing current
authority. The model layer sees only existing attempt observers. Trace, request
and budget writes remain separate transactions, with independent outcome callbacks.
Trace recovery fences evidence only, never execution or allowance ownership.

`Run.audit` contains control metadata separate from context/history. Model-visible
conversation batches remain complete. Trial records may retain this audit and
application-observed environment state; grader errors remain errors. A stable
configuration-prefix hash does not prove provider cache use. The run-local
`Budget` hook includes known summaries but not unresolved children or earlier
processes.

`TokenLedger` instead owns a persistent scope shared by explicitly
bound clients. The model layer's `on_attempt` callback admits each physical
dispatch, including retries, without importing budget policy. Raw request
messages and keys do not enter the ledger. Summary usage is charged when its
request finishes, independently of later collection into `Run.compaction_usage`.
Native decision clients bind the same observer explicitly. Complete raw usage
is recorded before answer validation or post-I/O cancellation; a malformed
answer does not erase token use. A truncated HTTP error excerpt cannot establish
final usage, even if its prefix is valid JSON. The vocabulary's bounded request
also limits refused redirect bodies without forwarding credentials.

An unstarted reservation may be released; started or incomplete requests retain
uncertainty until trusted host reconciliation. Streaming observations persist
their highest valid lower bound; contradictory reports cannot reduce it. Host
recovery advances the receipt revision before any new resolution. Receipt
fencing protects the ledger, not an already running provider. Admission uses
estimates, so actual usage above a reservation remains recorded in full.

The [decision client](../agent/model/decisions.py) has its own native request and
result vocabulary. It is not a `ModelClient` pretending a closed decision is a
generated assistant response. [ChoicePolicy](../agent/ext/decisions/decisions.py) consumes
validated answers and returns a route or explicit review fallback; existing
capability checks and approval still precede effects. Decision usage stays on
its `Decision`, separate from generative `Run.usage`; shared admission and token
accounting live in the bound ledger. The decision journal supplies persistent
native outputs; request evidence supplies frozen request bodies. Automatic
workflow restoration and live calibration remain explicit roadmap work.
Generative response capture and model-step association have their own contracts
below; neither is a native decision workflow adapter.

The [decision-result journal](reference/decision-results.md) owns immutable
decision admission, numbered attempts, raw-response capture and typed-result
recovery in the extension layer. The native model client supplies complete-body
capture and per-call observation hooks without importing storage. Capture and
accounting are independently attempted before semantic validation and post-I/O
cancellation; final publication rechecks cancellation after acquiring its write
lock. Job revisions fence late publication while immutable old-attempt responses
remain inspectable. Result, request and token journals have separate transactions.

The [swarm scheduling contract](reference/swarm-scheduling.md) keeps dependency
readiness and lease recovery in `Board`. A claim commits its attempt before
dispatch; publication rechecks ownership/deadline after an independent verifier
and atomically settles artifact, task and attempt. Expiry advances a revision
fence, returning unsafe work to an uncertain state until host reconciliation.
Workers cannot invoke recovery or resolution through their tools. A cancellation
records the request and fences publication; it does not assert process cleanup.
The host still owns bounded dispatch, worker lifetimes and each child's Session.

### Response, model-step and context recovery

Generative response retention belongs to `agent/ext/recovery/responses.py`. The model
layer calls optional receipt capture methods and contains no journal policy.
Capture errors still offer received usage and terminal facts, preserving the
first callback failure. `chat_body` owns Chat Completions streaming defaults;
HTTP, observed scripted requests and offline replay use the same construction.
Replay is finite and host-selected, checks the frozen request and has no network
or accounting fallback. The current loop validates output and guards tool
calls. It neither restores a workflow automatically nor settles past spend.

`ModelJournal` adds automatic result selection for a recovered durable child
input. It uses the client's public `with_observer` seam to wrap current admission,
without changing shared clients. Complete stored output is parsed again through
the ordinary runtime. A changed effective request holds at the saved point;
unknown prior model work blocks fresh dispatch for that input. Physical attempt
caps survive restarts and intersect current limits. Full scheduler, background
and arbitrary hook state, environment restoration and cross-host ownership
retain separate contracts. `Run.audit` records model dispatch/replay metadata, while
Run usage describes the consumed result and the independent ledger owns spend.

The [context checkpoint contract](reference/context-recovery.md) belongs to
`context/control.py`; its SQLite owner is the model-step extension. The runtime
supplies versioned state through `ModelOrigin.control`, and model-step admission
stores that state and its logical model position in one transaction. A mode
intent precedes first activation. Restore verifies configuration, history,
occurrence positions and complete assistant publication before assigning the
Loop its remaining generation-turn budget. The optional client factory binds
this checkpoint to the Session, never a serialized run context.

`Loop.prepare_request` rebuilds current policy without dispatch. `continuing`
defers input selection/inbox delivery for an already prepared generation;
`on_response` commits newly received metadata before tools; `on_history` runs
after whole-batch publication and Run.messages update. Their storage failures
stop the run, including overflow recovery. The runtime restores frozen
prefix/fallback plans and preserves later notices or a newer marker. Run
metrics remain invocation-local; its audit exposes the durable logical position.
Child activations leave idle follow-ups queued for a new `ChildJournal.send`
input, preserving one conversation answer and outcome per accepted input.

### Request ownership and session configuration

The [ordered pipeline](reference/request-pipeline.md) assigns each decision one
owner. The loop selects a route before preparation and invokes extension roles;
context control owns compaction and the final calibrated input estimate. Checks
observe immutable final requests. Extension allow sets intersect after all
contributions and legacy hooks. Rebuilding applies transforms to the new prepared
view, while retaining the same route and ordered prompt/tool contributions.

Extension implementations are registered once; mutable extension state belongs
to `Run.extension_state`. Only an extension's owned tool may queue a namespaced
state action. The runtime publishes whole replacement states with the complete
tool batch in one session transaction. Tool journals retain unpublished state
alongside a saved result so restarting does not lose an activation or rerun a
known effect. Traces observe dispatches and committed changes.

The context layer owns typed configuration records and immutable snapshots.
`get_log()` is authoritative history; `get_items()` and `model_messages()` are
conversation projections. Compaction never removes model, context, extension or
state records. Runtime restoration precedes control validation. Control records
reference session configuration and retain frozen paid/pending request positions;
they do not independently own the system prompt or tool catalog. Extension set
changes during unfinished work stop for reconciliation, version changes require
migration, and removing a security extension needs an explicit host callback.

## Lessons from DSH and Pi

These lessons come from a review on 2026-10-13 of DSH at `d743267` and Pi at
`db6497c`, linked below. Neither project is a dependency of this cookbook. The
[gap audit](frontier-harnesses.md) compares later pins, of 2026-11-04, contract
by contract, and [agent swarms](agent-swarms.md#how-the-harnesses-implement-them)
compares multi-agent features at the commits read on 2026-11-25.

- **DSH: name the owner and extension point.** Its architecture distinguishes
  services, providers and consumers, with separate durable session events and
  live agent events. We apply that distinction to the module map and event
  contract above. Our extension surface remains ordinary Python interfaces;
  plugin mounting and unloading are outside the current implementation.
  [DSH architecture, d743267](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/architecture.md).
- **Pi: explain the message flow and event lifecycle.** Its agent core documents
  context transformation, conversion to model messages, and ordered progress
  events. The corresponding cookbook mechanisms are `model_view()`, request
  construction and the streaming iterator. Their schemas and policies differ;
  these are comparable responsibilities, not interchangeable APIs.
  [Pi agent core, db6497c](https://github.com/earendil-works/pi/blob/db6497c3d9c33258947fd8ae22973ac26278abdb/packages/agent/README.md).
- **Pi: preserve history when reducing context.** Compaction stores a summary
  entry and derives subsequent requests from retained history. Our marker uses
  a message count over linear history. [Branches](reference/branches.md) add
  immutable forks, and the loop's `overflow` hook compacts and resends a request
  the API refused as too large ([agent loop](reference/agent-loop.md#runtime-hooks)).
  [Pi compaction, db6497c](https://github.com/earendil-works/pi/blob/db6497c3d9c33258947fd8ae22973ac26278abdb/packages/coding-agent/docs/compaction.md).

## Criteria for the next phase

The [gap audit](frontier-harnesses.md) compares the runtime on `main` at
`640024a` (2026-11-05) with Pi, Pi Durable and DSH sources pinned on 2026-11-04.
It lists what is present, partial or absent, and has no rows for phases 18 to 29.

A new capability should identify its owning layer, inputs, outputs, state and
failure behavior. Its example should run offline, show an expected result, and
exercise the existing loop through an explicit interface. State changes should
specify what survives interruption and what the next model request receives.

The [roadmap](../ROADMAP.md) put task evaluation and execution boundaries
before subagents and MCP. A task evaluation must report the scenario,
model or fixture, expected outcome and request budget; passing protocol tests
alone does not establish live model quality.

