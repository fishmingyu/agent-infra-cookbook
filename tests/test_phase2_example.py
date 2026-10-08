"""The Phase 2 example makes exactly one model request and executes real tools."""

import json
import runpy

from examples import _offline


def test_phase2_example_has_no_feedback_request(monkeypatch, capsys):
    requests = []
    original = _offline.one_tool_chat
    def respond(**kwargs):
        requests.append(kwargs)
        return original(**kwargs)
    monkeypatch.setattr(_offline, "one_tool_chat", respond)
    monkeypatch.setattr("sys.argv", ["examples.03_tools", "--offline"])
    runpy.run_module("examples.03_tools", run_name="__main__")
    assert len(requests) == 1
    assert requests[0]["messages"] == [{"role": "user", "content": "Use add to calculate 2 + 3."}]
    assert requests[0]["tools"][0]["function"]["name"] == "add"
    result = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert result == {"role": "tool", "tool_call_id": "sum", "content": "5"}
