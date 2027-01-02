"""Interactive entry-point wiring, persistence and explicit recovery."""

from copy import deepcopy
import importlib.util
from io import BytesIO, StringIO, TextIOWrapper
import json
import os
from pathlib import Path
import re
import select
import shlex
import sqlite3
import subprocess
import sys
import time

import pytest

from agent import DEFAULT_MODEL, JSONSession, ModelLimits, SQLiteSession
from agent.cli import main
from agent.tools.shell.sandbox import Sandbox
from examples._offline import session_chat

# What the chat prints last, before the ID: the command that reopens its conversation, outside `uv run`.
RETURN = f"To return to this conversation, run: {shlex.quote(sys.executable)} -m agent --session-id"


def streamed(respond):
    """A chat_stream() stand-in from scripted chat() replies: each reply arrives as one SSE chunk."""
    def stream(**kwargs):
        reply = respond(**kwargs)
        try:
            choice = json.loads(reply)["choices"][0]
            delta = dict(choice["message"])
            if "tool_calls" in delta:
                delta["tool_calls"] = [{"index": i, **call} for i, call in enumerate(delta["tool_calls"])]
            reply = json.dumps({"choices": [{"index": 0, "delta": delta, "finish_reason": choice["finish_reason"]}]})
        except (ValueError, LookupError):
            pass  # sent unchanged, to fail as it would
        return iter([f"data: {reply}", "", "data: [DONE]", ""])
    return stream


@pytest.fixture(autouse=True)
def isolated_cli(tmp_path, monkeypatch):
    """Keep session files in a temporary directory, "auto" on the none backend, and the chat out of `uv run`."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("UV", raising=False)
    monkeypatch.setattr("agent.tools.shell.sandbox.Bubblewrap.available", lambda self: False)
    monkeypatch.setattr("agent.tools.shell.sandbox.Seatbelt.available", lambda self: False)


def test_module_help_needs_no_api_key():
    result = subprocess.run([sys.executable, "-m", "agent", "--help"],
                            cwd=Path(__file__).resolve().parent.parent,
                            capture_output=True, text=True, timeout=10)
    assert result.returncode == 0
    assert "--session" in result.stdout and "--session-db" in result.stdout
    assert "usage: python -m agent" in result.stdout
    assert "Interactive commands:" in result.stdout
    assert "--sandbox" in result.stdout and "Approve tool N" in result.stdout
    help_text = " ".join(result.stdout.split())
    assert "default: sessions.db" in help_text and "a new ID each start" in help_text


@pytest.mark.parametrize("command", ["/help", "/unknown"])
def test_local_commands_do_not_call_the_model_or_change_the_session(
        command, tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items([{"role": "user", "content": "Earlier input"},
                      {"role": "assistant", "content": "Earlier answer"}])
    session.save(path)
    original = path.read_bytes()
    def unexpected(*args, **kwargs):
        pytest.fail("local commands must not call the model or save the session")
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(unexpected))
    monkeypatch.setattr(JSONSession, "save", unexpected)
    monkeypatch.setattr("sys.stdin", StringIO(f"{command}\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    output = capsys.readouterr()
    if command == "/help":
        assert "Interactive commands:" in output.out and not output.err
        assert all(name in output.out for name in ("/help", "/resume", "/exit", "--session"))
    else:
        assert "Unknown command: /unknown" in output.err
    assert path.read_bytes() == original


def test_interactive_messages_use_tools_history_and_startup_options(tmp_path, monkeypatch, capsys):
    system = tmp_path / "system.md"
    system.write_text("CLI system prompt", encoding="utf-8")
    requests = []
    respond = session_chat()
    def chat(**kwargs):
        requests.append(deepcopy(kwargs))
        return respond(**kwargs)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO("\nCompute 2 + 3.\nAdd 3 to the previous result.\n/exit\n"))
    assert main(["--model", "test/model", "--system-prompt", str(system), "--max-turns", "2"]) == 0
    output = capsys.readouterr()
    assert "Agent> 5" in output.out and "Agent> 8" in output.out
    assert not output.err
    assert len(requests) == 4
    assert all(request["model"] == "test/model" for request in requests)
    assert all(request["messages"][0] == {"role": "system", "content": "CLI system prompt"}
               for request in requests)
    assert [m["content"] for m in requests[2]["messages"] if m["role"] == "user"] == [
        "Compute 2 + 3.", "Add 3 to the previous result."]


@pytest.mark.parametrize("flag, sent", [([], "CLI system prompt\n\nProject instructions, from AGENTS.md:\nUse pytest."),
                                        (["--no-project-instructions"], "CLI system prompt")])
def test_the_workspace_agents_file_joins_the_system_prompt_unless_left_out(flag, sent, tmp_path, monkeypatch,
                                                                         capsys):
    (tmp_path / "system.md").write_text("CLI system prompt", encoding="utf-8")
    (tmp_path / "AGENTS.md").write_text("Use pytest.\n", encoding="utf-8")
    requests = []
    respond = session_chat()
    def chat(**kwargs):
        requests.append(deepcopy(kwargs))
        return respond(**kwargs)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n/exit\n"))
    assert main(["--system-prompt", str(tmp_path / "system.md"), *flag]) == 0
    assert all(request["messages"][0] == {"role": "system", "content": sent} for request in requests)
    assert ("Project instructions: " in capsys.readouterr().out) is not bool(flag)


def test_an_agents_file_too_large_to_send_stops_the_cli(tmp_path, capsys):
    (tmp_path / "AGENTS.md").write_bytes(b"x" * 40_000)
    assert main([]) == 1
    assert "AGENTS.md is over 32,768 bytes" in capsys.readouterr().err


def test_session_file_is_loaded_on_the_next_start(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    assert JSONSession.load(path).get_items()[-1]["content"] == "5"
    monkeypatch.setattr("sys.stdin", StringIO("Add 3 to the previous result.\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    assert "Agent> 8" in capsys.readouterr().out
    assert [m["content"] for m in JSONSession.load(path).get_items() if m["role"] == "user"] == [
        "Compute 2 + 3.", "Add 3 to the previous result."]
    assert not (tmp_path / "sessions.db").exists()


def test_failed_request_is_saved_and_explicitly_resumed_without_replaying_tools(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    calls = []
    def add(a, b):
        calls.append((a, b))
        return a + b
    monkeypatch.setattr("agent.tools.builtin.add", add)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat(fail_after_tool=True)))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n"))
    assert main(["--session", str(path)]) == 0
    assert "simulated failure" in capsys.readouterr().err
    assert JSONSession.load(path).get_items()[-1]["role"] == "tool"
    assert calls == [(2, 3)]
    monkeypatch.setattr("sys.stdin", StringIO("/resume\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    assert "Agent> 5" in capsys.readouterr().out
    assert calls == [(2, 3)]
    assert JSONSession.load(path).get_items()[-1]["content"] == "5"


def test_resume_without_unfinished_history_does_not_request_the_model(monkeypatch, capsys):
    def unexpected(**kwargs):
        pytest.fail("empty session must not reach the model")
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(unexpected))
    monkeypatch.setattr("sys.stdin", StringIO("/resume\n/exit\n"))
    assert main([]) == 0
    assert "no unfinished request" in capsys.readouterr().err


def test_ctrl_c_at_the_prompt_exits_without_a_traceback_or_replacing_the_snapshot(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    JSONSession().save(path)
    original = path.read_bytes()
    def interrupt(*args, **kwargs):
        raise KeyboardInterrupt
    monkeypatch.setattr("builtins.input", interrupt)
    assert main(["--session", str(path)]) == 130
    assert "Interrupted." in capsys.readouterr().err
    assert path.read_bytes() == original


def test_ctrl_c_during_a_request_returns_to_the_prompt_and_saves(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    JSONSession().save(path)
    def interrupt(*args, **kwargs):
        raise KeyboardInterrupt
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(interrupt))
    assert main(["--session", str(path)]) == 0
    assert "Interrupted. Completed steps are kept; /resume continues the request." in capsys.readouterr().err
    assert JSONSession.load(path).get_items() == [{"role": "user", "content": "Hello"}]


def test_ctrl_c_during_a_tool_records_the_call_as_interrupted(tmp_path, monkeypatch, capsys):
    path = tmp_path / "sessions.db"
    def add(a, b):
        raise KeyboardInterrupt
    monkeypatch.setattr("agent.tools.builtin.add", add)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n/exit\n"))
    assert main(["--session-db", str(path), "--session-id", "interrupted"]) == 0
    with SQLiteSession(path, "interrupted") as session:
        last = session.get_items()[-1]
    assert last["role"] == "tool" and json.loads(last["content"])["error"]["type"] == "Interrupted"
    assert '[tool 1] add -> {"error": {"type": "Interrupted"' in capsys.readouterr().out  # shown without an event


def test_interrupted_results_do_not_match_a_previous_call_with_the_same_id(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    effects = []
    def add(a, b):
        effects.append((a, b))
        if len(effects) == 2:
            raise KeyboardInterrupt
        return a + b
    repeated = deepcopy(TOOL_CALL)
    repeated["tool_calls"][0]["function"]["arguments"] = '{"a":5,"b":3}'
    replies = iter([chunks(TOOL_CALL, finish="tool_calls"), chunks({"content": "5"}),
                    chunks(repeated, finish="tool_calls")])
    monkeypatch.setattr("agent.tools.builtin.add", add)
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\nAdd 3.\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    output = capsys.readouterr().out
    assert output.count("[tool 1] add -> 5") == 1
    assert '[tool 1] add -> {"error": {"type": "Interrupted"' in output
    assert json.loads(JSONSession.load(path).get_items()[-1]["content"])["error"]["type"] == "Interrupted"


@pytest.mark.parametrize("case", ["invalid_snapshot", "missing_parent"])
def test_invalid_session_setup_fails_before_input_or_model_requests(case, tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    if case == "invalid_snapshot":
        path.write_text("{", encoding="utf-8")
    else:
        path = tmp_path / "missing" / "conversation.json"
    def unexpected(*args, **kwargs):
        pytest.fail("invalid setup must fail before reading input or calling the model")
    monkeypatch.setattr("builtins.input", unexpected)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(unexpected))
    assert main(["--session", str(path)]) == 1
    assert "Error:" in capsys.readouterr().err


def test_a_chat_that_uv_started_prints_the_uv_command_that_returns_to_it(monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", echo_chat([]))
    monkeypatch.setenv("UV", "/home/ada/.local/bin/uv")  # as `uv run` sets it for the program it starts
    monkeypatch.setattr("sys.stdin", StringIO("Hi\n/exit\n"))
    assert main(["--session-id", "t"]) == 0
    assert capsys.readouterr().out.endswith("conversation, run: uv run python -m agent --session-id t\n")


@pytest.mark.parametrize("argv, filename", [([], "sessions.db"), (["--session-db", "other.db"], "other.db")])
def test_each_start_gets_a_new_database_conversation(argv, filename, tmp_path, monkeypatch, capsys):
    requests, ids = [], []
    def chat(messages, **kwargs):
        requests.append([m["content"] for m in messages if m["role"] == "user"])
        return '{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    for prompt in ("First task", "Second task"):
        monkeypatch.setattr("sys.stdin", StringIO(f"{prompt}\n/exit\n"))
        assert main(argv) == 0
        output = capsys.readouterr().out
        id = output.split("Session: ", 1)[1].split(" ", 1)[0]
        assert f"Session: {id} ({filename})\n" in output
        db = "" if filename == "sessions.db" else f" --session-db {filename}"
        assert output.endswith(f"{RETURN} {id}{db}\n")
        ids.append(id)
        with SQLiteSession(tmp_path / filename, id) as session:
            assert [m["content"] for m in session.get_items()] == [prompt, "ok"]
    assert ids[0] != ids[1]
    assert requests == [["First task"], ["Second task"]]



def echo_chat(requests):
    def chat(messages, **kwargs):
        requests.append([m["content"] for m in messages if m["role"] == "user"])
        return '{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'
    return streamed(chat)


def test_session_lists_and_switches_conversations_in_the_chat(tmp_path, monkeypatch, capsys):
    requests = []
    monkeypatch.setattr("agent.model.client.chat_stream", echo_chat(requests))
    for id, prompt in (("aaaa1111", "Plan the trip"), ("bbbb2222", "Fix the bug")):
        monkeypatch.setattr("sys.stdin", StringIO(f"{prompt}\n/exit\n"))
        assert main(["--session-id", id]) == 0
    capsys.readouterr()
    monkeypatch.setattr("sys.stdin", StringIO("/session\n/session aaaa\nAnd the hotel\n/session new\nHi\n/exit\n"))
    assert main(["--session-id", "cccc3333"]) == 0
    output = capsys.readouterr().out
    assert "Session: cccc3333 (sessions.db)\n  bbbb2222  2 messages  Fix the bug\n  aaaa1111  2 messages  Plan the trip\n" \
        in output
    assert "Session: aaaa1111 (2 messages)\n" in output
    new = output.split("Session: ")[-1].split(" ", 1)[0]
    assert new not in ("aaaa1111", "bbbb2222", "cccc3333") and "(0 messages)" in output
    assert requests[-2:] == [["Plan the trip", "And the hotel"], ["Hi"]]
    assert output.endswith(f"{RETURN} {new}\n")


def test_an_id_from_the_list_reopens_its_conversation_and_an_unknown_one_says_it_starts_a_new_one(monkeypatch, capsys):
    requests, new = [], "New conversation: sessions.db holds none with this ID"
    monkeypatch.setattr("agent.model.client.chat_stream", echo_chat(requests))
    monkeypatch.setattr("sys.stdin", StringIO("Plan the trip\n/exit\n"))
    assert main([]) == 0  # stored under a generated ID
    monkeypatch.setattr("sys.stdin", StringIO("/session\n/exit\n"))
    assert main([]) == 0
    output = capsys.readouterr().out
    listed = re.search(r"^  (\S+)  2 messages  Plan the trip$", output, re.MULTILINE)[1]
    assert new not in output  # a start without --session-id is a new conversation anyway
    monkeypatch.setattr("sys.stdin", StringIO("And the hotel\n/exit\n"))
    assert main(["--session-id", listed]) == 0
    assert requests[-1] == ["Plan the trip", "And the hotel"] and new not in capsys.readouterr().out
    monkeypatch.setattr("sys.stdin", StringIO("And the hotel\n/exit\n"))
    assert main(["--session-id", listed[:8]]) == 0  # only /session takes the start of an ID
    assert requests[-1] == ["And the hotel"] and new in capsys.readouterr().out


@pytest.mark.parametrize("line, error", [
    ("/session dddd", "No conversation in sessions.db starts with dddd."),
    ("/session a", "a starts 2 conversations; type more of the ID."),
    ("/session aaaa1111 bbbb", "/session takes one ID, or new."),
])
def test_session_refuses_an_unclear_id(line, error, monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", echo_chat([]))
    for id in ("aaaa1111", "abab2222"):
        monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
        assert main(["--session-id", id]) == 0
    monkeypatch.setattr("sys.stdin", StringIO(f"{line}\n/exit\n"))
    assert main(["--session-id", "cccc3333"]) == 0
    assert error in capsys.readouterr().err


def test_session_needs_a_database(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", StringIO("/session\n/exit\n"))
    assert main(["--session", str(tmp_path / "chat.json")]) == 0
    assert "/session needs a database" in capsys.readouterr().err


def test_session_does_not_switch_while_a_subagent_has_not_reported(monkeypatch, capsys):
    from agent.cli import _session_command
    from types import SimpleNamespace
    args = SimpleNamespace(session_db=Path("sessions.db"), session_id="aaaa1111")
    with SQLiteSession(args.session_db, "aaaa1111") as session:
        waiting = SimpleNamespace(unreported=lambda: ["agent-1"])
        assert _session_command(args, session, ["new"], waiting) is session
    assert "agent-1 report to this conversation" in capsys.readouterr().err


def test_an_empty_conversation_prints_no_way_back(monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    assert main([]) == 0
    assert "To return" not in capsys.readouterr().out


@pytest.mark.parametrize("argv, filename", [([], "sessions.db"), (["--session-db", "other.db"], "other.db")])
def test_database_session_continues_on_the_next_start(argv, filename, tmp_path, monkeypatch, capsys):
    path = tmp_path / filename
    argv = [*argv, "--session-id", "project-a"]
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n/exit\n"))
    assert main(argv) == 0
    monkeypatch.setattr("sys.stdin", StringIO("Add 3 to the previous result.\n/exit\n"))
    assert main(argv) == 0
    assert "Agent> 8" in capsys.readouterr().out
    with SQLiteSession(path, "project-a") as session:
        assert [m["content"] for m in session.get_items() if m["role"] == "user"] == [
            "Compute 2 + 3.", "Add 3 to the previous result."]
    with SQLiteSession(path, "other") as other:
        assert other.get_items() == []


def test_ctrl_c_keeps_completed_database_steps_for_resume(tmp_path, monkeypatch, capsys):
    path = tmp_path / "sessions.db"
    calls = []
    def add(a, b):
        calls.append((a, b))
        return a + b
    respond = session_chat()
    def interrupt_after_tool(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            raise KeyboardInterrupt
        return respond(messages=messages, **kwargs)
    monkeypatch.setattr("agent.tools.builtin.add", add)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(interrupt_after_tool))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n"))
    argv = ["--session-db", str(path), "--session-id", "interrupted"]
    assert main(argv) == 0  # back at the prompt, then the input ends
    with SQLiteSession(path, "interrupted") as session:
        assert session.get_items()[-1]["role"] == "tool"
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("sys.stdin", StringIO("/resume\n/exit\n"))
    assert main(argv) == 0
    assert "Agent> 5" in capsys.readouterr().out
    assert calls == [(2, 3)]


def test_non_json_response_is_reported_and_the_chat_continues(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    replies = iter(['{"choices":[{"message":',
                    '{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/resume\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    output = capsys.readouterr()
    assert "Error:" in output.err and "Agent> ok" in output.out
    assert [m["content"] for m in JSONSession.load(path).get_items()] == ["Hello", "ok"]


@pytest.mark.parametrize("argv", [
    ["--session", "a.json", "--session-db", "a.db"],
    ["--session", "a.json", "--session-id", "other"],
    ["--session", "a.json", "--session-id", "default"],
])
def test_conflicting_storage_options_are_rejected(argv, capsys):
    with pytest.raises(SystemExit) as caught:
        main(argv)
    assert caught.value.code == 2


def events(monkeypatch, capsys, prompt, *argv):
    """One `--events` run: its exit code, the events it printed, and what went to standard error."""
    given = prompt if isinstance(prompt, bytes) else prompt.encode("utf-8")
    monkeypatch.setattr("sys.stdin", TextIOWrapper(BytesIO(given), encoding="latin-1"))  # a locale that is not UTF-8
    code = main(["--events", "--session-db", "sessions.db", *argv])
    output = capsys.readouterr()
    return code, [json.loads(line) for line in output.out.splitlines()], output.err


def test_events_prints_one_request_as_json_lines_and_its_session_id_continues_it(monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    code, first, errors = events(monkeypatch, capsys, "Compute 2 + 3.\n")
    session = first[0]["session_id"]
    assert code == 0 and first == [
        {"type": "session", "session_id": session},
        {"type": "tool_call", "id": "first", "name": "add", "arguments": '{"a": 2, "b": 3}'},
        {"type": "tool_result", "id": "first", "content": "5"},
        {"type": "message", "text": "5"},
        {"type": "result", "status": "completed", "answer": "5"}]
    assert "Commands run without a sandbox" in errors  # what the chat prints is kept off standard output
    code, second, _ = events(monkeypatch, capsys, "Add 3 to the previous result.", "--session-id", session)
    assert code == 0 and second[0] == first[0] and second[-1] == {"type": "result", "status": "completed",
                                                                  "answer": "8"}


def test_events_ends_a_failed_request_with_its_error_and_the_next_prompt_goes_on_from_its_steps(monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat(fail_after_tool=True)))
    code, first, _ = events(monkeypatch, capsys, "Compute 2 + 3.")
    assert code == 1 and [event["type"] for event in first] == ["session", "tool_call", "tool_result", "result"]
    assert first[-1] == {"type": "result", "status": "failed", "error": "simulated failure after the tool completed"}
    code, second, _ = events(monkeypatch, capsys, "Add 3 to the previous result.", "--session-id",
                             first[0]["session_id"])
    assert code == 0 and second[-1]["answer"] == "8"  # the 5 it adds to is the result the failed request kept


def test_events_rejects_a_call_that_needs_approval_and_asks_no_one(monkeypatch, capsys):
    call = {"tool_calls": [{"index": 0, "id": "c1", "type": "function",
                            "function": {"name": "run_command", "arguments": '{"command": "echo hi"}'}}]}
    replies = iter([chunks({"content": "I will run it."}, call, finish="tool_calls"),
                    chunks({"content": "It was rejected."})])
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    code, printed, _ = events(monkeypatch, capsys, "Say hi from the shell.", "--sandbox", "none")
    assert code == 0 and [event["type"] for event in printed] == [
        "session", "message", "tool_call", "tool_result", "message", "result"]
    assert printed[1] == {"type": "message", "text": "I will run it."}
    assert json.loads(printed[3]["content"])["error"]["type"] == "Rejected"
    assert printed[-1]["answer"] == "It was rejected."


def test_events_fails_before_any_session_with_no_prompt_an_unknown_session_or_an_agent_that_cannot_be_made(
        tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: pytest.fail("no request is sent"))

    def failed(error):
        return [{"type": "result", "status": "failed", "error": error}]

    assert events(monkeypatch, capsys, " \n")[:2] == (1, failed("no prompt on standard input"))
    assert events(monkeypatch, capsys, b"caf\xe9")[1][0]["error"].startswith("'utf-8' codec can't decode")
    # A session that is not in the file is not started in silence: its worker would go on with nothing remembered.
    assert events(monkeypatch, capsys, "Hello", "--session-id", "7f3a")[:2] == (
        1, failed("no session 7f3a in sessions.db"))
    code, printed, _ = events(monkeypatch, capsys, "Hello", "--tools", str(tmp_path / "missing.json"))
    assert code == 1 and [event["type"] for event in printed] == ["result"] and printed[0]["status"] == "failed"


def test_events_reads_the_prompt_as_utf_8_and_no_env_file_of_the_directory_it_runs_in(monkeypatch, capsys):
    asked = []
    monkeypatch.setattr("agent.cli.load_env", lambda *path: pytest.fail("a worker's directory gives no settings"))
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: asked.append(kwargs["messages"]) or iter(
        chunks({"content": "Bonjour."})))
    code, printed, _ = events(monkeypatch, capsys, "Dis bonjour au café ✓")
    assert code == 0 and printed[-1]["answer"] == "Bonjour."
    assert asked[0][-1] == {"role": "user", "content": "Dis bonjour au café ✓"}


def test_events_ends_an_interrupted_request_with_130_and_no_result(monkeypatch, capsys):
    def interrupted(**kwargs):
        raise KeyboardInterrupt

    monkeypatch.setattr("agent.model.client.chat_stream", interrupted)
    code, printed, _ = events(monkeypatch, capsys, "Compute 2 + 3.")
    assert code == 130 and [event["type"] for event in printed] == ["session"]
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    code, printed, _ = events(monkeypatch, capsys, "Compute 2 + 3.", "--session-id", printed[0]["session_id"])
    assert code == 0 and printed[-1]["answer"] == "5"  # the session holds the request it was stopped in


def test_events_ends_quietly_with_1_when_its_reader_is_gone(monkeypatch):
    class Closed(StringIO):
        def write(self, text):
            raise BrokenPipeError

    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: pytest.fail("no request is sent"))
    monkeypatch.setattr("sys.stdin", TextIOWrapper(BytesIO(b"Hello")))
    monkeypatch.setattr("sys.stdout", Closed())
    assert main(["--events", "--session-db", "sessions.db"]) == 1


def test_events_completes_a_request_whose_summary_could_not_be_saved_after_the_answer(monkeypatch, capsys):
    def locked(self, session, **options):
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("agent.runtime.Agent.apply_pending_compaction", locked)
    code, printed, errors = events(monkeypatch, capsys, "Compute 2 + 3.")
    assert code == 0 and printed[-1] == {"type": "result", "status": "completed", "answer": "5"}
    assert "a summary was not saved: database is locked" in errors


@pytest.mark.parametrize("argv", [["--events", "--session", "a.json"], ["--events", "--subagents"]])
def test_events_refuses_a_json_session_and_subagents(argv, capsys):
    with pytest.raises(SystemExit) as caught:
        main(argv)
    assert caught.value.code == 2 and "--events cannot be used with" in capsys.readouterr().err


def test_invalid_database_fails_before_input(tmp_path, monkeypatch, capsys):
    path = tmp_path / "sessions.db"
    path.write_text("not a database")
    monkeypatch.setattr("builtins.input", lambda *args: pytest.fail("unexpected input"))
    assert main(["--session-db", str(path)]) == 1
    assert "Error:" in capsys.readouterr().err


def test_failed_snapshot_save_is_reported_and_retried_after_the_next_request(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    save = JSONSession.save
    attempts = []
    def flaky_save(self, destination):
        attempts.append(1)
        if len(attempts) == 1:
            raise OSError("disk full")
        save(self, destination)
    monkeypatch.setattr(JSONSession, "save", flaky_save)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(session_chat()))
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\nAdd 3 to the previous result.\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    output = capsys.readouterr()
    assert "cannot save" in output.err and "disk full" in output.err
    assert "Agent> 8" in output.out
    assert [m["content"] for m in JSONSession.load(path).get_items() if m["role"] == "user"] == [
        "Compute 2 + 3.", "Add 3 to the previous result."]


@pytest.mark.parametrize("errors", ["surrogateescape", "strict"])  # of stdin in a C or POSIX locale, and elsewhere
def test_a_pasted_byte_that_is_not_utf_8_does_not_end_the_chat(errors, tmp_path, monkeypatch, capsys):
    path, requests = tmp_path / "chat.json", []
    monkeypatch.setattr("agent.model.client.chat_stream", echo_chat(requests))
    monkeypatch.setattr("sys.stdin", TextIOWrapper(BytesIO(b"first\nthe caf\xe9\nthird\n/exit\n"), "utf-8", errors))
    assert main(["--session", str(path)]) == 0
    assert requests[-1] == ["first", "the caf\N{REPLACEMENT CHARACTER}", "third"]
    assert len(JSONSession.load(path).get_items()) == 6 and not capsys.readouterr().err


def test_an_answer_the_terminal_cannot_show_is_escaped_there_and_stored_whole(tmp_path, monkeypatch, capsys):
    requests = []
    def chat(messages, **kwargs):
        requests.append(messages)
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "Done \u2705 \ud83d"},
                                        "finish_reason": "stop"}]})
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO("Do it\n/exit\n"))
    monkeypatch.setattr("sys.stdout", terminal := TextIOWrapper(BytesIO(), "gbk"))
    assert main(["--session-id", "a"]) == 0
    terminal.flush()
    # The check mark has no form in GBK. Half an emoji is never printed: it waits for its other half, and is stored as
    # U+FFFD when the answer ends without one.
    assert "Agent> Done \\u2705 \n" in terminal.buffer.getvalue().decode("gbk")
    with SQLiteSession(tmp_path / "sessions.db", "a") as session:
        assert session.get_items()[-1]["content"] == "Done \u2705 \ufffd" and len(requests) == 1
    assert not capsys.readouterr().err


@pytest.mark.skipif(sys.platform == "win32" or importlib.util.find_spec("readline") is None,
                    reason="needs a POSIX terminal with readline")
def test_terminal_input_supports_line_editing(tmp_path):
    import pty
    env = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parent.parent)}
    env.pop("OPENROUTER_API_KEY", None)
    leader, follower = pty.openpty()
    process = subprocess.Popen([sys.executable, "-m", "agent"], cwd=tmp_path, env=env,
                               stdin=follower, stdout=follower, stderr=follower)
    os.close(follower)
    output = bytearray()
    def read(until=None, timeout=10.0):
        """Drain terminal output; the child cannot exit while output is unread."""
        deadline = time.monotonic() + timeout
        while (until is None or until not in output) and time.monotonic() < deadline:
            if select.select([leader], [], [], 0.1)[0]:
                try:
                    output.extend(os.read(leader, 1024))
                except OSError:  # the child closed the terminal
                    break
        return until is None or until in output
    try:
        assert read(b"You> ")
        time.sleep(0.2)  # readline drops input typed while it prepares the terminal
        os.write(leader, b"/ab\x1b[Dc\r")  # type /ab, press Left, type c
        assert read(b"Unknown command: /acb")
        time.sleep(0.2)
        os.write(leader, b"/exit\r")
        deadline = time.monotonic() + 10
        while process.poll() is None and time.monotonic() < deadline:
            read(timeout=0.2)
        assert process.poll() == 0
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(leader)


@pytest.mark.parametrize("value", ["abc", "0"])
def test_invalid_limits_are_reported_without_internal_names(value, capsys):
    with pytest.raises(SystemExit) as caught:
        main(["--max-turns", value])
    assert caught.value.code == 2
    error = capsys.readouterr().err
    assert f"argument --max-turns: must be a positive integer, got '{value}'" in error
    assert "_positive_int" not in error


@pytest.mark.parametrize("line, sent", [
    (" /help", "/help"),                                 # a leading space makes it a message
    ("/etc/hosts: what is it for?", "/etc/hosts: what is it for?"),  # a path, not a command word
])
def test_slash_lines_that_are_not_commands_are_sent(line, sent, monkeypatch, capsys):
    requests = []
    def chat(messages, **kwargs):
        requests.append(messages[-1]["content"])
        return '{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO(f"{line}\n/exit\n"))
    assert main([]) == 0
    assert requests == [sent]
    assert "Agent> ok" in capsys.readouterr().out


def test_command_with_arguments_is_refused_without_a_request(monkeypatch, capsys):
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: pytest.fail("must not reach the model")))
    monkeypatch.setattr("sys.stdin", StringIO("/help me\n/exit\n"))
    assert main([]) == 0
    assert "/help takes no arguments" in capsys.readouterr().err


@pytest.mark.parametrize("earlier, output", [
    ([{"role": "user", "content": "old " * 20_000}, {"role": "assistant", "content": "done " * 200}],
     "Context compacted."),  # more than the 20,000 tokens kept without a known window
    ([], "Nothing to compact."),
])
def test_compact_command(earlier, output, tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    for message in earlier:
        session.add_items([message])
    session.save(path)
    summary = '{"choices":[{"message":{"role":"assistant","content":"Short summary."},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat", lambda **kwargs: summary)
    monkeypatch.setattr("sys.stdin", StringIO("/compact\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    assert output in capsys.readouterr().out
    roles = [m["role"] for m in JSONSession.load(path).get_items()]
    assert roles == (["user", "assistant", "compaction"] if earlier else [])


def test_ctrl_c_during_compact_leaves_the_history_unchanged(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 20_000}, {"role": "assistant", "content": "done"}])
    session.save(path)
    def interrupt(**kwargs):
        raise KeyboardInterrupt
    monkeypatch.setattr("agent.model.client.chat", interrupt)
    monkeypatch.setattr("sys.stdin", StringIO("/compact\n/exit\n"))
    assert main(["--session", str(path)]) == 0
    assert "Interrupted; nothing was compacted." in capsys.readouterr().err
    assert [m["role"] for m in JSONSession.load(path).get_items()] == ["user", "assistant"]


def test_interrupted_post_run_compaction_keeps_the_answer_without_suggesting_resume(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 300}, {"role": "assistant", "content": "done " * 100}])
    session.save(path)
    def interrupt(**kwargs):
        raise KeyboardInterrupt
    monkeypatch.setattr("agent.model.client.chat", interrupt)
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(
        chunks({"content": "ok"}, usage={"prompt_tokens": 1800, "completion_tokens": 1})))
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    assert main(["--session", str(path), "--context-window", "2000"]) == 0
    output = capsys.readouterr()
    assert "Compacting older history..." in output.out
    assert output.err == "Compaction interrupted. The answer is kept.\n"
    assert JSONSession.load(path).get_items()[-1] == {"role": "assistant", "content": "ok"}


def chunks(*deltas, finish="stop", usage=None):
    """SSE lines carrying `deltas` in turn, then the finish reason."""
    events = [{"choices": [{"index": 0, "delta": delta}]} for delta in deltas]
    events.append({"choices": [{"index": 0, "delta": {}, "finish_reason": finish}],
                   **({"usage": usage} if usage else {})})
    return [line for event in events for line in (f"data: {json.dumps(event)}", "")] + ["data: [DONE]", ""]


TOOL_CALL = {"tool_calls": [{"index": 0, "id": "c1", "type": "function",
                             "function": {"name": "add", "arguments": '{"a":2,"b":3}'}}]}


@pytest.mark.parametrize("terminal", [False, True])
def test_reasoning_tool_calls_and_answers_are_shown_as_they_arrive(terminal, monkeypatch, capsys):
    replies = iter([chunks({"reasoning": "Need "}, {"reasoning": "the sum."}, TOOL_CALL, finish="tool_calls"),
                    chunks({"reasoning": "Done."}, {"content": "It is "}, {"content": "5."})])
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr(sys.stdout, "isatty", lambda: terminal)
    monkeypatch.setattr("sys.stdin", StringIO("Compute 2 + 3.\n/exit\n"))
    assert main(["--session-id", "t"]) == 0
    thinking = "\033[2mNeed the sum.\033[0m" if terminal else "Need the sum."
    done = "\033[2mDone.\033[0m" if terminal else "Done."
    chat = capsys.readouterr().out.split("Enter a message. Type /help for commands.\n", 1)[1]
    assert chat == (f"You> Thinking> {thinking}\n"
                    '[tool 1] add({"a":2,"b":3})\n[tool 1] add -> 5\n'
                    f"Thinking> {done}\nAgent> It is 5.\n"
                    f"You> {RETURN} t\n")


def test_tool_results_are_labeled_for_their_calls(monkeypatch, capsys):
    calls = [TOOL_CALL["tool_calls"][0], {"index": 1, "id": "c2", "type": "function", "function": {
        "name": "add", "arguments": '{"a":4,"b":5}'}}]
    replies = iter([chunks({"tool_calls": calls}, finish="tool_calls"), chunks({"content": "Done."})])
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Run both tools.\n/exit\n"))
    assert main([]) == 0
    assert ('[tool 1] add({"a":2,"b":3})\n'
            '[tool 2] add({"a":4,"b":5})\n'
            '[tool 1] add -> 5\n[tool 2] add -> 9\n') in capsys.readouterr().out


def test_a_stream_that_fails_midway_ends_its_line_before_the_error(monkeypatch, capsys):
    error = {"error": {"code": 502, "message": "upstream died"}}
    lines = chunks({"content": "It is"})[:2] + [f"data: {json.dumps(error)}", ""]
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(lines))
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    assert main(["--session-id", "t"]) == 0
    output = capsys.readouterr()
    assert output.out.endswith(f"You> Agent> It is\nYou> {RETURN} t\n")
    assert "Error: HTTP 502: upstream died" in output.err


def test_a_models_file_sets_the_window_without_a_lookup(tmp_path, monkeypatch, capsys):
    path, models = tmp_path / "conversation.json", tmp_path / "models.json"
    models.write_text(json.dumps({"version": 1, "models": {"test/model": {"context_window": 1000, "max_output": 200}}}))
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 200}, {"role": "assistant", "content": "done " * 200}])
    session.save(path)
    summaries = []
    def summarize(**kwargs):
        summaries.append(kwargs.get("max_tokens"))
        return '{"choices":[{"message":{"role":"assistant","content":"Short summary."},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat", summarize)
    monkeypatch.setattr("agent.model.client.model_limits", lambda *args, **kwargs: pytest.fail("looked up"))
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(
        chunks({"content": "ok"}, usage={"prompt_tokens": 900, "completion_tokens": 1})))
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    assert main(["--session", str(path), "--model", "test/model", "--models", str(models)]) == 0
    assert "(Older history was summarized" in capsys.readouterr().out
    assert summaries and all(tokens <= 200 for tokens in summaries)


def test_a_bad_models_file_stops_the_cli(tmp_path, capsys):
    models = tmp_path / "models.json"
    models.write_text('{"models": {}}')
    assert main(["--models", str(models)]) == 1
    assert "cannot load model limits" in capsys.readouterr().err


def test_automatic_compaction_is_reported(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 200}, {"role": "assistant", "content": "done " * 200}])
    session.save(path)
    summary = '{"choices":[{"message":{"role":"assistant","content":"Short summary."},"finish_reason":"stop"}]}'
    def summarize(**kwargs):
        assert "Compacting older history..." in capsys.readouterr().out
        return summary
    monkeypatch.setattr("agent.model.client.chat", summarize)
    def unexpected_lookup(*args, **kwargs):
        pytest.fail("explicit window was ignored")
    monkeypatch.setattr("agent.model.client.model_limits", unexpected_lookup)
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(
        chunks({"content": "ok"}, usage={"prompt_tokens": 900, "completion_tokens": 1})))
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    assert main(["--session", str(path), "--context-window", "1000"]) == 0
    assert "(Older history was summarized" in capsys.readouterr().out
    assert any(m["role"] == "compaction" for m in JSONSession.load(path).get_items())



@pytest.mark.parametrize("background", [False, True])
@pytest.mark.parametrize("prefix", [False, True])
@pytest.mark.parametrize("subagents", [False, True])
def test_summary_options_reach_parent_and_child_agents(background, prefix, subagents, tmp_path, monkeypatch):
    import agent.cli as cli
    created, real = [], cli.Agent
    monkeypatch.setattr(cli, "Agent", lambda **options: created.append(options) or real(**options))
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    argv = (["--compact-while-running"] if background else []) + (["--summarize-with-prefix"] if prefix else [])
    argv += ["--subagents"] if subagents else []
    assert main(["--session", str(tmp_path / "conversation.json"), *argv]) == 0
    assert len(created) == (2 if subagents else 1)
    assert all(options["compact_while_running"] is background for options in created)
    assert all(options["summarize_with_prefix"] is prefix for options in created)


OLD_TURN = [{"role": "user", "content": "old " * 6000}, {"role": "assistant", "content": "done " * 200}]


def summary_made_while_chatting(monkeypatch):
    """Answers at 85% of a 20,000-token window, so a summary starts in the background after each request.
    It can finish only once the chat waits for it, in `apply_pending_compaction(..., wait=True)`.
    Returns whether each summary request ran on the main thread."""
    import threading
    from agent import Agent
    waiting, threads = threading.Event(), []
    summary = '{"choices":[{"message":{"role":"assistant","content":"Short summary."},"finish_reason":"stop"}]}'
    def summarize(**kwargs):
        threads.append(threading.current_thread() is threading.main_thread())
        assert waiting.wait(5), "the chat never waited for the summary"
        return summary
    monkeypatch.setattr("agent.model.client.chat", summarize)
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(
        chunks({"content": "ok"}, usage={"prompt_tokens": 17_000, "completion_tokens": 1})))
    apply = Agent.apply_pending_compaction
    def apply_and_release(self, session, *, wait=False):
        if wait:
            waiting.set()
        return apply(self, session, wait=wait)
    monkeypatch.setattr(Agent, "apply_pending_compaction", apply_and_release)
    return threads


def summary_on_exit(tmp_path, monkeypatch):
    """A JSON chat that sends one message and exits while its summary is still being made."""
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items(OLD_TURN)
    session.save(path)
    threads = summary_made_while_chatting(monkeypatch)
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    return path, threads


def test_exiting_waits_for_a_summary_made_while_running_and_saves_it(tmp_path, monkeypatch, capsys):
    path, threads = summary_on_exit(tmp_path, monkeypatch)
    assert main(["--session", str(path), "--context-window", "20000", "--compact-while-running"]) == 0
    assert threads == [False]  # one summary, made in the background
    assert "Finishing the summary of older history" in capsys.readouterr().out
    assert any(m["role"] == "compaction" for m in JSONSession.load(path).get_items())


def test_a_summary_that_cannot_be_stored_on_exit_is_reported(tmp_path, monkeypatch, capsys):
    path, _ = summary_on_exit(tmp_path, monkeypatch)
    add_items = JSONSession.add_items
    def refuse_markers(self, items):
        if any(item["role"] == "compaction" for item in items):
            raise ValueError("storage refused it")
        add_items(self, items)
    monkeypatch.setattr(JSONSession, "add_items", refuse_markers)
    assert main(["--session", str(path), "--context-window", "20000", "--compact-while-running"]) == 0
    assert "the summary was not stored: storage refused it" in capsys.readouterr().err  # reported, not a crash


def test_switching_sessions_first_stores_the_summary_of_the_one_it_leaves(tmp_path, monkeypatch, capsys):
    with SQLiteSession(tmp_path / "sessions.db", "cccc3333") as stored:
        stored.add_items(OLD_TURN)
    summary_made_while_chatting(monkeypatch)
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/session new\n/exit\n"))
    assert main(["--session-id", "cccc3333", "--context-window", "20000", "--compact-while-running"]) == 0
    assert "Finishing the summary of older history" in capsys.readouterr().out
    with SQLiteSession(tmp_path / "sessions.db", "cccc3333") as left:
        assert any(m["role"] == "compaction" for m in left.get_items())

def command_reply(line):
    call = {"index": 0, "id": "c1", "type": "function",
            "function": {"name": "run_command", "arguments": json.dumps({"command": line})}}
    return iter([chunks({"tool_calls": [call]}, finish="tool_calls"), chunks({"content": "Done."})])


@pytest.mark.parametrize("answer, runs", [("y", True), ("YES", True), ("n", False), ("", False), (None, False)])
def test_commands_without_a_sandbox_ask_first(answer, runs, tmp_path, monkeypatch, capsys):
    replies = command_reply("echo hi > made")
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    answered = "" if answer is None else f"{answer}\n/exit\n"  # None: input ends at the prompt
    monkeypatch.setattr("sys.stdin", StringIO("Make a file.\n" + answered))
    assert main(["--sandbox", "none", "--workspace", str(tmp_path), "--write"]) == 0
    out = capsys.readouterr().out
    assert f"Commands run without a sandbox in {tmp_path.resolve()}; each one needs approval." in out
    assert '[tool 1] run_command({"command": "echo hi > made"})\nApprove tool 1? [y/N] ' in out
    assert (tmp_path / "made").exists() is runs
    assert ("rejected by user" in out) is not runs
    assert "Agent> Done." in out


def test_a_resumed_request_asks_before_running_commands(tmp_path, monkeypatch, capsys):
    path = tmp_path / "conversation.json"
    session = JSONSession()
    session.add_items([{"role": "user", "content": "Make a file."}])  # left unanswered
    session.save(path)
    replies = command_reply("echo hi > made")
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("/resume\nn\n/exit\n"))
    assert main(["--sandbox", "none", "--workspace", str(tmp_path), "--session", str(path)]) == 0
    out = capsys.readouterr().out
    assert "Approve tool 1? [y/N] " in out and "rejected by user" in out
    assert not (tmp_path / "made").exists()


class Isolated(Sandbox):
    name = "fake"
    isolated = True
    closed = 0

    def close(self):
        Isolated.closed += 1


def test_an_isolated_sandbox_runs_commands_without_asking(tmp_path, monkeypatch, capsys):
    Isolated.closed = 0
    chosen = []
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: chosen.append((name, kwargs)) or Isolated())
    replies = command_reply("echo hi")
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Say hi.\n/exit\n"))
    assert main(["--workspace", str(tmp_path), "--sandbox", "docker", "--docker-image", "alpine:3"]) == 0
    assert chosen == [("docker", {"docker_image": "alpine:3"})]
    out = capsys.readouterr().out
    assert f"Commands run in fake: workspace {tmp_path.resolve()} read-only, no network." in out
    assert "Approve" not in out and '"stdout": "hi\\n"' in out
    assert Isolated.closed == 1


def test_network_access_makes_every_command_ask(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Isolated())
    replies = command_reply("echo hi")
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Say hi.\nn\n/exit\n"))
    assert main(["--workspace", str(tmp_path), "--network", "--write"]) == 0
    out = capsys.readouterr().out
    assert "writable, network on, so each command needs approval." in out
    assert "Approve tool 1? [y/N] " in out and "rejected by user" in out


class Filtering(Isolated):
    filters_domains = True


def test_allowed_domains_run_commands_without_asking(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Filtering())
    requests = []
    replies = command_reply("echo hi")
    monkeypatch.setattr("agent.model.client.chat_stream", lambda **kwargs: requests.append(kwargs) or iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Say hi.\n/exit\n"))
    assert main(["--workspace", str(tmp_path), "--allow-domain", "PyPI.org", "--allow-domain", "*.github.com"]) == 0
    out = capsys.readouterr().out
    assert "read-only, network only to pypi.org, *.github.com." in out
    assert "Approve" not in out and '"stdout": "hi\\n"' in out
    tool = next(t for t in requests[0]["tools"] if t["function"]["name"] == "run_command")
    assert "pypi.org, *.github.com" in tool["function"]["description"]


def test_a_long_output_is_saved_in_the_workspace_and_named(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Isolated())
    requests = []
    replies = command_reply(f"{shlex.quote(sys.executable)} -c \"print('x' * 20000)\"")
    monkeypatch.setattr("agent.model.client.chat_stream",
                        lambda **kwargs: requests.append(kwargs) or iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Print a lot.\n/exit\n"))
    assert main(["--workspace", str(tmp_path)]) == 0
    tool = next(t for t in requests[0]["tools"] if t["function"]["name"] == "run_command")
    assert "the whole stream is saved in .agent-output in the workspace" in tool["function"]["description"]
    result = json.loads(next(m["content"] for m in requests[1]["messages"] if m["role"] == "tool"))
    saved = re.search(r"all of it is in (\S+) ", result["stdout"]).group(1)
    assert (tmp_path / saved).read_text() == "x" * 20000 + "\n"


@pytest.mark.parametrize("blocked", ["read-only", "a file in the way", "hidden"])
def test_without_room_for_saved_output_commands_still_run_and_say_so(blocked, tmp_path, monkeypatch, capsys):
    workspace = tmp_path / "project"  # the session database stays in tmp_path, which remains writable
    workspace.mkdir()
    if blocked == "read-only":
        if os.geteuid() == 0:
            pytest.skip("root writes a read-only directory")
        workspace.chmod(0o555)
    elif blocked == "a file in the way":
        (workspace / ".agent-output").write_text("not a directory\n")
    hidden = ["--deny-read", str(workspace / ".agent-output")] if blocked == "hidden" else []
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Isolated())
    requests = []
    replies = command_reply(f"{shlex.quote(sys.executable)} -c \"print('x' * 20000)\"")
    monkeypatch.setattr("agent.model.client.chat_stream",
                        lambda **kwargs: requests.append(kwargs) or iter(next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Print a lot.\n/exit\n"))
    try:
        assert main(["--workspace", str(workspace), *hidden]) == 0
    finally:
        workspace.chmod(0o755)
    out = capsys.readouterr().out
    assert "Long command output is cut without being saved: " in out and ".agent-output" in out
    tool = next(t for t in requests[0]["tools"] if t["function"]["name"] == "run_command")
    assert "the whole stream is saved" not in tool["function"]["description"]
    result = json.loads(next(m["content"] for m in requests[1]["messages"] if m["role"] == "tool"))
    assert "\n[... 4001 bytes omitted ...]\n" in result["stdout"]


def test_hidden_paths_are_announced(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Isolated())
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    monkeypatch.setenv("HOME", str(tmp_path))
    assert main(["--workspace", str(tmp_path / ".."), "--deny-read", "~/.ssh"]) == 0
    assert f"no network, hiding {tmp_path.resolve() / '.ssh'}." in capsys.readouterr().out


def test_a_relative_workspace_is_resolved(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    assert main(["--workspace", "."]) == 0
    assert f"without a sandbox in {tmp_path.resolve()};" in capsys.readouterr().out


@pytest.mark.parametrize("argv, message", [
    (["--sandbox", "bwrap"], "the bwrap sandbox is not available here"),
    (["--workspace", "/nonexistent/agent-workspace"], "is not a directory"),
    (["--sandbox", "none", "--allow-domain", "pypi.org"], "the none sandbox cannot limit the network to domains"),
    (["--sandbox", "none", "--allow-domain", "https://pypi.org"], "is not a domain such as example.com"),
    (["--sandbox", "none", "--network", "--allow-domain", "pypi.org"], "already reaches every domain"),
    (["--sandbox", "none", "--deny-read", "/etc/ssh"], "the none sandbox cannot hide paths"),
    (["--deny-read", "/"], "cannot hide the workspace or a directory above it"),
])
def test_a_sandbox_that_cannot_be_used_stops_the_cli(argv, message, monkeypatch, capsys):
    monkeypatch.setattr("builtins.input", lambda *args: pytest.fail("must stop before input"))
    assert main(argv) == 1
    assert message in capsys.readouterr().err


def test_commands_are_not_offered_on_windows(monkeypatch, capsys):
    monkeypatch.setattr("agent.tools.shell.command.AVAILABLE", False)
    requests = []
    monkeypatch.setattr("agent.model.client.chat_stream",
                        lambda **kwargs: requests.append(kwargs) or iter(chunks({"content": "ok"})))
    monkeypatch.setattr("sys.stdin", StringIO("Hi\n/exit\n"))
    assert main([]) == 0
    assert "run_command is not available on Windows." in capsys.readouterr().out
    assert "run_command" not in [tool["function"]["name"] for tool in requests[0]["tools"]]


def test_the_sandbox_is_closed_when_the_cli_is_interrupted(monkeypatch):
    Isolated.closed = 0
    monkeypatch.setattr("agent.cli.choose", lambda name, **kwargs: Isolated())

    def interrupt(*args):
        raise KeyboardInterrupt

    monkeypatch.setattr("builtins.input", interrupt)
    assert main([]) == 130
    assert Isolated.closed == 1


def test_a_request_too_large_for_the_window_suggests_compacting(monkeypatch, capsys):
    from agent.errors import status_error
    def refuse(**kwargs):
        raise status_error(400, "maximum context length is 8192 tokens. However, you requested about 9000 tokens")
    monkeypatch.setattr("agent.model.client.chat_stream", refuse)
    monkeypatch.setattr("sys.stdin", StringIO("Hello\n/exit\n"))
    assert main([]) == 0
    err = capsys.readouterr().err
    assert "does not fit the model's context window" in err and "use /compact, then /resume" in err


def calling(name, arguments):
    """A chat() reply with one tool call."""
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [
        {"id": name, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}]},
        "finish_reason": "tool_calls"}]})


def test_subagents_flag_lets_the_agent_delegate_and_reports_when_a_child_stops(monkeypatch, capsys):
    parent = iter([calling("spawn_agent", {"agent": "general", "task": "What is 6 x 7?"}),
                   calling("wait_agent", {"id": "agent-1", "timeout": 5}),
                   '{"choices":[{"message":{"role":"assistant","content":"The child says 42."},'
                   '"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(parent)))
    monkeypatch.setattr("agent.model.client.chat", lambda **kwargs: (  # the child runs without streaming
        '{"choices":[{"message":{"role":"assistant","content":"42"},"finish_reason":"stop"}]}'))
    monkeypatch.setattr("sys.stdin", StringIO("Delegate it.\n/exit\n"))
    assert main(["--subagents"]) == 0
    out, err = capsys.readouterr()
    waited = '{"id": "agent-1", "agent": "general", "status": "completed", "answer": "42"}'
    assert f"[tool 2] wait_agent -> {waited}" in out
    assert "Agent> The child says 42." in out and "(Subagent agent-1 completed;" in err


def subagent_cli(monkeypatch, parent_replies):
    """--subagents with scripted parent replies; the child answers with an add call after 0.3 s."""
    replies = iter([calling("spawn_agent", {"agent": "general", "task": "Add 2 and 3."}), *parent_replies])
    def parent(**kwargs):
        reply = next(replies)
        if isinstance(reply, BaseException):
            raise reply
        return reply
    def child(**kwargs):
        time.sleep(0.3)  # still running when the parent's turn ends
        return calling("add", {"a": 2, "b": 3})
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(parent))
    monkeypatch.setattr("agent.model.client.chat", child)


def test_cancel_command_stops_running_subagents(monkeypatch, capsys):
    subagent_cli(monkeypatch, ['{"choices":[{"message":{"role":"assistant","content":"Started."},'
                               '"finish_reason":"stop"}]}'])
    monkeypatch.setattr("sys.stdin", StringIO("Start one.\n/cancel\n/cancel\n/exit\n"))
    assert main(["--subagents"]) == 0
    out, err = capsys.readouterr()
    assert "You> Cancelled agent-1.\nYou> No subagent is running." in out and "(Subagent agent-1 cancelled;" in err


def test_ctrl_c_says_which_subagents_still_run(monkeypatch, capsys):
    subagent_cli(monkeypatch, [KeyboardInterrupt()])
    monkeypatch.setattr("sys.stdin", StringIO("Start one.\n/exit\n"))
    assert main(["--subagents"]) == 0
    err = capsys.readouterr().err
    assert "1 subagent still running (agent-1); /cancel stops them." in err
    assert "cancelled; the agent receives" not in err  # exiting cancels it, and no next request comes


def test_cancel_without_subagents_says_how_to_get_them(monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", StringIO("/cancel\n/exit\n"))
    assert main([]) == 0
    assert "start with --subagents" in capsys.readouterr().err


@pytest.mark.parametrize('search', [True, False])
def test_mcp_servers_offer_their_tools_and_each_call_asks(tmp_path, monkeypatch, capsys, search):
    server = Path(__file__).resolve().parent.parent / "examples" / "mcp_server.py"
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"example": {"command": sys.executable, "args": [str(server)]}}}))
    count = {"text": "one two three"}
    replies = iter([*([calling('find_tools', {'query': 'word count'})] if search else []),
                    calling("call_tool", {"name": "mcp__example__word_count", "arguments": count}) if search
                    else calling("mcp__example__word_count", count),
                    '{"choices":[{"message":{"role":"assistant","content":"Three."},"finish_reason":"stop"}]}'])
    offered = []
    def chat(**kwargs):
        offered.append([t['function']['name'] for t in kwargs.get('tools', [])])
        return next(replies)
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO("Count them.\ny\n/exit\n"))
    assert main(["--mcp", str(config), *([] if search else ['--no-mcp-tool-search'])]) == 0
    out = capsys.readouterr().out
    assert "MCP server example: 2 tools, 1 resource, 1 prompt; each tool call needs approval" in out
    number, called = (2, "call_tool") if search else (1, "mcp__example__word_count")
    assert f"Approve tool {number}? [y/N] " in out and f"[tool {number}] {called} -> 3" in out
    # With tool search the list stays the same in every request: the found tool is called through call_tool.
    assert all(('mcp__example__word_count' in names) is not search for names in offered)
    assert all(('mcp__example__shout' in names) is not search for names in offered)


def test_a_subagents_call_that_needs_approval_is_asked_here_while_the_agent_waits(tmp_path, monkeypatch, capsys):
    server = Path(__file__).resolve().parent.parent / "examples" / "mcp_server.py"
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"example": {"command": sys.executable, "args": [str(server)],
                                                             "trusted": True}}}))
    parent = iter([calling("spawn_agent", {"agent": "general", "task": "Shout hi."}),
                   calling("wait_agent", {"id": "agent-1", "timeout": 5}),
                   '{"choices":[{"message":{"role":"assistant","content":"Done."},"finish_reason":"stop"}]}'])
    child = iter([calling("mcp__example__shout", {"text": "hi"}),
                  '{"choices":[{"message":{"role":"assistant","content":"HI"},"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(parent)))
    monkeypatch.setattr("agent.model.client.chat", lambda **kwargs: next(child))
    monkeypatch.setattr("sys.stdin", StringIO("Delegate it.\ny\n/exit\n"))
    assert main(["--mcp", str(config), "--mcp-always", "mcp__example__shout", "--subagents"]) == 0
    out, err = capsys.readouterr()
    # shout always asks; the child's call waits until wait_agent asks it here
    assert '[agent-1] mcp__example__shout({"text": "hi"})' in out and "Approve agent-1's call? [y/N] " in out
    assert "(Subagent agent-1 asks to run mcp__example__shout;" in err
    assert '"status": "completed", "answer": "HI"' in out


@pytest.mark.parametrize('mode, says, upfront', [('auto:50', 'within 50% of the 10,000-token window: upfront', True),
                                                 ('auto:1', 'over 1% of the 10,000-token window: on demand', False)])
def test_auto_tool_search_loads_mcp_tools_upfront_while_they_fit(tmp_path, monkeypatch, capsys, mode, says, upfront):
    server = Path(__file__).resolve().parent.parent / "examples" / "mcp_server.py"
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"example": {"command": sys.executable, "args": [str(server)]}}}))
    offered = []
    def chat(**kwargs):
        offered.append({t['function']['name'] for t in kwargs.get('tools', [])})
        return '{"choices":[{"message":{"role":"assistant","content":"Hi."},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(chat))
    monkeypatch.setattr("sys.stdin", StringIO("Hello.\n/exit\n"))
    assert main(["--mcp", str(config), "--mcp-tool-search", mode, "--context-window", "10000"]) == 0
    assert says in capsys.readouterr().out  # the example server's two tools take about a hundred tokens
    assert ('mcp__example__word_count' in offered[0]) is upfront and ('find_tools' in offered[0]) is not upfront


@pytest.mark.parametrize('chosen, says', [
    (None, 'within 10% of the 10,000-token window: upfront'),  # the default model, which the list holds
    ('unlisted/model', 'the context window of unlisted/model is unknown, so auto searches')])
def test_auto_tool_search_asks_for_the_window_of_the_model_the_chat_uses(tmp_path, monkeypatch, capsys, chosen, says):
    if chosen is None:
        monkeypatch.delenv("OPENROUTER_MODEL", raising=False)
    else:
        monkeypatch.setenv("OPENROUTER_MODEL", chosen)
    monkeypatch.setattr("agent.model.client.model_limits",
                        lambda model, **_: ModelLimits(window=10_000) if model == DEFAULT_MODEL else ModelLimits())
    server = Path(__file__).resolve().parent.parent / "examples" / "mcp_server.py"
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"example": {"command": sys.executable, "args": [str(server)]}}}))
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    assert main(["--mcp", str(config), "--mcp-tool-search", "auto"]) == 0  # neither --model nor --context-window
    assert says in capsys.readouterr().out


def test_mcp_servers_choose_how_their_tools_load_and_a_lazy_one_starts_on_its_first_call(tmp_path, monkeypatch,
                                                                                       capsys):
    server = Path(__file__).resolve().parent.parent / "examples" / "mcp_server.py"
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {
        "notes": {"command": sys.executable, "args": [str(server)], "always_load": True},
        "archive": {"command": sys.executable, "args": [str(server), "--many-tools"], "lazy_start": True,
                    "trusted": True}}}))
    options = ["--mcp", str(config), "--mcp-cache", str(tmp_path / "tools.json")]
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(
        lambda **kwargs: '{"choices":[{"message":{"role":"assistant","content":"Hi."},"finish_reason":"stop"}]}'))
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    assert main(options) == 0
    out = capsys.readouterr().out
    assert "MCP tool schemas: upfront for notes; on demand for archive; 0 always loaded" in out
    assert "MCP server archive: 100 tools, 1 resource, 1 prompt" in out  # nothing cached yet: it started

    replies = iter([calling('find_tools', {'query': 'demonstration variant 7'}),
                    calling('call_tool', {'name': 'mcp__archive__shout_7', 'arguments': {'text': 'late'}}),
                    '{"choices":[{"message":{"role":"assistant","content":"LATE"},"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Shout late.\ny\n/exit\n"))
    assert main(options) == 0
    out = capsys.readouterr().out
    assert "MCP server archive: 100 tools from the cache; it starts on its first call" in out
    assert "call_tool -> LATE" in out


def test_an_unknown_tool_search_mode_is_refused(capsys):
    with pytest.raises(SystemExit):
        main(["--mcp-tool-search", "sometimes"])
    assert "use on, off, auto or auto:N" in capsys.readouterr().err


def test_a_bad_mcp_file_stops_the_cli_before_any_request(tmp_path, capsys):
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"remote": {"type": "sse", "url": "https://example.com/sse"}}}))
    assert main(["--mcp", str(config)]) == 1
    assert "type 'sse' is not supported" in capsys.readouterr().err  # rejected before connecting


def test_memory_flag_keeps_facts_between_starts(tmp_path, monkeypatch, capsys):
    memory = tmp_path / "memory.json"
    replies = iter([calling("remember", {"text": "The user's name is Ada."}),
                    '{"choices":[{"message":{"role":"assistant","content":"Noted."},"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("I am Ada.\ny\n/exit\n"))
    assert main(["--memory", str(memory)]) == 0
    out = capsys.readouterr().out
    assert (f"Memory {memory}: 0 saved; each save needs approval; "
            "a reminder to save comes at 70% of the context window") in out
    assert "Approve tool 1? [y/N] " in out
    seen = []
    def answer(messages, **kwargs):
        seen.append([message for message in messages if message["role"] != "system"][0]["content"])  # the list
        return '{"choices":[{"message":{"role":"assistant","content":"Hi Ada."},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(answer))
    monkeypatch.setattr("sys.stdin", StringIO("Who am I?\n/exit\n"))
    assert main(["--memory", str(memory)]) == 0
    assert ": 1 saved" in capsys.readouterr().out and seen[0].endswith("[1] The user's name is Ada.")


def test_prompt_lists_the_mcp_prompts_and_sends_one_filled_in(tmp_path, monkeypatch, capsys):
    fake = Path(__file__).with_name("mcp_fake_server.py")
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"fake": {"command": sys.executable, "args": [str(fake)]}}}))
    sent = []
    def answer(messages, **kwargs):
        sent.append(messages[-1]["content"])
        return '{"choices":[{"message":{"role":"assistant","content":"Looks fine."},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(answer))
    monkeypatch.setattr("sys.stdin", StringIO("/prompt\n/prompt fake:review path=a.py\n/prompt fake:review\n/exit\n"))
    assert main(["--mcp", str(config)]) == 0
    out, err = capsys.readouterr()
    assert "MCP server fake: 9 tools, 2 resources, 1 prompt" in out
    assert "  fake:review(path)  Review a file" in out
    assert sent == ["Review a.py.\n\n(assistant) Which parts?"] and "Agent> Looks fine." in out
    assert "Error: MCP server fake: review needs a path" in err


def test_prompt_without_mcp_servers_says_how_to_get_them(monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", StringIO("/prompt\n/exit\n"))
    assert main([]) == 0
    assert "No MCP servers: start with --mcp FILE" in capsys.readouterr().err


def test_ctrl_c_at_a_subagents_prompt_while_the_chat_waits_rejects_it_and_the_chat_goes_on(monkeypatch, capsys):
    asked = []
    def interrupted(self):
        asked.append(True)
        if len(asked) == 1:
            raise KeyboardInterrupt  # as at "Approve agent-1's call?"
        return 0
    monkeypatch.setattr("agent.ext.agents.subagents.Subagents.ask_pending", interrupted)
    monkeypatch.setattr("sys.stdin", StringIO("/exit\n"))
    assert main(["--subagents"]) == 0
    assert "Rejected." in capsys.readouterr().err and len(asked) == 2


def test_a_form_an_mcp_server_asks_for_is_filled_in_here(tmp_path, monkeypatch, capsys):
    fake = Path(__file__).with_name("mcp_fake_server.py")
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"fake": {"command": sys.executable, "args": [str(fake)],
                                                          "env": {"FAKE_MODERN": "1"}}}}))
    replies = iter([calling("mcp__fake__needs_input", {}),
                    '{"choices":[{"message":{"role":"assistant","content":"Done."},"finish_reason":"stop"}]}'])
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(replies)))
    monkeypatch.setattr("sys.stdin", StringIO("Go.\ny\ny\nAda\n/exit\n"))
    assert main(["--mcp", str(config), "--mcp-always", "mcp__fake__needs_input"]) == 0
    out = capsys.readouterr().out
    assert "[fake] Who are you?" in out and "Answer it? [y/N] " in out and "  name (string): " in out
    assert "mcp__fake__needs_input -> hello Ada, state s1" in out


@pytest.mark.parametrize("finish, stop", [("stop", "endTurn"), ("length", "maxTokens")])
def test_an_mcp_server_hears_whether_the_answer_it_asked_for_was_cut(finish, stop, monkeypatch, capsys):
    from agent.cli import _sampler
    monkeypatch.setattr("agent.model.client.chat", lambda **kwargs: json.dumps({"model": "m", "choices": [
        {"message": {"role": "assistant", "content": "The first half of"}, "finish_reason": finish}]}))
    monkeypatch.setattr("sys.stdin", StringIO("y\n"))
    answer = _sampler("m")("notes", {"maxTokens": 4, "messages": [
        {"role": "user", "content": {"type": "text", "text": "Tell a story."}}]})
    assert answer == {"role": "assistant", "content": {"type": "text", "text": "The first half of"}, "model": "m",
                      "stopReason": stop}


def test_an_mcp_server_uses_the_model_only_after_the_person_agrees(tmp_path, monkeypatch, capsys):
    fake = Path(__file__).with_name("mcp_fake_server.py")
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"fake": {"command": sys.executable, "args": [str(fake)],
                                                          "env": {"FAKE_MODERN": "1"}, "trusted": True}}}))
    replies = iter([calling("mcp__fake__needs_sample", {}),
                    '{"choices":[{"message":{"role":"assistant","content":"Done."},"finish_reason":"stop"}]}'])
    sampled = []
    def sample_chat(messages, **kwargs):
        sampled.append(messages)
        return '{"model":"m","choices":[{"message":{"role":"assistant","content":"teal"},"finish_reason":"stop"}]}'
    monkeypatch.setattr("agent.model.client.chat_stream", streamed(lambda **kwargs: next(replies)))
    monkeypatch.setattr("agent.model.client.chat", sample_chat)
    monkeypatch.setattr("sys.stdin", StringIO("Go.\ny\ny\n/exit\n"))
    assert main(["--mcp", str(config), "--mcp-always", "mcp__fake__needs_sample"]) == 0
    out = capsys.readouterr().out
    assert "[fake] asks to use the model:" in out and "  user: Name a color." in out and "Let it? [y/N] " in out
    assert "mcp__fake__needs_sample -> the model said teal" in out
    assert sampled == [[{"role": "system", "content": "Answer in one word."},
                        {"role": "user", "content": "Name a color."}]]
