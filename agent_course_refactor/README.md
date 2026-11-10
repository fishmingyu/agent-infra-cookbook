# agent_course_refactor: lessons 01-05, re-laid out

The same course as [`agent_course/`](../agent_course/), on a re-laid-out copy of the runtime: a function a learner
writes sits in a file that holds only that lesson's functions, and what is provided sits in the files beside it.
Each module's docstring starts with `Lesson NN · name: you write ...`, `Provided`, or `No lesson`.
The functions below keep their signature and docstring and end in a TODO and a `NotImplementedError`.

| Lesson | File | Functions |
| --- | --- | --- |
| 01 request | none | nothing to write |
| 02 messages | [`session/json_session.py`](session/json_session.py) | `JSONSession.add_items` |
| 03 tools | [`tools/registry.py`](tools/registry.py) | `ToolRegistry.run_call` |
| 04 loop | [`loop/loop.py`](loop/loop.py) | `Loop.run`, `Loop.execute_batch`, `Loop.commit` |
| 05 stream | [`model/stream.py`](model/stream.py) | `StreamAccumulator.feed`, `streamed` |

What moved, compared with `agent/`:

| Before | After |
| --- | --- |
| `loop.py` | `loop/`: `base.py` (provided), `loop.py` (lesson 04), `hooks.py` (lesson 06), `entry.py` |
| `context/session.py` and its backends | `session/`: a layer of its own, below `context/` |
| `runtime.py` (Agent and context control) | `runtime.py` (Agent only); `context/window/` (keeping each request within the model's window) |
| one module per tool, model or extension feature | that module, plus a provided `*_base.py` beside it |

The code it was made from passes the full test suite with `agent/` replaced by it (2534 passed, 19 skipped), apart from
the book build test, which needs a git checkout. It starts from `agent/` plus the uncommitted split of `Loop.run` on
the `loop-sections` branch. Private names that now cross between files became public, such as `Loop._commit` to
`Loop.commit`.

This is a draft for review, like `agent_course/`. It cannot run as it is: its modules import from `agent.`, and the
lesson scripts are not included.
