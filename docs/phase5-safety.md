# Phase 5: Sandbox & Safety

Tools with side effects need limits. This phase adds them as independent
layers, each modeled on what mainstream agents do.

## Approval

A tool marked `needs_approval` runs only when an `approve(call)` callback
returns `True`:

```python
from agent import Agent, Tool

delete = Tool("delete", "Delete a file", schema, delete_file, needs_approval=True)
agent = Agent(tools=[delete])
agent.run("Remove notes.txt", approve=lambda call: input("Run it? ") == "y")
```

`needs_approval` is a bool, or a function of the parsed arguments that
decides each call, as in the OpenAI Agents SDK. In `tools.json` it is
`"needs_approval": true`. Without a callback, or when it returns anything
but `True`, the tool does not run and the model receives
`{"error": {"type": "Rejected", "message": "rejected by user"}}`, the wording
Codex uses, so that it can try another way. Invalid arguments are reported
without asking.

`run_agent()`, `stream_agent()` and the `Agent` run methods accept `approve`.
All calls of a response are announced first; each is then approved just
before it runs, and a rejection is stored with the other results of its
batch. An exception from `approve`, such as Ctrl+C at a prompt, propagates
and the batch is not stored, so a resumed request asks again.

The OpenAI Agents SDK instead interrupts the run and resumes it from saved
state once someone decides; a synchronous callback keeps the loop simple.

## Safety boundaries

- Approval shows a call as the model sent it. It is only as careful as the
  person who reads it.
- Fetched pages can carry prompt injection. Nothing here detects it; the
  layers above only limit what a misled model can do.
