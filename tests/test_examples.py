"""Phase 3 demos use actual tool results and permit full startup overrides."""

import json
import runpy

import pytest

from agent import Agent, Tool
from agent.tools import DEFAULT_TOOLS_PATH
from examples._offline import arithmetic_chat


def test_offline_arithmetic_uses_real_results_for_dependent_calls():
    calls = []
    def adjusted_add(a, b):
        calls.append((a, b))
        return a + b + 1
    agent = Agent(tools=[Tool("add", "Adjusted addition", {}, adjusted_add)], system_prompt="")
    result = agent.run("Compute the sums", chat_fn=arithmetic_chat())
    assert calls == [(2, 3), (4, 5), (6, 10)]
    assert result.content == "(2 + 3) + (4 + 5) = 17."


def test_offline_arithmetic_does_not_hide_missing_tools():
    agent = Agent(tools=[], system_prompt="")
    with pytest.raises(RuntimeError, match="tool failed"):
        agent.run("Compute the sums", chat_fn=arithmetic_chat())


@pytest.mark.parametrize("module", ["examples.04_agent_loop", "examples.05_web_tools"])
def test_examples_print_all_feedback_without_system_prompt(module, tmp_path, monkeypatch, capsys):
    (tmp_path / "system.md").write_text("")
    monkeypatch.setattr("sys.argv", [module, "--offline", "--tools", str(DEFAULT_TOOLS_PATH),
                                     "--system-prompt", str(tmp_path / "system.md")])
    runpy.run_module(module, run_name="__main__")
    lines = capsys.readouterr().out.splitlines()
    messages = [json.loads(line) for line in lines if line.startswith("{")]
    assert messages[0]["role"] == "assistant" and messages[0]["tool_calls"]
    assert messages[-1]["role"] == "assistant" and messages[-1]["content"]
    assert "---- task summary ----" in lines
