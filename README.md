# Agent Infra Cookbook

Build agent infrastructure from scratch — no agent frameworks, no provider SDKs.

Most agent tutorials start from an SDK and teach you how to call it. This project goes the other way: starting from nothing but an OpenRouter-style HTTP API, we build every layer of an agent ourselves — talking to the model, tool calling, the agent loop, context management, and on to subagents, MCP and sandboxing — so that nothing in the stack is a black box.

## Principles

- **No SDKs.** The `agent` package uses only the Python standard library. Every HTTP request, every stream chunk and every protocol detail is visible in the code.
- **Step by step.** Each phase adds one essential part of a modern agent, building on the previous ones.
- **Small and readable.** Code is kept short enough to read end to end; clarity beats completeness.

## What it covers

- **Talking to the model**: raw HTTP chat calls, response parsing, streaming
- **Tools**: letting the model call functions and reach external APIs and the web
- **Agent loop**: the call → execute → feed back cycle that makes a model an agent
- **Context**: conversation history, staying within the context window, saving and resuming sessions
- **Composition & extensions**: subagents, MCP, sandboxing, evaluation

## Tutorial

Phase 2 adds tool definitions, execution and HTTP access; Phase 3 adds the
agent loop and startup configuration. Phase 4 adds sessions with JSON
or SQLite storage and compacts long conversations. See [Phase 2](docs/phase2-tools.md),
[Phase 3](docs/phase3-agent-loop.md), [Phase 4](docs/phase4-context.md)
and the [roadmap](ROADMAP.md).

## Quickstart

Requires Python 3.10+. Run everything from the repository root.
For live examples, put your OpenRouter API key in the git-ignored `.env`:

```bash
echo 'OPENROUTER_API_KEY=sk-or-...' > .env
python -m agent                               # interactive chat with tools and history
python -m examples.01_chat                    # one call + extraction
python -m examples.02_stream                  # streaming
python -m examples.03_tools --offline         # Phase 2: one call + tool execution
python -m examples.04_agent_loop --offline    # Phase 3: feedback loop
python -m examples.05_web_tools --offline     # Phase 3: API + page tools
python -m examples.06_session --offline       # Phase 4: history + save/resume
```

The `--offline` examples need no API key. Omit the flag to use OpenRouter with
a model that supports function tools. Examples call `load_env()` explicitly;
set `OPENROUTER_MODEL` to select a model and `OPENROUTER_BASE_URL` to override
the endpoint.

`python -m agent` is an interactive chat with tools and history. It shows the
model's thinking, tool calls and answer as they arrive; run
`python -m agent --help` for its options, such as keeping a session with
`--session conversation.json` or `--session-db sessions.db`.

Tests run offline and need only `pytest`:

```bash
python -m pip install pytest
python -m pytest
```
