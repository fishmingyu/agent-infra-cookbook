"""Task summaries sum all turns and never report incomplete totals as full cost."""

import pytest

from agent import AgentResult
from examples._common import print_agent_result


def test_task_summary_sums_all_turns(capsys):
    usage = [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.001,
              "completion_tokens_details": {"reasoning_tokens": 2}},
             {"prompt_tokens": 20, "completion_tokens": 6, "cost": 0.002,
              "completion_tokens_details": {"reasoning_tokens": 3}}]
    result = AgentResult("done", [], 2, usage, model="test")
    print_agent_result(result)
    output = capsys.readouterr().out
    assert "---- task summary ----" in output
    assert "30 in, 10 out (5 reasoning)" in output
    assert "$0.0030000" in output


@pytest.mark.parametrize("missing", [None, {}])
def test_missing_turn_usage_is_not_reported_as_complete(capsys, missing):
    print_agent_result(AgentResult("done", [], 2, [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.001}, missing]))
    output = capsys.readouterr().out
    assert "? in, ? out" in output
    assert "$0.001" not in output
