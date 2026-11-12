"""Task summaries sum all turns and never report incomplete totals as full cost."""

import pytest

from agent import AgentResult
from examples._common import print_agent_result


def test_task_summary_sums_all_turns(capsys):
    usage = [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.001,
              "completion_tokens_details": {"reasoning_tokens": 2}},
             {"prompt_tokens": 20, "completion_tokens": 6, "cost": 0.002,
              "completion_tokens_details": {"reasoning_tokens": 3}}]
    result = AgentResult([], usage, ["test"] * 2, "done")
    print_agent_result(result)
    output = capsys.readouterr().out
    assert "---- task summary ----" in output
    assert "30 in, 10 out (5 reasoning)" in output
    assert "$0.0030000" in output


@pytest.mark.parametrize("missing", [None, {}])
def test_missing_turn_usage_is_not_reported_as_complete(capsys, missing):
    print_agent_result(AgentResult([], [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.001}, missing], ["m"] * 2, "done"))
    output = capsys.readouterr().out
    assert "? in, ? out" in output
    assert "$0.001" not in output


@pytest.mark.parametrize("kept", [True, False])
def test_task_summary_includes_paid_compaction_even_when_not_kept(capsys, kept):
    result = AgentResult([], [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.01}], ["m"], "done",
                         compacted=kept,
                         compaction_usage=[{"prompt_tokens": 20, "completion_tokens": 6, "cost": 0.02}])
    print_agent_result(result)
    output = capsys.readouterr().out
    assert "30 in, 10 out" in output and "$0.0300000" in output


def test_compacted_task_with_missing_summary_usage_does_not_report_partial_cost(capsys):
    result = AgentResult([], [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.01}], ["m"], "done",
                         compacted=True, compaction_usage=[None])  # a summary request that reported no usage
    print_agent_result(result)
    output = capsys.readouterr().out
    assert "? in, ? out" in output and "$0.0100000" not in output


def test_task_summary_counts_every_summary_request(capsys):
    result = AgentResult([], [{"prompt_tokens": 10, "completion_tokens": 4, "cost": 0.01}] * 2, ["m"] * 2, "done",
                         compacted=True, compaction_usage=[{"prompt_tokens": 20, "completion_tokens": 6, "cost": 0.02}] * 2)
    print_agent_result(result)
    assert "60 in, 20 out" in capsys.readouterr().out
