"""Phase 14, offline: two workers draft sections of one report; a draft from an old revision is refused, then merged.

Ada and Bo claim a section each and draft it from the empty report, revision 0, each in a folder of its own. Ada
publishes first, so the report moves to revision 1 and her task completes in the same step. Bo's draft still names
revision 0: the board refuses it, and Bo keeps the draft and the task. Bo reads revision 1 with read_artifact, adds
the appendix to it and publishes against revision 1, which the board accepts. Bo mails Ada through his own tool,
which names him as the sender; Ada reads the message twice, and it stays until she acknowledges it. Scripted replies
stand in for the two models; the claims, publications and mail go through the real Board.
"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient
from agent.ext.agents.coordination import Board
from agent.loop import Hook
from examples._offline import sequence_chat

SECTIONS = {"ada": ("intro", "Introduction: July spending by category."),
            "bo": ("appendix", "Appendix: the July receipts.")}
NOTE = "I added the appendix to revision 1."  # Bo's mail to Ada


class Trace(Hook):
    """Prints each board call one worker makes, and what came of it."""

    def __init__(self, worker: str):
        self.worker = worker

    def after_tool(self, call, message, request):
        name, arguments = call["function"]["name"], json.loads(call["function"]["arguments"])
        result = json.loads(message["content"])
        if "error" in result:
            shown = f"refused: {result['error']['message']}"
        elif name == "claim_task":
            shown = f"at revision {arguments['revision']}, now {result['revision']}"
        elif name == "write_draft":
            shown = f"in {self.worker}'s own folder"
        elif name == "send_mail":
            shown = f"mail {result['id']} from {self.worker}"
        elif name == "read_mail":
            shown = "; ".join(f"mail {mail['id']} from {mail['sender']}: {mail['text']}" for mail in result) or "nothing"
        elif name == "ack_mail":
            shown = f"mail {result['acked']} acknowledged"
        elif name == "read_artifact":
            shown = f"revision {result['revision']}: " + " | ".join(result["content"].splitlines())
        else:
            shown = f"report now at revision {result['revision']}"
        target = arguments.get("id") or arguments.get("path") or arguments.get("to") or arguments.get("name")
        base = f" from report revision {arguments['base_revision']}" if name == "publish_task" else ""
        print(f"{self.worker:4} {name}{f' {target}' if target else ''}{base}: {shown}")
        return message


def task_states(board: Board) -> str:
    """Each section's task and its status, in the order of SECTIONS."""
    status = {task["id"]: task["status"] for task in board.tasks()}
    return ", ".join(f"{task} {status[task]}" for task, _ in SECTIONS.values())


with TemporaryDirectory() as folder, Board(Path(folder) / "board.sqlite", Path(folder) / "drafts",
                                           ["ada", "bo"]) as board:
    board.add("intro", "Draft the introduction")
    board.add("appendix", "Draft the appendix")
    publish = {worker: ("publish_task", {"id": task, "revision": 1, "name": "report", "base_revision": 0,
                                         "content": text}) for worker, (task, text) in SECTIONS.items()}
    agents = {worker: Agent(model="offline", tools=board.tools(worker), hooks=[Trace(worker)], compact_at=None,
                            client=ScriptedClient(sequence_chat([
                                [("claim_task", {"id": task, "revision": 0})],
                                [("write_draft", {"path": "report.md", "content": text})], "Drafted.",
                                [publish[worker]], "Submitted."])))
              for worker, (task, text) in SECTIONS.items()}
    # Both claim and draft from revision 0, then each submits: Ada first.
    for worker in agents:
        agents[worker].run("Claim your section and draft it.")
    for worker in agents:
        agents[worker].run("Publish your section to the report.")
    print("task states:", task_states(board))
    # Bo reads the newer report, adds the appendix to it, publishes against revision 1 and tells Ada. The scripted
    # reply's merge is written here from the same revision Bo's read_artifact call returns.
    latest = board.artifact("report")
    merged = {"id": "appendix", "revision": 1, "name": "report", "base_revision": latest["revision"],
              "content": f"{latest['content']}\n{SECTIONS['bo'][1]}"}
    bo = Agent(model="offline", tools=board.tools("bo"), hooks=[Trace("bo")], compact_at=None,
               client=ScriptedClient(sequence_chat([[("read_artifact", {"name": "report"})],
                                                    [("publish_task", merged)],
                                                    [("send_mail", {"to": "ada", "text": NOTE})], "Merged."])))
    bo.run("Your publication was refused. Add your appendix to the newer report.")
    report = board.artifact("report")
    print(f"report, revision {report['revision']}:", " | ".join(report["content"].splitlines()))
    print("task states:", task_states(board))
    print("isolated drafts:", (board.workspace("ada") / "report.md").read_text() !=
                              (board.workspace("bo") / "report.md").read_text())
    # Ada reads her mail twice; it stays until she acknowledges it.
    ada = Agent(model="offline", tools=board.tools("ada"), hooks=[Trace("ada")], compact_at=None,
                client=ScriptedClient(sequence_chat([[("read_mail", {})], [("read_mail", {})],
                                                     [("ack_mail", {"id": 1})], [("read_mail", {})], "Read."])))
    ada.run("Read your mail.")
