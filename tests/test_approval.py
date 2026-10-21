"""Tools marked needs_approval run only when the approve callback says yes."""

import json

import pytest

from agent import Agent, ConfigError, JSONSession, Tool, ToolRegistry, run_agent, stream_agent

REJECTED = {"error": {"type": "Rejected", "message": "rejected by user"}}
NO_APPROVER = {"error": {"type": "Rejected",
                         "message": "this call needs approval, and no one can approve calls in this run"}}


def call(arguments='{"path": "a"}', call_id="c1"):
    return {"id": call_id, "type": "function", "function": {"name": "delete", "arguments": arguments}}


def registry(needs_approval=True):
    ran = []
    tool = Tool("delete", "Delete a file", {"type": "object"}, lambda path: ran.append(path) or "deleted",
                needs_approval)
    return ToolRegistry([tool]), ran


def reply(calls=None, content=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def scripted():
    replies = iter([reply([call()]), reply(content="done")])
    return lambda **kwargs: next(replies)


def streamed(text):
    """A chat_stream() reply carrying one chat() reply as a single SSE chunk."""
    choice = json.loads(text)["choices"][0]
    delta = dict(choice["message"])
    if "tool_calls" in delta:
        delta["tool_calls"] = [{"index": i, **c} for i, c in enumerate(delta["tool_calls"])]
    chunk = {"choices": [{"index": 0, "delta": delta, "finish_reason": choice["finish_reason"]}]}
    return iter([f"data: {json.dumps(chunk)}", "", "data: [DONE]", ""])


# ---- the registry ----

def test_an_approved_call_runs():
    tools, ran = registry()
    asked = []
    message = tools.execute(call(), lambda c: asked.append(c) or True)
    assert message == {"role": "tool", "tool_call_id": "c1", "content": "deleted"}
    assert ran == ["a"] and asked == [call()]


@pytest.mark.parametrize("approve", [None, lambda c: False, lambda c: "yes", lambda c: 1])
def test_a_call_without_a_clear_yes_is_rejected_and_not_run(approve):
    tools, ran = registry()
    expected = NO_APPROVER if approve is None else REJECTED  # without a callback, no one was asked
    assert json.loads(tools.execute(call(), approve)["content"]) == expected
    assert ran == []


def test_tools_without_needs_approval_are_not_asked_about():
    tools, ran = registry(needs_approval=False)
    tools.execute(call(), lambda c: pytest.fail("must not ask"))
    assert ran == ["a"]


def test_invalid_arguments_are_reported_without_asking():
    tools, _ = registry()
    message = tools.execute(call("[1]"), lambda c: pytest.fail("must not ask"))
    assert json.loads(message["content"])["error"]["type"] == "ValueError"


def test_approval_can_depend_on_the_arguments():
    tools, ran = registry(needs_approval=lambda arguments: arguments["path"].startswith("/"))
    tools.execute(call('{"path": "notes.txt"}'))
    tools.execute(call('{"path": "/etc/hosts"}'))
    assert ran == ["notes.txt"]


def test_a_failing_approval_check_asks_to_be_safe():
    def broken(arguments):
        raise KeyError("path")
    tools, ran = registry(needs_approval=broken)
    assert json.loads(tools.execute(call())["content"]) == NO_APPROVER
    assert ran == []


def test_errors_from_approve_propagate():
    tools, ran = registry()
    def interrupt(c):
        raise KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):
        tools.execute(call(), interrupt)
    assert ran == []


def test_needs_approval_must_be_a_bool_or_a_function():
    with pytest.raises(ValueError, match="needs_approval"):
        Tool("t", "d", {}, print, needs_approval="yes")


def test_needs_approval_can_be_set_in_the_tools_file(tmp_path):
    path = tmp_path / "tools.json"
    spec = {"name": "add", "description": "Add", "parameters": {}, "handler": "agent.builtin_tools:add"}
    path.write_text(json.dumps([{**spec, "needs_approval": True}, {**spec, "name": "plain"}]))
    assert [tool.needs_approval for tool in ToolRegistry.from_file(path)] == [True, False]
    path.write_text(json.dumps([{**spec, "needs_approval": "yes"}]))
    with pytest.raises(ConfigError, match="needs_approval"):
        ToolRegistry.from_file(path)


def test_a_registry_lists_its_tools():
    tools, _ = registry()
    assert [tool.name for tool in tools] == ["delete"]


# ---- the loop ----

@pytest.mark.parametrize("answer", [True, False])
def test_run_agent_asks_before_running(answer):
    tools, ran = registry()
    result = run_agent([{"role": "user", "content": "delete a"}], "m", tools,
                       chat_fn=scripted(), approve=lambda c: answer)
    assert ran == (["a"] if answer else [])
    assert result.messages[2]["content"] == ("deleted" if answer else json.dumps(REJECTED))


def test_stream_agent_asks_after_announcing_the_calls():
    tools, ran = registry()
    order = []
    replies = iter([reply([call()]), reply(content="done")])
    events = stream_agent([{"role": "user", "content": "delete a"}], "m", tools,
                          chat_fn=lambda **kwargs: streamed(next(replies)),
                          approve=lambda c: order.append("asked") or True)
    for event in events:
        order.append(event["type"])
    assert order[:3] == ["tool_call", "asked", "tool_result"] and ran == ["a"]


def test_the_agent_passes_approve_and_stores_the_rejection():
    tools, ran = registry()
    session = JSONSession()
    result = Agent(model="m", tools=tools, compact_at=None).run(
        "delete a", session=session, chat_fn=scripted(), approve=lambda c: False)
    assert result.content == "done" and ran == []
    assert json.loads(session.get_items()[2]["content"]) == REJECTED


def test_approve_must_be_a_function_and_is_checked_before_storing():
    session = JSONSession()
    agent = Agent(model="m", compact_at=None)
    for start in (lambda: agent.run("x", session=session, approve="yes"),
                  lambda: agent.run_stream("x", session=session, approve=1),
                  lambda: run_agent([], "m", ToolRegistry(), approve=True)):
        with pytest.raises(TypeError, match="approve"):
            start()
    assert session.get_items() == []


def test_ctrl_c_at_the_approval_prompt_records_that_the_call_did_not_run():
    tools, ran = registry()
    def interrupt(c):
        raise KeyboardInterrupt
    batches = []
    with pytest.raises(KeyboardInterrupt):
        run_agent([{"role": "user", "content": "Delete a."}], "m", tools, chat_fn=scripted(),
                  on_messages=batches.append, approve=interrupt)
    error = json.loads(batches[0][1]["content"])["error"]
    assert error["type"] == "Interrupted" and "approval prompt; it did not run" in error["message"]
    assert ran == []
