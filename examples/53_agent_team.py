"""Phase 21, offline: a lead, a drafter and a checker share one task list and message each other.

The lead creates the July report's tasks: T1 drafts travel, T2 drafts meals, and T3 checks the totals once both
are published. It adds the checker, then the drafter. With max_running=1 one teammate runs at a time, so the
output is the same on every run. The checker finds T3 blocked and goes idle. The drafter claims and publishes T1
and T2, then messages the checker, whose next run starts with that message on the same Session. Each finished
run reaches the lead as an idle notice with its answer, and a notice that finds the lead waiting starts its next
run on its Session: until the checker reports the totals, the lead has nothing to do and answers that it waits.
Scripted replies stand in for the three models; the claims, publications and messages go through the real Board and
team.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, Tool
from agent.ext.agents.coordination import Board
from agent.ext.agents.subagents import Subagent
from agent.ext.agents.team import KEY, Team
from agent.loop import Hook
from agent.model.client import ScriptedClient
from examples._offline import team_chats

EXPENSES = {"travel": [{"item": "flight", "amount": 620}, {"item": "hotel", "amount": 280},
                       {"item": "hotel refund", "amount": -60}],
            "meals": [{"item": "team lunch", "amount": 90}, {"item": "client dinner", "amount": 120}]}
CHANGES = ("create_task", "claim_task", "publish_task")  # the calls that can change the task list


def expenses(category: str) -> list[dict]:
    if category not in EXPENSES:
        raise ValueError(f"unknown category: {category}; choose one of {', '.join(EXPENSES)}")
    return EXPENSES[category]


def task_list(board: Board) -> str:
    shown = []
    for task in board.schedule():
        owner = f" {task['owner']}" if task["owner"] else ""
        needs = f" needs {'+'.join(task['needs'])}" if task["needs"] and task["status"] == "pending" else ""
        shown.append(f"{task['id']} {task['status']}{owner} r{task['revision']}{needs}")
    return " | ".join(shown)


class Trace(Hook):
    """Prints each task-list and team call one member makes, then the task list when it changed."""

    def __init__(self, name: str, board: Board):
        self.name, self.board = name, board

    def after_tool(self, call, message, request):
        name, arguments = call["function"]["name"], json.loads(call["function"]["arguments"])
        if name not in (*CHANGES, "send_message", "shutdown_teammate"):
            return message
        result = json.loads(message["content"])
        if "error" in result:
            target = next((str(arguments[key]) for key in ("id", "name", "to") if key in arguments), "")
            shown = f"{target} refused: {result['error']['message']}".lstrip()
        elif name == "create_task":
            needs = f", needs {' and '.join(result['needs'])}" if result["needs"] else ""
            shown = f"{result['id']}: {arguments['description']}{needs}"
        elif name == "claim_task":
            shown = f"{result['id']} at revision {arguments['revision']}, now {result['revision']}"
        elif name == "publish_task":
            shown = f"{result['id']} as {result['artifact']} revision {result['revision']}"
        elif name == "send_message":
            shown = f"to {arguments['to']}"
        else:
            shown = f"{result['name']}: {result['status']}"
        print(f"{self.name:8} {name} {shown}")
        if name in CHANGES and "error" not in result:
            print(f"{'tasks':8} {task_list(self.board)}")
        return message


def answered(history: list[dict], mail: int) -> str:
    """What the lead said first after the notice of one mail: its answer, or the calls it made."""
    at = next(i for i, item in enumerate(history) if item.get(KEY, {}).get("mail") == mail)
    reply = next(item for item in history[at + 1:] if item["role"] == "assistant")
    names = [call["function"]["name"] for call in reply.get("tool_calls") or []]
    if not names:
        return reply["content"]
    return f"{names[0]} × {len(names)}" if len(set(names)) == 1 else ", ".join(names)


def delivered(record: dict) -> None:
    """Deliveries to teammates, as they are stored; the lead's are printed after its runs."""
    if record["to"] != "lead":
        how = "woke it" if record["delivery"] == "wake" else "before its next request"
        print(f"{'mail':8} {record['from']} -> {record['to']} ({how}): {record['text']}")


def main() -> None:
    lead_chat, drafter_chat, checker_chat = team_chats()
    records = Tool("expenses", "The July expense records of one category, as rows of item and amount",
                   {"type": "object", "properties": {"category": {"type": "string", "enum": list(EXPENSES)}},
                    "required": ["category"], "additionalProperties": False}, expenses)
    with TemporaryDirectory() as folder, Board(Path(folder) / "board.sqlite", Path(folder) / "drafts",
                                               ["lead", "drafter", "checker"]) as board:
        def member(name, chat):
            return Agent(model="offline", client=ScriptedClient(chat), tools=[records], hooks=[Trace(name, board)],
                         compact_at=None)
        kinds = [Subagent("writer", "Drafts a report section from the expense records",
                          member("drafter", drafter_chat)),
                 Subagent("auditor", "Checks report totals against the expense records",
                          member("checker", checker_chat))]
        with Team(board, kinds, max_running=1, on_deliver=delivered) as team:
            lead = Agent(model="offline", client=ScriptedClient(lead_chat), tools=team.tools(),
                         hooks=[Trace("lead", board)], compact_at=None)
            session = JSONSession()
            result = team.run(lead, "Prepare the July expense report with a drafter and a checker.", session=session)
            print("---- the lead heard, and answered ----")
            for record in team.delivered:
                if record["to"] == "lead":
                    report = json.loads(record["text"])
                    print(f"{report['name']} {report['status']}: {report['answer']}")
                    print(f"  lead: {answered(session.get_items(), record['mail'])}")
            print("---- result ----")
            print("runs:", ", ".join(f"{row['name']} {row['runs']} ({row['status']})" for row in team.members()))
            print("published totals:", board.artifact("totals")["content"])
            print("lead:", result.content)


if __name__ == "__main__":
    main()
