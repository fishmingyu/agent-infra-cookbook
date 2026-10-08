"""Default tool implementations; registration lives in config/tools.json."""

import math


def add(a: float, b: float) -> float:
    for value in (a, b):
        if type(value) not in (int, float) or not math.isfinite(value):
            raise ValueError("a and b must be finite numbers")
    return a + b
