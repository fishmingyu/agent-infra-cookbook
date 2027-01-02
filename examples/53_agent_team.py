"""Phase 21, offline: a lead, a checker and a drafter write July's report over one shared list of tasks.

The lead puts three tasks on the list: T1 writes the travel section, T2 the meals section, and T3 checks the totals,
which needs the other two. It adds the checker, then the drafter. The checker claims T3 and is refused, since T1 and T2
are not completed: its run ends, and it stays, idle, with its Session. The drafter claims T1, writes it, and takes T2
the same way. Receipt 42, a hotel bill with a dinner on it, is then in both sections, and the drafter tells the checker
why. The message starts the checker's second run on the Session it kept, and now it can claim T3. Each run that ends
sends the lead a notice with its answer, and the notice starts the lead's next run.

With max_running=1 one teammate runs at a time, so the output is the same on every run. Scripted replies stand in for
the three models; the tasks, the claims and the messages go through the real Board and team.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.agents.coordination import Board
from agent.ext.agents.subagents import Subagent
from agent.ext.agents.team import KEY, Team
from agent.loop import Hook
from examples._offline import team_chats

# In euros, as in examples 51 and 84: a receipt's number, what was bought and its amount, in the category it belongs to.
RECEIPTS = {"travel": [(41, "train", 96.40), (42, "room", 389.00), (43, "flight", 412.80)],
            "meals": [(51, "lunch", 38.50), (52, "dinner", 61.20), (53, "lunch", 27.90), (42, "dinner", 44.00)]}


def read_receipts(category: str) -> list[dict]:
    if category not in RECEIPTS:
        raise ValueError(f"unknown category: {category}; choose one of {', '.join(RECEIPTS)}")
    return [dict(zip(("receipt", "item", "amount"), row)) for row in RECEIPTS[category]]


def task_list(board: Board) -> str:
    return " | ".join(" ".join(filter(None, (task["id"], task["status"], task["owner"]))) for task in board.tasks())


class Trace(Hook):
    """Prints each call one member makes to the list or the team, and the list once a task on it has changed."""

    def __init__(self, name: str, board: Board):
        self.name, self.board = name, board

    def after_tool(self, call, message, request):
        name, arguments = call["function"]["name"], json.loads(call["function"]["arguments"])
        if name not in ("create_task", "claim_task", "publish_task", "send_message", "shutdown_teammate"):
            return message
        result = json.loads(message["content"])
        if "error" in result:
            shown = f"{arguments['id']} refused: {result['error']['message']}"
        elif name == "create_task":
            needs = f", needs {' and '.join(result['needs'])}" if result["needs"] else ""
            shown = f"{result['id']}: {arguments['description']}{needs}"
        elif name == "publish_task":
            shown = f"{result['id']}: {arguments['content']}"
        elif name == "send_message":
            shown = f"to {arguments['to']}"
        else:
            shown = result.get("id") or result["name"]
        print(f"{self.name:8} {name} {shown}")
        if name in ("claim_task", "publish_task") and "error" not in result:
            print(f"{'list':8} {task_list(self.board)}")
        return message


def delivered(record: dict) -> None:
    """Prints a message to a teammate as its Session stores it; what the lead hears is printed after its runs."""
    if record["to"] != "lead":
        how = "woken" if record["delivery"] == "wake" else "told before its next request"
        print(f"{record['to']:8} {how} by {record['from']}: {record['text']}")


def answered(history: list[dict], mail: int) -> str:
    """What the lead did first after the notice of one run's end: its answer, or the calls it made."""
    at = next(i for i, item in enumerate(history) if item.get(KEY, {}).get("mail") == mail)
    reply = next(item for item in history[at + 1:] if item["role"] == "assistant")
    return reply["content"] or ", ".join(call["function"]["name"] for call in reply["tool_calls"])


def main() -> None:
    lead_chat, drafter_chat, checker_chat = team_chats()
    receipts = Tool("read_receipts", "July's receipts of one category: each one's number, item and amount in euros",
                    {"type": "object", "properties": {"category": {"type": "string", "enum": list(RECEIPTS)}},
                     "required": ["category"], "additionalProperties": False}, read_receipts)
    with TemporaryDirectory() as folder, Board(Path(folder) / "board.sqlite", Path(folder) / "drafts",
                                               ["lead", "checker", "drafter"]) as board:
        def member(name, chat, tools=()):
            return Agent(model="offline", client=ScriptedClient(chat), tools=list(tools), hooks=[Trace(name, board)],
                         compact_at=None)
        kinds = [Subagent("checker", "Checks the totals of a report", member("checker", checker_chat)),
                 Subagent("drafter", "Writes the sections of a report from its receipts",
                          member("drafter", drafter_chat, [receipts]))]
        with Team(board, kinds, max_running=1, on_deliver=delivered) as team:
            session = JSONSession()
            result = team.run(member("lead", lead_chat, team.tools()),
                              "Write the July expense report and check its totals.", session=session)
            print("---- what the lead heard, and what it did ----")
            for record in team.delivered:
                if record["to"] == "lead":
                    report = json.loads(record["text"])
                    print(f"{report['name']} {report['status']}: {report['answer']}")
                    print(f"  lead: {answered(session.get_items(), record['mail'])}")
            print("---- result ----")
            print("runs:", ", ".join(f"{row['name']} {row['runs']} ({row['status']})" for row in team.members()))
            print("lead:", result.content)


if __name__ == "__main__":
    main()
