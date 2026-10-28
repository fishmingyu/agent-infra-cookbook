"""Interactive command-line entry point: python -m agent."""

import argparse
import json
from pathlib import Path
import re
import shlex
import sqlite3
import sys
from uuid import uuid4

from agent import (APIError, Agent, AgentError, AgentResult, ContextLimitExceeded, JSONSession, SQLiteSession,
                   ToolRegistry, load_env)
from agent import command as shell_command
from agent.mcp import McpError, McpServers
from agent.sandbox import DEFAULT_DOCKER_IMAGE, Policy, Sandbox, choose
from agent.subagents import Subagent, Subagents

try:
    import readline  # input() gains line editing and history once readline is loaded
except ImportError:  # unavailable on Windows
    readline = None


COMMANDS = ("/help", "/resume", "/compact", "/cancel", "/session", "/exit")
LISTED_SESSIONS = 10  # conversations /session lists


def _command(line: str) -> str | None:
    """The local command a line asks for, or None when it is a message for the model.

    A line starting with a space, or a slash word that is not a
    single word (such as a path like /etc/hosts), is a message. A single slash
    word that is no known command is most likely a typo, so it is refused
    instead of being sent: "Unknown command".
    """
    if not line.startswith("/"):
        return None
    word = line.split(maxsplit=1)[0]
    if word in COMMANDS:
        return line.strip()
    return word if re.fullmatch(r"/[A-Za-z0-9_-]+", word) else None


class _Display:
    """Prints a streamed run, and asks about calls that need approval between its lines.

    Reasoning is dimmed on a terminal. A refusal is not printed here: the loop
    raises with its text.
    """

    labels = {"reasoning": "Thinking> ", "content": "Agent> "}

    def __init__(self):
        self.dim, self.reset = ("\033[2m", "\033[0m") if sys.stdout.isatty() else ("", "")
        self.line = None  # what the current output line shows: "reasoning", "content", "tool" or None
        self.tools = {}   # call ID -> (number, name) until its result is shown
        self.count = 0

    def start(self, kind):
        if self.line == "reasoning":
            print(self.reset, end="")
        if self.line is not None:
            print()
        self.line = kind

    def approve(self, call: dict) -> bool:
        """Ask whether a call may run; only y or yes approves, and end of input rejects."""
        self.start(None)
        number, _ = self.tools[call["id"]]
        try:
            answer = input(f"Approve tool {number}? [y/N] ")
        except EOFError:
            print()
            return False
        return answer.strip().lower() in ("y", "yes")

    def show(self, events) -> AgentResult:
        """Print the model's reasoning, answer and tool calls as they arrive; return the result."""
        try:
            for event in events:
                kind = event["type"]
                if kind in self.labels:
                    if self.line != kind:
                        self.start(kind)
                        print(self.labels[kind] + (self.dim if kind == "reasoning" else ""), end="")
                    print(event["text"], end="", flush=True)
                elif kind == "tool_call":
                    self.start("tool")
                    function = event["call"]["function"]
                    self.count += 1
                    self.tools[event["call"]["id"]] = (self.count, function["name"])
                    print(f"[tool {self.count}] {function['name']}({function['arguments']})", end="", flush=True)
                elif kind == "tool_result":
                    self.start("tool")
                    message = event["message"]
                    number, name = self.tools.pop(message["tool_call_id"])
                    print(f"[tool {number}] {name} -> {_brief(message['content'])}", flush=True)
                    self.line = None
                elif kind == "compacting":
                    self.start("compacting")
                    print("Compacting older history...", flush=True)
                    self.line = None
                elif kind == "done":
                    return event["result"]
        finally:
            self.start(None)
            events.close()  # an interrupted display releases the model stream at once


def _show_interrupted(display: _Display, interrupt: KeyboardInterrupt) -> None:
    """Print the results an interrupted batch recorded without result events."""
    for message in getattr(interrupt, "interrupted_batch", None) or []:
        if message["role"] == "tool" and message["tool_call_id"] in display.tools:
            number, name = display.tools.pop(message["tool_call_id"])
            print(f"[tool {number}] {name} -> {_brief(message['content'])}")


def _announce(record: dict) -> None:
    """Called from a subagent's thread when it stops, possibly while the prompt waits for input."""
    print(f"\n(Subagent {record['id']} {record['status']}; the agent receives its result with its next "
          "request.)", file=sys.stderr, flush=True)


def _sandbox_status(sandbox: Sandbox, policy: Policy) -> str:
    if not sandbox.isolated:
        return f"Commands run without a sandbox in {policy.workspace}; each one needs approval."
    access = "writable" if policy.writable else "read-only"
    hidden = f", hiding {', '.join(map(str, policy.deny_read))}" if policy.deny_read else ""
    if policy.network:
        network = "network on, so each command needs approval"
    elif policy.domains:
        network = f"network only to {', '.join(policy.domains)}"
    else:
        network = "no network"
    return f"Commands run in {sandbox.name}: workspace {policy.workspace} {access}, {network}{hidden}."


def _brief(content, limit: int = 80) -> str:
    """A tool result on one short line."""
    text = " ".join((content if isinstance(content, str) else json.dumps(content)).split())
    return text if len(text) <= limit else text[:limit - 3] + "..."


def _positive_int(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        number = 0
    if number < 1:
        raise argparse.ArgumentTypeError(f"must be a positive integer, got {value!r}")
    return number


def _reopen_command(args) -> str:
    """The command that returns to this database conversation, printed when the CLI exits."""
    command = f"python -m agent --session-id {shlex.quote(args.session_id)}"
    if args.session_db != Path("sessions.db"):
        command += f" --session-db {shlex.quote(str(args.session_db))}"
    return command


def _session_command(args, session, words: list[str], subagents: Subagents | None):
    """/session lists the database's conversations; /session ID, or the start of one, switches to it,
    and /session new starts one. Returns the session the chat continues with."""
    if not isinstance(session, SQLiteSession):
        print("/session needs a database; this chat is stored in --session FILE.", file=sys.stderr)
        return session
    conversations = session.conversations()
    if not words:
        print(f"Session: {session.session_id} ({args.session_db})")
        others = [entry for entry in conversations if entry[0] != session.session_id]
        for id, count, first in others[:LISTED_SESSIONS]:
            print(f"  {id[:12]}  {count} messages  {_brief(first.get('content') or '', 60)}")
        if len(others) > LISTED_SESSIONS:
            print(f"  ... and {len(others) - LISTED_SESSIONS} older")
        return session
    if len(words) > 1:
        print("/session takes one ID, or new.", file=sys.stderr)
        return session
    waiting = subagents.unreported() if subagents is not None else []
    if waiting:  # their results belong to this conversation
        print(f"Subagent{'s' if len(waiting) > 1 else ''} {', '.join(waiting)} report to this conversation "
              "with its next request; wait for them, or /cancel them and send a message, before switching.",
              file=sys.stderr)
        return session
    if words[0] == "new":
        target = uuid4().hex
    else:
        ids = [entry[0] for entry in conversations]
        matches = [words[0]] if words[0] in ids else [id for id in ids if id.startswith(words[0])]
        if len(matches) != 1:
            print(f"No conversation in {args.session_db} starts with {words[0]}." if not matches else
                  f"{words[0]} starts {len(matches)} conversations; type more of the ID.", file=sys.stderr)
            return session
        target = matches[0]
    if target == session.session_id:
        print("This is the current conversation.")
        return session
    switched = SQLiteSession(args.session_db, target)  # a stored conversation that fails validation raises here
    session.close()
    args.session_id = target
    print(f"Session: {target} ({len(switched.get_items())} messages)")
    return switched


def _open_session(args):
    for path in (args.session, args.session_db):
        if path is not None and not path.parent.is_dir():
            raise ValueError("session parent directory must already exist")
    if args.session_db is not None:
        return SQLiteSession(args.session_db, args.session_id)
    if args.session is not None and args.session.exists():
        return JSONSession.load(args.session)
    return JSONSession()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m agent",
        description="Chat with the agent and its registered tools.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=("Interactive commands:\n"
                "  /help    Show startup options and chat commands.\n"
                "  /resume  Continue an unfinished request after a handled failure.\n"
                "  /compact Summarize older history now; it is also done near the context limit.\n"
                "  /cancel  Stop every running subagent (with --subagents); the agent hears it next.\n"
                "  /session List the conversations in the database; /session ID switches to one\n"
                "           (the start of its ID is enough), /session new starts one.\n"
                "  /exit    Exit the chat.\n\n"
                "Tool calls that need approval ask 'Approve tool N? [y/N]'; only y or yes runs them.\n\n"
                "Start a line with a space to send it as a message even if it looks like a command;\n"
                "slash paths such as /etc/hosts are sent as messages.\n"
                "Ctrl+D or Ctrl+C at the prompt exits. Ctrl+C during a request stops it and returns\n"
                "to the prompt: completed steps are kept, a tool call it cut short is recorded as\n"
                "interrupted, and /resume continues the request. Subagents keep running; /cancel\n"
                "stops them, and exiting does too."),
    )
    parser.add_argument("--model", help="override OPENROUTER_MODEL")
    parser.add_argument("--tools", type=Path, help="replace the default tool registration file")
    parser.add_argument("--system-prompt", type=Path, help="replace the default system prompt file")
    storage = parser.add_mutually_exclusive_group()
    storage.add_argument("--session", type=Path,
                         help="load a JSON snapshot and save it after each request")
    storage.add_argument("--session-db", type=Path,
                         help="store each completed step in this SQLite database (default: sessions.db)")
    parser.add_argument("--session-id",
                        help="conversation to reopen in the database (default: a new ID each start)")
    parser.add_argument("--max-turns", type=_positive_int, default=10,
                        help="maximum model requests per user input (default: 10)")
    parser.add_argument("--context-window", type=_positive_int,
                        help="model context size in tokens: when the API cannot report it, or to fix it "
                             "for a router, whose own listing is used before its first answer")
    parser.add_argument("--sandbox", choices=["auto", "bwrap", "seatbelt", "docker", "none"], default="auto",
                        help="where run_command runs; none asks before every command (default: auto)")
    parser.add_argument("--workspace", type=Path, default=Path("."),
                        help="directory commands start in (default: the current directory)")
    parser.add_argument("--write", action="store_true",
                        help="let commands write to the workspace, except .git and other protected paths")
    parser.add_argument("--network", action="store_true",
                        help="let commands reach the network; each command then needs approval")
    parser.add_argument("--allow-domain", action="append", default=[], metavar="DOMAIN",
                        help="let commands reach DOMAIN (or *.DOMAIN for its subdomains) through a proxy, "
                             "without approval; repeatable; bwrap and seatbelt only")
    parser.add_argument("--deny-read", action="append", default=[], type=Path, metavar="PATH",
                        help="keep commands from reading or writing PATH, such as ~/.ssh; repeatable")
    parser.add_argument("--mcp", type=Path, metavar="FILE",
                        help="start or connect to the stdio and HTTP MCP servers listed in FILE "
                             "({\"mcpServers\": {...}}, as in .mcp.json) and offer their tools; each call needs "
                             "approval unless a server is trusted")
    parser.add_argument("--subagents", action="store_true",
                        help="let the agent start background copies of itself with spawn_agent, and wait for or "
                             "cancel them; they cannot ask for approval, so they get no tool that always needs it")
    parser.add_argument("--docker-image", default=DEFAULT_DOCKER_IMAGE,
                        help=f"image for --sandbox docker (default: {DEFAULT_DOCKER_IMAGE})")
    args = parser.parse_args(argv)
    if args.session is not None and args.session_id is not None:
        parser.error("--session-id cannot be used with --session")
    if args.session is None:
        if args.session_db is None:
            args.session_db = Path("sessions.db")
        if args.session_id is None:
            args.session_id = uuid4().hex

    session = sandbox = subagents = mcp = None
    saved = False
    try:
        load_env()
        agent = Agent.from_files(model=args.model, tools_path=args.tools,
                                 system_prompt_path=args.system_prompt, context_window=args.context_window)
        if shell_command.AVAILABLE:
            policy = Policy(args.workspace.resolve(), writable=args.write, network=args.network,
                            domains=tuple(args.allow_domain),
                            deny_read=tuple(path.expanduser().absolute() for path in args.deny_read))
            sandbox = choose(args.sandbox, docker_image=args.docker_image)
            agent.tools = ToolRegistry([*agent.tools, shell_command.command_tool(sandbox, policy)])
            print(_sandbox_status(sandbox, policy))
        else:
            print("run_command is not available on Windows.")
        if args.mcp is not None:
            mcp = McpServers.from_file(args.mcp).start()
            agent.tools = ToolRegistry([*agent.tools, *mcp.tools()])
            for server in mcp.servers:
                print(f"MCP server {server.name}: {len(server.tools())} tools"
                      + ("" if server.trusted else "; each call needs approval"))
        if args.subagents:
            # a child cannot ask for approval, so a tool that always needs it would only be rejected
            usable = ToolRegistry([tool for tool in agent.tools if tool.needs_approval is not True])
            child = Agent(model=agent.model, tools=usable, system_prompt=agent.system_prompt,
                          context_window=args.context_window)
            subagents = Subagents([Subagent("general", "a copy of you with the same tools, for a separate task",
                                            child)], max_turns=args.max_turns, on_finish=_announce)
            agent = Agent(model=agent.model, tools=agent.tools, system_prompt=agent.system_prompt,
                          context_window=args.context_window, subagents=subagents)
        session = _open_session(args)
        if isinstance(session, SQLiteSession):
            print(f"Session: {session.session_id} ({args.session_db})")
        print("Enter a message. Type /help for commands.")
        while True:
            try:
                line = input("You> ")
            except EOFError:
                print()
                return 0
            prompt = line.strip()
            if not prompt:
                continue
            command = _command(line)
            if command == "/help":
                parser.print_help()
                continue
            if command == "/exit":
                return 0
            if command == "/cancel":
                if subagents is None:
                    print("No subagents: start with --subagents to use them.", file=sys.stderr)
                else:
                    stopped = subagents.cancel_all()
                    print(f"Cancelled {', '.join(stopped)}." if stopped else "No subagent is running.")
                continue
            if command is not None and command.split()[0] == "/session":
                try:
                    session = _session_command(args, session, command.split()[1:], subagents)
                except (ValueError, sqlite3.Error) as error:
                    print(f"Error: {error}", file=sys.stderr)
                continue
            if command is not None and command not in ("/resume", "/compact"):
                if command.split()[0] in COMMANDS:
                    print(f"{command.split()[0]} takes no arguments.", file=sys.stderr)
                else:
                    print(f"Unknown command: {command}. Type /help for commands, "
                          "or start the line with a space to send it as a message.", file=sys.stderr)
                continue
            try:
                if command == "/compact":
                    print("Context compacted." if agent.compact(session) else "Nothing to compact.")
                else:
                    display = _Display()
                    if command == "/resume":
                        events = agent.resume_stream(session, max_turns=args.max_turns, approve=display.approve)
                    else:
                        events = agent.run_stream(prompt, session=session, max_turns=args.max_turns,
                                                  approve=display.approve)
                    result = display.show(events)
                    if result.compacted:
                        print("(Older history was summarized to stay within the context window.)")
            except (APIError, AgentError, ValueError, sqlite3.Error) as error:
                print(f"Error: {error}", file=sys.stderr)
                if isinstance(error, ContextLimitExceeded):
                    print("Completed steps are kept: use /compact, then /resume to continue.", file=sys.stderr)
            except KeyboardInterrupt as interrupt:
                if command == "/compact":
                    print("Interrupted; nothing was compacted.", file=sys.stderr)
                else:
                    _show_interrupted(display, interrupt)
                    last = next((item for item in reversed(session.get_items()) if item["role"] != "compaction"), None)
                    if last and last["role"] in ("user", "tool"):
                        print("Interrupted. Completed steps are kept; /resume continues the request.", file=sys.stderr)
                    elif last:
                        print("Compaction interrupted. The answer is kept.", file=sys.stderr)
                    else:
                        print("Interrupted.", file=sys.stderr)
                running = subagents.running() if subagents is not None else []
                if running:
                    print(f"{len(running)} subagent{'s' if len(running) > 1 else ''} still running "
                          f"({', '.join(running)}); /cancel stops them.", file=sys.stderr)
            if args.session is not None:
                try:
                    session.save(args.session)
                except OSError as error:
                    print(f"Error: cannot save {args.session}: {error}", file=sys.stderr)
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        return 130
    except (APIError, McpError, OSError, ValueError, sqlite3.Error) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    finally:
        if subagents is not None:
            subagents.on_finish = None  # no next request will receive what they report now
            subagents.close()  # before the sandbox and the MCP servers, which they use
        if mcp is not None:
            mcp.close()
        if isinstance(session, SQLiteSession):
            try:
                saved = bool(session.get_items())
            except sqlite3.Error:
                pass
            session.close()
        if sandbox is not None:
            sandbox.close()
        if saved:  # last, so it stays on screen
            print(f"To return to this conversation, run: {_reopen_command(args)}")


if __name__ == "__main__":
    raise SystemExit(main())
