# Context engineering

An agent fails most often because the model did not get what it needed: the
right instructions, the right tools, the right facts. Context engineering is
deciding what each request sends, what each tool may see and do, and what is
kept between requests and conversations.

[The agent loop](phase3-agent-loop.md) and [Context and sessions](phase4-context.md) already fix most of it once
per agent: a system prompt, a tool registry, the conversation and its summaries. This chapter makes it depend on the
run. A `Hook` changes one request, or refuses or rewrites one tool call, without
changing what the run records; a run's `context` tells the hooks and the tools
who and what the run is for.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.12_context
```

One hook, `Guard`, runs at the three places the loop calls it; then the same
task runs with no hook. Scripted replies print the system prompt each request
carried:

```text
hooks=[Guard()]:
  request: system 'You manage files. The user prefers short answers.'
  request: system 'You manage files. The user prefers short answers.'
  answer: API_KEY=[key masked] | {"error": {"type": "Refused", "message": "config.env may not be written"}}
  stored: ['user', 'assistant', 'tool', 'tool', 'assistant']
  files: {'config.env': 'API_KEY=sk-live-1234'}
hooks=[]:
  request: system 'You manage files.'
  ...
  answer: API_KEY=sk-live-1234 | wrote config.env
  files: {'config.env': 'API_KEY='}
```

`before_request` added a fact the application knows to both requests, and the
stored history holds none of it. `after_tool` masked the key in the result of
the read, so the model never read it, and `before_tool` refused the write to
`config.env` before it ran. With no hook, the model read the key and the
config was overwritten.

## What a request is made of

Before each model request the loop builds a `Request`:

| Field | Holds | By default |
| --- | --- | --- |
| `system` | the system prompt | the agent's `system_prompt` |
| `messages` | what the model sees of the conversation, as chat messages | the session's view, compacted when needed |
| `tools` | the tools offered, a `ToolRegistry` | the agent's tools |
| `model` | the model to ask | the agent's model, or the one `route` chose |
| `params` | fields for the request body, such as `temperature` or `response_format` | the run's parameters |
| `run` | what the run has done so far: its history, usage and models | |
| `context` | what the caller passed as `run(..., context=...)` | None |
| `system_message` | the system message as the caller gave it, sent while `system` is unchanged | |
| `recovery` | true when the loop only finishes a recorded tool batch: the hooks run and no request is sent | false |
| `limits` | the limits of the model asked, a `ModelLimits` | what its [lookup](reference/sessions.md#model-limits) gives |

Each hook's `before_request(request)` returns the request to send, usually with
`dataclasses.replace`. The change lasts for that request only: the next one starts
again from the history, so whatever a hook adds is added again or not at all.

```python
from dataclasses import replace
from agent import Agent, Hook

class ReadOnly(Hook):
    def before_request(self, request):
        fact = "The user prefers short answers."
        return replace(request, system=f"{request.system} {fact}", tools=request.tools.only(["read_file"]))

agent = Agent.from_files(tools=TOOLS, hooks=[ReadOnly()])  # read_file and write_file
agent.run("Tidy the drafts.")
```

What a hook may change, and what for:

- **The system prompt**, from the person, the stage of the conversation or the
  environment the agent runs in.
- **The messages**: add a reminder at the end, where the model attends to it
  most, such as the files attached or the rules of a jurisdiction. Build a new
  list; the messages you are given may be the run's history.
- **The tools**: `request.tools.only(names)` offers fewer, so the model is not
  tempted by tools it may not use and the request is smaller. A call to a tool
  the request did not offer is answered as an unknown tool and never runs.
  `only()` raises `ValueError` for a name it does not know, since a misspelt name
  would quietly offer one tool fewer.
- **The parameters**, such as `response_format` or `max_tokens` for this request.

The model is not a hook's to change. `Agent(route=...)` picks it before the
request is built, such as a larger one once the conversation is long, so
compaction plans for that model's window; see
[Decide, assemble, then check](#decide-assemble-then-check). A hook that changes
`request.model` still works, with a `DeprecationWarning` that names the hook. The
run records the model that answered each request.

Hooks run in the order given, each on what the one before returned. Session runs
compact before the hooks run: compaction decides what the history becomes, and
the hooks decide what one request makes of it.

After the hooks, the runtime estimates what they added, or took away, against
the view it checked. When a long reminder takes the request past `compact_at`,
it summarizes older history to make room and runs the hooks again on the smaller
view. The output a hook asks for with `max_tokens` or `max_completion_tokens`
counts toward that check, so raising it can start a summary too. The room a
hook's additions and that output take is then left free when the summary's
budget is planned.

## Keep the prefix stable

A provider that has just read a request keeps it for some minutes. When a later
request to the same model starts the same way, the provider reads that start,
its prefix, from its cache, for less money and sooner. The match runs from the
first token, so it ends where the request first differs, and everything after
that is read again, even text the provider has seen before. A request is read
in this order: the tool definitions, the system prompt, then the messages.

The runtime only appends to a conversation: each batch is recorded after the
last one, so each request starts with the whole of the one before. What cuts
the prefix short is a change near the start:

- anything that changes in the system prompt, such as the time, including what a
  `before_request` hook writes there, since hooks run for every request;
- tool definitions added, removed or listed in another order, since they come first;
- another model, since each model has a cache of its own;
- a compaction, which puts a summary where the old turns were: from the summary
  on, the request is new to the cache.

The offline example simulates a provider with a prefix cache and asks the same
three July questions in four conversations:

```bash
uv run python -m examples.55_prompt_cache
```

```text
A stable system prompt
  request 1  1,185 tokens      0 cached
  request 2  1,576 tokens  1,185 cached
  request 3  1,621 tokens  1,576 cached
  ...
  uncached   2,354 tokens in all
The time at the top of the system prompt
  request 1  1,199 tokens      0 cached
  request 2  1,590 tokens  1,046 cached
  request 3  1,635 tokens  1,046 cached
  ...
  uncached   5,863 tokens in all
The time at the end of each new message
  request 1  1,200 tokens      0 cached
  request 2  1,606 tokens  1,200 cached
  request 3  1,666 tokens  1,606 cached
  ...
  uncached   2,459 tokens in all
A conversation that compacts
  ...
  request 4  2,112 tokens  1,621 cached
  summary    1,788 tokens  1,606 cached
  request 5  1,845 tokens  1,163 cached
  request 6  2,038 tokens  1,845 cached
  uncached   3,169 tokens in all
```

With a stable system prompt, each request reads the one before it from the
cache. With the time at the top of the system prompt, only the 1,046 tokens of
tool definitions before it are cached, in every request. With the clock at the
end of each new message instead, each request again reads the one before it from
the cache. After a compaction the cache covers the tools and the system prompt,
and the summary and the turn it keeps are read again once.

The summary request itself comes mostly from the cache. With
`summarize_with_prefix=True` the runtime builds it with
[`prefix_summary_request`](../agent/context/compaction.py), which resends the
last request as it went out, up to the first message the summary keeps, adds
what was stored since, and puts the instruction after it. That is why the
summary request (1,788 tokens) is shorter than the request before it (2,112): it
stops where the kept turn begins.

Put what changes at the end. [Claude Code](https://code.claude.com/docs/en/prompt-caching#how-the-cache-is-organized)
keeps its stable layers first and sends what changed as text in the next
message instead of changing its system prompt. [Codex](https://openai.com/index/unrolling-the-codex-agent-loop/#performance-considerations)
appends a message rather than editing an earlier one, and once lost the cache
by listing MCP tools in an order that changed.

The example's `EndClock` does this for the time. It writes the time at the end of
each question as the app asks it, and at the end of each tool result in
`after_tool`, whose message is the one the history keeps. An earlier time is
never changed, so nothing already sent is read again. A `before_request` hook
that appended the time would not do: what it writes is in one request only, so a
provider that caches up to the end of the last message would save a start that
the next request does not share. The example does not show this. Its cache
compares message by message, and with such a hook leaves 2,498 tokens uncached.

A model told that time matters and shown a clock finishes sooner. [Anthropic](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence#show-the-model-elapsed-time)
told a Claude Opus 5.5 agent that time matters and ended the newest message of
every request with the elapsed time, such as `[elapsed 252s]`, leaving the
earlier ones in place. On the typical task of a research benchmark, DRACO, it
took 47% less time at 60% lower cost, and its average score was 4.1 points
lower. On the two other benchmarks the typical task took 14% and 7% less time.
The measurement is Anthropic's own, from 24 September 2026.

A run keeps each response's usage in `run.usage` and each summary request's in
`run.compaction_usage`; a provider that caches reports the cached part as
`prompt_tokens_details.cached_tokens`, which
[the example](../examples/55_prompt_cache.py) reads.

The simulation counts whole parts, and caches nothing under 1,024 tokens, the
least OpenAI's newer models cache. A real provider caches up to a breakpoint,
not part by part:

- [OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching) caches
  without being asked. From GPT-5.6 its breakpoint is the end of the latest
  message, and a request may add breakpoints of its own. Earlier models place
  them at fixed intervals and report cached tokens rounded down to a multiple
  of 128.
- Claude caches only up to a `cache_control` breakpoint the request sets: on a
  block or, for automatic caching, once at the top level of the request. A
  change to the tools
  [invalidates](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#what-invalidates-the-cache)
  the cached system prompt and messages too, as a change to the system prompt
  does the messages.

This runtime's client speaks Chat Completions and sends no `cache_control`, so
the cache it benefits from is the provider's automatic one.

## Guard and rewrite tool calls

`before_tool(name, arguments, request)` sees each call that would run, with its
arguments decoded, before approval is asked. It returns None to let the call go
on, or a reason to refuse it; the model then gets
`{"error": {"type": "Refused", "message": reason}}` and the tool does not run.
Calls to unknown tools and calls whose arguments are not a JSON object never
reach it: they fail as before. The arguments are the model's, not yet checked
against the tool's schema, so a guard checks the types it relies on.

`after_tool(call, message, request)` returns the tool message to record, such as
one with secrets masked. It sees every result, failures included, and what it
returns is what the history keeps and the model reads.

```python
import re

class Guard(Hook):
    def before_tool(self, name, arguments, request):
        if name == "write_file" and arguments.get("path") == "config.env":
            return "config.env may not be written"
        return None

    def after_tool(self, call, message, request):
        return {**message, "content": re.sub(r"sk-[\w-]+", "[key masked]", message["content"])}
```

A tool hook that raises refuses the call, or replaces its result with the error:
a guard that fails lets no call through and a mask that fails no secret, and the
batch is still recorded whole. A hook refuses; it cannot approve. A call marked
`needs_approval` that a hook lets through still asks `approve`. Use [sandboxes](phase5-safety.md) to contain what
a command may do; a hook that inspects arguments is a policy, not a boundary.

For [background tools](phase7-async-tools.md), `after_tool` sees the receipt
that says the task started, not the result that comes later. To mask that
result, pass `AsyncTools(..., filter_result=...)`, which runs before the result
is kept or delivered. A task still running cannot change a request already sent,
and its call has passed the request's tool guard and approval first.

A [done check](phase28-done-check.md) is a command of the application's own
that rules on a final answer. When the answer does not pass, what the command
printed reaches the model in a notice. No tool hook sees it, so the command
should print no secret.

## Pass the run's context

`run(prompt, context=...)` hands one object to every hook, as `request.context`,
and to every tool while it runs, through `run_context()`:

```python
from agent import run_context

def write_file(path: str, text: str) -> str:
    person = run_context()
    ...
```

It is how a run says who it acts for, which permissions apply, or which
connection to use, without putting any of it in the conversation. The context is
not stored: a resumed session needs it passed again. A subagent's child runs
with the context of the run that spawned it, unless `Subagents(..., context=...)`
gives its children another.

## Ask for structured output

When a program, not a person, reads the answer, ask for JSON that matches a
schema:

```python
FACTS = {"type": "object", "properties": {
    "country": {"type": "string"}, "population": {"type": "number"},
}, "required": ["country", "population"], "additionalProperties": False}

result = agent.run("Return France's population as a JSON object.", output_schema=FACTS)
result.output  # {'country': 'France', 'population': 68000000}
```

Every request of the run then carries `response_format` with the schema, unless
the run passes a `response_format` of its own, such as `{"type": "json_object"}`
for a model that takes no schema.

The field also sets `"strict": true` when the schema's root is an object, every
object in it is closed with `"additionalProperties": false` and requires all its
properties, and it uses only keywords the loop's check reads, as `FACTS` does. A
provider with strict mode then constrains decoding to the schema. Any other
schema goes without it, as a request the model may not keep.

Not every model or provider keeps to either, so the loop checks the final answer
where model output enters the program: it must decode as JSON, from inside one
code block if the model wrapped it in one, and match the schema. An answer that
does not is kept in the history, followed by a notice that says what is wrong,
and the model answers again:

```text
assistant: {"country": "France", "population": "68 million"}
notice: [Output check] the answer does not match the schema: $.population should be number, not string. Answer again with only the JSON.
assistant: {"country": "France", "population": 68000000}
```

Run `uv run python -m examples.13_output` to see it. Each answer again counts
toward `max_turns`; when none matched by the last turn, the run raises
`MaxTurnsExceeded`, and a session can be resumed from the notice. A streaming
run yields `{"type": "output_rejected", ...}` after an answer that did not
match, before the next one streams.

The check covers the keywords structured outputs use: `type`, `enum`, `const`,
`properties`, `required`, `additionalProperties`, `items`, `anyOf` and `$ref`
into `$defs` or `definitions`. Others, such as `minimum` or `pattern`, are not
checked. In place of a schema, `true` takes any value and `false` none.
Reference chains are followed; a missing target or a reference-only
cycle stops the run before it starts. Non-finite numbers are refused, and
`enum` and `const` distinguish booleans from numbers inside containers too.

An answer that matches has the right shape, which says nothing about the work
behind it. A [done check](phase28-done-check.md) rules on that, once the shape
is right.

## Keep facts between conversations

A session keeps one conversation. What should outlast it, such as a person's
preferences, a decision or a name, goes in long-term memory:

```python
from agent.ext.memory.memory import Memory

memory = Memory("memory.json")
agent = Agent.from_files(tools=[*TOOLS, *memory.tools()], hooks=[memory.hook()])
agent.run("Remember that I prefer one-sentence answers.")
```

`memory.tools()` gives the model `remember(text)` and `forget(id)`, and
`memory.hook()` lists the saved facts in a message of their own, after the
system prompt and before the conversation:

```text
system  You are a helpful assistant.
user    What you remember from earlier conversations (forget a fact by its id when it no longer holds):
        [1] The user prefers answers in one sentence.
user    What is a context window?
```

The list holds the facts as they stood when the messages the model sees began.
A fact saved or forgotten in those messages shows there as the tool call, not in
the list. So every request of a conversation carries the same list, the system
prompt never changes, and the requests keep one prefix for the provider's cache.

The list is worked out from the messages and the memory, with nothing kept in
between. It changes in these cases:

- A new conversation lists the facts as they are now, and so does the first
  request after a compaction, whose summary has replaced the calls.
- A fact saved or forgotten outside the conversation, by a subagent, another
  process or your own code, changes the list from the next request.
- So does one saved by a call that is not among the messages, such as the batch
  after the request a summary resends.

The memory file keeps the ids each scope forgot, and a fact forgotten in the
messages is listed only for the scope that forgot it. A session continued for
another scope does not list what the first one forgot, and the conversation
never holds the run's context.

Run `uv run python -m examples.14_memory`: the fact saved in one conversation
is listed at the start of the next, which reads the file again as a new process
would. After `forget` it stays listed to the end of that conversation, and the
next one starts without it.

`forget` returns the id and the text it removed, so the call shows what the list
held. The text is then kept in the session with the call, and the fact stays on
the list until the conversation ends or a compaction replaces the call. A model
that tries to forget it again is told that a fact forgotten in this conversation
stays listed until it ends.

To keep several people's facts apart in one file, pass `scope`:
`Memory(path, scope=lambda context: context["user"])` names a run's scope from
its [context](#pass-the-runs-context); without it every run shares one.

The facts are kept in a JSON file, written to a new file and renamed over the
old one after every change, so a crash never leaves half a file, and a write
that fails changes nothing; without a path they last as long as the process.
Every read and change starts from the file, so two agents can share one; two
saves at the same moment can still lose one of them.

The model's arguments are checked where they arrive: a fact is a nonempty text
of at most 500 characters, a scope holds at most `max_facts` (50), and `forget`
needs an integer id that exists. Each refusal is feedback the model can act on.
IDs are never reused after deletion, including after a reload, so a delayed
`forget` cannot remove a replacement fact.

A saved fact reaches every later conversation, so text the model read in a web page
or a tool result could plant one. `Memory(..., needs_approval=True)` makes each
save ask first, as `python -m agent --memory memory.json` does; that command also
reminds the model to save at 70% of the window, as
[Save before compaction](#save-before-compaction) describes. The file is
plain JSON: read it, and edit it when the agent is not running.

## Save before compaction

A [compaction](phase4-context.md#compact-a-long-conversation) replaces older
turns with a summary. The summary keeps what this conversation needs to go on,
not what a later one will need, so a fact said early, such as the currency of a
set of receipts, can be left out of it. `memory.flush_reminder(at)` gives the
model one chance to save such a fact first:

```python
agent = Agent(tools=memory.tools(), hooks=[memory.hook(), memory.flush_reminder(0.6)],
              context_window=200_000, compact_at=0.8)
```

The first request that reaches `at` of the model's context window, 60% here,
ends with one more message:

```text
user    Older turns of this conversation will soon be replaced by a summary. If they hold a fact a later
        conversation will need, save it now with remember; if not, carry on.
```

Run `uv run python -m examples.73_memory_flush`. Memory holds the fact
`examples/14_memory.py` saved. In a longer conversation the user says the July
receipts are in euros, and the model only notes it. Then the export arrives in
parts, in a window of 2,000 tokens:

```text
you: July export, part 4, 30 lines
  request: 1,323 of 2,000 tokens (66%)
  reminder: older turns will soon be replaced by a summary
  request: 1,423 of 2,000 tokens (71%)
  saved: 'The July receipts are in euros.'
  answer: Saved. Part checked.
you: July export, part 5, 30 lines
  request: 1,676 of 2,000 tokens (84%)
  compaction: older turns become a summary
  request: 645 of 2,000 tokens (32%)
  listed: [1] The user prefers answers in one sentence. · [2] The July receipts are in euros.
```

The request past 60% carries the reminder, and the model saves the fact. The
next one would pass 80%, so older turns become a summary first. The summary
leaves out the currency, but the saved fact is listed from the first request
after it, and at the start of the next conversation.

- **Measured as compaction measures.** A request's size is its estimate,
  corrected by `run.context_ratio` and `run.context_offset`, as the provider's
  reported tokens set them, plus the output cap it asks for with `max_tokens`
  or `max_completion_tokens`, which the API counts toward the window.
- **Once between compactions.** A request reaches the mark first when the
  request before it, its messages without the last answer and what followed it,
  stayed under. The conversation only grows until a compaction shrinks it, so
  that happens once in each stretch between compactions, in whichever run it
  falls, and the hook keeps nothing between requests.
- **Part of one request.** The reminder goes last, so the prefix a provider
  caches stays as it was, and it is never stored. A recovery request, which
  sends nothing, and a model whose window is unknown get none. It works the same
  beside `memory.hook()` and with `Agent(extensions=[memory])`.
- **It takes a turn.** The model answers the reminder with a call, which counts
  against `max_turns`: a save on a run's last allowed turn ends the run with
  `MaxTurnsExceeded`.

The mark is soft. One addition that takes a conversation past both marks at
once, such as a long tool result, is compacted before any request carries the
reminder, so leave room between `at` and `compact_at`. And the request before
is measured with the newest correction: where the provider's reported tokens
move it across the mark, the reminder is skipped, or comes a second time. The
notice a done check stores before an answer that is kept without a pass counts
as sent with the request before, so when that notice is what crosses the mark,
the reminder is skipped until a compaction has shrunk the conversation. The
model may also save nothing, or the wrong thing; with `needs_approval` each save
still asks first.
OpenClaw runs the same kind of flush once a conversation crosses a soft threshold
below its compaction threshold, 4,000 tokens below by default, as a silent turn
of its own rather than a line at the end of the next request. That turn works on
a private copy of the conversation, so its prompt never enters the transcript, and
the session records one flush per compaction
([Silent turns and the memory flush](https://github.com/openclaw/openclaw/blob/ff7ee0997db95799834d35aeac91d9cf889e92b9/docs/reference/session-management-compaction/housekeeping.md)).

## Where saved facts sit among memory's layers

Anthropic's [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory)
(November 2026) counts as memory what an agent learns from experience and keeps
between sessions, as context it can read later. A change to the model's weights,
what it learns within one conversation and a
[compaction](phase4-context.md#compact-a-long-conversation) summary that replaces
older turns are not memory in that sense. The article arranges memory in four
layers, from the record of each session up to what the next one starts with:

| Layer | What it holds | In this runtime |
| --- | --- | --- |
| Transcripts | every session's log, which the agent can search | each conversation's history, kept in a [session](phase4-context.md#save-and-reopen) |
| Memory notes | what the model judged worth keeping, written as it works | the facts `remember` saves |
| Representations, such as a wiki | linked pages on one subject, built from notes and sources | none; [retrieval](phase11-retrieval.md) searches the documents your code indexes |
| Injected context | a few notes loaded into every session | the list the hook sends before the conversation |

`Memory` keeps the second and the last layer as one: every saved fact is listed.
That is why a scope holds at most 50 facts of 500 characters. The article gives
the reasons the top layer has to stay small: what it injects is paid for on
every request, a wrong note is carried into every session, and a note that is
loaded is not always acted on. As it notes, Claude Code's auto memory loads only
the first 200 lines or 25 KB of `MEMORY.md`, an index of what is kept elsewhere.

The injected layer has a second source, one no model writes: a project's
[AGENTS.md](phase3-agent-loop.md#the-projects-instructions), which people keep
with the code and the CLI joins to the system prompt. It holds for everyone who
works on the project; saved facts are what the runtime keeps for one person.

Who decides what is worth keeping? The article compares fixed rules with the
model's own judgment. For its stronger models, saying that a memory folder was
there worked better than a rule to record only failures, which lowered what
memory added; a weaker model gained most when told to read its memory and to
test what it had written. `remember`'s description says what a fact is for, a
preference, a decision or a name worth knowing later, and leaves the choice to
the model.

The article's other mechanism is **dreaming**: a pass between sessions that
reads the transcripts, corrects the notes against them, merges duplicates,
builds linked pages and keeps the injected layer small, moving details down to
a page and leaving a link. In its Pokémon run, a wrong note about where a
Pokémon Center was sent the agent round the same loop until a dreaming pass,
checking the note against the transcript, corrected it. This runtime has no
such pass. It would be your code, run while no agent uses the memory file:
read the stored sessions, then rewrite the file, which is plain JSON.
[Compaction jobs](reference/compaction-jobs.md) are a different thing: they
summarize one conversation's older turns for that same conversation.

## Transient and persistent

| Changes | Last for | Made by |
| --- | --- | --- |
| The request's prompt, messages, tools, parameters | one request | `before_request` |
| The model a request goes to | one request | `Agent(route=...)` |
| A tool call refused, a tool result rewritten | the history, as the result of that call | `before_tool`, `after_tool` |
| Notices from outside the conversation | the history | `Agent(inbox=...)` |
| A notice about an answer that does not match the schema | the history | `output_schema` |
| A notice about an answer that did not pass the done check | the history | `done_check` |
| Facts saved with `remember` | every later conversation of their scope | `Memory` |
| A reminder to save facts before a compaction | one request | `Memory.flush_reminder` |
| Summaries of older turns | the history, as a marker | compaction |

Hooks never add entries to the history themselves. An entry the runtime adds
gets its own role, as `notice` and `compaction` do, so it can always be told
apart from what the person and the model said.

## Decide, assemble, then check

The [request pipeline](reference/request-pipeline.md) puts model selection before
context preparation. Run [example 48](../examples/48_request_pipeline.py): the
first request discovers `read_calendar`, the complete tool batch commits its
activation, and the second request offers it. Reopening the saved session keeps
that activation even when its discovery messages are no longer in the model view.

Register `Memory`, `Catalog`, `Capabilities`, `Budget` and `Trace` once in
`Agent(extensions=[...])`. The pipeline then runs them in a fixed order:

- what they add to the prompt and the tools is added before compaction;
- a tool is offered only when every extension's `allowed_tools` permits it;
- what they transform is rebuilt from the compacted view;
- budget checks read the request's final size, as context control estimates it
  from the tokens last reported.

`route` chooses the model once for each request, and `summary_model` the model
of transcript summaries. Existing hooks still work; one that changes the model
while it rewrites the request gets a deprecation warning.

## Boundaries

- Hooks are Python code inside the runtime's boundaries: their return values are
  not checked again. An exception from `before_request` stops the run before
  that request and carries the completed record as `error.run`, as an exception
  from `on_messages` does; tool hooks fail closed,
  as above.
- Hooks see the request a session run sends, after compaction; a request they
  enlarge past `compact_at` is checked again, and compacted, before it is sent.
  What they add is estimated, as messages joined since the last answer are.
- Hooks observe their own run's cancellation through `cancel_requested()`,
  including in a child whose thread inherited context from the parent.
- `context` is passed per run and kept nowhere; a session does not remember it.

See the [loop reference](reference/agent-loop.md#hooks) for the exact contract.
Read [loop.py](../agent/loop.py) for `Request` and `Hook`,
[registry.py](../agent/tools/registry.py) for `only()`, the tool check and
`run_context()`, [output.py](../agent/model/output.py) for the schema check and
[memory.py](../agent/ext/memory/memory.py) for long-term memory.
