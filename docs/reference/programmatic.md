# Programmatic tools reference

The [phase guide](../phase12-programmatic.md) develops the learning question.

## Interface and state

ProgramTools(tools, approve=..., check=..., max_steps=2000, max_calls=50) exposes run_program(code). The interpreter supports JSON literals, named variables, subscripts, numeric operations, if, bounded for, direct registered keyword calls, and bounded len/sum/range. Programs must assign result.

### A small language has a smaller authority surface

ProgramTools interprets a Python subset without eval or exec. The whole supported AST, call shapes and reserved names are checked before dispatch.

### Every inner call still crosses a boundary

The interpreter calls registered tools with the program's own `check`, then the `before_tool` hooks of the run that called `run_program` (`run_guard()`), and with the run's context and cancellation. A tool that needs approval is refused unless the program was given `approve`. A hook that only leaves a tool out of a request does not refuse it inside a program: refuse it in `before_tool`. A result cut to its size limit stops the program instead of being used as complete.

### Failure is still possible after effects

Inherited request guards belong to their run's thread. A background worker must
start a child run with its own hooks to execute nested calls; using the parent's
captured guards refuses the call before checks or effects.

Instruction, call and data budgets bound execution: by default 2000 steps and 50 calls; a value of at most 1 MB as JSON; 8 MB in total brought in by inner results and concatenation; lists of at most 1000 items; and numbers within ±2**53. Runtime data errors or budget exhaustion can happen after earlier calls, so programs are not transactions and do not roll back effects.

## API

| Call | Contract |
| --- | --- |
| `ProgramTools(tools, approve=None, check=None, max_steps=2000, max_calls=50)` | Tool names must be public identifiers other than `len`, `sum` and `range`. A registry's `execute()` override is kept. |
| `run(code)`, tool `run_program(code)` | `{"result": value, "calls": n}` for a program of at most 16,000 characters that assigns `result`. |
| Inner calls | Keyword arguments only. The program's `check`, then the calling run's `before_tool` hooks; approval only through `approve`. A failed or truncated result stops the program. |
| Limits | `max_steps` and `max_calls`; a value of at most 1 MB as JSON; 8 MB in total brought in by inner results and concatenation; lists of at most 1000 items for `for` and `range`; numbers within ±2**53. |
| Errors | `ValueError` for unsupported syntax, a failed inner call or an exhausted budget, after any effects of earlier calls. |

## Failure and lifetime

No imports, attributes, arbitrary functions, while, eval, exec or general Python runtime. This is not OS sandboxing. Supported syntax does not prove runtime success, and earlier effects are not rolled back on a later error.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/program.py),
[offline example](../../examples/20_programmatic.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
