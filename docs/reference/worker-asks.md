# Worker asks reference

For the walkthrough, start with
[A worker that asks](../phase27-orchestration.md#a-worker-that-asks). The
implementation is [ask.py](../../agent/ext/orchestration/ask.py);
[`run_tasks(asks=...)`](worker-tasks.md) parks and wakes the tasks.

## The command

| Form | Command line | The model reads |
| --- | --- | --- |
| Program | `python ask.py [--asks FILE --worker NAME] --to NAME "QUESTION"` | standard output, or standard error with exit code 2 |
| MCP server | `python ask.py serve --asks FILE --worker NAME` | the result of its one tool, `ask(to, question)` |

Without the two options the program reads `ORCHESTRATOR_ASKS` and
`ORCHESTRATOR_WORKER`. The options come first. From the first word that is no
option on, everything is the question, so a question the model left unquoted
is recorded whole, also when a word of it begins with a dash. The program has
no `--help`. `ask.py` imports nothing from the package, so it runs from any
directory.

| Outcome | Program | Tool |
| --- | --- | --- |
| The question is recorded | prints `Your question is recorded as <id>. End your turn now: the answer will be your next prompt.` and exits 0 | returns that sentence |
| `to` or the question is not text, is empty, is longer than `MAX_QUESTION` (4000) characters, or holds half of a character pair, which UTF-8 cannot write | exit 2, the reason on standard error | a tool error with the reason |
| An option the program does not know before the question, an option cut short, or no `--to` before it | exit 2, the usage on standard error | |
| The file cannot be written | exit 2, the reason on standard error | a tool error with the reason |
| No file or no worker is named | exit 2 | the server does not start |

The server speaks MCP over stdio, one JSON-RPC message on each line:
`initialize`, `ping`, `tools/list` and `tools/call`. It answers a call of
another tool with the error -32602 and any other request with -32601, takes
`params` that are no object as none, and skips notifications. A line that is
not a request is skipped: one that is no JSON, and one nested too deep to
read or to answer. A byte that is not UTF-8 is read as U+FFFD, so its line is
served when it is still a request and skipped when it is not.

## Asks

`Asks(file)` is the orchestrator's side of the file.

| Method | Returns | Raises |
| --- | --- | --- |
| `all()` | every `Ask` the file holds, in the order asked | |
| `of(worker)` | the asks of `worker` that were not delivered: open, or answered and not yet sent to it | |
| `ask(worker, to, question)` | the new `Ask`; its id is `<worker>-<n>`, with the first `n` from 1 that no ask in the file has | `ValueError` for a `to` or a question that is not text, is empty, is too long or holds half of a character pair |
| `answer(id, text)` | the `Ask` with its answer | `KeyError` for an id the file does not hold; `ValueError` for an ask already answered, also by an answer given at the same moment, and for an answer that is not text or holds half of a character pair |
| `deliver(id)` | | |
| `env(worker)` | this process's environment with the two variables set | |
| `program(worker=None)` | the program's command line, with the two options when `worker` is given | |
| `mcp(worker)` | `{"command", "args"}`, the server's entry in an MCP configuration | |

`Ask(id, worker, to, question, answer=None, delivered=False)`; `ask.prompt()`
is `The answer to your question <id> (<question>), from <to>: <answer>`.

## The file

| Line | Written by |
| --- | --- |
| `{"ask", "worker", "to", "question"}` | the program or the tool, in the worker's process |
| `{"ask", "answer"}` | `answer()`, which the host calls, and `run_tasks()` for the answer of [another task's worker](worker-tasks.md#a-question-for-another-tasks-worker) |
| `{"ask", "delivered": true}` | `deliver()`, which `run_tasks()` calls once the turn that was sent the answer completed |

Each line is appended in one write and synced, on a line of its own even
after a line a crash cut. A line that is none of the three is skipped,
whatever bytes it holds, and so are an answer or a delivery for an id the
file does not hold, a delivery before an answer, a second answer, and a
second question under one id. `ask()` and `answer()` lock the file with
`flock` from their read to their write, and `deliver()` for its write, so two
commands of one turn that ask at once take two numbers, and of two answers to
one question the second is refused. On a system with no `flock` nothing is
locked.
