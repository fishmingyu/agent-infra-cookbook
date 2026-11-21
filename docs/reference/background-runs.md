# The caller left. What did the run do?

`BackgroundRuns` starts runs that go on after the caller stops waiting. `start()`
returns the run's id at once; the run streams on a thread of its own. Each thing it
does is saved, numbered, in a SQLite file, so a caller that left reads on from the
last event it saw, from this process or another, and `cancel()` asks a run to stop
before its next model request.

The implementation is `agent/ext/runs.py`. It uses only `Agent.run_stream()` and
the run's `cancel` event; the loop and runtime know nothing of it. Run it offline:

```bash
uv run python -m examples.51_background
```

```text
state: done
events: tool_call read_logs, tool_result read_logs, tool_call count_errors, tool_result count_errors, answer, ended done
after 2: tool_call count_errors, tool_result count_errors, answer, ended done
cancel asked: True cancelling
state: cancelled
events: tool_call write_summary, tool_result write_summary, ended cancelled
```

## Contracts

- `start(prompt, **options)` writes the run as `running` before it returns its
  id. The options go to `run_stream()`; `cancel` is refused, since the run owns
  its own.
- Events are numbered from 1 and saved as they happen: each tool call before it
  runs, each tool result, the final answer, and last `ended` with the run's
  state, and the error of a failed run. Text is saved as whole answers, not as
  the pieces a stream delivers.
- `events(id, after=n)` returns the events numbered after `n`, the same ones
  every time. An unknown id raises `ValueError`.
- `cancel(id)` sets the run's cancel event and its state to `cancelling` and
  returns `True` only for a running run of this process. A step under way,
  such as a tool call, finishes; the run stops before its next model request
  and ends `cancelled`.
- `state(id)` is one of `running`, `cancelling`, `done`, `cancelled` and
  `failed`. `wait(id, timeout)` joins a run of this process and returns it.
- A run belongs to the process that started it. If that process stops, the file
  keeps the events saved so far, the run stays `running`, and nothing resumes
  it; [durable execution](durable.md) is what survives a restart.

## API

| Name | Does |
| --- | --- |
| `BackgroundRuns(agent, path)` | Creates the two tables of the file at `path` if they are missing. |
| `start(prompt, **options)` | Starts a run and returns its id. |
| `events(id, after=0)` | The run's events after the given number, each with its number as `n`. |
| `state(id)` | How the run stands. |
| `cancel(id)` | Asks a running run of this process to stop. |
| `wait(id, timeout=None)` | Waits for a run of this process to end and returns its state. |
