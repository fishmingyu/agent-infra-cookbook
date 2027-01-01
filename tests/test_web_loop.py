import json

from agent import Tool, ToolRegistry, get_json, get_text, run_agent
from agent.model.client import ScriptedClient


def test_api_and_page_feedback_reaches_next_model_request(web):
    base, routes, requests = web
    routes["/api"] = (b'{"phase":2}', {}, 200, 0)
    routes["/page"] = (b"<h1>Phase 2 tools</h1>", {}, 200, 0)
    tools = ToolRegistry([
        Tool("get_json", "Read JSON", {}, get_json),
        Tool("get_text", "Read a page", {}, get_text),
    ])
    calls = [{"id": name, "type": "function", "function": {
        "name": name, "arguments": json.dumps({"url": base + path}),
    }} for name, path in [("get_json", "/api"), ("get_text", "/page")]]

    def respond(messages, **kwargs):
        if not messages:
            message = {"role": "assistant", "content": None, "tool_calls": calls}
            finish = "tool_calls"
        else:
            assert messages[0]["tool_calls"] == calls
            assert json.loads(messages[1]["content"]) == {"phase": 2}
            assert messages[2]["content"] == "Phase 2 tools"
            message = {"role": "assistant", "content": "Phase 2 tools"}
            finish = "stop"
        return json.dumps({"choices": [{"message": message, "finish_reason": finish}]})

    result = run_agent([], "test", tools, max_turns=2, client=ScriptedClient(respond))
    assert result.content == "Phase 2 tools"
    assert result.turns == 2
    assert [path for path, _ in requests] == ["/api", "/page"]
