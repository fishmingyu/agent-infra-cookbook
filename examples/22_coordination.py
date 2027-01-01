"""Shared state, offline: two agents write one report, in a plain file and then on the Board.

The travel clerk and the meals clerk each have a line for July's report. Both read it while it is empty, and then
each writes back what it read with its own line added. In a plain file the second write replaces the first: both
clerks are told "saved", and the travel line is gone. The Board numbers each version of the report, its revision, and
a write names the revision it was made from. So the second write, made from revision 0 when the report is at
revision 1, is refused. The refusal is the call's result, and the run goes on: the meals clerk reads the report again,
adds its line under the travel clerk's and writes both. Scripted replies stand in for the two models, the same in both
parts; only the tools that hold the report change.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.agents.coordination import Board
from agent.loop import Hook
from examples._offline import scripted_reply

LINES = {"travel": "Travel: 3 receipts, 898.20 EUR", "meals": "Meals: 4 receipts, 171.60 EUR"}
READ, WRITE = "Read July's report.", "Add your line to July's report."


def shown(report: dict) -> str:
    """The report on one line: its revision, if it has one, then its lines."""
    lines = " | ".join((report["content"] or "empty").splitlines())
    return f"revision {report['revision']}, {lines}" if "revision" in report else lines


class Trace(Hook):
    """Prints each call a clerk makes, and what came of it."""

    def __init__(self, name: str):
        self.name = name

    def after_tool(self, call, message, request):
        tool, arguments = call["function"]["name"], json.loads(call["function"]["arguments"])
        result = json.loads(message["content"])
        made_from = f" from revision {arguments['base_revision']}" if "base_revision" in arguments else ""
        if "error" in result:
            came = f"refused: {result['error']['message']}"
        elif "content" in result:
            came = shown(result)
        else:
            came = f"saved as revision {result['revision']}" if "revision" in result else "saved"
        print(f"  {self.name:6} {tool}{made_from}: {came}")
        return message


def clerk(name: str, read: tuple, write):
    """A scripted model. It reads the report when asked to, and again after a refusal; what it writes is the report as
    it last read it, with its own line under it. `read` is that call, and `write(name, text, report)` makes the other.
    """
    def chat(messages, **options):
        asked = [message["content"] for message in messages if message["role"] == "user"][-1]
        results = [json.loads(message["content"]) for message in messages if message["role"] == "tool"]
        if not results or "error" in results[-1]:
            return scripted_reply(calls=[read])
        if asked == WRITE and "content" in results[-1]:
            text = f"{results[-1]['content'] or ''}\n{LINES[name]}".strip()
            return scripted_reply(calls=[write(name, text, results[-1])])
        return scripted_reply("Done.")
    return chat


def play(tools, read: tuple, write) -> None:
    """Both clerks read the report, and then each writes it, travel first. A Session keeps what each has read."""
    clerks = {name: Agent(model="offline", client=ScriptedClient(clerk(name, read, write)), tools=tools(name),
                          hooks=[Trace(name)], compact_at=None) for name in LINES}
    sessions = {name: JSONSession() for name in LINES}
    for asked in (READ, WRITE):
        for name in LINES:
            clerks[name].run(asked, session=sessions[name])


def file_tools(path: Path) -> list[Tool]:
    """The report in a plain file: one tool reads it, and the other replaces it."""
    def read_report() -> dict:
        return {"content": path.read_text(encoding="utf-8")}

    def write_report(content: str) -> dict:
        path.write_text(content, encoding="utf-8")
        return {"saved": path.name}

    return [Tool("read_report", "Read July's report", {"type": "object", "properties": {},
                                                       "additionalProperties": False}, read_report),
            Tool("write_report", "Replace July's report with this text", {
                "type": "object", "properties": {"content": {"type": "string"}}, "required": ["content"],
                "additionalProperties": False}, write_report)]


def main() -> None:
    with TemporaryDirectory() as folder:
        print("1. A plain file")
        path = Path(folder) / "july.txt"
        path.write_text("", encoding="utf-8")
        play(lambda name: file_tools(path), ("read_report", {}),
             lambda name, text, report: ("write_report", {"content": text}))
        print("  the report:", shown({"content": path.read_text(encoding="utf-8")}))

        print("2. The Board")
        with Board(Path(folder) / "board.sqlite", Path(folder) / "drafts", LINES) as board:
            for name in LINES:  # publish_task finishes a task as it writes, so the app gives each clerk one to finish
                board.add(name, f"Add the {name} line to July's report")
                board.claim(name, name, 0)
            play(board.tools, ("read_artifact", {"name": "report"}),
                 lambda name, text, report: ("publish_task", {"id": name, "revision": 1, "name": "report",
                                                              "base_revision": report["revision"], "content": text}))
            print("  the report:", shown(board.artifact("report")))


if __name__ == "__main__":
    main()
