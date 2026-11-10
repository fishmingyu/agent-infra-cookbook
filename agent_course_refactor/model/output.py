"""Lesson 10 · output: you write response_format, parse_output and _mismatch.

Structured output: a final answer that must be JSON matching a schema.

`response_format(schema)` asks the API for such an answer, and `parse_output()`
checks the one that came back, since not every model or provider keeps to the
request. The check covers the keywords structured outputs use: type, enum,
const, properties, required, additionalProperties, items, anyOf, and $ref into
$defs or definitions. Other keywords, such as minimum or pattern, are not checked.
"""

import json

from agent.model.output_base import FENCE, finite, invalid_number, is_type, kind_of, resolve, same


def response_format(schema: dict, name: str = "answer") -> dict:
    """The `response_format` request field that asks for JSON matching `schema`."""
    return {"type": "json_schema", "json_schema": {"name": name, "schema": schema}}


def parse_output(text: str, schema: dict):
    """The answer decoded and checked against `schema`; ValueError says where it differs."""
    text = text.strip()
    fenced = FENCE.match(text)
    try:
        value = json.loads(fenced[1] if fenced else text, parse_constant=invalid_number, parse_float=finite)
    except ValueError as error:
        raise ValueError(f"the answer is not JSON: {error}") from None
    problem = _mismatch(value, schema, schema, "$")
    if problem is not None:
        raise ValueError(f"the answer does not match the schema: {problem}")
    return value


def _mismatch(value, schema: dict, root: dict, path: str) -> str | None:
    """Where `value` first differs from `schema`, or None."""
    schema = resolve(schema, root)
    if "anyOf" in schema and all(_mismatch(value, option, root, path) for option in schema["anyOf"]):
        return f"{path} matches none of the allowed forms"
    kinds = schema.get("type")
    if kinds is not None:
        kinds = [kinds] if isinstance(kinds, str) else kinds
        if not any(is_type(value, kind) for kind in kinds):
            return f"{path} should be {' or '.join(kinds)}, not {kind_of(value)}"
    if "enum" in schema and not any(same(value, option) for option in schema["enum"]):
        return f"{path} should be one of {json.dumps(schema['enum'])}"
    if "const" in schema and not same(value, schema["const"]):
        return f"{path} should be {json.dumps(schema['const'])}"
    if isinstance(value, dict):
        missing = [name for name in schema.get("required", ()) if name not in value]
        if missing:
            return f"{path} is missing {', '.join(missing)}"
        properties, others = schema.get("properties", {}), schema.get("additionalProperties", True)
        for name, item in value.items():
            if name in properties:
                problem = _mismatch(item, properties[name], root, f"{path}.{name}")
            elif others is False:
                return f"{path} has an unexpected property {name}"
            else:
                problem = _mismatch(item, others, root, f"{path}.{name}") if isinstance(others, dict) else None
            if problem is not None:
                return problem
    if isinstance(value, list) and isinstance(schema.get("items"), dict):
        for index, item in enumerate(value):
            problem = _mismatch(item, schema["items"], root, f"{path}[{index}]")
            if problem is not None:
                return problem
    return None


