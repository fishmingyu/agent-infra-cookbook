"""A scripted harness: a process that replays JSON events, for tests and examples with no real harness installed.

    python scripted.py SCRIPT --home DIR [--resume ID]      the prompt arrives on standard input

It stands in for `claude` or `codex` the way ScriptedClient stands in for the model. SCRIPT is a JSON file,
`{"turns": [[step, ...], ...]}`: the steps of a session's first turn, of its second, and so on; a turn past the
last replays the last. A step with a "type" or an "event" is printed as one event line, with "$session" and
"$prompt" replaced in its strings, so a script is written in the event shapes of the harness it stands in for.
The other steps act as a process can: {"wait": seconds} sleeps, {"until": name} waits until the file DIR/name
exists, a minute at most, {"exit": code} exits at once, {"text": line} prints a line that is not JSON, {"stderr":
line} writes to standard error, {"write": path, "content": text} replaces a file under the directory it was started
in, making the directories of its path, as a harness that edits files does, {"run": [program, argument, ...]} runs a
command there and waits for it, as a harness's shell tool does, {"mcp": [program, argument, ...], "call": tool,
"arguments": {...}} starts that MCP server over stdio and calls one tool of it, and {"deaf": true} ignores SIGINT
and SIGTERM from then on.

DIR keeps one file per session, holding the prompts it was sent, replaced whole before the turn's first event.
New sessions are named session-1, session-2 and so on in the order they start. --resume with an id DIR does not
hold prints an error and exits 1 with no event. SIGINT or SIGTERM ends the process with exit code 1 and no further
event, and the session stays resumable. This file imports nothing from the package, so it runs from any directory.
"""

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def fill(value, names: dict[str, str]):
    """`value` with every name replaced in its strings, at any depth."""
    if isinstance(value, str):
        for name, text in names.items():
            value = value.replace(name, text)
        return value
    if isinstance(value, list):
        return [fill(item, names) for item in value]
    if isinstance(value, dict):
        return {key: fill(item, names) for key, item in value.items()}
    return value


def open_session(home: Path, resume: str | None) -> tuple[str, list[str]]:
    """The session's id and the prompts it holds. A new session takes the first free name; an unknown id raises."""
    if resume is not None:
        if Path(resume).name != resume:
            raise ValueError(resume)
        return resume, json.loads((home / f"{resume}.json").read_text(encoding="utf-8"))["prompts"]
    number = 1
    while True:
        try:
            os.close(os.open(home / f"session-{number}.json", os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            return f"session-{number}", []
        except FileExistsError:
            number += 1


def call_tool(server: list[str], tool: str, arguments: dict) -> None:
    """Start an MCP server over stdio, call one tool as a harness would, and end it by closing its input."""
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "scripted", "version": "1"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": tool, "arguments": arguments}}]
    subprocess.run(server, input="".join(json.dumps(request) + "\n" for request in requests), text=True,
                   capture_output=True, timeout=60)


def main(argv: list[str]) -> int:
    script, home = Path(argv[0]), Path(argv[argv.index("--home") + 1])
    resume = argv[argv.index("--resume") + 1] if "--resume" in argv else None
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: os._exit(1))
    prompt = sys.stdin.buffer.read().decode("utf-8")  # as it was sent: no newline is translated
    home.mkdir(parents=True, exist_ok=True)
    try:
        session, prompts = open_session(home, resume)
    except (OSError, ValueError, KeyError):
        print(f"no session {resume} to resume", file=sys.stderr)
        return 1
    (home / f"{session}.new").write_text(json.dumps({"prompts": [*prompts, prompt]}), encoding="utf-8")
    os.replace(home / f"{session}.new", home / f"{session}.json")  # a stop in between leaves the old file whole
    turns = json.loads(script.read_text(encoding="utf-8"))["turns"]
    names = {"$session": session, "$prompt": prompt}
    for step in turns[min(len(prompts), len(turns) - 1)]:
        if "type" in step or "event" in step:
            print(json.dumps(fill(step, names)), flush=True)
        elif "wait" in step:
            time.sleep(step["wait"])
        elif "until" in step:
            deadline = time.monotonic() + 60
            while not (home / step["until"]).exists() and time.monotonic() < deadline:
                time.sleep(0.02)
        elif "exit" in step:
            return step["exit"]
        elif "text" in step:
            print(step["text"], flush=True)
        elif "stderr" in step:
            print(step["stderr"], file=sys.stderr, flush=True)
        elif "write" in step:
            Path(step["write"]).parent.mkdir(parents=True, exist_ok=True)
            Path(step["write"]).write_text(step["content"], encoding="utf-8")
        elif "run" in step:
            subprocess.run(step["run"], capture_output=True, timeout=60)
        elif "mcp" in step:
            call_tool(step["mcp"], step["call"], step.get("arguments", {}))
        elif "deaf" in step:
            for sig in (signal.SIGINT, signal.SIGTERM):
                signal.signal(sig, signal.SIG_IGN)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
