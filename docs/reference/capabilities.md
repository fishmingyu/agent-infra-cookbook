# Injection & authority reference

The contract of `Capabilities`, a `Hook`. [Injection and authority](../phase15-capabilities.md#how-it-works)
explains why identity comes from the application and what a provenance label does and does not do.

## API

| Call | Contract |
| --- | --- |
| `Capabilities(rules, principal=lambda c: c["user"], untrusted=())` | `rules`: `{identity: {tool: rule(arguments, context)}}`. `principal(context)` reads the identity from the run's context, never from a model argument or fetched text. A rule must return exactly `True`; anything else or an exception denies. An unknown identity has no tools. |
| `before_request` | Offers only the identity's tools, and the entry points the registry keeps (`kept()`), such as tool search's `find_tools` and `call_tool`. |
| `before_tool` | Allows a kept entry point, whose rules are those of what it reaches. Refuses a call its rule does not allow, before approval, and appends `{"kind": "capability", "tool", "principal", "allowed"}` to `Run.audit`. Programs and plans get this check through `run_guard()`. |
| `after_tool` | The result of an `untrusted` tool whose handler ran becomes `{"provenance": {"source_tool", "trust": "untrusted-data"}, "data": text}`. A refusal or rejection the runtime answered for that tool is left as it is. |
| `check(name, arguments)` | The same rules for a registry used outside a run, with `run_context()` as the context. |

## Limits

A provenance label is no prompt-injection detector. There is no sanitization guarantee, data-flow taint engine
or OS isolation. Rule quality, and the policy that handlers and backends enforce on world-facing effects, stay
with the application. A rule sees a call's arguments: for a shell command, its text, not what a program it allows
goes on to start, so `sh -c "curl …"` passes a rule that allows `sh`.

## Source

See [the implementation](../../agent/ext/safety/capabilities.py),
and the [offline example](../../examples/23_capabilities.py).
