"""The command line, `python -m agent`: it assembles an agent from its options and chats, or with `--events`
runs one request for a program that drives it."""

import argparse
import contextlib
from dataclasses import dataclass, replace
import json
import os
from pathlib import Path
import re
import shlex
import sqlite3
import sys
import threading
from typing import Callable
from uuid import uuid4

from agent import (APIError, Agent, AgentError, AgentResult, ContextLimitExceeded, Extension, Hook, JSONSession,
                   Session,
                   SQLiteSession, ToolRegistry, load_env)
from agent.messages import estimate_tokens
from agent.ext.memory.memory import Memory
from agent.ext.scale.skills import Catalog
from agent.ext.agents.subagents import Subagent, Subagents
from agent.model import DEFAULT_MODEL, Client, extract_response, read_limits
from agent.model.client import known_limits
from agent.runtime import PROJECT_FILE, join_project_instructions, load_system_prompt, project_instructions
from agent.tools import DEFAULT_TOOLS_PATH
from agent.mcp import McpError, McpServers, ToolCache
from agent.tools.shell import command as shell_command
from agent.tools.shell.sandbox import DEFAULT_DOCKER_IMAGE, Policy, Sandbox, choose

try:
    import readline  # input() gains line editing and history once readline is loaded
except ImportError:  # unavailable on Windows
    readline = None


COMMANDS = ("/help", "/resume", "/compact", "/cancel", "/session", "/prompt", "/exit")
LISTED_SESSIONS = 10  # conversations /session lists
FLUSH_AT = 0.7  # share of the context window at which --memory reminds the model to save, below compact_at
AUTO_SEARCH_AT = 10  # percent of the context window MCP tool definitions may fill upfront with --mcp-tool-search auto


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
    """Print the results an interrupted batch recorded without result events: the run's last batch."""
    messages = interrupt.run.messages if getattr(interrupt, "run", None) is not None else []
    start = next((index for index in reversed(range(len(messages))) if messages[index]["role"] == "assistant"),
                 len(messages))
    for message in messages[start + 1:]:
        if message["role"] == "tool" and message["tool_call_id"] in display.tools:
            number, name = display.tools.pop(message["tool_call_id"])
            print(f"[tool {number}] {name} -> {_brief(message['content'])}")


def _announce(record: dict) -> None:
    """Called from a subagent's thread when it stops, possibly while the prompt waits for input."""
    print(f"\n(Subagent {record['id']} {record['status']}; the agent receives its result with its next "
          "request.)", file=sys.stderr, flush=True)


def _announce_question(setup: "_Setup", id: str, call: dict) -> None:
    """Called from a subagent's thread when one of its calls waits for approval."""
    when = ("press Enter to answer" if setup.idle else
            "you are asked when the agent waits for it or before its next request")
    print(f"\n(Subagent {id} asks to run {call['function']['name']}; {when}.)", file=sys.stderr, flush=True)


def _elicit(server: str, params: dict) -> dict:
    """Fill in a form an MCP server asks for, field by field, in the main thread; a subagent's thread cannot
    ask, so it declines. Ctrl+D cancels."""
    if threading.current_thread() is not threading.main_thread():
        return {"action": "decline"}
    schema = params.get("requestedSchema") if isinstance(params.get("requestedSchema"), dict) else {}
    fields = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    required = set(schema.get("required") or [])
    print(f"\n[{server}] {params.get('message') or 'The server asks for input.'}")
    try:
        if input("Answer it? [y/N] ").strip().lower() not in ("y", "yes"):
            return {"action": "decline"}
        content = {}
        for name, field in fields.items():
            field = field if isinstance(field, dict) else {}
            kind, choices = field.get("type", "string"), field.get("enum")
            hint = "/".join(map(str, choices)) if isinstance(choices, list) else kind
            while True:
                text = input(f"  {field.get('title') or name} ({hint}{'' if name in required else ', optional'}): ")
                if not text.strip() and name not in required:
                    break
                try:
                    content[name] = _form_value(text.strip(), kind)
                    break
                except ValueError:
                    print(f"  Enter a {kind}.")
    except EOFError:
        print()
        return {"action": "cancel"}
    return {"action": "accept", "content": content}


def _sampler(model: str):
    """Let an MCP server use the model, once the person agrees in the main thread; text messages only."""
    def sample(server: str, params: dict) -> dict:
        if threading.current_thread() is not threading.main_thread():
            raise McpError("a subagent cannot ask whether a server may use the model")
        messages = [{"role": "system", "content": params["systemPrompt"]}] if isinstance(
            params.get("systemPrompt"), str) else []
        for message in params.get("messages") or []:
            content = message.get("content") if isinstance(message, dict) else None
            text = content.get("text") if isinstance(content, dict) and content.get("type") == "text" else None
            if not isinstance(text, str):
                raise McpError("the server asked the model about more than text, which this client does not send")
            messages.append({"role": "assistant" if message.get("role") == "assistant" else "user", "content": text})
        print(f"\n[{server}] asks to use the model:")
        for message in messages:
            print(f"  {message['role']}: {_brief(message['content'], 200)}")
        try:
            agreed = input("Let it? [y/N] ").strip().lower() in ("y", "yes")
        except EOFError:
            agreed = False
        if not agreed:
            raise McpError(f"the person did not let MCP server {server} use the model")
        limit = params.get("maxTokens") if type(params.get("maxTokens")) is int else None
        answer = extract_response(Client().chat(messages, model, **({"max_tokens": limit} if limit else {})))
        return {"role": "assistant", "content": {"type": "text", "text": answer["content"] or ""},
                "model": answer["model"] or model,
                "stopReason": "maxTokens" if answer["finish_reason"] == "length" else "endTurn"}
    return sample


def _form_value(text: str, kind: str):
    if kind == "integer":
        return int(text)
    if kind == "number":
        return float(text)
    if kind == "boolean":
        if text.lower() not in ("true", "false", "yes", "no", "y", "n"):
            raise ValueError(text)
        return text.lower() in ("true", "yes", "y")
    return text


def _approve_for_child(id: str, call: dict) -> bool:
    """Ask, in the main thread, whether a subagent's call may run; only y or yes approves."""
    function = call["function"]
    print(f"\n[{id}] {function['name']}({function['arguments']})")
    try:
        answer = input(f"Approve {id}'s call? [y/N] ")
    except EOFError:
        print()
        return False
    return answer.strip().lower() in ("y", "yes")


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


def _count(listing, noun: str) -> str:
    """How many `listing()` gives, as "2 tools"; a server that cannot list them still starts."""
    try:
        number = len(listing())
    except McpError:
        return f"{noun}s unavailable"
    return f"{number} {noun}{'' if number == 1 else 's'}"


def _positive_int(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        number = 0
    if number < 1:
        raise argparse.ArgumentTypeError(f"must be a positive integer, got {value!r}")
    return number


def _reopen_command(args) -> str:
    """The command that returns to this database conversation, printed when the CLI exits. It starts as this chat did:
    through uv, whose `run` sets UV for the program it starts, or else with the same interpreter."""
    python = "uv run python" if "UV" in os.environ else shlex.quote(sys.executable)
    command = f"{python} -m agent --session-id {shlex.quote(args.session_id)}"
    if args.session_db != Path("sessions.db"):
        command += f" --session-db {shlex.quote(str(args.session_db))}"
    return command


def _session_command(args, session, words: list[str], subagents: Subagents | None,
                     before_switch: Callable[[Session], None] = lambda session: None):
    """/session lists the database's conversations; /session ID, or the start of one, switches to it,
    and /session new starts one; `before_switch(session)` runs before the current one closes. Returns the
    session the chat continues with."""
    if not isinstance(session, SQLiteSession):
        print("/session needs a database; this chat is stored in --session FILE.", file=sys.stderr)
        return session
    conversations = session.conversations()
    if not words:
        print(f"Session: {session.session_id} ({args.session_db})")
        others = [entry for entry in conversations if entry[0] != session.session_id]
        for id, count, first in others[:LISTED_SESSIONS]:
            print(f"  {id}  {count} messages  {_brief(first.get('content') or '', 60)}")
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
    before_switch(session)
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
    parser = _parser()
    args = _parse(parser, argv)
    if args.events:
        return _events(args)
    # A pasted byte that is not UTF-8 must not end the chat, nor a character the terminal cannot show lose an answer.
    for stream, errors in ((sys.stdin, "replace"), (sys.stdout, "backslashreplace")):
        if hasattr(stream, "reconfigure"):  # a StringIO in its place has none
            stream.reconfigure(errors=errors)
    setup = _Setup()
    try:
        load_env()
        agent = _assemble(args, setup)
        setup.session = _open_session(args)
        if isinstance(setup.session, SQLiteSession):
            print(f"Session: {setup.session.session_id} ({args.session_db})")
            if args.continues and not setup.session.get_log():
                print(f"New conversation: {args.session_db} holds none with this ID. /session lists those it holds.")
        _chat(parser, args, agent, setup)
        return 0
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        return 130
    except (APIError, McpError, OSError, ValueError, sqlite3.Error) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    finally:
        if setup.close():  # last, so it stays on screen
            print(f"To return to this conversation, run: {_reopen_command(args)}")


def _events(args: argparse.Namespace) -> int:
    """Run one request for a program that drives this agent: the prompt is standard input, and standard output
    holds one JSON event on each line.

        {"type": "session", "session_id": ...}                    first; `--session-id` with it continues the session
        {"type": "message", "text": ...}                          what the model said before a tool call or the end
        {"type": "tool_call", "id": ..., "name": ..., "arguments": ...}
        {"type": "tool_result", "id": ..., "content": ...}
        {"type": "result", "status": "completed", "answer": ...}  last, or "failed" with "error"

    No one is asked anything: a tool call that needs approval is rejected. What the chat would print goes to
    standard error. The prompt is read as UTF-8, whatever the locale. Settings come from the environment alone:
    the directory the command runs in is a worker's, and its `.env` is not read.

    Returns 0 when completed and 1 when failed: for a model or tool error, for no prompt, for a `--session-id`
    that the file of sessions does not hold, both before any `session` event, and when the reader closed
    standard output. An interrupt ends with 130 and no result event, and the steps completed by then stay in
    the session.
    """
    events, setup, said = sys.stdout, _Setup(), []

    def emit(**event) -> None:
        print(json.dumps(event), file=events, flush=True)

    def message() -> None:
        if text := "".join(said).strip():
            emit(type="message", text=text)
        said.clear()

    try:
        return _run_events(args, setup, emit, message, said)
    except BrokenPipeError:  # the reader is gone: no event reaches it, and the exit must not write once more
        with contextlib.suppress(OSError, ValueError):
            os.dup2(os.open(os.devnull, os.O_WRONLY), events.fileno())
        return 1


def _run_events(args: argparse.Namespace, setup: "_Setup", emit, message, said: list) -> int:
    """The one request of `_events`, with standard output kept for its events."""
    with contextlib.redirect_stdout(sys.stderr):
        try:
            agent = _assemble(args, setup)
            prompt = sys.stdin.buffer.read().decode("utf-8").strip()  # as the driver wrote it
            if not prompt:
                raise ValueError("no prompt on standard input")
            setup.session = session = _open_session(args)
            if args.continues and not session.get_log():  # nothing to go on from: not a new conversation in silence
                raise ValueError(f"no session {args.session_id} in {args.session_db}")
            emit(type="session", session_id=session.session_id)
            for event in agent.run_stream(prompt, session=session, max_turns=args.max_turns,
                                          approve=lambda call: False):
                if event["type"] == "content":
                    said.append(event["text"])
                elif event["type"] == "tool_call":
                    message()
                    function = event["call"]["function"]
                    emit(type="tool_call", id=event["call"]["id"], name=function["name"],
                         arguments=function["arguments"])
                elif event["type"] == "tool_result":
                    emit(type="tool_result", id=event["message"]["tool_call_id"], content=event["message"]["content"])
                elif event["type"] == "done":
                    message()
                    answer = event["result"].content
            emit(type="result", status="completed", answer=answer)
            try:
                agent.apply_pending_compaction(session)
            except (AgentError, OSError, sqlite3.Error) as error:  # the answer is out: the request did not fail
                print(f"Warning: a summary was not saved: {error}", file=sys.stderr)
            return 0
        except KeyboardInterrupt:
            return 130
        except (APIError, AgentError, McpError, OSError, ValueError, sqlite3.Error) as error:
            emit(type="result", status="failed", error=str(error))
            return 1
        finally:
            setup.close()


# ---- startup: options, then the agent they describe ----

def _parser() -> argparse.ArgumentParser:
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
                "  /prompt  List the MCP servers' prompts (with --mcp); /prompt SERVER:NAME KEY=VALUE...\n"
                "           sends one, filled in, as your message.\n"
                "  /exit    Exit the chat.\n\n"
                "Tool calls that need approval ask 'Approve tool N? [y/N]'; only y or yes runs them.\n\n"
                "Start a line with a space to send it as a message even if it looks like a command;\n"
                "slash paths such as /etc/hosts are sent as messages.\n"
                "Ctrl+D or Ctrl+C at the prompt exits. Ctrl+C during a request stops it and returns\n"
                "to the prompt: completed steps are kept, a tool call it cut short is recorded as\n"
                "interrupted, and /resume continues the request. Subagents keep running; /cancel\n"
                "stops them, and exiting does too."),
    )
    parser.add_argument("--summary-model", help="model for transcript summaries; defaults to --model")
    parser.add_argument("--model", help="override OPENROUTER_MODEL")
    parser.add_argument("--tools", type=Path, help="replace the default tool registration file")
    parser.add_argument("--system-prompt", type=Path, help="replace the default system prompt file")
    parser.add_argument("--project-instructions", action=argparse.BooleanOptionalAction, default=True,
                        help=f"add the workspace's {PROJECT_FILE} to the system prompt (default); it speaks with "
                             f"the system prompt's authority, so --no-project-instructions leaves out the file of a "
                             f"repository you do not trust")
    storage = parser.add_mutually_exclusive_group()
    storage.add_argument("--session", type=Path,
                         help="load a JSON snapshot and save it after each request")
    storage.add_argument("--session-db", type=Path,
                         help="store each completed step in this SQLite database (default: sessions.db)")
    parser.add_argument("--session-id",
                        help="conversation to reopen in the database, or to start there when it holds none with "
                             "this ID (default: a new ID each start)")
    parser.add_argument("--events", action="store_true",
                        help="run one request, read from standard input, and print it as JSON events, one on each "
                             "line, for a program that drives this agent; a tool call that needs approval is rejected")
    parser.add_argument("--max-turns", type=_positive_int, default=10,
                        help="maximum model requests per user input (default: 10)")
    parser.add_argument("--models", type=Path, metavar="FILE",
                        help="per-model limits that replace what the API lists: {\"version\": 1, \"models\": "
                             "{id: {\"context_window\", \"max_input\", \"max_output\"}}} "
                             "(default: config/models.json when it exists)")
    parser.add_argument("--context-window", type=_positive_int,
                        help="model context size in tokens: when the API cannot report it, or to fix it "
                             "for a router, whose own listing is used before its first answer")
    parser.add_argument("--compact-while-running", action="store_true",
                        help="summarize older history in the background near the context limit, and keep "
                             "working with the current context until the summary is ready")

    parser.add_argument("--summarize-with-prefix", action="store_true",
                        help="request summaries of older history as the last request plus an instruction, "
                             "for providers that cache prompt prefixes")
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
                             "({\"mcpServers\": {...}}, as in .mcp.json) and offer their tools, kept current when "
                             "a server's list changes, and their resources; each tool call needs approval unless a "
                             "server is trusted")
    parser.add_argument("--mcp-tool-search", type=_search_mode, default="on", metavar="MODE",
                        help="for MCP servers whose always_load is not set: on (default) finds their tools by "
                             "search; off loads them all upfront; auto loads them upfront while their definitions "
                             f"fit in {AUTO_SEARCH_AT}%% of the context window, auto:N in N%%, and searches beyond")
    parser.add_argument("--no-mcp-tool-search", dest="mcp_tool_search", action="store_const", const="off",
                        help="the same as --mcp-tool-search off")
    parser.add_argument("--mcp-always", action="append", default=[], metavar="NAME",
                        help="keep this qualified MCP tool name loaded without search; repeatable; requires --mcp")
    parser.add_argument("--mcp-cache", type=Path, metavar="FILE", default=_cache_home() / "mcp-tools.json",
                        help="keep the tool lists of MCP servers with lazy_start in FILE, so that next time they "
                             "start only when a call needs them (default: %(default)s)")
    parser.add_argument("--memory", type=Path, metavar="FILE",
                        help="keep facts between conversations in FILE: the agent saves them with remember, "
                             "after you approve each, drops them with forget, and sees them in every request")
    parser.add_argument("--subagents", action="store_true",
                        help="let the agent start background copies of itself with spawn_agent, and wait for or "
                             "cancel them; their calls that need approval are asked here, while the agent waits "
                             "for them, before its next request, or when you press Enter")
    parser.add_argument("--docker-image", default=DEFAULT_DOCKER_IMAGE,
                        help=f"image for --sandbox docker (default: {DEFAULT_DOCKER_IMAGE})")
    return parser


def _search_mode(text: str) -> str:
    """on, off, auto or auto:N for N from 0 to 100, as --mcp-tool-search takes it."""
    if text in ("on", "off", "auto") or re.fullmatch(r"auto:(100|[1-9]?[0-9])", text):
        return text
    raise argparse.ArgumentTypeError("use on, off, auto or auto:N, N a percentage from 0 to 100")


def _cache_home() -> Path:
    """Where this program keeps what it may lose: $XDG_CACHE_HOME, else ~/.cache, then its own folder."""
    return Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "agent-infra-cookbook"


def _parse(parser: argparse.ArgumentParser, argv: list[str] | None) -> argparse.Namespace:
    args = parser.parse_args(argv)
    if args.mcp_always and args.mcp is None:
        parser.error("--mcp-always requires --mcp")
    if args.mcp_always and args.mcp_tool_search == "off":
        parser.error("--mcp-always requires MCP tool search")
    if args.session is not None and args.session_id is not None:
        parser.error("--session-id cannot be used with --session")
    if args.events and (args.session is not None or args.subagents):
        parser.error("--events cannot be used with --session or --subagents")
    args.continues = args.session_id is not None  # a session the caller names, not one made here
    if args.session is None:
        if args.session_db is None:
            args.session_db = Path("sessions.db")
        if args.session_id is None:
            args.session_id = uuid4().hex
    return args


@dataclass
class _Setup:
    """What the chat started and must close: subagents first, since they use the sandbox and the servers."""

    sandbox: Sandbox | None = None
    mcp: McpServers | None = None
    subagents: Subagents | None = None
    session: Session | None = None
    idle: bool = False  # the chat waits for the next line, so only Enter asks a subagent's question

    def close(self) -> bool:
        """Close everything; return whether a database conversation was stored, to print its command."""
        if self.subagents is not None:
            self.subagents.on_finish = None  # no next request will receive what they report now
            self.subagents.close()
        if self.mcp is not None:
            self.mcp.close()
        stored = False
        if isinstance(self.session, SQLiteSession):
            try:
                stored = bool(self.session.get_items())
            except sqlite3.Error:
                pass
            self.session.close()
        if self.sandbox is not None:
            self.sandbox.close()
        return stored


def _assemble(args: argparse.Namespace, setup: _Setup) -> Agent:
    """The agent the options describe: the registered tools, run_command, MCP tools, memory and subagents."""
    system_prompt = load_system_prompt(args.system_prompt)
    if args.project_instructions:  # read once, so every request starts with the same text for the prompt cache
        instructions = project_instructions(args.workspace)
        system_prompt = join_project_instructions(system_prompt, instructions)
        if instructions:
            print(f"Project instructions: {args.workspace.resolve() / PROJECT_FILE} joins the system prompt")
    client = Client(limits=read_limits(args.models))
    model = args.model or os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
    tools = list(ToolRegistry.from_file(args.tools if args.tools is not None else DEFAULT_TOOLS_PATH))
    if shell_command.AVAILABLE:
        policy = Policy(args.workspace.resolve(), writable=args.write, network=args.network,
                        domains=tuple(args.allow_domain),
                        deny_read=tuple(path.expanduser().absolute() for path in args.deny_read))
        setup.sandbox = choose(args.sandbox, docker_image=args.docker_image)
        unsaved = None
        try:
            tool = shell_command.command_tool(setup.sandbox, policy, save_output=True)
        except (OSError, ValueError) as error:  # the workspace has no room for saved output, or hides it
            tool = shell_command.command_tool(setup.sandbox, policy)  # a policy refused for itself raises again
            unsaved = error
        tools.append(tool)
        print(_sandbox_status(setup.sandbox, policy))
        if unsaved is not None:
            print(f"Long command output is cut without being saved: {unsaved}.")
    else:
        print("run_command is not available on Windows.")
    hooks, extensions = [], []
    if args.mcp is not None:
        roots = [{"uri": args.workspace.resolve().as_uri(), "name": "workspace"}]
        setup.mcp = McpServers.from_file(args.mcp, elicit=_elicit, sample=_sampler(model), roots=roots,
                                         cache=ToolCache(args.mcp_cache)).start()
        loaded, searched = _split_mcp(args, model, client, setup.mcp)
        extensions.append(_McpTools(setup.mcp, loaded))
        if searched:
            # Each server is a group: the model is told which servers have tools to search, not the tools.
            upfront = {tool.name for tool in setup.mcp.tools(loaded)}
            catalog = Catalog(lambda: setup.mcp.tools(searched),
                              always=[name for name in args.mcp_always if name not in upfront], groups={
                                  server.name: str((server.server_info or {}).get("title") or "")
                                  for server in searched})
            extensions.append(catalog)
            print(f"MCP tool schemas: on demand; {len(catalog.always)} always loaded" if not loaded else
                  f"MCP tool schemas: upfront for {', '.join(s.name for s in loaded)}; on demand for "
                  f"{', '.join(s.name for s in searched)}; {len(catalog.always)} always loaded")
        for server in setup.mcp.servers:
            if server.waiting:  # counting its resources and prompts would start it
                print(f"MCP server {server.name}: {_count(server.tools, 'tool')} from the cache; it starts on its "
                      "first call" + ("" if server.trusted else "; each tool call needs approval"))
                continue
            counts = ", ".join(_count(found, kind) for found, kind in (
                (server.tools, "tool"), (server.resources, "resource"), (server.prompts, "prompt")))
            print(f"MCP server {server.name}: {counts}" + ("" if server.trusted else "; each tool call needs approval"))
    if args.memory is not None:
        memory = Memory(args.memory, needs_approval=True)
        extensions.append(memory)
        hooks.append(memory.flush_reminder(FLUSH_AT))
        print(f"Memory {args.memory}: {len(memory.facts())} saved; each save needs approval; "
              f"a reminder to save comes at {FLUSH_AT:.0%} of the context window")
    settings = {"model": model, "system_prompt": system_prompt, "context_window": args.context_window,
                "client": client, "summary_model": args.summary_model,
                "compact_while_running": args.compact_while_running,
                "summarize_with_prefix": args.summarize_with_prefix, "hooks": hooks, "extensions": extensions}
    if args.subagents:
        child = Agent(tools=tools, **settings)
        setup.subagents = Subagents([Subagent("general", "a copy of you with the same tools, for a separate task",
                                              child)], max_turns=args.max_turns, on_finish=_announce,
                                    approve=_approve_for_child,
                                    on_ask=lambda id, call: _announce_question(setup, id, call))
        return Agent(tools=[*tools, *setup.subagents.tools()], inbox=setup.subagents.finished, **settings)
    return Agent(tools=tools, **settings)


def _split_mcp(args: argparse.Namespace, model: str, client: Client, servers: McpServers) -> tuple[list, list]:
    """The MCP servers whose tools every request offers, and those found by search, as --mcp-tool-search says
    for servers that do not set always_load. With auto, decided once here from their definitions' size."""
    mode = args.mcp_tool_search
    if not mode.startswith("auto"):
        return servers.split(search=mode == "on")
    percent = int(mode.partition(":")[2] or AUTO_SEARCH_AT)
    window = args.context_window or known_limits(client, model).window
    if window is None:
        print(f"MCP tool schemas: the context window of {model} is unknown, so auto searches; "
              "--context-window gives it")
        return servers.split(search=True)
    budget = window * percent // 100
    tokens = estimate_tokens([tool.definition()
                              for tool in servers.tools([s for s in servers.servers if s.always_load is None])])
    print(f"MCP tool schemas: {tokens:,} tokens, " + (f"over {percent}% of the {window:,}-token window: on demand"
          if tokens > budget else f"within {percent}% of the {window:,}-token window: upfront"))
    return servers.split(budget=budget)


class _McpTools(Hook):
    """Before each request, the MCP servers' current tools: a server may announce a new list. The extension
    registers the tools of the `loaded` servers, which every request offers; a Catalog registers the others."""

    def __init__(self, servers: McpServers, loaded: list):
        self.servers, self.loaded = servers, loaded

    def extension(self):
        servers, loaded = self.servers, self.loaded
        class Refresh(Extension):
            name = "mcp"
            order = 10
            def tools(self, view):
                for server in servers.servers:
                    server.refresh()
                return [*servers.tools(loaded), *servers.resource_tools()]
        return Refresh()

    def before_request(self, request):
        return replace(request, tools=self.servers.update(request.tools))


# ---- the chat ----

def _chat(parser: argparse.ArgumentParser, args: argparse.Namespace, agent: Agent, setup: _Setup) -> None:
    """Read lines until /exit or the end of input: local commands here, the rest go to the model."""
    print("Enter a message. Type /help for commands.")
    while True:
        if setup.subagents is not None:
            try:
                setup.subagents.ask_pending()  # the questions children asked while the chat waited
            except KeyboardInterrupt:  # at a child's prompt: that call is rejected, the chat goes on
                print("\nRejected.", file=sys.stderr)
                continue
        try:
            setup.idle = True
            line = input("You> ")
        except EOFError:
            print()
            _store_pending_compaction(args, agent, setup.session)
            return
        finally:
            setup.idle = False
        if not line.strip():
            continue
        command = _command(line)
        if command == "/exit":
            _store_pending_compaction(args, agent, setup.session)
            return
        if command in (None, "/resume", "/compact"):
            _request(args, agent, setup, line.strip(), command)
        elif command.split()[0] == "/prompt":
            prompt = _mcp_prompt(setup, command)
            if prompt is not None:
                _request(args, agent, setup, prompt, None)
        else:
            _local(parser, args, agent, setup, command)


def _local(parser: argparse.ArgumentParser, args: argparse.Namespace, agent: Agent, setup: _Setup,
           command: str) -> None:
    """A command that never reaches the model: /help, /cancel, /session, or one this CLI does not know."""
    word, words = command.split()[0], command.split()[1:]
    if command == "/help":
        parser.print_help()
    elif command == "/cancel":
        if setup.subagents is None:
            print("No subagents: start with --subagents to use them.", file=sys.stderr)
        else:
            stopped = setup.subagents.cancel_all()
            print(f"Cancelled {', '.join(stopped)}." if stopped else "No subagent is running.")
    elif word == "/session":
        try:
            setup.session = _session_command(args, setup.session, words, setup.subagents,
                                             lambda old: _store_pending_compaction(args, agent, old))
        except (ValueError, sqlite3.Error) as error:
            print(f"Error: {error}", file=sys.stderr)
    elif word in COMMANDS:
        print(f"{word} takes no arguments.", file=sys.stderr)
    else:
        print(f"Unknown command: {command}. Type /help for commands, "
              "or start the line with a space to send it as a message.", file=sys.stderr)


def _mcp_prompt(setup: _Setup, command: str) -> str | None:
    """The text `/prompt SERVER:NAME KEY=VALUE...` sends; without a name, list the prompts and send nothing."""
    if setup.mcp is None:
        print("No MCP servers: start with --mcp FILE to use their prompts.", file=sys.stderr)
        return None
    try:
        words = shlex.split(command)[1:]
        if not words:
            listed = setup.mcp.prompts()
            for server, prompt in listed:  # as the server wrote it, which may be malformed
                arguments = prompt.get("arguments") if isinstance(prompt.get("arguments"), list) else []
                names = ", ".join(argument["name"] + ("" if argument.get("required") else "?")
                                  for argument in arguments
                                  if isinstance(argument, dict) and isinstance(argument.get("name"), str))
                print(f"  {server}:{prompt['name']}({names})  {prompt.get('description') or ''}".rstrip())
            if not listed:
                print("The MCP servers offer no prompts.")
            return None
        server, _, name = words[0].partition(":")
        if not name or not all("=" in word for word in words[1:]):
            raise ValueError("usage: /prompt SERVER:NAME KEY=VALUE...")
        messages = setup.mcp.get_prompt(server, name, dict(word.split("=", 1) for word in words[1:]))
    except (McpError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return None
    text = "\n\n".join(message["content"] if message["role"] == "user" else f"(assistant) {message['content']}"
                        for message in messages)
    print(f"Prompt {server}:{name}:\n{text}")
    return text


def _request(args: argparse.Namespace, agent: Agent, setup: _Setup, prompt: str, command: str | None) -> None:
    """Send a message, /resume or /compact; report a failure or an interrupt, then save a JSON session."""
    session, display = setup.session, _Display()
    try:
        if command == "/compact":
            print("Context compacted." if agent.compact(session) else "Nothing to compact.")
        else:
            if command == "/resume":
                events = agent.resume_stream(session, max_turns=args.max_turns, approve=display.approve)
            else:
                events = agent.run_stream(prompt, session=session, max_turns=args.max_turns, approve=display.approve)
            if display.show(events).compacted:
                print("(Older history was summarized to stay within the context window.)")
        agent.apply_pending_compaction(session)  # one that finished during the request, so the save holds it
    except (APIError, AgentError, ValueError, sqlite3.Error) as error:
        print(f"Error: {error}", file=sys.stderr)
        if isinstance(error, ContextLimitExceeded):
            print("Completed steps are kept: use /compact, then /resume to continue.", file=sys.stderr)
    except KeyboardInterrupt as interrupt:
        if command == "/compact":
            print("Interrupted; nothing was compacted.", file=sys.stderr)
        else:
            _show_interrupted(display, interrupt)
            last = next((item for item in reversed(session.get_items())
                         if item["role"] not in ("compaction", "branch_summary")), None)
            if last and last["role"] in ("user", "input", "notice", "tool"):
                print("Interrupted. Completed steps are kept; /resume continues the request.", file=sys.stderr)
            elif last:
                print("Compaction interrupted. The answer is kept.", file=sys.stderr)
            else:
                print("Interrupted.", file=sys.stderr)
        running = setup.subagents.running() if setup.subagents is not None else []
        if running:
            print(f"{len(running)} subagent{'s' if len(running) > 1 else ''} still running "
                  f"({', '.join(running)}); /cancel stops them.", file=sys.stderr)
    _save(args, session)


def _store_pending_compaction(args: argparse.Namespace, agent: Agent, session: Session) -> None:
    """Before leaving `session`, by exiting or switching, wait for a summary of its older history still being
    made, so that it is kept."""
    if not agent.has_pending_compaction(session):
        return
    try:
        print("Finishing the summary of older history... (Ctrl+C skips it)", flush=True)
        if agent.apply_pending_compaction(session, wait=True):
            _save(args, session)
    except KeyboardInterrupt:
        print("\nSkipped.", file=sys.stderr)
    except (APIError, AgentError, ValueError, sqlite3.Error) as error:
        print(f"Error: the summary was not stored: {error}", file=sys.stderr)


def _save(args: argparse.Namespace, session: Session) -> None:
    if args.session is not None:
        try:
            session.save(args.session)
        except OSError as error:
            print(f"Error: cannot save {args.session}: {error}", file=sys.stderr)
