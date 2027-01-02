"""The strict JSON reader that every journal shares."""

import math

import pytest

from agent.messages import strict_json


@pytest.mark.parametrize("text, problem", [
    ('{"a": 1, "a": 2}', "duplicate JSON key in a saved record"),
    ('[{"b": {"a": null, "a": null}}]', "duplicate JSON key in a saved record"),
    ("NaN", "non-finite number NaN in a saved record"),
    ('{"a": [-Infinity]}', "non-finite number -Infinity in a saved record"),
    ("1e999", "non-finite number 1e999 in a saved record"),
    ('{"a": ', "Expecting value"),
])
def test_a_record_that_json_cannot_hold_or_reads_two_ways_is_refused(text, problem):
    with pytest.raises(ValueError, match=problem):
        strict_json(text, "a saved record")


def test_any_other_json_reads_as_usual_and_a_provider_s_numbers_may_be_let_in():
    assert strict_json('{"a": [1, 1.5, "NaN", null, true], "b": {"a": -2e3}}', "a record") == {
        "a": [1, 1.5, "NaN", None, True], "b": {"a": -2000.0}}
    numbers = strict_json("[NaN, 1e999, -Infinity]", "an answer", finite=False)
    assert math.isnan(numbers[0]) and numbers[1:] == [math.inf, -math.inf]
    with pytest.raises(ValueError, match="duplicate"):
        strict_json('{"a": 1, "a": 2}', "an answer", finite=False)
