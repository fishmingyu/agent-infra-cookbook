# Agent coordination reference

The [phase guide](../phase14-coordination.md) develops the learning question.

## Interface and state

Board(database, directory, workers) binds trusted worker names. Tools claim tasks, write independent drafts, publish with task/artifact revisions, release claims, send/read/ack mail. Canonical artifacts live in SQLite; a publication and task completion are atomic.

### Identity is installed with the tools

Board.tools(worker) binds claim ownership and mail sender in Python closures. The model cannot spoof another worker by adding an owner argument.

### Publication is one transaction

Task ownership, task revision and artifact base revision are checked with the artifact write and completion update. A conflict leaves both states unchanged.

### Mail needs an acknowledgment contract

Mailbox reads are repeatable until the recipient explicitly acknowledges a message. Draft path checks and static symlink refusal are not an OS sandbox.

## API

| Call | Contract |
| --- | --- |
| `Board(database, directory, workers)` | Distinct worker names matching `[a-z][a-z0-9-]{0,31}`, each with its own draft directory. |
| `add(id, description)`, `tasks()` | Tasks as `{"id", "description", "owner", "revision", "status"}`, status `pending`, `running` or `completed`. |
| `claim(worker, id, revision)` | `{"id", "owner", "revision"}` with the new revision. A changed or non-pending task raises `ValueError`. |
| `draft(worker, path, content)` | `{"path", "worker"}`: up to 100,000 characters in the worker's own directory. |
| `publish(worker, id, revision, name, base_revision, content)` | `{"id", "artifact", "revision"}`: completes the task and publishes in one transaction. Another owner, a stale task revision or an artifact published since `base_revision` raise `ValueError` and change nothing. |
| `release(worker, id, revision)` | `{"id", "revision"}`: the task returns to pending without an owner. |
| `send(worker, to, text)`, `mail(worker)`, `ack(worker, id)` | 1–4000 characters; unacknowledged mail as `[{"id", "sender", "text"}]`, oldest first. |
| `tools(worker)` | `board_tasks`, `claim_task`, `write_draft`, `publish_task`, `release_task`, `send_mail`, `read_mail`, `ack_mail`, with `worker` bound. |

## Failure and lifetime

Draft directories are not OS isolation and path checks are not a defense against a concurrent hostile filesystem mutator. Claims have no expiry, cross-process task scheduler or automatic dead-worker recovery. Release and merge explicitly.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/coordination.py),
[offline example](../../examples/22_coordination.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
