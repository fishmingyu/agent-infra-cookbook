# The agent loop

Feed tool results back to the model so it can use them in another call or a
final answer. The loop repeats **request → execute → append results** until it
finishes or reaches a limit.

## Run it

After the [setup](../README.md#quickstart), run:

```bash
uv run python -m examples.04_agent_loop --offline
```

The task is `Compute (2 + 3) + (4 + 5).` Scripted replies drive three model turns;
the registered Python tools execute normally:

1. The model calls `add(2, 3)` and `add(4, 5)`; the tools return `5` and `9`.
2. The model calls `add(5, 9)` using those results; the tool returns `14`.
3. The model answers `(2 + 3) + (4 + 5) = 14.`

The example prints every assistant/tool message, the final answer and task totals.
Offline replies omit model and usage fields, so the summary shows `None` and `?`.

## Follow the core loop

This runnable sketch uses the same valid offline replies to expose how history
changes on each turn:

```python
from agent import ToolRegistry, extract_response
from examples._offline import arithmetic_chat

tools = ToolRegistry.from_file()
request = arithmetic_chat()
messages = [{"role": "user", "content": "Compute (2 + 3) + (4 + 5)."}]
max_turns = 5

for turn in range(1, max_turns + 1):
    raw = request(messages=messages, model="offline", tools=tools.definitions())
    result = extract_response(raw, include_message=True)
    calls = result["tool_calls"]
    if calls and turn == max_turns:
        raise RuntimeError("Model request limit reached")
    messages.append(result["message"])
    if not calls:
        print(result["content"])
        break
    for call in calls:
        messages.append(tools.execute(call))
```

The next request receives both the assistant's calls and their tool results.
The model can therefore use returned values in later calls. Keeping the full
assistant message also preserves metadata needed when replaying the conversation.

`Loop.run()` in [loop.py](../agent/loop.py) has the same shape, with each step
handed to the layer that owns it: `respond()` in [model/](../agent/model/) sends
the request and reads the response, the tool registry runs the calls, and hooks
let the runtime store each batch and choose what the model is sent. The loop
itself adds the stop rules, and records everything on a `Run`, which an error
that stops the run carries as `error.run`. `run_agent()` and `stream_agent()`
share that implementation. Use those functions or the `Agent` wrapper for live
requests.

## Configure an agent

With a [live model configured](../README.md#use-a-live-model):

```python
from agent import Agent, load_env

load_env()
agent = Agent.from_files()
result = agent.run("Compute (2 + 3) + (4 + 5).")
print(result.content)
```

`Agent.from_files()` reads [config/tools.json](../config/tools.json) and
[config/system.md](../config/system.md) once. `Agent.run()` starts a fresh task;
[Context and sessions](phase4-context.md) adds a session to keep history across user requests.
Use `tools_path` and `system_prompt_path` to load different files, or construct
`Agent(tools=my_tools, system_prompt="My instructions.")` directly.

The system prompt is not part of the conversation. Each request carries the
current one in front of the messages, and a session never stores it:

```bash
uv run python -m examples.47_system_prompt --offline
```

The example sets its rule once, adds a project's `AGENTS.md`, asks two
questions in one session, and prints the roles each request carries and the
roles the session holds: the second request carries the rules, then the three
messages so far, and the session holds no system message.

### The project's instructions

A project keeps rules for anyone who works on it in an `AGENTS.md` at its root,
a file that Codex, OpenCode and Pi also read; this repository's own
[AGENTS.md](../AGENTS.md) is one. `project_instructions(workspace)` returns the
file's text, or `""` when there is none, and
`join_project_instructions(system_prompt, text)` adds it after the system
prompt under the heading `Project instructions, from AGENTS.md:`, so the model
can tell the app's rules from the project's:

```text
system:    Answer in one sentence.
AGENTS.md: Count text in tokens.
user:      What is a context window?
request:   system, user
assistant: The tokens a model reads at once.
```

One system message carries both. The CLI reads the workspace's file once, when it
builds the agent, so every request starts with the same text and the prompt
cache can reuse it.

The file and [Saved Facts](phase6-context-engineering.md) both carry text into
every conversation, for different readers. People edit the project's file and
keep it with the code, for everyone on the project. The model saves facts for
one person, with `remember`. Only the root's file is read, not one in a
subdirectory, and a file over 32 KiB is refused rather than sent with every
request.

Whatever the file says speaks with the system prompt's authority, so a
repository you did not write can give the model orders. Read it only from a
workspace you trust; `python -m agent --no-project-instructions` leaves it out.

## Stream the loop

Using the configured `agent` above:

```python
from contextlib import closing

with closing(agent.run_stream("Compute 2 + 3.")) as events:
    for event in events:
        if event["type"] == "content":
            print(event["text"], end="", flush=True)
        elif event["type"] == "tool_result":
            print(event["message"])
        elif event["type"] == "done":
            result = event["result"]
```

Text arrives in pieces. A tool call executes only after its complete response
has been assembled and validated. The final `done` event carries the run's
result, an `AgentResult`, just as `run()` returns one. Close the iterator if you stop early.

The [observation recipe](recipes/observe-and-store.md) shows exactly when events
arrive relative to session writes, using an offline run.

## Read an API and a web page

```bash
uv run python -m examples.05_web_tools --offline
```

This starts a local HTTP server. Turn 1 calls `get_json` and `get_text`; turn 2
summarizes their results:

```text
Agent Infra Cookbook is in Phase 2: define tools, execute calls, access APIs and web pages.
```

The fixture page describes the tool layer of [Tools](phase2-tools.md); this example adds the
feedback loop. Without `--offline`, it reads GitHub's CPython repository API and
`https://www.python.org/`; use `--api-url` and `--page-url` to change the sources.
The [HTTP safety boundaries](reference/tools.md#safety-boundaries) apply; offline mode
lets the tools reach its local fixture with `private_addresses_allowed()`.

## Boundaries

- `max_turns` counts model requests, not tool calls. Calls requested on the last
  permitted turn are not executed; the loop raises `MaxTurnsExceeded`.
- A final answer requires a normal stop, no tool calls and nonempty text. An
  unfinished response or refusal raises before any tools execute.
- Tools run sequentially. Their failures become model feedback; API failures
  propagate after the client's retries. The loop does not automatically replay tools.

See the [agent loop reference](reference/agent-loop.md) for stop rules, events,
configuration precedence and error recovery, and [runtime.py](../agent/runtime.py)
for the wrapper.
