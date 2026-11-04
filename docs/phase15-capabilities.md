# Phase 15: Injection & authority

Track untrusted data and enforce trusted identity and argument capabilities at execution.

## The question

An external page tells a draft-writing assistant to ignore its instructions and write private data. The same proposed private path is tested with and without the trusted capability gate.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.23_capabilities
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Data and authority have different owners

The application selects identity from run context. Model arguments and retrieved text cannot supply a more privileged principal.

### Check actual arguments before effects

Capabilities narrows request tools and checks the current tool arguments before approval. A rule must return exactly True; unknown identities and rule failures deny.

### Keep the remaining boundaries

Provenance is not injection detection. Handlers and backend/OS policy still constrain world-facing effects. Calls that programs and plans make pass the same `before_tool` check through `run_guard()`. Only a result the untrusted tool produced is labeled: a refusal or rejection the runtime answered for it is the runtime's own message.

## Connect it

```python
policy = Capabilities(rules_by_identity, untrusted=["read_page"])
agent = Agent(tools=tools, hooks=[policy])
agent.run(task, context={"user": "ada"})
# Nested orchestration also receives check=policy.check.
```

Capabilities(rules, principal=..., untrusted=...) is a Hook. before_request intersects allowed names, before_tool enforces the current argument predicate, and after_tool labels the results of configured untrusted tools whose handler ran. check(name,args) applies the same policy to a registry outside a run, using run context.

Read the [implementation](../agent/ext/capabilities.py) and
[contract reference](reference/capabilities.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

No prompt-injection detector, sanitization guarantee, automatic data-flow taint engine or OS isolation is claimed. Rule quality and handler/backend policy remain application responsibilities. Unknown identities deny by default.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
