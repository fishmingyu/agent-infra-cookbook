# Verification reference

For the walkthrough, start with [Done checks](../phase28-done-check.md). The
check that runs a command is [gate.py](../../agent/ext/verification/gate.py);
where the loop asks it is `Loop._done` in [loop.py](../../agent/loop.py).

## DoneCheck

`DoneCheck(command, sandbox, policy, *, rounds=3, mode="enforce", timeout=60.0, fails=(1,))`

| Argument | Meaning |
| --- | --- |
| `command` | a shell command for [`run_command`](../phase5-safety.md), run in the policy's workspace with empty standard input and no environment variable whose name contains KEY, SECRET or TOKEN |
| `sandbox`, `policy` | the `Sandbox` it runs in and its `Policy`, read-only unless the policy says `writable=True`; with [Docker](safety.md#docker), an object that no other command uses |
| `rounds` | how many answers to one user message are checked before a failing one is kept |
| `mode` | `"enforce"`, or `"observe"`, which rules "observed" on every answer |
| `timeout` | seconds for the command, within the shell tool's `MAX_TIMEOUT` (120) |
| `fails` | the exit codes that say the work is not done |

| Call | Contract |
| --- | --- |
| `check(view)` | Runs the command, reads the round from `view.history` and returns a `Verdict`. |
| `check.examine()` | Runs the command once and returns `{"result", "exit_code", "timed_out", "lines"}`. `lines` holds the last 20 lines that are not blank of standard output, then those of standard error, each cut after 300 characters. |
| `next_round(history)` | The round of the answer that follows `history`: one more than the refusal it answers, else 1. |

| `result` | When | `exit_code` |
| --- | --- | --- |
| `"passed"` | the command ended with 0 | 0 |
| `"failed"` | it ended with a code in `fails` | that code |
| `"could_not_run"` | it ended with any other code or by a signal, timed out, or never started; the run was cancelled; the policy asks for something the sandbox cannot do | the code, negative for a signal; `None` after a timeout or when the command never started |

The shell prints `[the done check starts]` on standard error before the command.
A sandbox that cannot start ends with 1 as well, so without that line the exit
code is not taken for the command's. The line is never shown.

`examine()` raises nothing but `KeyboardInterrupt`: any other error becomes a
check that could not run, with the error as its one line. The constructor raises
`ValueError` for an empty command, `rounds` under 1, an unknown mode and a
timeout outside `(0, 120]`, since each would check nothing or enforce where
observing was asked for. A `DoneCheck` holds no state, so several runs may share
one.

## What a check gets and returns

`done_check` is an argument of `Agent` and of its `run()`, `resume()`,
`run_stream()` and `resume_stream()`, where it replaces the agent's and `None`
turns it off; `run_agent()`, `stream_agent()` and `Loop` take it too. It is
called with an `AnswerView` for each answer that matched the output schema,
before the answer is stored, and returns a `Verdict`.

| `AnswerView` | Meaning |
| --- | --- |
| `content` | the answer's text |
| `output` | the answer decoded, when the run has an output schema |
| `history` | the stored conversation before this answer, with every record; a compaction removes nothing from it |
| `audit` | the run's audit so far, such as each tool execution |
| `last_turn` | `True` when no request can follow this answer |
| `context` | what the caller passed as the run's `context` |

Containers in a view are read-only.

`Verdict(status, notice=None, details={})`:

| `status` | `notice` | What the loop does | `Run.check` |
| --- | --- | --- | --- |
| `"verified"` | none | stores the answer | the record |
| `"refused"` | required | stores the answer and the notice, and goes on; on the last permitted turn it raises `MaxTurnsExceeded` after storing them | the record |
| `"unverified"` | required | stores the notice, its mark, and then the answer | the record |
| `"could_not_run"` | required | the same | the record |
| `"observed"` | none | stores the answer | `None` |

`Verdict` raises `ValueError` for another status, for a notice that is missing
or out of place, and for `details` that JSON cannot hold. Details may hold parts
of the view: they are copied as plain JSON.

An exception from a `done_check` stops the run before the answer is stored.

## The record

Each verdict leaves one record, the verdict's `details` with its `status`. It is
`Run.check` until the run stores another answer or an input taken at `"idle"`
asks for one, a row `{"kind": "done_check", "check": {...}}` in `Run.audit`, the
`check` of a `{"type": "done_check", "check", "message"}` event, and the `check`
of the stored notice when there is one. This is a refusal by a `DoneCheck`:

```json
{"role": "notice",
 "content": "[Done check] Your answer was not accepted: the application's check failed in round 1 of 3 (exit code 1). The lines after \"|\" are the last it printed, standard output first.\n| reports/july.csv is missing\nFix what it reports, then answer again.",
 "check": {"round": 1, "rounds": 3, "command": "python3 checks/check_report.py", "result": "failed",
           "exit_code": 1, "timed_out": false, "lines": ["reports/july.csv is missing"], "status": "refused"}}
```

`result` is what the command found out, and `status` what became of the answer.
A mark begins "The answer that follows is unverified: the application's check
failed in round 3 of 3 (exit code 1), and no round was left to fix it.", with
"no turn" in place of "no round" on the run's last turn, or "The answer that
follows is unchecked: the application's check could not run (exit code 127)."
The lines follow in the same way.

The event comes after the batch is stored. In a stream the answer's text has
been shown by then, and a `done_check` event whose status is "refused" says that
it was not the answer, as `output_rejected` does for a wrong shape.

## How a run ends

| Ending | Stored after the request | `content` | `check["status"]` |
| --- | --- | --- | --- |
| the first answer passes | A1 | A1 | `"verified"` |
| refused once, then passes | A1, refusal, the work, A2 | A2 | `"verified"`, `round` 2 |
| fails in every round | A1, refusal, A2, refusal, mark, A3 | A3 | `"unverified"`, `round` 3 |
| the check could not run | mark, A1 | A1 | `"could_not_run"` |
| observed | A1 | A1 | `check` is `None` |
| refused, and the next request fails or cannot be paid for | A1, refusal | the error; `error.run.content` is `None` | `"refused"` on `error.run` |
| refused, and the last permitted answer has the wrong shape | A1, refusal, A2, its `[Output check]` notice | the error; `error.run.content` is `None` | `error.run.check` is `None` |

A round costs a turn and adds none. What restarts the count is a `user` message,
a steering or follow-up `input`, or an answer that stood. Tool batches, other
notices, summaries, an answer of the wrong shape and one that another check
refused without a `round` of its own leave it as it is. Input that waits for an
idle run is taken after an answer that stands, a marked one included, and never
after a refusal; `output` and `check` are cleared when it is.

## When a run stops during the check

| What happens | What is stored | Going on |
| --- | --- | --- |
| The run is cancelled | the answer: behind a mark that says the check could not run, or as it is in observe mode | the run ends where a cancel ends one without a check |
| Ctrl+C, a killed process, or a `done_check` that raises | nothing of the answer | `resume()` asks the model again, and the same round is checked |
| The process stops after a refusal was stored | the answer and the refusal | `resume()` sends them; the next round follows |

With [recorded responses](model-steps.md) the answer is not asked for again: the
recorded one is checked a second time. `resume()` needs the check again unless it
is the agent's own. A `JSONSession` keeps what its last `save()` wrote.

## Who else reads the ruling

| Where | What it shows |
| --- | --- |
| a [subagent's](../phase5-subagents.md) report and a teammate's [idle notice](agent-team.md) | `"check"`, the status; no field when nothing ruled |
| a [swarm's](agent-swarm.md) row | `(check: unverified)` or `(check: could_not_run)` before the answer |
| [`submit()` and `submission()`](durable.md) | `check` for an answer that did not pass |
| an [always-on](../phase22-always-on.md) record | `result.check`, and `finished` for an earlier turn the wake finished first |
| `failure_cause()` of a [trial](../phase5-evaluation.md) | `"unverified"` when its own check had failed on the answer it kept |
| a compaction | keeps a mark with its answer |
| the next request's size | counts a mark that no request has held yet |

## Limits

One command, of 120 seconds at most; one command can run several checks, joined
by `&&`. A mark counts as already sent for the
[flush reminder](../phase6-context-engineering.md#save-before-compaction), which
is skipped when a mark is what crosses its threshold. `pop_item()` takes the
answer and leaves its mark, as it takes one entry of any batch. A child
journal's record and an A2A reply carry the answer without its ruling, and
`RemoteAgent` raises `ConfigError` for a `done_check`.

## Source

See [the implementation](../../agent/ext/verification/gate.py), the
[offline example](../../examples/83_done_check.py) and
[the tests](../../tests/test_done_check.py).
