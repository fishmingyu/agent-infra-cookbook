"""examples/one_file_agent.py, an agent that imports nothing of the package's, and the page that writes it."""

import ast
import importlib.util
import json
import re
import sys
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from agent import DEFAULT_MODEL

ROOT = Path(__file__).resolve().parents[1]
FILE, PAGE = ROOT / "examples" / "one_file_agent.py", ROOT / "docs" / "one-file-agent.md"


@contextmanager
def model_server(*replies):
    """A server that answers each request with the next of `replies`, and yields its URL and the requests it got."""
    left, got = list(replies), []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            got.append({"key": self.headers["Authorization"], **body})
            data = json.dumps({"choices": [{"message": {"role": "assistant", **left.pop(0)}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *arguments):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/", got
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


@pytest.fixture
def agent(monkeypatch):
    """The file as a module of its own, so that nothing a test puts in it is left for another."""
    monkeypatch.setenv("OPENROUTER_API_KEY", "a key")
    monkeypatch.delenv("OPENROUTER_MODEL", raising=False)
    spec = importlib.util.spec_from_file_location("one_file_agent_here", FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def call(arguments, name="run_command", number=1):
    return {"id": f"call-{number}", "type": "function", "function": {"name": name, "arguments": arguments}}


def test_it_runs_the_calls_it_is_allowed_and_sends_their_results_until_the_model_answers(agent, monkeypatch):
    asked = []
    monkeypatch.setattr(agent, "input", lambda question: asked.append(question) or ("y" if "echo" in question else ""),
                        raising=False)
    calls = [call('{"command": "echo 310; exit 3"}'), call('{"command": "rm receipts.csv"}', number=2)]
    messages = [{"role": "system", "content": agent.SYSTEM}, {"role": "user", "content": "Which is the largest?"}]
    with model_server({"content": None, "tool_calls": calls}, {"content": "The hotel, 310."}) as (url, got):
        monkeypatch.setattr(agent, "URL", url)
        assert agent.run(messages) == "The hotel, 310."
    assert asked == ["  run 'echo 310; exit 3'? [y/N] ", "  run 'rm receipts.csv'? [y/N] "]
    first, second = got
    assert (first["key"], first["model"], first["tools"]) == ("Bearer a key", DEFAULT_MODEL, agent.TOOLS)
    assert [message["role"] for message in second["messages"]] == ["system", "user", "assistant", "tool", "tool"]
    assert second["messages"][:2] == first["messages"] and second["messages"][2]["tool_calls"] == calls
    assert second["messages"][3:] == [
        {"role": "tool", "tool_call_id": "call-1", "content": "exit code 3\n310\n"},
        {"role": "tool", "tool_call_id": "call-2", "content": "The user said no."}]
    assert messages[:-1] == second["messages"] and messages[-1]["content"] == "The hotel, 310."


@pytest.mark.parametrize("name, arguments, error", [
    ("delete_everything", "{}", "KeyError: 'delete_everything'"),
    ("run_command", "{not json", "JSONDecodeError: "),
    ("run_command", '{"cmd": "ls"}', "TypeError: "),
])
def test_a_call_it_cannot_run_comes_back_as_a_result(agent, name, arguments, error):
    assert agent.call_tool(call(arguments, name)).startswith(error)


def test_it_gives_up_when_the_model_never_answers(agent, monkeypatch):
    monkeypatch.setattr(agent, "ask", lambda messages: {"role": "assistant", "tool_calls": [call("{}", "none")]})
    messages = []
    with pytest.raises(RuntimeError, match="no answer after 3 requests"):
        agent.run(messages, max_turns=3)
    assert len(messages) == 6  # three replies, each with its result


def test_it_needs_nothing_but_the_standard_library():
    imported = [alias.name if isinstance(node, ast.Import) else node.module
                for node in ast.walk(ast.parse(FILE.read_text(encoding="utf-8")))
                if isinstance(node, (ast.Import, ast.ImportFrom)) for alias in node.names]
    assert imported and {name.split(".")[0] for name in imported} <= sys.stdlib_module_names


def blocks(kind):
    return re.findall(rf"```{kind}\n(.*?)```", PAGE.read_text(encoding="utf-8"), re.S)


def test_the_page_writes_the_file_and_each_step_runs(agent, monkeypatch, capsys):
    call_it, remember, offer, loop, start = blocks("python")
    source = FILE.read_text(encoding="utf-8")
    for part in (offer + "\n\n" + loop + "\n\n" + start).split("\n\n\n"):
        assert part.strip("\n") in source, part
    assert f"{round(len(source.splitlines()), -1)} lines" in PAGE.read_text(encoding="utf-8")

    def play(program, *replies, typed=()):
        """Run what a reader's file holds after a step, against a server that gives `replies`; the requests it sent."""
        lines = iter([*typed, ""])
        with model_server(*replies) as (url, got):
            shown = {"__name__": "__main__", "input": lambda question: next(lines)}
            exec(program.replace("https://openrouter.ai/api/v1/chat/completions", url), shown)
        return got

    # Step 1, as it stands: each request carries one message.
    hi, name = play(call_it, {"content": "Hi, Ada!"}, {"content": "You have not told me your name."})
    assert [len(request["messages"]) for request in (hi, name)] == [1, 1] and "Ada" not in str(name["messages"])
    # Step 2 replaces its two print lines, and the second request carries the first.
    asking = call_it[:call_it.index("print(")]
    _, name = play(asking + remember, {"content": "Hi, Ada!"}, {"content": "Ada."}, typed=["I'm Ada.", "My name?"])
    assert [message["content"] for message in name["messages"]] == ["I'm Ada.", "Hi, Ada!", "My name?"]
    # Step 3 adds the import and the field that it names.
    for named in ("`import subprocess`", '`"tools": TOOLS`'):
        assert named in PAGE.read_text(encoding="utf-8").replace("\n", " ")
    offering = "import subprocess\n" + asking.replace('"messages": messages}', '"messages": messages, "tools": TOOLS}')
    [asked] = play(offering + offer + remember, {"content": None, "tool_calls": [call("{}")]}, typed=["The largest?"])
    assert asked["tools"] == agent.TOOLS and capsys.readouterr().out.endswith("agent: None\n")
    # Step 4, whole: the command runs, and its output goes back.
    _, answered = play(offering + offer + loop + start, {"content": None, "tool_calls": [
        call('{"command": "echo hotel,310"}')]}, {"content": "The hotel, 310."}, typed=["The largest?", "y"])
    assert answered["messages"][-1]["content"] == "exit code 0\nhotel,310\n"
    assert capsys.readouterr().out.endswith("agent: The hotel, 310.\n")


def test_the_example_plays_the_four_steps_as_the_page_prints_them(monkeypatch, capsys):
    monkeypatch.setenv("OPENROUTER_API_KEY", "a key")  # which the example sets when there is none
    monkeypatch.delitem(sys.modules, "examples.one_file_agent", raising=False)
    from importlib import import_module
    import_module("examples.88_one_file_agent")
    monkeypatch.delitem(sys.modules, "examples.one_file_agent")  # the example put a scripted model in it
    monkeypatch.delitem(sys.modules, "examples.88_one_file_agent")
    assert capsys.readouterr().out == blocks("text")[0]
