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

Phase 2 adds function definitions, execution and HTTP access. See the
[Phase 2 walkthrough](docs/phase2-tools.md), [Phase 3 loop](docs/phase3-agent-loop.md)
and [roadmap](ROADMAP.md).

## Quickstart

Requires Python 3.10+ and an [OpenRouter](https://openrouter.ai) API key. Run everything from the repository root.

```bash
echo 'OPENROUTER_API_KEY=sk-or-...' > .env   # git-ignored, loaded by the examples
python -m examples.01_chat                   # one call + field extraction
python -m examples.04_agent_loop --offline  # tools + model feedback
python -m examples.03_tools --offline  # one call + tool execution, no key needed
python -m examples.02_stream                 # streaming
```

Set `OPENROUTER_MODEL` in `.env` to pick a model (default: `deepseek/deepseek-v4.1-flash`).

The tests run offline and need only `pytest` (`pip install pytest`):

```bash
python -m pytest
```
