---
name: add-capability
description: Plan and add something new the agent can do in this repository - a tool, a model client, a context feature, an extension or a tutorial phase. Use when asked to add or extend a capability. Not for bug fixes, or refactors that keep behavior.
---

Follow "Criteria for the next phase" in `docs/design.md`, in this order.

1. **Owning layer.** Pick it from the layer table in `docs/design.md`. If the
   code would need to import from a higher layer, it belongs higher, or the
   lower layer needs a hook that the higher one fills; never an upward import.
2. **Contract first.** Write down its inputs, outputs and state, what it does
   on failure, what survives Ctrl+C or a cancel, and what the next model request
   receives. Put that in the docstring and the docs, not in comments.
3. **Boundaries.** Check values only where they enter from the model, a file,
   a process or the network; see "Where checks belong" in `AGENTS.md`.
4. **Code.** Standard library only. Reuse the hooks, `Run`, `ScriptedClient`
   and the registry before adding a new mechanism.
5. **Offline example.** `examples/NN_name.py` with scripted replies from
   `examples/_offline.py`, and a test in `tests/test_examples.py` that pins its
   output.
6. **Tests.** Next to the tests of the same layer; offline, through the public
   interface.
7. **Docs.** The phase doc or reference page, the layer and extension tables
   in `docs/design.md`, the tutorial table and layout in `README.md`, and the
   checkbox in `ROADMAP.md`.
8. **Verify.** Run the `verify` skill, and the `reviewer` agent on the change.
