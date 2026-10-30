"""Structured output: a final answer that must be JSON matching a schema.

`response_format(schema)` asks the API for such an answer, and `parse_output()`
checks the one that came back, since not every model or provider keeps to the
request. The check covers the keywords structured outputs use: type, enum,
const, properties, required, additionalProperties, items, anyOf, and $ref into
$defs or definitions. Other keywords, such as minimum or pattern, are not checked.
"""

import json
import re

FENCE = re.compile(r"\A```[\w-]*\n(.*)\n```\Z", re.DOTALL)  # an answer wrapped in one code block


def response_format(schema: dict, name: str = "answer") -> dict:
    """The `response_format` request field that asks for JSON matching `schema`."""
    return {"type": "json_schema", "json_schema": {"name": name, "schema": schema}}


def check_schema(schema: dict) -> None:
    """ValueError when a `$ref` in `schema` leads nowhere the check can follow: it would accept any answer."""
    def walk(node):
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            if "$ref" in node and _target(node["$ref"], schema) is None:
                raise ValueError(f"output schema: $ref {node['$ref']!r} does not lead to an entry of $defs "
                                 "or definitions")
            for child in node.values():
                walk(child)
    walk(schema)


def parse_output(text: str, schema: dict):
    """The answer decoded and checked against `schema`; ValueError says where it differs."""
    text = text.strip()
    fenced = FENCE.match(text)
    try:
        value = json.loads(fenced[1] if fenced else text)
    except ValueError as error:
        raise ValueError(f"the answer is not JSON: {error}") from None
    problem = _mismatch(value, schema, schema, "$")
    if problem is not None:
        raise ValueError(f"the answer does not match the schema: {problem}")
    return value


def _mismatch(value, schema: dict, root: dict, path: str) -> str | None:
    """Where `value` first differs from `schema`, or None."""
    if "$ref" in schema:
        schema = _target(schema["$ref"], root) or {}
    if "anyOf" in schema and all(_mismatch(value, option, root, path) for option in schema["anyOf"]):
        return f"{path} matches none of the allowed forms"
    kinds = schema.get("type")
    if kinds is not None:
        kinds = [kinds] if isinstance(kinds, str) else kinds
        if not any(_is(value, kind) for kind in kinds):
            return f"{path} should be {' or '.join(kinds)}, not {_kind(value)}"
    if "enum" in schema and not any(_same(value, option) for option in schema["enum"]):
        return f"{path} should be one of {json.dumps(schema['enum'])}"
    if "const" in schema and not _same(value, schema["const"]):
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


def _target(ref, root: dict) -> dict | None:
    """The schema a local `$ref` such as #/$defs/person names, or None."""
    for prefix in ("#/$defs/", "#/definitions/"):
        if isinstance(ref, str) and ref.startswith(prefix):
            target = (root.get(prefix[2:-1]) or {}).get(ref[len(prefix):])
            return target if isinstance(target, dict) else None
    return None


def _is(value, kind: str) -> bool:
    if kind == "integer":
        return type(value) is int or type(value) is float and value.is_integer()
    if kind == "number":
        return type(value) in (int, float)
    return {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}.get(kind) is type(value)


def _kind(value) -> str:
    kinds = {dict: "object", list: "array", str: "string", bool: "boolean", type(None): "null"}
    return kinds.get(type(value), "number")


def _same(value, option) -> bool:
    """JSON equality, in which true is not 1 but 1 is 1.0."""
    if _is(value, "number") and _is(option, "number"):
        return value == option
    return type(value) is type(option) and value == option
