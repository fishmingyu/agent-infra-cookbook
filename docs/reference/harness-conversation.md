# Harness conversation reference

For the walkthrough, start with
[One conversation, two harnesses](../phase27-orchestration.md#one-conversation-two-harnesses).
The implementation is
[conversation.py](../../agent/ext/orchestration/conversation.py); each harness
is a [`Worker`](harness-driver.md).

## Conversation

`Conversation(file, workers, *, limit=4000)`: `workers` maps a name to a
`Worker`, and `limit` is the number of characters of earlier turns one prompt
may carry.

| Method | Returns | Raises |
| --- | --- | --- |
| `turns()` | every `Exchange` the file holds, numbered from 1 | |
| `cursor(name)` | the number of the last turn the harness ran to completion in the session its worker holds; 0 when there is none or when its worker's log holds no session | `KeyError` for a name with no worker |
| `prompt(name, question, *, fresh=False)` | `(prompt, carried, cut)`: the text, the numbers of the turns it carries, and how many were left out | `KeyError` |
| `send(name, question, *, fresh=False, on_event=None)` | the `Exchange` of the turn, after it is appended to the file | `KeyError`; `ValueError` while another turn of the conversation runs; `OSError` when the file cannot be written, before the worker is sent anything; what `Worker.send()` raises |

`fresh=True` starts a new session of that harness and builds the prompt as for
a harness whose cursor is 0.

`Exchange(number, harness, question, answer, status, carried=(), cut=0, session=None)`:
`status` is the turn's status from the [driver](harness-driver.md), `answer`
is `None` unless it is `completed`, and `session` is the id of the session the
turn ran in, when the harness reported one. A turn that completed with no
message is carried with an empty answer.

## The prompt

The turns carried are those after the harness's cursor whose status is
`completed`. From the newest back, a turn is kept while the text of the turns
kept so far and its own stay within `limit` characters; the first turn that
does not fit ends the list, and it and every older one count as cut. With no
such turn the prompt is the question, unchanged. Otherwise:

```text
Turns of this conversation that you have not seen (<n> earlier left out):

Turn <number>, asked of <harness>: <question>
Turn <number>, <harness> answered: <answer>

Your turn: <question>
```

The words in brackets are there only when turns were cut. Each turn carried is
a paragraph of its own.

## The file

One JSON object on each line, appended and synced after a turn has ended:
`{"harness", "question", "answer", "status", "carried", "cut", "session"}`. A
turn's number is its place among the lines that hold a turn. A line that holds
none, as a crash can leave, or one with a value of the wrong type, is skipped,
and the next turn starts a line of its own. A turn whose `on_event` raised, or
whose process was stopped before the line was written, is not in the file.
