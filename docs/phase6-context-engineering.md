# Phase 6: Context engineering

An agent fails most often because the model did not get what it needed: the
right instructions, the right tools, the right facts. Context engineering is
deciding what each request sends, what each tool may see and do, and what is
kept between requests and conversations.

Phases 3 and 4 already fix most of it once per agent: a system prompt, a tool
registry, the conversation and its summaries. This phase makes it depend on the
run. A `Hook` changes one request, or refuses or rewrites one tool call, without
changing what the run records; a run's `context` tells the hooks and the tools
who and what the run is for.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.12_context
```

One agent serves a viewer and an editor. Scripted replies print what each
request offered:

```text
Ada, viewer:
  request: tools ['read_file'], system 'You manage files. You help Ada, whose role is viewer.', last '(Attached: notes.txt)'
  ...
  answer: API_KEY=[key masked]
  stored: ['user', 'assistant', 'tool', 'assistant']
Bo, editor:
  request: tools ['read_file', 'write_file'], system 'You manage files. You help Bo, whose role is editor.', last '(Attached: plan.md, todo.md)'
  ...
  answer: API_KEY=[key masked] | {"error": {"type": "Refused", "message": "only files under drafts/ may be written"}} | wrote drafts/plan.md for Bo
  stored: ['user', 'assistant', 'tool', 'tool', 'tool', 'assistant']
```

The viewer was never offered `write_file`. The editor's write to `config.env`
was refused before it ran, and the key never reached the model. The reminder of
attached files ended each request but is not in the stored history.

## What a request is made of

Before each model request the loop builds a `Request`:

| Field | Holds | By default |
| --- | --- | --- |
| `system` | the system prompt | the agent's `system_prompt` |
| `messages` | what the model sees of the conversation, as chat messages | the session's view, compacted when needed |
| `tools` | the tools offered, a `ToolRegistry` | the agent's tools |
| `model` | the model to ask | the agent's model |
| `params` | fields for the request body, such as `temperature` or `response_format` | the run's parameters |
| `run` | what the run has done so far: its history, usage and models | |
| `context` | what the caller passed as `run(..., context=...)` | None |
| `system_message` | the system message as the caller gave it, sent while `system` is unchanged | |

Each hook's `before_request(request)` returns the request to send, usually with
`dataclasses.replace`. The change lasts for that request only: the next one starts
again from the history, so whatever a hook adds is added again or not at all.

```python
from dataclasses import replace
from agent import Agent, Hook

class ForThePerson(Hook):
    def before_request(self, request):
        person = request.context
        tools = request.tools if person["role"] == "editor" else request.tools.only(["read_file"])
        return replace(request, system=f"{request.system} You help {person['name']}.", tools=tools)

agent = Agent.from_files(tools=TOOLS, hooks=[ForThePerson()])  # read_file and write_file, as in 12_context
agent.run("Tidy the drafts.", context={"name": "Ada", "role": "viewer"})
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
- **The model**, such as a larger one once the conversation is long. The run
  records the model that answered each request, as before.
- **The parameters**, such as `response_format` or `max_tokens` for this request.

Hooks run in the order given, each on what the one before returned. Session runs
compact before the hooks run: compaction decides what the history becomes, and
the hooks decide what one request makes of it. After the hooks, the runtime
estimates what they added, or took away, against the view it checked: when a
long reminder takes the request past `compact_at`, it summarizes older history
to make room and runs the hooks again on the smaller view. What a hook adds is
then kept free when the summary's budget is planned. A hook's changes to
`max_tokens` or `max_completion_tokens` are included in the check and reserve.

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
        path = arguments.get("path")
        if name == "write_file" and not (isinstance(path, str) and path.startswith("drafts/")):
            return "only files under drafts/ may be written"
        return None

    def after_tool(self, call, message, request):
        return {**message, "content": re.sub(r"sk-[\w-]+", "[key masked]", message["content"])}
```

A tool hook that raises refuses the call, or replaces its result with the error:
a guard that fails lets no call through and a mask that fails no secret, and the
batch is still recorded whole. A hook refuses; it cannot approve. A call marked
`needs_approval` that a hook lets through still asks `approve`. Use [sandboxes](phase5-safety.md) to contain what
a command may do; a hook that inspects arguments is a policy, not a boundary.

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
CONTACT = {"type": "object", "properties": {
    "name": {"type": "string"}, "email": {"type": "string"}, "role": {"enum": ["viewer", "editor"]},
}, "required": ["name", "email", "role"], "additionalProperties": False}

result = agent.run("Give Ada's contact as JSON.", output_schema=CONTACT)
result.output  # {'name': 'Ada Lovelace', 'email': 'ada@example.com', 'role': 'editor'}
```

Every request of the run then carries `response_format` with the schema, unless
the run passes a `response_format` of its own, such as `{"type": "json_object"}`
for a model that takes no schema. Not every model or provider keeps to it, so
the loop checks the final answer where model output enters the program: it must
decode as JSON, from inside one code block if the model wrapped it in one, and
match the schema. An answer that does not is kept in the history, followed by a
notice that says what is wrong, and the model answers again:

```text
assistant: {"name": "Ada Lovelace", "email": "ada@example.com"}
notice: [Output check] the answer does not match the schema: $ is missing role. Answer again with only the JSON.
assistant: {"name": "Ada Lovelace", "email": "ada@example.com", "role": "editor"}
```

Run `uv run python -m examples.13_output` to see it. Each answer again counts
toward `max_turns`; when none matched by the last turn, the run raises
`MaxTurnsExceeded`, and a session can be resumed from the notice. The check
covers the keywords structured outputs use: `type`, `enum`, `const`,
`properties`, `required`, `additionalProperties`, `items`, `anyOf` and `$ref`
into `$defs` or `definitions`. Others, such as `minimum` or `pattern`, are not
checked. Reference chains are followed; a missing target or a reference-only
cycle stops the run before it starts. Non-finite numbers are refused, and
`enum` and `const` distinguish booleans from numbers inside containers too. A
streaming run yields `{"type": "output_rejected", ...}` after an answer that did
not match, before the next one streams.

## Keep facts between conversations

A session keeps one conversation. What should outlast it, such as a person's
preferences, a decision or a name, goes in long-term memory:

```python
from agent.ext.memory import Memory

memory = Memory("memory.json", scope=lambda context: context["user"])
agent = Agent.from_files(tools=[*TOOLS, *memory.tools()], hooks=[memory.hook()])
agent.run("Remember that I prefer one-sentence answers.", context={"user": "ada"})
```

`memory.tools()` gives the model `remember(text)` and `forget(id)`, and
`memory.hook()` lists the facts of the run's scope after each request's system
prompt:

```text
You are a helpful assistant.

What you remember from earlier conversations (forget a fact by its id when it no longer holds):
[1] Ada prefers answers in one sentence.
```

Run `uv run python -m examples.14_memory`: Ada's fact, saved in one
conversation, is in the system prompt of her next one, which reads the file
again as a new process would, and not in Bo's. `scope(context)` names a run's
scope from its context; without it every run shares one.

The facts are kept in a JSON file, written to a new file and renamed over the
old one after every change, so a crash never leaves half a file, and a write
that fails changes nothing; without a path they last as long as the process.
Every read and change starts from the file, so two agents can share one; two
saves at the same moment can still lose one of them. The model's arguments are checked where they
arrive: a fact is a nonempty text of at most 500 characters, a scope holds at
most `max_facts` (50), and `forget` needs an integer id that exists. IDs are never
reused after deletion, including after a reload, so a delayed `forget` cannot
remove a replacement fact. Each refusal is
feedback the model can act on.

A saved fact reaches every later request, so text the model read in a web page
or a tool result could plant one. `Memory(..., needs_approval=True)` makes each
save ask first, as `python -m agent --memory memory.json` does. The file is
plain JSON: read it, and edit it when the agent is not running.

## Transient and persistent

| Changes | Last for | Made by |
| --- | --- | --- |
| The request's prompt, messages, tools, model, parameters | one request | `before_request` |
| A tool call refused, a tool result rewritten | the history, as the result of that call | `before_tool`, `after_tool` |
| Notices from outside the conversation | the history | `Agent(inbox=...)` |
| A notice about an answer that does not match the schema | the history | `output_schema` |
| Facts saved with `remember` | every later conversation of their scope | `Memory` |
| Summaries of older turns | the history, as a marker | compaction |

Hooks never add entries to the history themselves. An entry the runtime adds
gets its own role, as `notice` and `compaction` do, so it can always be told
apart from what the person and the model said.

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
[memory.py](../agent/ext/memory.py) for long-term memory. The [roadmap](../ROADMAP.md) lists what comes next.


For [background tools](phase7-async-tools.md), `after_tool` processes the dispatch
receipt. Later completion redaction belongs to `AsyncTools.filter_result`, before
completion content is retained or delivered. A pending function cannot modify an
in-flight request or bypass the request's tool guard and approval policy.

## Decide, assemble, then check

The [request pipeline](reference/request-pipeline.md) puts model selection before
context preparation. Run [example 48](../examples/48_request_pipeline.py): the
first request discovers `read_calendar`, the complete tool batch commits its
activation, and the second request offers it. Reopening the saved session keeps
that activation even when its discovery messages are no longer in the model view.

Register `Memory`, `Catalog`, `Capabilities`, `Budget` and `Trace` once in
`Agent(extensions=[...])`. Prompt/tool contributions precede compaction, permission
sets intersect, transforms rebuild from the compacted view, and budget checks
read the final calibrated size. `route` chooses the model once for that request;
`summary_model` chooses transcript summaries. Existing hooks remain compatible,
with a deprecation warning for changing the model during request mutation.
