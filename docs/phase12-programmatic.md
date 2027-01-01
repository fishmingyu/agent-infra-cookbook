# Programmatic tools

Let the model write a short program that makes the tool calls and reduces their results, while every call still
passes the run's checks.

## The question

List three members, read each one's expense record, then sum the amounts. Compare calling one tool per model
request with one program that keeps the rows in its own variables, where the model never reads them.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.20_programmatic
```

The program calls `members()` once and `expense()` three times. Two model requests do the work, and only the total
and the count of calls enter the conversation:

```text
model requests: 2
program result: {"result": 1005, "calls": 4}
intermediate leaked: False
answer: Approved total: $1,005.
```

One call per request would take five requests, or three with the expense calls made in parallel, and every row would
enter the conversation.

## How it works

### A small language can do less

ProgramTools interprets a Python subset without eval or exec. The whole program is checked before its first call: its
syntax, the shape of each call and the names it uses.

### Every inner call still crosses a boundary

The interpreter calls registered tools with the program's own `check`, then the `before_tool` hooks of the run that called `run_program` (`run_guard()`), and with the run's context and cancellation. A tool that needs approval is refused unless the program was given `approve`. A hook that only leaves a tool out of a request does not refuse it inside a program: refuse it in `before_tool`. A result cut to its size limit stops the program instead of being used as complete.

### A program can fail after its calls took effect

Budgets bound what a program does:

- by default 2000 steps and 50 calls;
- a value of at most 1 MB as JSON, and 8 MB in total brought in by inner results and concatenation;
- lists of at most 1000 items, and numbers within ±2**53.

A data error at run time, or a budget used up, can stop a program after earlier calls ran. A program is not a
transaction: the effects of those calls stay.

## Connect it

```python
program = ProgramTools(read_tools, check=policy.check, max_calls=20)
agent = Agent(tools=program.tools())
# Model supplies a supported program that assigns result.
# Only result and the call count return to model context.
```

ProgramTools(tools, approve=..., check=..., max_steps=2000, max_calls=50) exposes run_program(code). The interpreter supports JSON literals, named variables, subscripts, numeric operations, if, bounded for, direct registered keyword calls, and bounded len/sum/range. Programs must assign result.

Read the [implementation](../agent/ext/scale/program.py) and
[contract reference](reference/programmatic.md).

## Boundaries

No imports, attributes, arbitrary functions, `while`, `eval`, `exec` or the rest of Python. This is not OS sandboxing. Supported syntax does not prove runtime success, and earlier effects are not rolled back on a later error.

Text results retain their text type, even if they look like JSON. Truncated structured results stop the program instead of being treated as complete data.

## Code Mode

Code Mode is Cloudflare's name, from September 2025, for a tool program in a full
programming language: the model writes code that calls its tools, and the code runs in a
sandbox. Research had tried the idea first: CodeAct, in February 2024, had the model act by
writing Python that an interpreter ran, and fed the result back as its next observation.
Anthropic described the same idea for MCP servers in November 2025, and the Claude
API offers it as programmatic tool calling. `run_program` is a small version of the same
idea, whose limit is a checked language. The book's Programmatic Tools lesson names Code Mode in one
note after its idea to keep, and leaves this table to this chapter.

| | This runtime | Code Mode (Cloudflare; Anthropic's MCP files) | Programmatic tool calling (Claude API) |
| --- | --- | --- | --- |
| The model writes | A small Python subset: tool calls, loops, conditions, arithmetic, plain data and the helpers `len`, `sum` and `range` | TypeScript, or JavaScript for Cloudflare's API server | Python, each tool an async function it awaits |
| What limits it | The language. `ProgramTools.run` checks the whole program before it runs and counts its instructions, calls and bytes; each call passes the program's `check` and the run's `before_tool` hooks | A sandbox. Cloudflare's isolate has no Internet and reaches each server through a binding with keys the code never sees | A sandbox. The container has no Internet, and each call goes out through your app as a `tool_use` block, which your app runs |
| How it learns the tools | `run_program`'s description names them; it sees their parameters only if the app offers the tools as well | Cloudflare: TypeScript declarations made from the schemas, in the context. Anthropic: a file per tool, read when needed | The tool definitions in the request; the docs ask each one to describe the format of its result |
| What returns to the context | `{"result": ..., "calls": n}` | What the code logs; Cloudflare's SDK returns its final value as well | What the code prints (stdout and stderr); the tool results it read stay out |
| Where it runs | In the agent's process, as an interpreter, with no operating-system sandbox | Cloudflare: a V8 isolate in a Worker. Anthropic's post asks for a sandbox with resource limits and monitoring | Anthropic's container, while your tools run in your app |
| Earlier calls, when one fails | Stand. The program stops with a `ValueError`; the model gets the error and nothing the program had gathered | Stand, unless the app calls `rollback()` in Cloudflare's SDK, which runs each call's `revert`, newest first; a call with no revert stays applied | Stand, since your app ran them. The error goes back into the code, which can catch it and carry on |
| Fits | A short rule written in advance over the agent's own tools: a loop, a filter, a sum, with no sandbox to run | Many tools or a large API, and results to parse, join or cut down, where you can run a sandbox | Claude on the API, with fan-out over many items, or large results to cut down before it reads them |

None of the three fits a task where the model must judge each result before it picks the
next call: let it call one tool at a time. The Claude API docs call strictly sequential work
a weak fit too.

In all three, a later failure leaves the earlier calls done. Cloudflare's SDK lets the app
run a `revert` that the tool's author wrote; this runtime promises no rollback (see
[Boundaries](#boundaries)).

### Sources

Each was read on 27 November 2026, and CodeAct's paper on 12 December 2026; a claim above goes
no further than its source.

- Wang, Chen, Yuan, Zhang, Li, Peng and Ji, [Executable Code Actions Elicit Better LLM Agents](https://arxiv.org/abs/2402.01030),
  1 February 2024 (ICML 2024). CodeAct: the model's action is Python, run by an interpreter,
  whose result becomes the next observation, so one action can call several tools, loop and
  keep values in variables. Across 17 models, code actions did as well as JSON and text ones
  or better on API-Bank, and on the paper's own M3ToolEval, 82 tasks, reached up to 20%
  higher success with up to 30% fewer actions.
- Cloudflare, [Code Mode: the better way to use MCP](https://blog.cloudflare.com/code-mode/),
  26 September 2025. MCP tools become a TypeScript API with doc comments from their schemas.
  The agent gets one tool that runs TypeScript in a V8 isolate loaded through the Worker
  Loader API. `fetch()` and `connect()` throw, and the code reaches each MCP server through a
  binding that is already authorized, so it cannot leak a key. The logs go back to the agent.
  The post argues that models have seen far more code than tool calls. It says nothing of
  errors or partial effects.
- Anthropic, [Code execution with MCP](https://www.anthropic.com/research/code-execution-with-mcp),
  4 November 2025. Tools as a tree of TypeScript files (`servers/google-drive/getDocument.ts`)
  that the agent lists and reads as needed, or finds with a `search_tools` tool; loading only
  the definitions it needs took one example from 150,000 tokens to 2,000. Code filters data
  first ("five rows instead of 10,000"), can tokenize personal data before the model sees it,
  and can save working code as a skill. Running agent-written code needs sandboxing, resource
  limits and monitoring. It names Cloudflare's Code Mode as similar findings.
- Anthropic, [Introducing advanced tool use on the Claude Developer Platform](https://www.anthropic.com/research/advanced-tool-use),
  24 November 2025. Programmatic tool calling, in beta then: Claude writes Python that calls
  tools marked with `allowed_callers`, and only the final output enters its context. Its
  budget example checks 20 team members' expenses, 200 KB of rows reduced to 1 KB of results.
  It reports 43,588 tokens falling to 27,297 on complex research tasks, and says not to use it
  where Claude should reason over every intermediate result.
- Claude API docs, [Programmatic tool calling](https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling).
  Listed as stable, on `code_execution_20260120` or later. Each call pauses the code and
  returns a `tool_use` block whose `caller` names the code execution run. Tool results do not
  enter the context or count as input tokens. A pending call times out after about 4 minutes
  inside the code, and `allowed_callers` is not a security boundary. Strong fit: fan-out, large
  results to filter, agentic search. Weak fit: strictly sequential work where each call
  depends on Claude reasoning over the last result. The container has no Internet access
  ([code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool)).
- Cloudflare, [Code Mode: give agents an entire API in 1,000 tokens](https://blog.cloudflare.com/code-mode-mcp/),
  20 February 2026. One MCP server for the Cloudflare API, over 2,500 endpoints, with two
  tools, `search()` and `execute()`, each taking JavaScript run in a Dynamic Worker isolate
  with outbound fetches off by default: the model's code searches the OpenAPI spec, then calls
  the API. About 1,000 tokens against 1.17 million for the same server without Code Mode.
  The only limit the post describes on what the code may do is the OAuth scope the user
  grants when connecting.
- Cloudflare, [Code Mode API reference](https://developers.cloudflare.com/agents/tools/codemode/api-reference/),
  updated 22 July 2026; Cloudflare's [Code Mode page](https://developers.cloudflare.com/agents/tools/codemode/)
  marks the SDK experimental. Tool declarations are generated.
  `DynamicWorkerExecutor` blocks the network by default (`globalOutbound: null`) and stops
  code after 60 seconds; output is `{result, logs}` or `{error, logs}`. `createCodeTool()`
  leaves out tools that need approval, and the durable runtime pauses on them instead.
  `reject()` does not roll back earlier actions, and `rollback()` calls each `revert` in
  reverse order, leaving applied any call without one.
- Patel, Sen, Lumer and Subbiah, [The Bitter Lesson of Tool Calling](https://arxiv.org/abs/2608.06370),
  6 August 2026. On BFCL v4, tools offered as typed Python stubs and called from code
  matched or beat native JSON tool calls in 11 of 14 models.
