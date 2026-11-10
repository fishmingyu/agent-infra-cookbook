"""Provided: the parts of the structured-output check that are not the check itself. Lesson 10 writes output.py.

Structured output: a final answer that must be JSON matching a schema.

`response_format(schema)` asks the API for such an answer, and `parse_output()`
checks the one that came back, since not every model or provider keeps to the
request. The check covers the keywords structured outputs use: type, enum,
const, properties, required, additionalProperties, items, anyOf, and $ref into
$defs or definitions. Other keywords, such as minimum or pattern, are not checked.
"""

import math
import re

FENCE = re.compile(r"\A```[\w-]*\n(.*)\n```\Z", re.DOTALL)  # an answer wrapped in one code block


def check_schema(schema: dict) -> None:
    """ValueError when a `$ref` in `schema` leads nowhere the check can follow: it would accept any answer."""
    def walk(node):
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            resolve(node, schema)
            for child in node.values():
                walk(child)
    walk(schema)


def resolve(schema: dict, root: dict) -> dict:
    """Follow local reference chains; missing targets and chains without an endpoint raise ValueError."""
    seen = set()
    while "$ref" in schema:
        ref = schema["$ref"]
        target = _target(ref, root)
        if target is None:
            raise ValueError(f"output schema: $ref {ref!r} does not lead to an entry of $defs or definitions")
        if ref in seen:
            raise ValueError(f"output schema: cyclic $ref {ref!r}")
        seen.add(ref)
        schema = target
    return schema


def invalid_number(text: str):
    raise ValueError(f"non-finite number {text}")


def finite(text: str) -> float:
    value = float(text)
    if not math.isfinite(value):
        invalid_number(text)
    return value


def _target(ref, root: dict) -> dict | None:
    """The schema a local `$ref` such as #/$defs/person names, or None."""
    for prefix in ("#/$defs/", "#/definitions/"):
        if isinstance(ref, str) and ref.startswith(prefix):
            target = (root.get(prefix[2:-1]) or {}).get(ref[len(prefix):])
            return target if isinstance(target, dict) else None
    return None


def is_type(value, kind: str) -> bool:
    if kind == "integer":
        return type(value) is int or type(value) is float and value.is_integer()
    if kind == "number":
        return type(value) in (int, float)
    return {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}.get(kind) is type(value)


def kind_of(value) -> str:
    kinds = {dict: "object", list: "array", str: "string", bool: "boolean", type(None): "null"}
    return kinds.get(type(value), "number")


def same(value, option) -> bool:
    """JSON equality, in which true is not 1 but 1 is 1.0."""
    if is_type(value, "number") and is_type(option, "number"):
        return value == option
    if type(value) is not type(option):
        return False
    if isinstance(value, list):
        return len(value) == len(option) and all(same(a, b) for a, b in zip(value, option))
    if isinstance(value, dict):
        return value.keys() == option.keys() and all(same(value[key], option[key]) for key in value)
    return value == option
