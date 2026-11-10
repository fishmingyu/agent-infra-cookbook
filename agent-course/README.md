# agent-course: lessons 01-05

A copy of [`agent/`](../agent/) with the functions of the book's first five lessons left for the learner to write.
Nothing is moved or renamed: every file has the same path and content as in `agent/`, except the functions below,
which keep their signature and docstring and end in a TODO and a `NotImplementedError`.

| Lesson | File | Functions |
| --- | --- | --- |
| 01 request | none | nothing to write |
| 02 messages | [`context/session.py`](context/session.py) | `JSONSession.add_items` |
| 03 tools | [`tools/registry.py`](tools/registry.py) | `ToolRegistry._run` |
| 04 loop | [`loop.py`](loop.py) | `Loop.run`, `Loop._respond`, `Loop._execute`, `Loop._commit` |
| 05 stream | [`model/stream.py`](model/stream.py), [`model/response.py`](model/response.py) | `StreamAccumulator.feed`, `_streamed` |

This is a draft for review, to read side by side with `agent/`. It cannot run yet: its modules import from `agent.`,
and the lesson scripts that exercise each lesson are not included.
