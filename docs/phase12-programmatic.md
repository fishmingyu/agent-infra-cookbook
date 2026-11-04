# Phase 12: Programmatic tools

Move explicit orchestration and data reduction into bounded code while retaining tool policy.

## The question

Read four members and their expense records, then sum the amounts. Compare individual model calls with one bounded program that keeps intermediate rows in local variables.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.20_programmatic
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### A small language has a smaller authority surface

ProgramTools interprets a Python subset without eval or exec. The whole supported AST, call shapes and reserved names are checked before dispatch.

### Every inner call still crosses a boundary

The interpreter calls registered tools with the program's own `check`, then the `before_tool` hooks of the run that called `run_program` (`run_guard()`), and with the run's context and cancellation. A tool that needs approval is refused unless the program was given `approve`. A hook that only leaves a tool out of a request does not refuse it inside a program: refuse it in `before_tool`. A result cut to its size limit stops the program instead of being used as complete.

### Failure is still possible after effects

Instruction, call and data budgets bound execution: by default 2000 steps and 50 calls; a value of at most 1 MB as JSON; 8 MB in total brought in by inner results and concatenation; lists of at most 1000 items; and numbers within ±2**53. Runtime data errors or budget exhaustion can happen after earlier calls, so programs are not transactions and do not roll back effects.

## Connect it

```python
program = ProgramTools(read_tools, check=policy.check, max_calls=20)
agent = Agent(tools=program.tools())
# Model supplies a supported program that assigns result.
# Only result and the call count return to model context.
```

ProgramTools(tools, approve=..., check=..., max_steps=2000, max_calls=50) exposes run_program(code). The interpreter supports JSON literals, named variables, subscripts, numeric operations, if, bounded for, direct registered keyword calls, and bounded len/sum/range. Programs must assign result.

Read the [implementation](../agent/ext/program.py) and
[contract reference](reference/programmatic.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/advanced-tool-use) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

No imports, attributes, arbitrary functions, while, eval, exec or general Python runtime. This is not OS sandboxing. Supported syntax does not prove runtime success, and earlier effects are not rolled back on a later error.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.

Text results retain their text type, even if they look like JSON. Truncated structured results stop the program instead of being treated as complete data.
