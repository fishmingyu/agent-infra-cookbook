"""A worker's question to the orchestrator: the file of asks, and the command as a program and as an MCP tool."""

import json
from pathlib import Path
import subprocess
import sys
import threading
import time

import pytest

from agent.ext.orchestration import ask as command
from agent.ext.orchestration.ask import Ask, Asks
from agent.mcp import McpToolError, StdioServer

PROGRAM = str(Path(command.__file__).resolve())


def program(tmp_path, *arguments, env=None, cwd=None, given=None):
    """Run ask.py as a harness's shell would, from another directory, and return the process."""
    return subprocess.run([sys.executable, PROGRAM, *arguments], capture_output=True, text=True, timeout=30,
                          cwd=cwd or tmp_path, env=env, input=given)


def test_an_ask_is_open_until_answered_and_waited_for_until_delivered(tmp_path):
    asks = Asks(tmp_path / "state" / "asks.jsonl")  # its directory is made with the first ask
    assert asks.all() == [] and asks.of("travel") == []
    first = asks.ask("travel", " kim ", "Which currency does the total use?\n")
    assert first == Ask("travel-1", "travel", "kim", "Which currency does the total use?")
    assert asks.ask("meals", "kim", "Is a tip a meal?").id == "meals-1"
    assert asks.ask("travel", "meals", "What do you call the column?").id == "travel-2"
    assert [ask.id for ask in asks.of("travel")] == ["travel-1", "travel-2"]
    answered = asks.answer("travel-1", "US dollars.")
    assert answered.answer == "US dollars." and not answered.delivered
    assert answered.prompt() == ("The answer to your question travel-1 (Which currency does the total use?), "
                                 "from kim: US dollars.")
    assert asks.of("travel")[0] == answered  # answered, and still to be sent to its worker
    asks.deliver("travel-1")
    assert [ask.id for ask in asks.of("travel")] == ["travel-2"]
    assert [(ask.id, ask.answer, ask.delivered) for ask in Asks(asks.file).all()] == [
        ("travel-1", "US dollars.", True), ("meals-1", None, False), ("travel-2", None, False)]


def test_an_answer_needs_an_ask_that_is_still_open(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    asks.ask("travel", "kim", "Which currency?")
    with pytest.raises(KeyError):
        asks.answer("travel-2", "US dollars.")
    with pytest.raises(ValueError, match="an answer must be text"):  # its line would be skipped when read
        asks.answer("travel-1", 5)
    with pytest.raises(ValueError, match="the answer holds half of a character"):  # no prompt could carry it
        asks.answer("travel-1", "In \ud83d.")
    asks.answer("travel-1", "US dollars.")
    with pytest.raises(ValueError, match="travel-1 is answered already"):
        asks.answer("travel-1", "Euros.")
    assert asks.all()[0].answer == "US dollars."


@pytest.mark.parametrize("to, question", [("", "Which currency?"), ("kim", "  "), (None, "Which currency?"),
                                          ("kim", 7), ("kim", "x" * (command.MAX_QUESTION + 1))])
def test_an_ask_without_a_reader_or_a_question_or_with_too_long_a_one_is_refused(tmp_path, to, question):
    asks = Asks(tmp_path / "asks.jsonl")
    with pytest.raises(ValueError, match="must be text, not empty"):
        asks.ask("travel", to, question)
    assert asks.all() == []


def test_lines_that_are_not_records_of_the_file_are_skipped(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    asks.file.write_text("\n".join([
        '{"ask": "travel-1", "answer": "too early"}',  # an answer before its ask
        '{"ask": "travel-1", "worker": "travel", "to": "kim", "question": "Which currency?"}',
        '{"ask": "travel-1", "delivered": true}',  # a delivery before its answer
        '{"ask": "travel-1", "worker": "meals", "to": "kim", "question": "The same id again"}',
        '{"ask": ["travel-1"], "answer": "a list for an id"}', '[1]', '{"ask": "meals-1", "worker": "meals"}',
        '{"ask": "travel-1", "answer": 5}', '{"ask": "travel-1", "answer": "US dollars."}',
        '{"ask": "travel-1", "answer": "Euros."}', '{"ask": "travel-1", "deli']), encoding="utf-8")
    assert asks.all() == [Ask("travel-1", "travel", "kim", "Which currency?", "US dollars.")]


def test_the_program_records_an_ask_from_the_variables_the_orchestrator_set(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    elsewhere = tmp_path / "worktree"
    elsewhere.mkdir()
    done = program(tmp_path, "--to", "kim", "Which currency does the total use?", env=asks.env("travel"),
                   cwd=elsewhere)
    assert (done.returncode, done.stderr) == (0, "")
    assert done.stdout == ("Your question is recorded as travel-1. End your turn now: the answer will be your "
                           "next prompt.\n")
    assert asks.all() == [Ask("travel-1", "travel", "kim", "Which currency does the total use?")]
    assert asks.program() == [sys.executable, PROGRAM]


def test_the_program_with_a_worker_carries_its_options_for_a_shell_that_keeps_the_variables_out(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    line = asks.program("travel")
    assert line == [sys.executable, PROGRAM, "--asks", str(asks.file.resolve()), "--worker", "travel"]
    done = subprocess.run([*line, "--to", "kim", "Which currency?"], capture_output=True, text=True, env={},
                          timeout=30)
    assert done.returncode == 0 and asks.all() == [Ask("travel-1", "travel", "kim", "Which currency?")]
    assert asks.mcp("travel") == {"command": sys.executable, "args": [PROGRAM, "serve", *line[2:]]}


def test_the_program_takes_the_file_and_the_worker_as_options_too(tmp_path):
    done = program(tmp_path, "--asks", str(tmp_path / "asks.jsonl"), "--worker", "meals", "--to", "travel",
                   "What do you call the column?", env={})
    assert done.returncode == 0
    assert Asks(tmp_path / "asks.jsonl").all() == [Ask("meals-1", "meals", "travel", "What do you call the column?")]


@pytest.mark.parametrize("arguments, said", [
    (["--to", "kim", "Which currency?"], "no orchestrator to ask"),
    (["--asks", "asks.jsonl", "--worker", "travel", "Which currency?"], "usage: ask.py --to NAME"),
    (["--asks", "asks.jsonl", "--worker", "travel", "--to", "kim", " "], "must be text, not empty"),
    (["--asks", "asks.jsonl", "--worker", "travel", "--urgent", "--to", "kim", "Which currency?"],
     "unrecognized arguments: --urgent"),
    (["--as", "asks.jsonl", "--worker", "travel", "--to", "kim", "Which currency?"], "unrecognized arguments: --as"),
    (["--asks", "asks.jsonl", "--worker", "travel", "Which currency?", "--to", "kim"], "usage: ask.py --to NAME"),
    (["--asks", "asks.jsonl", "--worker", "travel", "-h"], "unrecognized arguments: -h"),
])
def test_the_program_exits_2_and_records_nothing_when_it_cannot_ask(tmp_path, arguments, said):
    done = program(tmp_path, *arguments, env={})
    assert done.returncode == 2 and said in done.stderr and done.stdout == ""
    assert not (tmp_path / "asks.jsonl").exists()


@pytest.mark.parametrize("arguments, question", [
    (["--to", "kim", "Which", "currency", "does", "the", "total", "use?"], "Which currency does the total use?"),
    (["--to", "kim", "Is", "-h", "or", "--worker", "meals", "--to", "lee", "the", "flag?"],
     "Is -h or --worker meals --to lee the flag?"),
    (["--to", "kim", "--", "--urgent is no flag, is it?"], "--urgent is no flag, is it?"),
])
def test_the_question_is_everything_after_the_options_quoted_or_not(tmp_path, arguments, question):
    done = program(tmp_path, "--asks", "asks.jsonl", "--worker", "travel", *arguments, env={})
    assert done.returncode == 0
    assert Asks(tmp_path / "asks.jsonl").all() == [Ask("travel-1", "travel", "kim", question)]


def test_a_number_is_the_first_that_no_ask_in_the_file_has_whichever_worker_its_line_names(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    asks.file.write_text('{"ask": "travel-1", "worker": "meals", "to": "kim", "question": "Is a tip a meal?"}\n')
    assert asks.ask("travel", "kim", "Which currency?").id == "travel-2"
    assert [(ask.id, ask.worker) for ask in asks.all()] == [("travel-1", "meals"), ("travel-2", "travel")]


@pytest.mark.skipif(command.fcntl is None, reason="no file lock on this system")
def test_a_question_and_an_answer_wait_for_the_file_and_of_two_answers_the_second_is_refused(tmp_path):
    asks, ended = Asks(tmp_path / "asks.jsonl"), []
    asks.ask("travel", "kim", "Which currency?")

    def record(call, *arguments):
        try:
            ended.append(call(*arguments).id)
        except ValueError as error:
            ended.append(str(error))

    calls = [(asks.ask, "travel", "kim", "How many decimals?"), (asks.ask, "travel", "kim", "Rounded how?"),
             (asks.answer, "travel-1", "US dollars."), (asks.answer, "travel-1", "Euros.")]
    threads = [threading.Thread(target=record, args=call) for call in calls]
    with open(asks.file, "a") as held:
        command.fcntl.flock(held, command.fcntl.LOCK_EX)  # as another command holds it from its read to its write
        for thread in threads:
            thread.start()
        time.sleep(0.3)
        assert ended == [] and [ask.answer for ask in asks.all()] == [None]
    for thread in threads:
        thread.join(30)
    assert sorted(ended) == ["travel-1", "travel-1 is answered already", "travel-2", "travel-3"]  # a number each
    assert len(asks.file.read_text().splitlines()) == 4  # the answer that came second wrote no line


def test_commands_that_ask_at_once_for_one_worker_get_a_number_each(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    started = [subprocess.Popen([*asks.program("travel"), "--to", "kim", f"Question {number}?"],
                                stdout=subprocess.PIPE, text=True) for number in range(8)]
    said = [process.communicate(timeout=60)[0] for process in started]
    held = asks.all()
    assert sorted(ask.question for ask in held) == [f"Question {number}?" for number in range(8)]
    assert sorted(ask.id for ask in held) == [f"travel-{number}" for number in range(1, 9)]
    assert sorted(said) == sorted(command.ASKED.format(id=ask.id) + "\n" for ask in held)  # each told its own


def test_a_question_that_holds_half_of_a_character_is_refused_since_no_prompt_could_carry_it(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    with pytest.raises(ValueError, match="`question` holds half of a character"):
        asks.ask("travel", "kim", "Is the icon \ud83d fine?")
    call = ('{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "ask", "arguments": '
            '{"to": "kim", "question": "Is the icon \\ud83d fine?"}}}')  # as a model leaves a cut escape
    done = program(tmp_path, "serve", *asks.program("travel")[2:], env={}, given=call + "\n")
    result = json.loads(done.stdout)["result"]
    assert result["isError"] and "half of a character" in result["content"][0]["text"]
    assert asks.all() == []


def test_a_line_that_is_no_text_or_is_nested_too_deep_is_skipped_and_the_next_ask_starts_a_line(tmp_path):
    asks = Asks(tmp_path / "asks.jsonl")
    asks.ask("travel", "kim", "Which currency?")
    with open(asks.file, "ab") as file:  # a worker's process can write the file, so anything may be in it
        file.write(b"\xff\xfe no text\n" + b"[" * 100_000 + b"\n" + b'{"ask": "travel-1", "ans')
    assert [ask.id for ask in asks.all()] == ["travel-1"]
    assert asks.ask("travel", "kim", "How many decimals?").id == "travel-2"  # not onto the line that was cut
    assert [ask.id for ask in asks.all()] == ["travel-1", "travel-2"]


def test_a_file_that_cannot_be_written_is_an_error_the_model_reads_from_the_program_and_from_the_tool(tmp_path):
    (tmp_path / "asks.jsonl").mkdir()  # as in a sandbox that lets the harness's shell write nothing there
    asks = Asks(tmp_path / "asks.jsonl")
    done = program(tmp_path, *asks.program("travel")[2:], "--to", "kim", "Which currency?", env={})
    assert done.returncode == 2 and done.stderr.startswith("ask: your question is not recorded: ")
    assert "Traceback" not in done.stderr
    call = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "ask", "arguments": {"to": "kim", "question": "Which currency?"}}}
    done = program(tmp_path, "serve", *asks.program("travel")[2:], env={}, given=json.dumps(call) + "\n")
    result = json.loads(done.stdout)["result"]
    assert result["isError"] and result["content"][0]["text"].startswith("Your question is not recorded: ")


def test_the_mcp_server_goes_on_after_a_line_nested_too_deep_and_one_that_is_no_utf_8(tmp_path):
    ping = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}).encode()
    # An id some versions of Python read and none can write back: its request gets no reply, and the next one does.
    deep = b'{"jsonrpc": "2.0", "method": "ping", "id": ' + b"[" * 120_000 + b"]" * 120_000 + b"}"
    done = subprocess.run([sys.executable, PROGRAM, "serve", "--asks", str(tmp_path / "asks.jsonl"), "--worker",
                           "travel"], input=b"[" * 100_000 + b"\n\xff\xfe\n" + deep + b"\n" + ping + b"\n",
                          capture_output=True, timeout=30, cwd=tmp_path,
                          env={"PYTHONIOENCODING": "utf-8:strict"})  # as in a UTF-8 locale
    assert done.returncode == 0 and json.loads(done.stdout) == {"jsonrpc": "2.0", "id": 1, "result": {}}


@pytest.fixture
def server(tmp_path):
    """The MCP server of the worker `travel`, started from the entry `Asks.mcp()` gives, and its file of asks."""
    asks = Asks(tmp_path / "asks.jsonl")
    entry = asks.mcp("travel")
    server = StdioServer("orchestrator", entry["command"], entry["args"], cwd=str(tmp_path))
    server.start()
    yield server, asks
    server.close()


def test_the_mcp_server_offers_one_tool_and_a_call_writes_the_same_record_as_the_program(server):
    client, asks = server
    [tool] = client.tools()
    assert tool.name == "mcp__orchestrator__ask" and "end your turn" in tool.description
    assert len(json.dumps(command.TOOL)) < 500  # what a request's tool list holds for it, as the chapter says
    assert client.protocol_version in command.VERSIONS
    said = client.call("ask", {"to": "kim", "question": "Which currency does the total use?"})
    assert said == "Your question is recorded as travel-1. End your turn now: the answer will be your next prompt."
    assert asks.all() == [Ask("travel-1", "travel", "kim", "Which currency does the total use?")]


def test_a_call_with_arguments_that_are_no_question_is_a_tool_error_the_model_reads(server):
    client, asks = server
    with pytest.raises(McpToolError, match="not recorded: `question` must be text, not empty"):
        client.call("ask", {"to": "kim"})
    assert asks.all() == []


def test_the_mcp_server_answers_what_it_does_not_serve_with_an_error_and_skips_what_is_no_request(tmp_path):
    lines = ['not json', '[1]', json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
             json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "1999"}}),
             json.dumps({"jsonrpc": "2.0", "id": 2, "method": "ping"}),
             json.dumps({"jsonrpc": "2.0", "id": 3, "method": "resources/list"}),
             json.dumps({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "other"}}),
             json.dumps({"jsonrpc": "2.0", "id": 5, "method": "initialize", "params": [1]}),  # params, no object
             json.dumps({"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": "ask"})]
    done = program(tmp_path, "serve", "--asks", str(tmp_path / "asks.jsonl"), "--worker", "travel", env={},
                   given="\n".join(lines) + "\n")
    replies = [json.loads(line) for line in done.stdout.splitlines()]
    assert [reply["id"] for reply in replies] == [1, 2, 3, 4, 5, 6]
    assert replies[0]["result"]["protocolVersion"] == command.VERSIONS[0]
    assert replies[1]["result"] == {}
    assert [reply["error"]["code"] for reply in (replies[2], replies[3], replies[5])] == [-32601, -32602, -32602]
    assert replies[4]["result"]["protocolVersion"] == command.VERSIONS[0]
