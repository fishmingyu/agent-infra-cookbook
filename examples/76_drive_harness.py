"""Orchestration, offline: drive an outside harness as a worker, one process for each turn.

The orchestrator is this program. A scripted harness stands in for the Codex CLI and prints the events codex
prints, so the example needs no harness installed and prints the same lines every time. It sends a worker a
task and reads the turn's events; sends a second turn, which a new process continues in the same session;
interrupts a turn stuck in a command; and meets a process that exits cleanly without saying the turn finished.
Then the driver itself is killed in the middle of a turn: after the restart the log shows that turn as unknown,
the worker refuses another turn until the old process is gone, and the resumed session says what was done.
"""

import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from agent.ext.orchestration.harness import Scripted, Worker

ROOT = Path(__file__).resolve().parent.parent
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def runs(command: str) -> dict:
    return {"type": "item.started", "item": {"type": "command_execution", "command": command}}


def changes(path: str) -> dict:
    return {"type": "item.started", "item": {"type": "file_change", "changes": [{"path": path, "kind": "update"}]}}


# What the scripted harness prints in each turn of its session, in the Codex CLI's event shapes. The first turn is a
# real one of codex-cli 0.171.0 with its reading commands and checks left out (docs/phase27-orchestration.md).
TURNS = [
    [STARTED, says("I’ll check how report.py calculates totals, then add the travel total and run the project tests."), runs("cat report.py"), changes("report.py"),
     runs(".venv/bin/python -m pytest -q"), says("Added travel_total() to report.py. All 3 tests passed."), COMPLETED],
    [STARTED, says("CHANGELOG.md has a line for the travel total."), COMPLETED],
    [STARTED, runs("python -m http.server 8000"), {"wait": 30}],  # a server never returns
    [STARTED, says("Running the full suite."), {"exit": 0}],  # exits cleanly, and never says the turn completed
    [STARTED, runs("python -m pytest"), {"until": "stop"}],  # the driver dies during this one; it runs on
    [STARTED, says("The full suite passed before the stop: 3 tests."), COMPLETED],
]


def worker_in(directory: Path) -> Worker:
    return Worker(Scripted(directory / "script.json", directory / "sessions"), directory / "repo",
                  directory / "worker.jsonl")


def lose_the_driver(directory: Path) -> None:
    """Run in a process of its own: start a turn, and die as soon as the harness starts its command."""
    def die_at_the_command(event):
        if event.kind == "tool":
            os._exit(1)

    worker_in(directory).send("Run the full test suite again.", on_event=die_at_the_command)


def exists(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def show(event) -> None:
    print(f"  {event.kind}: {event.text}" if event.text else f"  {event.kind}")


def main():
    with TemporaryDirectory() as directory:
        directory = Path(directory)
        (directory / "repo").mkdir()
        (directory / "script.json").write_text(json.dumps({"turns": TURNS}), encoding="utf-8")
        worker = worker_in(directory)

        print("turn 1: Add a travel total to report.py.")
        turn = worker.send("Add a travel total to report.py.", on_event=show)
        print(f"  -> {turn.status}, session {turn.session_id}: {turn.answer}")

        print("turn 2: Add a changelog line for it.")
        turn = worker.send("Add a changelog line for it.")  # each send() starts a process of its own
        print(f"  -> {turn.status}, session {turn.session_id} again, in a new process: {turn.answer}")

        def interrupt_at_the_command(event):
            if event.kind == "tool":
                worker.interrupt()

        print("turn 3: Preview the report in a browser.")
        turn = worker.send("Preview the report in a browser.", on_event=interrupt_at_the_command)
        print(f"  -> {turn.status} ({turn.error}), answer {turn.answer}; session {turn.session_id} is kept")

        print("turn 4: Run the full test suite.")
        turn = worker.send("Run the full test suite.")
        print(f"  -> {turn.status}, exit code {turn.exit_code}, answer {turn.answer}: {turn.error}")

        print("turn 5: Run the full test suite again. The driver is killed while the harness runs it.")
        subprocess.run([sys.executable, "-m", "examples.76_drive_harness", "lose-the-driver", str(directory)],
                       cwd=ROOT, timeout=60)
        worker = worker_in(directory)  # after the restart: the same log
        turn = worker.turns()[-1]
        if len(worker.turns()) != 5 or turn.status != "unknown" or turn.pid is None:
            raise SystemExit(f"the driver was not lost in the middle of turn 5; the log ends with {turn}")
        print(f"  the log shows: {turn.status}, session {turn.session_id}; its process still exists: "
              f"{exists(turn.pid)}")
        try:
            worker.send("What did you finish?")
        except ValueError:
            print("  send() refuses: the old process may still be running")
        print(f"  recover() -> {worker.recover().status}")
        # Stopping it is the host's part, by a means of its own: the driver never signals an id read from a file.
        (directory / "sessions" / "stop").touch()  # this scripted harness exits when the file appears
        print("  the host stops the old process and waits until it is no longer listed")
        deadline = time.monotonic() + 10
        while exists(turn.pid) and time.monotonic() < deadline:
            time.sleep(0.01)
        turn = worker.recover()
        print(f"  recover() -> {turn.status}")
        if turn.status == "unknown":  # on a host that collects no orphaned process, a stopped one stays listed
            print("  the old process is still listed, so the turn stays unknown and the example stops here")
            return

        print("turn 6: What did you finish?")
        turn = worker.send("What did you finish?")
        print(f"  -> {turn.status}, session {turn.session_id}: {turn.answer}")
        print("turns in the log:", ", ".join(turn.status for turn in worker.turns()))


if __name__ == "__main__":
    if sys.argv[1:2] == ["lose-the-driver"]:  # the copy of this example that turn 5 starts and loses
        lose_the_driver(Path(sys.argv[2]))
    else:
        main()
