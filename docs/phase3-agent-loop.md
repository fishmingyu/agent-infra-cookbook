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

To write one yourself before you read this one, start with
[An agent in one file](one-file-agent.md): a model call, memory, a tool and the
loop in 70 lines.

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
that stops the run carries as `error.run`. Each turn of `run()` reads as the
loop above: `_build` makes the request, `_send` sends it, and the reply either
ends the run or has its calls executed. What hardens that path has a method of
its own: `_resume` finishes a batch a stopped run left, `_begin_turn` takes the
user's inputs and chooses the model, `_send` sends a request the API refused
for its size once more, smaller, `_output` checks an answer against its schema,
and `_done` asks the application's [done check](phase28-done-check.md) about
it. An answer that either of the two sends back does not end the run: it is
stored with the reason, and the next turn begins. `run_agent()` and
`stream_agent()` share that implementation. Use those functions or the `Agent`
wrapper for live requests.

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
AGENTS.md: Begin with the term.
user:      What is a context window?
request:   system, user
assistant: Context window: all a model reads.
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

## Where the loop comes from

The loop above is older than tool calls, and the thinking a model does before
it answers was once something a prompt had to ask for. The book's Agent Loop
lesson draws both after its figure.

### ReAct: the same loop in plain text

ReAct (Yao et al., 2022) had the model write each step as text: a `Thought`,
then an `Action` such as `search[entity]`. The harness stopped the
model at the next `Observation`, parsed the action line, ran it against a
Wikipedia API and appended the result as that `Observation`, then asked again,
until the model wrote `finish[answer]`. Stopping there kept the model from
writing a result it had not been given.

Function calling, from June 2023, moved the action into the API: models were
trained to return a call as a name and JSON arguments in a field of their own.
Example 04's run is ReAct with that parsing done by the provider:

| ReAct, 2022 | This loop |
| --- | --- |
| `Thought`: a line of the reply | The model's reasoning, in a field of its own, or text beside the calls |
| `Action`: a line the harness parses | `tool_calls`, which `extract_response()` checks before any runs |
| `Observation`: text the harness appends | A `tool` message that answers the call's id |
| `finish[answer]` | A reply with no tool calls |

CodeAct (2024) made the action a program in place of one call;
[Programmatic tools](phase12-programmatic.md#code-mode) builds a small version.

### Chain of thought, now trained in

Chain-of-thought prompting (Wei et al., January 2022) put worked steps in a
prompt's examples, and Kojima et al. (May 2022) found that one line, "Let's
think step by step", did much the same. Either way the steps were asked for,
and came back in the answer's own text, where the app had to find the answer.

Reasoning models are trained to take those steps unasked. OpenAI's o1
(September 2024) learned through reinforcement learning to use its chain of
thought, and DeepSeek-R1-Zero (January 2025) showed long reasoning, checking and
reflection emerging from reinforcement learning alone. The prompt line has
become redundant: OpenAI's guide for reasoning models says to avoid it, and
Anthropic's prompting guide prefers a general instruction such as "think
thoroughly" to a hand-written step-by-step plan. Newer models also decide
whether to think at all and for how long: Claude's adaptive thinking takes an
effort level from the app and leaves the rest to the model.

What that leaves the harness is how to carry the thinking, not how to ask for
it:

- **Where it arrives.** In a field of its own: `reasoning`, or
  `reasoning_content` from vLLM and DeepSeek. `extract_response()` reads
  either, the `Run` keeps the final reply's as `reasoning`, and the CLI prints it
  dimmed after `Thinking>`. What the field holds is the provider's choice: a
  summary of the thinking, or nothing readable beside an encrypted copy. No
  provider read for this section returns the raw chain of thought.
- **What goes back.** Signed or encrypted reasoning must go back unchanged with
  the tool calls of its reply; Claude's API refuses a request whose thinking
  blocks were changed. The loop keeps the whole assistant message,
  `reasoning_details` included, as
  [Contracts to preserve](design.md#contracts-to-preserve) requires.
- **What it costs.** Reasoning tokens are billed as output and come out of the
  same cap as the answer; [compaction's summary cap](reference/sessions.md#compaction-options-and-usage)
  allows for them.
- **Who sets it.** The app sets how much the model thinks, an effort or a token
  budget, as a request parameter, which the loop passes on unchanged:
  `agent.run(task, reasoning={"effort": "high"})` sends OpenRouter's form. The
  steps are the model's.

With interleaved thinking the model reasons again after each tool result,
before its next call: ReAct's `Thought`, now inside the model.

### Sources

Each was read on 12 December 2026; a claim above goes no further than its source.

- Wei et al., [Chain-of-Thought Prompting Elicits Reasoning in Large Language Models](https://arxiv.org/abs/2201.11903),
  28 January 2022. Each few-shot exemplar in the prompt carries a chain of thought before its
  answer; one hand-written set of eight served the arithmetic tasks.
- Kojima et al., [Large Language Models are Zero-Shot Reasoners](https://arxiv.org/abs/2205.11916),
  24 May 2022 (NeurIPS 2022). No exemplars: "Let's think step by step" added before each answer.
- Yao et al., [ReAct: Synergizing Reasoning and Acting in Language Models](https://arxiv.org/abs/2210.03629),
  6 October 2022 (ICLR 2023). Trajectories of thought, action and observation steps; for
  HotpotQA a Wikipedia API with `search[entity]`, `lookup[string]` and `finish[answer]`, whose
  observations come from the environment, not the model. Its
  [harness](https://github.com/ysymyth/ReAct/blob/6bdb3a1fd38b8188fc7ba4102969fe483df8fdc9/hotpotqa.ipynb?plain=1#L93)
  prompts with `Thought {i}:`, stops the model at `Observation {i}:`, runs the parsed action
  and appends the thought, the action and the observation to the prompt.
- OpenAI, [Function calling and other API updates](https://openai.com/index/function-calling-and-other-api-updates/),
  13 June 2023. `gpt-4-0613` and `gpt-3.5-turbo-0613` were fine-tuned to detect when a function
  should be called and to reply with JSON that fits its signature.
- Wang et al., CodeAct, 1 February 2024: see [Programmatic tools](phase12-programmatic.md#sources).
- OpenAI, [Learning to reason with LLMs](https://openai.com/index/learning-to-reason-with-llms/),
  12 September 2024. Through reinforcement learning, o1 "learns to hone its chain of thought";
  users see a model-written summary, not the raw chain.
- DeepSeek-AI, [DeepSeek-R1, version 1](https://arxiv.org/abs/2501.12948v1), 22 January 2025.
  DeepSeek-R1-Zero, trained by large-scale reinforcement learning with no supervised
  fine-tuning first, showed self-verification, reflection and long chains of thought. The
  current version, the Nature paper, no longer describes R1-Zero in its abstract.
- OpenAI API docs, [Reasoning best practices](https://developers.openai.com/api/docs/guides/reasoning-best-practices#how-to-prompt-reasoning-models-effectively):
  "Avoid chain-of-thought prompts", since the models reason internally.
  [Reasoning models](https://developers.openai.com/api/docs/guides/reasoning#how-reasoning-works):
  reasoning tokens are not visible through the API, take context space and are billed as
  output; with function calling, the reasoning items go back with the tool outputs
  ([keeping reasoning items in context](https://developers.openai.com/api/docs/guides/reasoning#keeping-reasoning-items-in-context)),
  and a stateless response carries them encrypted.
- Claude API docs, [Thinking](https://platform.claude.com/docs/en/build-with-claude/thinking#preserving-thinking-blocks):
  a thinking block's `signature` is an encrypted copy of the full reasoning, passed back
  unchanged; within a tool-use turn the blocks must go back, and changed ones are refused with
  a 400 error. No `display` setting returns the raw chain of thought. With adaptive thinking,
  [interleaved thinking](https://platform.claude.com/docs/en/build-with-claude/thinking#interleaved-thinking)
  is automatic. [Steering thinking](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost#how-claude-decides-when-to-think):
  "the model evaluates each request and determines whether to think and how much", guided by an
  effort level, on Claude 4.6 and later models.
  [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices#leverage-thinking-and-interleaved-thinking-capabilities):
  prefer general instructions such as "think thoroughly" to a hand-written step-by-step plan.
- OpenRouter, [Reasoning Tokens](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens#preserving-reasoning):
  `reasoning_details` entries of type `reasoning.summary`, `reasoning.encrypted` and
  `reasoning.text`, kept for tool calling in their order and unmodified. The request takes
  `"reasoning": {"effort": "high"}` or `{"max_tokens": ...}`, and reasoning tokens are charged as
  output tokens.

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
