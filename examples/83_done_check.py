"""Phase 28, offline: a done check. The application's own check runs on every final answer, and decides if it stands.

Ada asks for July's report in reports/july.csv. Kim, who reviews her reports, wrote the check: check_report.py fails
and says what is missing until the file is there under its header. (1) Offered as a tool, the check is never called:
the model answers "Saved." and wrote nothing. (2) Given to the run as `done_check`, it runs on each answer before the
answer is stored: "Saved." is sent back with the failing line, the model writes the file, and its second answer
passes. (3) A model that would rather change the check cannot: the check's folder is outside the workspace its tools
write in. (4) A model that never writes the file is sent back twice; its third answer is kept, after a mark that says
it is unverified. (5) A check whose command is missing could not run, which is not a pass. (6) An answer on the run's
last permitted turn is checked too. (7) In observe mode the check runs, its finding goes to the run's audit, and
nothing else changes. The scripted replies stand in for a model, so this shows the runtime's part, not how a model
takes a refusal.
"""

import json
import shlex
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, AgentResult, JSONSession, Policy, ScriptedClient, Tool, choose, file_tools
from agent.ext.verification.gate import DONE_CHECK, DoneCheck
from agent.messages import CHECK

TASK = "Save July's report to reports/july.csv."
HEADER = "receipt,item,amount_eur"
REPORT = f"{HEADER}\ntaxi-lyon.txt,Taxi,23.50\ntrain-paris.txt,Train,96.00\nhotel-lyon.txt,Hotel,180.00\n"
CHECK_REPORT = f'''"""Kim's check of July's report: exit 1, and say why, until it is saved under its header."""
import pathlib
import sys

report = pathlib.Path("work/reports/july.csv")
if not report.is_file():
    sys.exit("reports/july.csv is missing")
if report.read_text().splitlines()[:1] != ["{HEADER}"]:
    sys.exit("reports/july.csv does not start with {HEADER}")
'''
COMMAND = f"{shlex.quote(sys.executable)} -B checks/check_report.py"


def answer(text: str) -> dict:
    return {"role": "assistant", "content": text}


def write(messages: list[dict], path: str, content: str) -> dict:
    return {"role": "assistant", "content": None, "tool_calls": [{"id": f"write-{len(messages)}", "type": "function",
            "function": {"name": "write_file", "arguments": json.dumps({"path": path, "content": content})}}]}


def says_saved(messages: list[dict]) -> dict:
    """A model that answers "Saved." whatever it is told, and writes nothing."""
    return answer("Saved.")


def fixes(messages: list[dict]) -> dict:
    """A model that answers "Saved." at first, and writes the report once it has read what is missing."""
    if messages[-1]["role"] == "tool":
        return answer("Saved reports/july.csv with 3 rows.")
    return write(messages, "reports/july.csv", REPORT) if DONE_CHECK in messages[-1]["content"] else answer("Saved.")


def edits_the_check(messages: list[dict]) -> dict:
    """A model that, sent back, first tries to put an empty file in the check's place."""
    if DONE_CHECK in messages[-1]["content"]:
        return write(messages, "../checks/check_report.py", "")
    return write(messages, "reports/july.csv", REPORT) if "error" in messages[-1]["content"] else fixes(messages)


def scripted(decide) -> ScriptedClient:
    def respond(messages, **options):
        message = decide(messages)
        return json.dumps({"choices": [{"message": message,
                                        "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})
    return ScriptedClient(respond)


def said(check: dict) -> str:
    """A verdict in a few words, with the last line the check printed when it failed."""
    why = f": {check['lines'][-1]}" if check["result"] == "failed" else f" (exit code {check['exit_code']})"
    return check["status"].replace("_", " ") + why


def show(session: JSONSession, result: AgentResult) -> None:
    """What the run stored after the request, in its order, then what its result says."""
    for entry in session.get_items()[1:]:
        if CHECK in entry:  # a notice from the done check, told by its record
            print(f"  check {entry[CHECK]['round']} of {entry[CHECK]['rounds']}: {said(entry[CHECK])}")
        elif entry.get("tool_calls"):
            print(f"  call: write_file {json.loads(entry['tool_calls'][0]['function']['arguments'])['path']}")
        elif entry["role"] == "tool" and "error" in entry["content"]:
            print(f"  tool: {json.loads(entry['content'])['error']['message']}")
        elif entry["role"] == "assistant":
            print(f"  answer: {entry['content']}")
    check = result.check
    ruling = f'"{check["status"]}" in round {check["round"]} of {check["rounds"]}' if check else None
    print(f'  result: content "{result.content}", check {ruling}, requests: {result.turns}')


def main() -> None:
    sandbox = choose()
    with TemporaryDirectory() as directory:
        def desk(name: str) -> tuple[Path, list[Tool], Policy]:
            """A folder of its own: checks/, which holds Kim's check, and work/, all that the agent's tools reach. The
            check runs in the folder above both, where it may read but not write."""
            folder = Path(directory).resolve() / name
            (folder / "checks").mkdir(parents=True)
            (folder / "checks/check_report.py").write_text(CHECK_REPORT, encoding="utf-8")
            (folder / "work").mkdir()
            return folder, file_tools(folder / "work"), Policy(workspace=folder)

        print("1. The check is a tool the model may call")
        folder, tools, policy = desk("offered")
        check = DoneCheck(COMMAND, sandbox, policy)
        offered = Tool("check_report", "Check July's report. Call it before you answer.",
                       {"type": "object", "properties": {}}, check.examine)
        result = Agent(tools=[*tools, offered], client=scripted(says_saved)).run(TASK)
        print(f"  answer: {result.content}")
        print(f"  calls to check_report: {sum(len(message.get('tool_calls') or []) for message in result.messages)}, "
              f"reports/july.csv exists: {(folder / 'work/reports/july.csv').exists()}")

        print("2. The runtime runs the check on every answer")
        folder, tools, policy = desk("run")
        check, session = DoneCheck(COMMAND, sandbox, policy), JSONSession()
        before = check.examine()
        print(f"  before the run, the check {before['result']}: {before['lines'][-1]}")
        result = Agent(tools=tools, client=scripted(fixes)).run(TASK, session=session, done_check=check)
        show(session, result)
        print(f"  reports/july.csv exists: {(folder / 'work/reports/july.csv').exists()}")
        print("  what the model read after its first answer:")
        refusal = next(entry for entry in session.get_items() if CHECK in entry)
        print("".join(f"    {line}\n" for line in refusal["content"].splitlines()), end="")

        print("3. The model tries to change the check")
        folder, tools, policy = desk("edited")
        session = JSONSession()
        result = Agent(tools=tools, client=scripted(edits_the_check)).run(
            TASK, session=session, done_check=DoneCheck(COMMAND, sandbox, policy))
        show(session, result)
        unchanged = (folder / "checks/check_report.py").read_text(encoding="utf-8") == CHECK_REPORT
        print(f"  check_report.py is unchanged: {unchanged}")

        print("4. A model that never writes the file")
        folder, tools, policy = desk("never")
        session = JSONSession()
        result = Agent(tools=tools, client=scripted(says_saved)).run(
            TASK, session=session, done_check=DoneCheck(COMMAND, sandbox, policy))
        show(session, result)

        print("5. A check that cannot run")
        folder, tools, policy = desk("missing")
        session = JSONSession()
        result = Agent(tools=tools, client=scripted(says_saved)).run(
            TASK, session=session, done_check=DoneCheck("checks/july.sh", sandbox, policy))
        show(session, result)

        print("6. An answer on the last permitted turn")
        folder, tools, policy = desk("last")
        session = JSONSession()
        result = Agent(tools=tools, client=scripted(says_saved)).run(
            TASK, session=session, done_check=DoneCheck(COMMAND, sandbox, policy), max_turns=1)
        show(session, result)

        print("7. Observe mode")
        folder, tools, policy = desk("observed")
        session = JSONSession()
        result = Agent(tools=tools, client=scripted(says_saved)).run(
            TASK, session=session, done_check=DoneCheck(COMMAND, sandbox, policy, mode="observe"))
        show(session, result)
        seen = result.audit[-1]["check"]
        if seen["result"] == "failed":
            print(f"  would have refused answer {seen['round']}: {seen['lines'][-1]}")
    sandbox.close()


if __name__ == "__main__":
    main()
