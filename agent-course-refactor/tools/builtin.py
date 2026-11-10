"""Provided.

Default tool implementations; registration lives in config/tools.json."""

import math

from agent.tools.web import get_json, get_text


def _finite(*values) -> None:
    for value in values:
        if type(value) not in (int, float) or not math.isfinite(value):
            raise ValueError("a and b must be finite numbers")


def add(a: float, b: float) -> float:
    _finite(a, b)
    return a + b


def multiply(a: float, b: float) -> float:
    _finite(a, b)
    return a * b


def read_json(url: str):
    return get_json(url, timeout=10, max_bytes=64_000)


def read_text(url: str) -> str:
    return get_text(url, timeout=10, max_bytes=64_000)
