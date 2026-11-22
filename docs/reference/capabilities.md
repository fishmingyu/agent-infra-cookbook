# Injection & authority reference

The [phase guide](../phase15-capabilities.md) develops the learning question.

## Interface and state

Capabilities(rules, principal=..., untrusted=...) is a Hook. before_request intersects allowed names, before_tool enforces the current argument predicate, and after_tool labels the results of configured untrusted tools whose handler ran. check(name,args) applies the same policy to a registry outside a run, using run context.

### Data and authority have different owners

The application selects identity from run context. Model arguments and retrieved text cannot supply a more privileged principal.

### Check actual arguments before effects

Capabilities narrows request tools and checks the current tool arguments before approval. A rule must return exactly True; unknown identities and rule failures deny.

### Keep the remaining boundaries

Provenance is not injection detection. Handlers and backend/OS policy still constrain world-facing effects. Calls that programs and plans make pass the same `before_tool` check through `run_guard()`. Only a result the untrusted tool produced is labeled: a refusal or rejection the runtime answered for it is the runtime's own message.

## API

| Call | Contract |
| --- | --- |
| `Capabilities(rules, principal=lambda c: c["user"], untrusted=())` | `rules`: `{identity: {tool: rule(arguments, context)}}`. A rule must return exactly `True`; anything else or an exception denies. An unknown identity has no tools. |
| `before_request` | Offers only the identity's tools, and the entry points the registry keeps (`kept()`), such as tool search's `find_tools` and `call_tool`. |
| `before_tool` | Allows a kept entry point, whose rules are those of what it reaches. Refuses a call its rule does not allow, before approval, and appends `{"kind": "capability", "tool", "principal", "allowed"}` to `Run.audit`. Programs and plans get this check through `run_guard()`. |
| `after_tool` | The result of an `untrusted` tool whose handler ran becomes `{"provenance": {"source_tool", "trust": "untrusted-data"}, "data": text}`. |
| `check(name, arguments)` | The same rules for a registry used outside a run, with `run_context()` as the context. |

## Failure and lifetime

No prompt-injection detector, sanitization guarantee, automatic data-flow taint engine or OS isolation is claimed. Rule quality and handler/backend policy remain application responsibilities. Unknown identities deny by default.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/capabilities.py),
[offline example](../../examples/23_capabilities.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
