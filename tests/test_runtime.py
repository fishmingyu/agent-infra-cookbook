"""Explicit file loading, full replacements and configuration reaching the loop."""

import json
import os

import pytest

from agent import DEFAULT_MODEL, Agent, ConfigError, Tool, ToolRegistry
from agent.runtime import (DEFAULT_SYSTEM_PROMPT_PATH, MAX_PROJECT_FILE, join_project_instructions,
                           project_instructions)
from agent.model.client import ScriptedClient


@pytest.fixture
def files(tmp_path):
    tools = tmp_path / "tools.json"
    prompt = tmp_path / "system.md"
    tools.write_text(json.dumps([{"name": "sum", "description": "Add", "parameters": {},
                                 "handler": "agent.tools.builtin:add"}]))
    prompt.write_text("Custom system instructions.\n")
    return tools, prompt


def reply(content="done", calls=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})


def test_default_files_work_outside_repository(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    agent = Agent.from_files()
    assert [t["function"]["name"] for t in agent.tools.definitions()] == ["add", "multiply", "get_json", "get_text"]
    assert agent.system_prompt == DEFAULT_SYSTEM_PROMPT_PATH.read_text(encoding="utf-8-sig").strip()


def test_loaded_files_reach_loop_and_are_read_only_at_startup(files, tmp_path, monkeypatch):
    tools, prompt = files
    monkeypatch.chdir(tmp_path.parent)
    agent = Agent.from_files(tools, prompt, model="configured-model")
    calls = []
    def respond(messages, model, tools):
        calls.append(messages)
        assert model == "configured-model"
        assert tools[0]["function"]["name"] == "sum"
        assert messages[:2] == [{"role": "system", "content": "Custom system instructions."},
                                {"role": "user", "content": "Add 2 and 3."}]
        if len(calls) == 1:
            return reply(None, [{"id": "sum", "type": "function", "function": {
                "name": "sum", "arguments": '{"a":2,"b":3}',
            }}])
        assert messages[-1] == {"role": "tool", "tool_call_id": "sum", "content": "5"}
        return reply("5")
    tools.unlink()
    prompt.unlink()
    assert agent.run("Add 2 and 3.", client=ScriptedClient(respond)).content == "5"
    assert agent.run("Another task", client=ScriptedClient(lambda **kwargs: reply())).content == "done"


def test_complete_override_reads_no_files(tmp_path):
    custom = Tool("custom", "Custom", {}, lambda: "custom")
    agent = Agent.from_files(tmp_path / "missing.json", tmp_path / "missing.md",
                             tools=[custom], system_prompt="Only mine.")
    assert agent.tools.definitions()[0]["function"]["name"] == "custom"
    assert agent.system_prompt == "Only mine."


def test_empty_direct_configuration_needs_no_files(monkeypatch):
    monkeypatch.setattr("pathlib.Path.read_text", lambda *a, **k: pytest.fail("unexpected read"))
    agent = Agent(tools=[], system_prompt="")
    def respond(messages, **kwargs):
        assert messages == [{"role": "user", "content": "Task"}]
        assert "tools" not in kwargs
        return reply()
    assert agent.run("Task", client=ScriptedClient(respond)).content == "done"


def test_partial_overrides_skip_only_the_replaced_file(files, tmp_path):
    tools, prompt = files
    agent = Agent.from_files(tmp_path / "missing.json", prompt, tools=ToolRegistry())
    assert agent.tools.definitions() == [] and agent.system_prompt == "Custom system instructions."
    agent = Agent.from_files(tools, tmp_path / "missing.md", system_prompt="")
    assert agent.system_prompt == "" and agent.tools.definitions()[0]["function"]["name"] == "sum"


def test_load_errors_have_one_context_layer(files):
    tools, prompt = files
    tools.write_text("{")
    with pytest.raises(ConfigError, match="cannot load tools"):
        Agent.from_files(tools, prompt)
    with pytest.raises(ConfigError, match="cannot load system prompt"):
        Agent.from_files(tools, prompt.parent / "missing.md", tools=[])
    prompt.write_bytes(b"\xff")
    with pytest.raises(ConfigError, match="cannot load system prompt"):
        Agent.from_files(system_prompt_path=prompt, tools=[])


def test_project_instructions_join_the_system_prompt_under_a_heading_that_names_the_file(tmp_path):
    assert project_instructions(tmp_path) == ""
    assert join_project_instructions("Answer in one sentence.", "") == "Answer in one sentence."
    (tmp_path / "AGENTS.md").write_text("\ufeffCount text in tokens.\n", encoding="utf-8")
    instructions = project_instructions(tmp_path)
    assert instructions == "Count text in tokens."
    assert join_project_instructions("Answer in one sentence.", instructions) == (
        "Answer in one sentence.\n\nProject instructions, from AGENTS.md:\nCount text in tokens.")
    assert join_project_instructions("", instructions) == "Project instructions, from AGENTS.md:\nCount text in tokens."


@pytest.mark.parametrize("content, error", [(b"x" * (MAX_PROJECT_FILE + 1), "over 32,768 bytes"),
                                            (b"\xff", "cannot load project instructions"),
                                            (None, "not a regular file")])
def test_project_instructions_refuse_a_file_too_large_to_send_or_not_text(tmp_path, content, error):
    if content is None:
        (tmp_path / "AGENTS.md").mkdir()
    else:
        (tmp_path / "AGENTS.md").write_bytes(content)
    with pytest.raises(ConfigError, match=error):
        project_instructions(tmp_path)
    (tmp_path / "small").mkdir()
    (tmp_path / "small" / "AGENTS.md").write_bytes(b"x" * MAX_PROJECT_FILE)
    assert len(project_instructions(tmp_path / "small")) == MAX_PROJECT_FILE


def test_startup_does_not_load_dotenv(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("OPENROUTER_MODEL", raising=False)
    (tmp_path / ".env").write_text("OPENROUTER_MODEL=hidden-model\n")
    assert Agent.from_files().model == DEFAULT_MODEL
    assert "OPENROUTER_MODEL" not in os.environ
    monkeypatch.setenv("OPENROUTER_MODEL", "environment-model")
    assert Agent().model == "environment-model"
    assert Agent(model="explicit-model").model == "explicit-model"
