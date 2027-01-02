# Agent team reference

The contract of [team.py](../../agent/ext/agents/team.py). The
[phase guide](../phase21-agent-teams.md) develops the question and compares the
design with Claude Code and Codex; [53_agent_team.py](../../examples/53_agent_team.py)
runs it offline.

A `Team` composes a [Board](coordination.md), which holds the task list and the
mail, with one thread and one in-memory Session per teammate. It lives in the
extension layer and changes nothing in the loop or the runtime: it uses the
loop's `inbox` hook, a request hook that adds tools through
`registry.with_tools()`, `Agent.run` and `Agent.resume`.

## Setup

`Team(board, agents, *, lead="lead", max_teammates=4, max_running=4, max_turns=10, approve=None, on_deliver=None, **params)`

| Argument | Contract |
| --- | --- |
| `board` | A `Board` whose workers are the names the team may use. `lead` must be one of them; each other worker is a name the lead may give a teammate. The team expects to own the board's mail: use `Team.send`, not `board.send`, so an idle teammate is woken. |
| `agents` | `Subagent(name, description, agent)` entries, the kinds of teammate the lead may add. Names must be distinct and nonempty. An `Agent` whose tools include a lead tool or a tool the team adds (`send_message` and the Board's task tools) raises `ValueError`: a teammate cannot add teammates. |
| `max_teammates` | Teammates that have not stopped. A positive integer. |
| `max_running` | Teammate runs at once; a teammate with input and no free slot is `waiting`. The lead's runs are not counted. A positive integer. |
| `max_turns` | Each teammate run's model requests. A positive integer. |
| `approve(name, call)` | Decides a teammate's call that needs approval, from the thread that runs the lead. Only `True` approves; a string is the reason the teammate's model gets for the rejection. Without it, such calls are rejected. |
| `on_deliver(record)` | Called from the recipient's thread once per delivered message, after its Session holds it. An exception from it is ignored. |
| `params` | Join every teammate run, such as `client`, or a [`done_check`](verification.md) that rules on every teammate's answers. A `context` here replaces the lead's run context in every teammate run. `session`, `cancel`, `inbox`, `hooks` and `approve` raise `ValueError`: the team sets them. |

A kind's `Agent` is shared by every teammate of that kind, from several
threads; its tools must be safe to call concurrently.

## The lead's tools

`team.tools()` returns five `Tool`s. Their handlers are the methods below, so a
host may call them directly; every `ValueError` reaches the model as a tool error
it can read.

| Tool | Method | Returns | Refused with `ValueError` |
| --- | --- | --- | --- |
| `add_teammate(name, agent, task)` | `add` | `{"name", "agent", "status"}`, status `running` or `waiting` | an unknown kind, an empty task, a name that is not a free Board worker, a name already used in this team, `max_teammates` reached, a closed team |
| `send_message(to, text)` | `send(lead, to, text)` | the Board's `{"id", "to"}` | `to` not the lead or a teammate, `to` the sender, a stopped or stopping recipient, text outside 1–4000 characters, a closed team |
| `list_team()` | `list_team` | `[{"name", "agent", "status", "tasks"}]` in the order added; `tasks` are the ids of the running Board tasks it owns | never |
| `create_task(description, needs=[])` | `create_task` | `{"id", "description", "needs", "revision": 0}`; ids are the next free `T1`, `T2`, ... | a description outside 1–4000 characters, `needs` not a list of strings or naming a task that does not exist, a closed team |
| `shutdown_teammate(name)` | `shutdown` | `{"name", "status"}`: `stopped` for an idle or waiting teammate, `stopping` for a running one, including one whose first run `add` gave a slot and that has not started yet | an unknown or already stopped teammate |

`add` starts the teammate's thread. Its first run is `agent.run(task)` on a new
`JSONSession`. Every run of that teammate gets as its `context` the lead's
`run_context()` at the time of the `add` call, unless `params` holds a `context`,
which replaces it. The thread runs in a copy of that call's context variables.

## A teammate's tools

Each request of a teammate run offers the kind's own tools plus:

- `send_message(to, text)`, with the teammate's name bound as sender;
- the Board's task tools for that name: `board_tasks`, `board_schedule`,
  `read_artifact`, `claim_task`, `write_draft`, `publish_task`, `release_task`,
  `renew_claim` and `fail_task`.

No tool takes a sender or owner; a call with an extra argument fails as a tool
error. The Board's `send_mail`, `read_mail` and `ack_mail` are not offered, nor
any lead tool: a call of `add_teammate` is answered as an unknown tool.

## States

| Status | Meaning |
| --- | --- |
| `running` | In a run, holding one of `max_running` slots. |
| `stopping` | Running, with a shutdown asked; it stops when the run ends. |
| `waiting` | Not in a run, with input (its first task or a message) and no free slot yet. |
| `idle` | Not in a run, with no input. |
| `stopped` | Its thread has ended or will end without another run: shut down, closed, or stopped on an unexpected error. |

Transitions: `add` makes a teammate `running` when a slot is free, else
`waiting`; a free slot moves a `waiting` teammate to `running`; a run's end makes
it `stopped` if a shutdown was asked or the team closed, `waiting` if the run
ended without an error and mail waits for it, else `idle`; a message to an
`idle` teammate makes it `waiting`.

After a failed run the teammate is `idle` even if mail waits: that mail stays
unacknowledged until the next message wakes it, and a first task the run never
stored, because it failed before storing anything, is kept for that next run.
A persistent fault therefore costs one run per message.

## Delivery

Each message is one Board mail row: sender, recipient and text. A member's
mailbox turns its unacknowledged rows, oldest first, into notices:

```json
{"role": "notice",
 "content": "[Team message] {\"from\": \"drafter\", \"text\": \"Receipt 42 is in both sections: ...\"}",
 "team_mail": {"board": "<board.journal_id>", "mail": 2, "from": "drafter", "kind": "message"}}
```

The sender in both places comes from the mail row, which the host wrote; the
message's text is a JSON string inside the content. `kind` is `message` or
`idle`. An idle notice's content is `IDLE` followed by the report the team wrote.

| Recipient's state | When the notice is stored |
| --- | --- |
| In a run | The loop's `inbox`, before the next model request, after the whole previous batch. A message that arrives after the run's last request waits for the next run. |
| Idle or waiting | When it gets a slot, its thread stores every waiting notice in its Session and calls `agent.resume(session)`; the run answers them. A first task, if still pending, starts as `agent.run(task)` and the notices follow before its first request. |

Acknowledgment: before each delivery and after each run, the mailbox reads the
Session and acknowledges, with `board.ack`, each row whose `team_mail` record
the Session holds. Only then is the delivery appended to `team.delivered` and
passed to `on_deliver`, as `{"to", "from", "kind", "text", "mail", "delivery"}`,
where `delivery` is `request` or `wake`. A row whose notice was offered but not
stored stays unacknowledged: storing it failed, which stops the run, so it is
offered again when the member next runs. Each row is stored in a Session at
most once.

`team.inbox(session)` returns the lead's inbox for runs on `session`: it calls
`ask_pending()` when `approve` is set, then delivers as above. Pass the session
the lead runs with; a lead run without a session has nothing to acknowledge
against.

## The lead's runs

`team.run(lead, prompt, *, session, **options)`, in the calling thread:

1. `lead.run(prompt, session=session, inbox=team.inbox(session), **options)`;
2. acknowledge what the run stored;
3. wait, calling `ask_pending()` every 50 ms, until the lead has unacknowledged
   mail, no teammate is `running` or `waiting`, or the team is closed;
4. with mail, store its notices in `session` and `lead.resume(session, ...)`,
   then go back to step 2.

Each lead run's `inbox` is the team's, followed by the lead Agent's own `inbox`,
or the `inbox` given in `options`, such as `Subagents.finished`.

It returns the result of the lead's last run. An error that stops a lead run
propagates after step 2. A `cancel` event in `options` that is set during step 3
ends the wait: no one is asked anything more, and `Cancelled` is raised with the
lead's last result as its `run`. Either way, teammates keep running until
`close()`. Teammates that are `idle` when `team.run` returns stay idle; another
`team.run` or a message wakes them.

A `done_check` in `options`, or the lead Agent's own, rules on the answer of each
of these runs, also when the lead ends its run only to wait for a teammate.
[An answer that claims nothing](../phase28-done-check.md#an-answer-that-claims-nothing)
shows one that only observes such an answer.

## Idle notices

When a teammate's run ends, unless the team is closed, the team mails the lead:

```text
[Teammate idle] {"name": "checker", "status": "idle", "answer": "The totals are right: 1,069.80 EUR. ..."}
```

`status` is the teammate's status after the run: `stopped` when a shutdown was
asked, `waiting` when a message arrived during the run's last request and the
next run answers it, else `idle`. The report has
`answer`, the run's final content, when the run finished, and `error`, as
`"Type: message"`, when it raised: `MaxTurnsExceeded`, an `APIError`, or anything
else, from a bad configuration to a `SystemExit`. `check` is the done check's
last ruling on the run's answers: `verified`, `unverified` or `could_not_run`
beside an `answer`, or `refused` beside an `error`, when the run stopped after
it had sent an answer back. It is left out when no check ruled or one only
observed. The answer and error are cut from the middle so that the report fits
the Board's 4000 characters, and lone surrogates are replaced with U+FFFD. A
wake that found its mail already delivered starts no run and sends no notice.

## Approvals

A teammate's `approve` queues the call and waits. The thread that runs the lead
asks `approve(name, call)` in the order the questions arrived: in
`team.inbox`, before each lead request, and while `team.run` waits; a host can
also call `team.ask_pending()`. A question no one has begun to ask within 300
seconds is withdrawn and the call rejected; once asked, the teammate waits for
the answer. Closing the team stops a waiting teammate with `Cancelled`. An
exception from `approve` rejects that call and propagates from where it was asked.
Nothing a member writes can answer a question.

## Lifecycle

- `shutdown(name)` lets the current run finish, tools and model request
  included, and a first run `add` gave a slot still runs; then the teammate stops. Its undelivered mail stays unacknowledged
  on the Board, and messages to it are refused.
- `close(wait=5)` refuses further teammates, messages and tasks, sets every teammate's cancel event,
  wakes every waiting thread and joins each for up to `wait` seconds, or until it
  stops when `None`. The loop checks the cancel event before each request and
  each tool call; a tool may check `cancel_requested()`. A run stopped by
  `close()` sends no idle notice. `Team` is a context manager that closes on exit.
- `members()` returns, for the host, each teammate's `name`, `agent`, `status`,
  `tasks`, `runs`, `usage` and `compaction_usage`, accumulated over its runs.

## What is not kept

The team is not durable. Its threads, teammates' Sessions, statuses, pending
questions and the record of which mail ids are idle notices live in this
process. After a restart the Board still has tasks, claims, artifacts,
publications and any unacknowledged mail; a new `Team` over it starts with no
teammates and would deliver that mail to new ones. For identities, inputs and
outcomes that survive a restart, use the [child journal](children.md) and the
[child tree](child-tree.md); the [swarm dispatch bridge](swarm-dispatch.md)
connects Board tasks to them.

## Verification

[test_agent_team.py](../../tests/test_agent_team.py) pins delivery between
batches and on wake, host-bound senders, idle notices with the last answer or
error, stale and early claims refused by the Board, the flat team,
`max_teammates` and `max_running`, shutdown after the current run, `close`,
acknowledgment after storage, single delivery, a message during the final
request, a run that cannot start, the report bound, the lead's own inbox,
approvals from the lead's thread and feedback for bad arguments.
