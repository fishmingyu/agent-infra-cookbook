"""Phase 4: two user requests, JSON or SQLite storage and explicit failure recovery."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import APIError, Agent, AgentError, JSONSession, SQLiteSession, ScriptedClient, load_env
from examples._common import print_agent_result
from examples._offline import session_chat


def open_session(path, backend, *, fresh=False):
    if backend == "sqlite":
        session = SQLiteSession(path, "example")
        if fresh:
            session.clear()
        return session
    if fresh or not path.exists():
        return JSONSession()
    return JSONSession.load(path)


def persist(session, path):
    """A JSON snapshot needs an explicit save; SQLite already stored every completed batch."""
    if isinstance(session, JSONSession):
        session.save(path)
    else:
        session.close()


def demonstrate(agent, path, backend, offline):
    session = open_session(path, backend, fresh=True)
    options = {"client": ScriptedClient(session_chat())} if offline else {}
    try:
        first = agent.run("Compute 2 + 3.", session=session, max_turns=5, **options)
        print_agent_result(first)
        persist(session, path)

        session = open_session(path, backend)
        options = {"client": ScriptedClient(session_chat(fail_after_tool=True))} if offline else {}
        second = agent.run("Add 3 to the previous result.", session=session, max_turns=5, **options)
    except (APIError, AgentError) as error:
        persist(session, path)
        print(f"Stored completed history after {type(error).__name__}: {error}")
        if not offline:
            raise  # the caller decides when a live request should be resumed
        session = open_session(path, backend)
        second = agent.resume(session, max_turns=5, **options)
    print_agent_result(second)
    persist(session, path)


load_env()
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="scripted replies and one simulated API failure")
parser.add_argument("--tools", help="replace the default tool registration file")
parser.add_argument("--system-prompt", help="replace the default system prompt file")
parser.add_argument("--backend", choices=["json", "sqlite"], default="json",
                    help="store the conversation as a JSON snapshot or in SQLite (default: json)")
parser.add_argument("--session", type=Path, help="store the conversation at this path instead of a temporary file")
args = parser.parse_args()
agent = Agent.from_files(tools_path=args.tools, system_prompt_path=args.system_prompt)
if args.session is not None:
    demonstrate(agent, args.session, args.backend, args.offline)
else:
    with TemporaryDirectory(prefix="agent-session-") as directory:
        suffix = "db" if args.backend == "sqlite" else "json"
        demonstrate(agent, Path(directory) / f"conversation.{suffix}", args.backend, args.offline)
