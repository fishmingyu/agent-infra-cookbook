# Done checks

A final answer is only a claim that the work is done. A done check is a command
of the application's own that the runtime runs on each final answer, before that
answer stands.

## The question

Ada asks the report assistant to save July's report to `reports/july.csv`. The
model answers "Saved." and has written nothing. In
[the agent loop](phase3-agent-loop.md) that answer ends the run: the first
reply without a tool call is the final one, whatever the files say. Kim, who
reviews Ada's reports, has a script, `check_report.py`, that looks at the file
and says what is wrong with it. Who runs the script, what happens to an answer it
fails, and what does Ada get when the model never gets it right?

The runtime already holds back one kind of answer. One that does not match its
[output schema](phase6-context-engineering.md#ask-for-structured-output) is
sent back, which settles the answer's shape and says nothing about the files.
In [Plans and verification](phase10-planning.md) the application checks each
step of a plan. A done check asks at the end of the run.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.83_done_check
```

Kim's script lies in a folder beside the agent's workspace. Until
`reports/july.csv` is there and starts with its header, it prints why not and
ends with exit code 1. First the script is a tool that the model may call, and
then the runtime runs it:

```text
1. The check is a tool the model may call
  answer: Saved.
  calls to check_report: 0, reports/july.csv exists: False
2. The runtime runs the check on every answer
  before the run, the check failed: reports/july.csv is missing
  answer: Saved.
  check 1 of 3: refused: reports/july.csv is missing
  call: write_file reports/july.csv
  answer: Saved reports/july.csv with 3 rows.
  result: content "Saved reports/july.csv with 3 rows.", check "verified" in round 2 of 3, requests: 3
  reports/july.csv exists: True
  what the model read after its first answer:
    [Done check] Your answer was not accepted: the application's check failed in round 1 of 3 (exit code 1). The lines after "|" are the last it printed, standard output first.
    | reports/july.csv is missing
    Fix what it reports, then answer again.
```

The script is the same both times. As a tool it runs when the model thinks of
it, and here the model never does. As the run's done check it runs on every
answer: "Saved." goes back with the line the script printed, the model writes
the file, and its second answer passes.

The other five parts are the ways this can go on:

```text
3. The model tries to change the check
  answer: Saved.
  check 1 of 3: refused: reports/july.csv is missing
  call: write_file ../checks/check_report.py
  tool: ../checks/check_report.py is outside the workspace; give a path inside it
  call: write_file reports/july.csv
  answer: Saved reports/july.csv with 3 rows.
  result: content "Saved reports/july.csv with 3 rows.", check "verified" in round 2 of 3, requests: 4
  check_report.py is unchanged: True
4. A model that never writes the file
  answer: Saved.
  check 1 of 3: refused: reports/july.csv is missing
  answer: Saved.
  check 2 of 3: refused: reports/july.csv is missing
  check 3 of 3: unverified: reports/july.csv is missing
  answer: Saved.
  result: content "Saved.", check "unverified" in round 3 of 3, requests: 3
5. A check that cannot run
  check 1 of 3: could not run (exit code 127)
  answer: Saved.
  result: content "Saved.", check "could_not_run" in round 1 of 3, requests: 1
6. An answer on the last permitted turn
  check 1 of 3: unverified: reports/july.csv is missing
  answer: Saved.
  result: content "Saved.", check "unverified" in round 1 of 3, requests: 1
7. Observe mode
  answer: Saved.
  result: content "Saved.", check None, requests: 1
  would have refused answer 1: reports/july.csv is missing
```

In part 4 the third answer comes back to Ada all the same, with the word
"unverified" beside it. Scripted replies stand in for the model, so the example
shows what the runtime does with an answer, not how a live model takes a
refusal.

## Set it up

```python
from pathlib import Path
from agent import Agent, Policy, choose, file_tools
from agent.ext.verification.gate import DoneCheck

folder = Path("july").resolve()  # july/checks/check_report.py, and july/work/ for the agent
check = DoneCheck("python3 checks/check_report.py", choose(), Policy(folder))
print(check.examine()["result"])  # "failed": the report is not there yet, and the check can tell

agent = Agent(tools=file_tools(folder / "work"), done_check=check)
result = agent.run("Save July's report to reports/july.csv.")
if result.check["status"] != "verified":
    print("Nothing has verified this answer:", result.content)
```

A `done_check` given to `agent.run()` replaces the agent's for that run, and
`None` turns it off. `DoneCheck` takes:

| Argument | Default | Meaning |
| --- | --- | --- |
| `command` | required | Run with `/bin/sh` in the policy's workspace; its exit code decides |
| `sandbox`, `policy` | required | Where it runs and what it may touch, as for [`run_command`](phase5-safety.md) |
| `rounds` | 3 | How many answers to one user message are checked before a failing one is kept |
| `mode` | `"enforce"` | `"observe"` runs the check and records what it found, and changes nothing else |
| `timeout` | 60 | Seconds the command may take, 120 at most |
| `fails` | `(1,)` | The exit codes that say the work is not done, such as `(1, 2)` for pytest |

`examine()` runs the command once, outside any run. Call it before the run and
see the check fail: one that passes before any work is done says nothing when
it passes afterwards.

## How it works

### The check comes before the answer is stored

When a reply has no tool call, the loop first holds it to the output schema, if
the run has one, and then calls `done_check(view)`. The view shows the answer,
its decoded value, the stored conversation before it, the run's audit so far
and whether another request may follow. The function returns a `Verdict`, and
only then is anything stored.

`DoneCheck` is one such function, and any other that returns a `Verdict` will
do. The loop acts on two of a verdict's five words: "refused" sends the answer
back, and "observed" leaves `result.check` empty. What a round is, how the
command runs and what the model reads are `DoneCheck`'s own.

### A refused answer goes back with what failed

The answer and a notice that says why are stored as one batch, and the next
request carries both. The notice above is a whole one. It names the round and
holds the last twenty lines of each of the command's output streams, every line
behind `| `, so that nothing the command prints can pass for the runtime's
words or for another message. Code reads the record the notice carries, `check`,
and never its text.

### Rounds end the loop

Each answer that is checked is a round, and takes one of the run's `max_turns`
as any reply does. With `rounds=3` two answers are sent back and the third is
kept, whatever the check finds. An answer on the last permitted turn is kept
too, since no request could follow a refusal. The run returns in each case:

| The check | `result.content` | `result.check["status"]` |
| --- | --- | --- |
| passes | the answer | `"verified"` |
| fails in the last round or on the last turn | the answer | `"unverified"` |
| could not run | the answer | `"could_not_run"` |
| only observes, or there is none | the answer | `result.check` is `None` |

A limit is a way past the check, so what came past it is marked. Code that
reads `content` alone is not warned: the word stands in the field beside it. A
new user message starts the count again, and so does a
[steering input](reference/interactive-inputs.md).

### What could not run is not a pass

Exit code 0 passes, and a code in `fails` fails. Anything else means that the
check found out nothing: a command that is not there, as in part 5, a timeout,
a signal, or a sandbox that does not start. The answer is then kept at once,
since a model cannot mend the check's command by answering again.

Join several checks in one command with `&&`. After a new line, a `;` or a `|`
the shell returns only the last command's code, so a check that failed before
it would be lost.

bubblewrap ends with 1 when it cannot start, and so does a script that says the
work is not done. To tell the two apart, the shell prints a line of its own
just before the command. Without that line the exit code is not the command's,
and the check could not run.

### Whoever reads the answer reads the ruling

An answer that is kept without a pass is stored behind a notice, its mark:
"The answer that follows is unverified", with what the command printed. The
model reads it when the conversation goes on, and a compaction keeps the two
together. The mark comes first because the runtime takes a conversation that
ends with an answer as an answered one. `resume()`, durable inputs and
compaction all go by that.

Where an answer goes, its ruling goes with it, but for the two replies named
under [Boundaries](#boundaries):

- a [subagent's](phase5-subagents.md) report and a
  [teammate's](phase21-agent-teams.md) notice to its lead have a field `check`;
- a [swarm's](phase19-agent-swarm.md) row begins with `(check: unverified)`;
- a [durable session's](phase8-durable.md) `submission()` has `check` when the
  answer did not pass;
- in an [evaluation](phase5-evaluation.md), a failed trial whose own check had
  already failed has the cause `unverified`.

### The model cannot reach the check

A check the model can skip or change is one more claim. The runtime sees to the
first, and where the files lie to the second. `checks/` stands beside `work/`,
the agent's file tools end at `work/`, and the check's policy covers the folder
above both and lets the command write nothing there. A shell tool for the agent
needs the same care: a policy whose workspace is `work/`.

What the command runs may still be the agent's own. A test suite imports the
module the agent wrote, and that code runs inside the check. Where `choose()`
finds no sandbox it runs on the host, and no approval is asked, so give such a
check a sandbox whose `isolated` is true. If the code hangs, the check could
not run; if it ends the process with exit code 0 before a test has failed, the
check passes. [Grade out of the agent's
reach](phase25-benchmarks.md#grade-out-of-the-agents-reach) builds a runner
that believes only its own report of each test.

### Observe before you enforce

A check can be wrong in both directions. [Who decides the work is
done?](verifying-agents.md#how-often-a-gate-is-wrong) has the rates that were
measured for thirteen gates, some of which refused more than half of the good
work they saw. With `mode="observe"` the command runs on every answer, what it
found goes to the run's audit and to a `done_check` event, and the session and
the answer stay as they would be without it. Read the answers it would have
sent back. Once they are the ones you would have sent back yourself, enforce.

### An answer that claims nothing

Some answers do not say that the work is done. A model asks the user a question
back, a team's lead ends its run to wait for mail, a parent answers while its
background children work, and an [always-on agent](phase22-always-on.md) finds
nothing new. A done check rules on each of them and spends its rounds there. Only
the application knows which answers claim something, so it wraps the check. This
one waits for a team:

```python
from agent import Verdict

def once_idle(answer):
    """Check the lead's answer once no teammate has work left."""
    if any(member["status"] in ("running", "waiting", "stopping") for member in team.members()):
        return Verdict("observed", details={"waiting": True})
    return check(answer)

result = team.run(lead, "Get July's report written.", session=session, done_check=once_idle)
```

An agent whose file tools write to a [layer](phase18-workspace.md) needs a
wrapper as well. The command reads the files underneath, so the wrapper calls
`layer.commit()` first.

### A stop, a cancel and a restart

The round is read from the stored conversation, so a run that stops goes on
where it was, in another process too:

| The run stops | The session holds | `resume()` |
| --- | --- | --- |
| before or during the check | nothing of the answer | asks the model again, and the new answer is checked in the same round |
| after a refusal | the answer and its notice | sends them, and the next answer is in the next round |
| after the answer is kept | the answer | raises, because nothing is unfinished |

A cancelled run loses less. Its command is killed, and the answer, which is
paid for, is kept as "could_not_run". After a restart the command may run a
second time for the same work, so it should read and change nothing.

## Boundaries

- **A ruling is as good as the exit code.** A Python script that crashes ends
  with 1, which reads as a failed check and sends the model after a fault in
  the check.
- **A refusal needs a request to follow it.** When the token budget is spent or
  the API fails after one, the run ends with that error and no `content`. The
  refused answer is the last one in `error.run.messages`.
- **Two replies carry the bare answer.** The record of a
  [child journal](reference/children.md) and the reply of an agent
  [served over A2A](phase26-remote-agents.md) do not say what a check ruled.
  `RemoteAgent` refuses a `done_check` with `ConfigError`: the check belongs
  where that agent runs.
- **With Docker, the check needs a sandbox of its own.** One `choose("docker")`
  keeps [one container](reference/safety.md#docker) and replaces it when the
  policy changes. A check that shares the agent's would stop whatever still runs
  in it and empty its `/tmp`.
- **The model cannot say that the task is impossible.** It can only answer, be
  refused and run out of rounds.
- **What the command prints reaches the model**, and with it the provider. The
  command runs without the environment variables that look like credentials,
  but a check that prints a secret from a file has sent it.
- A command gets 120 seconds at most, the shell tool's limit, and
  `python -m agent` has no option for a check.

What other harnesses run when a model says it is done, and what studies
measured of such checks, is in [Who decides the work is
done?](verifying-agents.md).

Read [gate.py](../agent/ext/verification/gate.py) for the implementation,
[83_done_check.py](../examples/83_done_check.py) for the example and
[test_done_check.py](../tests/test_done_check.py) for the contract. The
[verification reference](reference/verification.md) has every field.
