# Phase 2: Tools

Phase 1 returns raw model responses and extracts useful fields. Phase 2 adds
explicit function definitions, tool-call extraction and execution. It does
not require the Phase 3 agent loop or startup wrapper.

## Definition and registration

A `Tool` pairs a name, description, JSON Schema and Python handler. Schemas are
sent unchanged to the model. `ToolRegistry` checks JSON object arguments and
Python signatures; handlers validate their own values. It does not implement
a full JSON Schema validator.

Registrations live in `config/tools.json`, separate from example inputs:

```json
[
  {
    "name": "add",
    "description": "Add two finite numbers.",
    "parameters": {
      "type": "object",
      "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
      "required": ["a", "b"],
      "additionalProperties": false
    },
    "handler": "agent.builtin_tools:add"
  }
]
```

Load them using `ToolRegistry.from_file()` (the repository default) or
`ToolRegistry.from_file("my-tools.json")`. Handler paths use `module:function`.
Only load trusted registration files: importing their handlers executes Python
code. Invalid registrations raise `ConfigError` before a model request.
You can also build `ToolRegistry([Tool(...)])` directly.
