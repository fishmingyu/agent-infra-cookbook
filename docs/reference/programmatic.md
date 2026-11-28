# Programmatic tools reference

The contract of `ProgramTools`, which runs a small Python subset over registered tools.
[Programmatic tools](../phase12-programmatic.md#how-it-works) explains why the language is small and why every inner call
still crosses a boundary, and sets the program beside [Code Mode](../phase12-programmatic.md#code-mode) and the
Claude API's programmatic tool calling.

## API

| Call | Contract |
| --- | --- |
| `ProgramTools(tools, approve=None, check=None, max_steps=2000, max_calls=50)` | Tool names must be public identifiers other than `len`, `sum` and `range`. A registry's `execute()` override is kept. |
| `run(code)`, tool `run_program(code)` | `{"result": value, "calls": n}` for a program of at most 16,000 characters that assigns `result`. |
| Inner calls | Keyword arguments only. The program's `check`, then the calling run's `before_tool` hooks; approval only through `approve`. A failed or truncated result stops the program. |
| Limits | `max_steps` and `max_calls`; a value of at most 1 MB as JSON; 8 MB in total brought in by inner results and concatenation; lists of at most 1000 items for `for` and `range`; numbers within ±2**53. |
| Errors | `ValueError` for unsupported syntax, a failed inner call or an exhausted budget, after any effects of earlier calls. |

## Contracts

- The interpreter supports JSON literals, named variables, subscripts, numeric operations, `if`, bounded `for`,
  direct keyword calls of registered tools, and bounded `len`, `sum` and `range`. It uses no `eval` or `exec`.
  The whole AST, call shapes and reserved names are checked before any call.
- Inner calls run with the calling run's context and cancellation, through `run_guard()`. A hook that only leaves
  a tool out of a request does not refuse it inside a program: refuse it in `before_tool`.
- Inherited request guards belong to their run's thread. A background worker must start a child run with its own
  hooks to execute nested calls; using the parent's captured guards refuses the call before checks or effects.

## Limits

No imports, attributes, arbitrary functions, `while` or general Python runtime. This is not OS sandboxing. A
program that passes the syntax check can still fail at run time, and effects of earlier calls are not rolled back.

## Source

See [the implementation](../../agent/ext/scale/program.py),
and the [offline example](../../examples/20_programmatic.py).
