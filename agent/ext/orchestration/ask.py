"""A worker's question to the orchestrator: the file that keeps the asks, and the command a harness asks with.

    python ask.py --to kim "Which currency does the total use?"      a program, for a harness with a shell
    python ask.py serve                                              the same, as the MCP tool `ask` over stdio

Both write one line to the same file: who asked, whom, and the question. Which file, and which worker asks, come
from `--asks FILE --worker NAME` or from the variables ORCHESTRATOR_ASKS and ORCHESTRATOR_WORKER, which the
orchestrator sets for the harness it starts. A harness may keep its own variables from the commands its model
runs, so the program is best given with its options. Everything after the options is the question, quoted or
not, also a word that begins with a dash; before the question, an option the program does not know is refused.
Either form tells the model to end its turn: a harness takes nothing in while a turn runs, so the answer arrives
as the prompt of the worker's next turn.

`Asks(file)` is the orchestrator's side of that file: `of(worker)` lists what a worker still waits for,
`answer(id, text)` records an answer, and `deliver(id)` marks one the worker has been sent. `run_tasks(asks=...)`
uses it to park a task whose worker asked and to wake it with the answer. The file holds questions and answers as
text. This file imports nothing from the package, so a harness can run it from any directory.
"""

import argparse
import contextlib
from dataclasses import dataclass, replace
import itertools
import json
import os
from pathlib import Path
import sys

try:
    import fcntl
except ImportError:  # Windows, where no harness is driven either: the file is read and written with no lock
    fcntl = None

MAX_QUESTION = 4000  # characters of one question; a longer one is refused, for the model to shorten
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")  # the MCP versions served, newest first
ASKED = "Your question is recorded as {id}. End your turn now: the answer will be your next prompt."
ANSWER = "The answer to your question {id} ({question}), from {to}: {answer}"
TOOL = {
    "name": "ask",
    "description": "Ask a person or another worker a question you cannot settle yourself. Then end your turn: "
                   "the answer arrives as your next prompt.",
    "inputSchema": {"type": "object", "required": ["to", "question"], "properties": {
        "to": {"type": "string", "description": "Who should answer: a person's or a worker's name."},
        "question": {"type": "string", "description": "The question, with what the reader needs to answer it."}}},
}


@dataclass(frozen=True)
class Ask:
    """One question. `answer` is None until someone answered; `delivered` once the worker was sent the answer."""

    id: str
    worker: str
    to: str
    question: str
    answer: str | None = None
    delivered: bool = False

    def prompt(self) -> str:
        """The answer, as the prompt of the worker's next turn."""
        return ANSWER.format(id=self.id, question=self.question, to=self.to, answer=self.answer)


class Asks:
    """The asks a file holds: one JSON line for each question, each answer and each answer delivered.

    Workers append to it from their own processes. Each line is written while the file is locked, after a read
    under the same lock, so of two questions or two answers at one moment the second sees the first. A line that
    is not a record of these three kinds is skipped, and so are an answer or a delivery for an id the file does not
    hold, a second answer to one question and a second question under one id.
    """

    def __init__(self, file):
        self.file = Path(file)

    def all(self) -> list[Ask]:
        """Every ask the file holds, in the order asked."""
        asks: dict[str, Ask] = {}
        try:
            lines = self.file.read_text(encoding="utf-8", errors="replace").splitlines()
        except FileNotFoundError:
            return []
        for line in lines:
            try:
                entry = json.loads(line)
                known = asks.get(entry["ask"])
            except (ValueError, KeyError, TypeError, RecursionError):  # the last for a line nested too deep
                continue
            texts = [entry.get(name) for name in ("worker", "to", "question")]
            if known is None and isinstance(entry["ask"], str) and all(isinstance(text, str) for text in texts):
                asks[entry["ask"]] = Ask(entry["ask"], *texts)
            elif known and known.answer is None and isinstance(entry.get("answer"), str):
                asks[known.id] = replace(known, answer=entry["answer"])
            elif known and known.answer is not None and entry.get("delivered") is True:
                asks[known.id] = replace(known, delivered=True)
        return list(asks.values())

    def of(self, worker: str) -> list[Ask]:
        """The asks of `worker` that it has no answer to yet: open, or answered and not delivered."""
        return [ask for ask in self.all() if ask.worker == worker and not ask.delivered]

    def ask(self, worker: str, to: str, question: str) -> Ask:
        """Record a question of `worker` and return it. Its id is the worker's name and a number: the first, from
        1, that no ask in the file has.

        Raises ValueError for a `to` or a question that is not text, is empty, is longer than MAX_QUESTION, or
        holds a character UTF-8 cannot write, which a later prompt could not carry.
        """
        for name, text in (("to", to), ("question", question)):
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_QUESTION:
                raise ValueError(f"`{name}` must be text, not empty, {MAX_QUESTION} characters at most")
            _whole(f"`{name}`", text)
        with self._held() as file:  # two commands of one turn take turns here, and so two numbers
            taken = {ask.id for ask in self.all()}
            number = next(number for number in itertools.count(1) if f"{worker}-{number}" not in taken)
            ask = Ask(f"{worker}-{number}", worker, to.strip(), question.strip())
            self._write(file, {"ask": ask.id, "worker": worker, "to": ask.to, "question": ask.question})
        return ask

    def answer(self, id: str, text: str) -> Ask:
        """Record the answer to the ask `id` and return the ask. Raises KeyError for an id the file does not hold
        and ValueError for an ask that already has an answer, also one given at the same moment, or for an answer
        that is not text or that UTF-8 cannot write: the worker could not be sent it, and would wait for good."""
        if not isinstance(text, str):
            raise ValueError("an answer must be text")
        _whole("the answer", text)
        with self._held() as file:
            ask = next((ask for ask in self.all() if ask.id == id), None)
            if ask is None:
                raise KeyError(id)
            if ask.answer is not None:
                raise ValueError(f"{id} is answered already")
            self._write(file, {"ask": id, "answer": text})
        return replace(ask, answer=text)

    def deliver(self, id: str) -> None:
        """Mark the answer to `id` as sent to its worker, so that no later turn sends it again."""
        with self._held() as file:
            self._write(file, {"ask": id, "delivered": True})

    def env(self, worker: str) -> dict[str, str]:
        """This process's environment with the two variables that tell `worker`'s harness where to ask."""
        return {**os.environ, "ORCHESTRATOR_ASKS": str(self.file.resolve()), "ORCHESTRATOR_WORKER": worker}

    def program(self, worker: str | None = None) -> list[str]:
        """The command line of the program, to which `--to NAME QUESTION` is added. With `worker` it carries the
        file and the worker's name as options; without, the program reads the two variables of `env()`."""
        options = ["--asks", str(self.file.resolve()), "--worker", worker] if worker else []
        return [sys.executable, str(Path(__file__).resolve()), *options]

    def mcp(self, worker: str) -> dict:
        """The MCP server of `worker`, as the entry of an MCP configuration: a command and its arguments."""
        program = str(Path(__file__).resolve())
        return {"command": sys.executable,
                "args": [program, "serve", "--asks", str(self.file.resolve()), "--worker", worker]}

    @contextlib.contextmanager
    def _held(self):
        """The file, open to append and locked until the block ends: what the block reads is so when it writes."""
        self.file.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(self.file, os.O_RDWR | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            if fcntl is not None:
                fcntl.flock(descriptor, fcntl.LOCK_EX)  # waits while another process or thread holds it
            yield descriptor
        finally:
            os.close(descriptor)  # which lets the lock go

    @staticmethod
    def _write(descriptor: int, entry: dict) -> None:
        start = ""
        if os.fstat(descriptor).st_size:
            os.lseek(descriptor, -1, os.SEEK_END)
            start = "" if os.read(descriptor, 1) == b"\n" else "\n"  # never onto a line a crash cut
        os.write(descriptor, (start + json.dumps(entry) + "\n").encode("utf-8"))
        os.fsync(descriptor)


def _whole(name: str, text: str) -> None:
    """Raise ValueError for text UTF-8 cannot write: neither the file nor a later prompt could carry it."""
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError(f"{name} holds half of a character; write the character itself") from None


def serve(asks: Asks, worker: str, requests, replies) -> None:
    """Answer MCP requests, one JSON-RPC message on each line of `requests`, until it ends.

    The server offers one tool, `ask`. A call with arguments that are not a `to` and a `question`, or one whose
    question cannot be written to the file, is answered as a tool error, for the model to read. A call of another
    tool gets the error -32602 and an unknown method -32601; `params` that are no object count as none, and a line
    that is not a request is skipped, also one nested too deep to read or to answer.
    """
    def reply(id, **body) -> None:
        replies.write(json.dumps({"jsonrpc": "2.0", "id": id, **body}) + "\n")
        replies.flush()

    def answer(line: str) -> None:
        try:
            message = json.loads(line)
            method, id, params = message.get("method"), message.get("id"), message.get("params")
        except (ValueError, AttributeError):
            return
        if not isinstance(params, dict):
            params = {}
        if id is None:  # a notification, such as notifications/initialized
            return
        if method == "initialize":
            wanted = params.get("protocolVersion")
            reply(id, result={"protocolVersion": wanted if wanted in VERSIONS else VERSIONS[0],
                              "capabilities": {"tools": {}}, "serverInfo": {"name": "orchestrator", "version": "1"}})
        elif method == "ping":
            reply(id, result={})
        elif method == "tools/list":
            reply(id, result={"tools": [TOOL]})
        elif method == "tools/call" and params.get("name") == "ask":
            given = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
            try:
                text, failed = ASKED.format(id=asks.ask(worker, given.get("to"), given.get("question")).id), False
            except (ValueError, OSError) as error:
                text, failed = f"Your question is not recorded: {error}", True
            reply(id, result={"content": [{"type": "text", "text": text}], "isError": failed})
        elif method == "tools/call":
            reply(id, error={"code": -32602, "message": f"no tool {params.get('name')}"})
        else:
            reply(id, error={"code": -32601, "message": f"no method {method}"})

    for line in requests:
        try:
            answer(line)
        except RecursionError:  # nested deeper than Python reads, or than a reply can write back
            continue


def main(argv: list[str]) -> int:
    serving = argv[:1] == ["serve"]
    parser = argparse.ArgumentParser(prog="ask.py", usage='ask.py --to NAME "QUESTION"', allow_abbrev=False,
                                     add_help=False)  # a question may hold -h
    parser.add_argument("--asks", default=os.environ.get("ORCHESTRATOR_ASKS"))
    parser.add_argument("--worker", default=os.environ.get("ORCHESTRATOR_WORKER"))
    parser.add_argument("--to")
    # Every word from the first that is no option on, for a model that left the quotes out.
    parser.add_argument("question", nargs=argparse.REMAINDER)
    given = parser.parse_args(argv[1:] if serving else argv)  # exits 2 on an option it does not know
    question = " ".join(given.question[1:] if given.question[:1] == ["--"] else given.question)
    if not given.asks or not given.worker:
        print("ask: no orchestrator to ask (set --asks and --worker, or ORCHESTRATOR_ASKS and "
              "ORCHESTRATOR_WORKER)", file=sys.stderr)
        return 2
    if serving:
        sys.stdin.reconfigure(errors="replace")  # a byte that is no UTF-8 is read as U+FFFD, and the server goes on
        serve(Asks(given.asks), given.worker, sys.stdin, sys.stdout)
        return 0
    if given.to is None or not question:
        parser.print_usage(sys.stderr)
        return 2
    try:
        ask = Asks(given.asks).ask(given.worker, given.to, question)
    except (ValueError, OSError) as error:  # such as a file the harness's sandbox does not let its shell write
        print(f"ask: your question is not recorded: {error}", file=sys.stderr)
        return 2
    print(ASKED.format(id=ask.id))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
