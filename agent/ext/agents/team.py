"""Agent teams: a lead and named teammates that keep their conversations, message each other and share a task list.

The lead model gets five tools: `add_teammate` starts a named teammate on a task, `send_message` writes to one
member, `list_team` shows each teammate's status and claimed tasks, `create_task` adds to the shared task list,
and `shutdown_teammate` stops a teammate once its current run ends. A teammate gets `send_message` and the
Board's task tools, with its name bound by the host. It has no `add_teammate`, so the team stays flat.

Each teammate is a thread with its own Session, kept between runs. A run answers one input: the task the
teammate was added with, or the messages that woke it. Mail is pushed, not read. Before each model request
the loop's `inbox` takes the member's unacknowledged Board mail and stores it as `notice` entries whose sender
the host wrote. A message is acknowledged once the Session holds it, so a failed store offers it again and
none is stored twice. A message to a busy teammate waits for its next request; one to an idle teammate starts
its next run on the same Session. When a run ends, the lead's mailbox gets a notice with the run's answer.

A teammate's call that needs approval waits for the lead's thread, as a subagent's does; a message never
grants one. The team lives in this process: a restart loses its threads and Sessions, and the Board keeps only
tasks, claims and mail. ChildJournal (children.py) and ChildTree (child_tree.py) keep children across a
restart. See docs/phase21-agent-teams.md.
"""

import contextvars
from dataclasses import dataclass, field, replace
import json
import threading
import time
from typing import Callable

from agent.context.session import JSONSession
from agent.errors import APIError, AgentError, Cancelled
from agent.ext.agents.subagents import APPROVAL_WAIT, CLOSE_WAIT, POLL, Subagent
from agent.loop import Hook
from agent.messages import notice, truncate_middle, whole_characters
from agent.tools.registry import Tool, run_context

MESSAGE = "[Team message] "  # starts each notice that carries a member's message
IDLE = "[Teammate idle] "  # starts each notice the lead gets when a teammate's run ends
KEY = "team_mail"  # a delivered notice's record: the board, the mail id, the sender and the kind
MAX_TEXT = 4000  # characters in one message, the Board's mail limit
LEAD_TOOLS = ("add_teammate", "send_message", "list_team", "create_task", "shutdown_teammate")
MAIL_TOOLS = ("send_mail", "read_mail", "ack_mail")  # the Board's own mailbox, which delivery replaces
OWN_OPTIONS = ("session", "cancel", "inbox", "hooks", "approve")  # set for each run here


@dataclass
class _Question:
    """A teammate's call waiting for the lead's thread to ask about it."""

    member: str
    call: dict
    answered: threading.Event = field(default_factory=threading.Event)
    answer: bool | str = False


@dataclass
class _Member:
    name: str
    agent: str  # the name of its Subagent
    tools: list  # send_message and the Board's task tools, bound to this name
    context: object  # the lead's run context when it was added
    prompt: str | None  # the task it was added with, until its first run takes it
    session: JSONSession = field(default_factory=JSONSession)
    cancel: threading.Event = field(default_factory=threading.Event)
    status: str = "waiting"  # running; waiting: it has input and no free slot; idle; stopped
    stop: bool = False  # shutdown was asked: stop once the current run ends
    runs: int = 0
    usage: list = field(default_factory=list)
    compaction_usage: list = field(default_factory=list)
    mailbox: "_Mailbox | None" = None
    thread: threading.Thread | None = None

    def shown(self) -> str:
        return "stopping" if self.status == "running" and self.stop else self.status


class _Mailbox:
    """One member's Board mail, delivered into one Session as notices and acknowledged once the Session holds it."""

    def __init__(self, team: "Team", name: str, session):
        self.team, self.name, self.session = team, name, session
        self.woke: set[int] = set()  # mail the host stored to start a run, rather than the loop before a request

    def __call__(self) -> list[dict]:
        """The loop's inbox: a notice for each message the Session does not hold yet, oldest first."""
        return [self.team._entry(mail) for mail in self.settle()]

    def wake(self) -> bool:
        """Store the waiting mail, so that a resumed run answers it; whether there was any."""
        entries = self()
        if entries:
            self.session.add_items(entries)
            self.woke.update(entry[KEY]["mail"] for entry in entries)
        return bool(entries)

    def settle(self) -> list[dict]:
        """Acknowledge the mail the Session holds and record its delivery; return the mail it does not hold."""
        board = self.team.board
        waiting = board.mail(self.name)
        if not waiting:
            return []
        held = {entry[KEY]["mail"] for entry in self.session.get_items()
                if entry["role"] == "notice" and isinstance(entry.get(KEY), dict)
                and entry[KEY].get("board") == board.journal_id}
        for mail in waiting:
            if mail["id"] in held:
                board.ack(self.name, mail["id"])
                self.team._delivered(self.name, mail, "wake" if mail["id"] in self.woke else "request")
                self.woke.discard(mail["id"])
        return [mail for mail in waiting if mail["id"] not in held]


class _Join(Hook):
    """Adds a teammate's bound tools to each request, through the registry, so its execution policy holds."""

    def __init__(self, tools: list[Tool]):
        self.tools = tools

    def before_request(self, request):
        return replace(request, tools=request.tools.with_tools(self.tools))


class Team:
    """A lead and the teammates it adds, over one Board that holds their tasks and mail.

    The Board's workers are the names the team may use: `lead`, and one per teammate the lead adds. Each
    `Subagent` is a kind of teammate the lead may add, as `add_teammate(name, agent, task)`. Connect the lead
    with `tools()`, and run it with `run()`, which keeps it going while mail reaches it:

        team = Team(board, [Subagent("writer", "Drafts report sections", writer)])
        lead = Agent(tools=[*tools, *team.tools()])
        result = team.run(lead, "Prepare the July report", session=JSONSession())
        team.close()

    `max_teammates` bounds the teammates that have not stopped and `max_running` the runs at once; a teammate
    with input and no free slot waits. `max_turns` bounds each teammate run. `params` join every teammate run,
    such as `client`; the session, cancel event, inbox, hooks and approval are set here. `approve(name, call)`
    decides a teammate's call that needs approval, in the thread that runs the lead: only True approves, and a
    string is the reason the teammate's model gets. Without `approve` such calls are rejected.
    `on_deliver(record)` is called once per delivered message, from the recipient's thread.
    """

    def __init__(self, board, agents: list[Subagent], *, lead: str = "lead", max_teammates: int = 4,
                 max_running: int = 4, max_turns: int = 10, approve: Callable[[str, dict], bool | str] | None = None,
                 on_deliver: Callable[[dict], None] | None = None, **params):
        if lead not in board.workers:
            raise ValueError(f"the lead {lead!r} must be one of the board's workers")
        self.board, self.lead = board, lead
        self._joined = ("send_message", *(tool.name for tool in board.tools(lead) if tool.name not in MAIL_TOOLS))
        self._agents: dict[str, Subagent] = {}
        for spec in agents:
            if not spec.name or spec.name in self._agents:
                raise ValueError(f"teammate kinds need distinct nonempty names: {spec.name!r}")
            clash = {*LEAD_TOOLS, *self._joined} & {tool.name for tool in getattr(spec.agent, "tools", ())}
            if clash:
                raise ValueError(f"teammate kind {spec.name} has {', '.join(sorted(clash))}, which the team adds; "
                                 "a teammate cannot add teammates")
            self._agents[spec.name] = spec
        if not self._agents:
            raise ValueError("a team needs at least one kind of teammate")
        for name, value in (("max_teammates", max_teammates), ("max_running", max_running), ("max_turns", max_turns)):
            if value < 1:
                raise ValueError(f"{name} must be a positive integer")
        if set(params) & set(OWN_OPTIONS):
            raise ValueError(f"Team sets {', '.join(sorted(set(params) & set(OWN_OPTIONS)))} for each run")
        self.max_teammates, self.max_running, self.max_turns = max_teammates, max_running, max_turns
        self.approve, self.on_deliver, self.params = approve, on_deliver, params
        self.delivered: list[dict] = []  # every delivered message, in the order the recipients stored them
        self._members: dict[str, _Member] = {}
        self._questions: list[_Question] = []
        self._reports: set[int] = set()  # mail ids of the idle notices
        self._closed = False
        self._cond = threading.Condition()

    def tools(self) -> list[Tool]:
        """The lead's tools: add_teammate, send_message, list_team, create_task and shutdown_teammate."""
        names = sorted(self.board.workers - {self.lead})
        kinds = "; ".join(f"{spec.name}: {spec.description}" for spec in self._agents.values())
        def schema(properties: dict, required: list[str]) -> dict:
            return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}
        text = {"type": "string"}
        add = Tool("add_teammate", (
            "Add a named teammate and start it on a task. It keeps its conversation between tasks, sees only "
            f"what you write, and works on the shared task list. When one of its runs ends you get a "
            f"'{IDLE.strip()}' message with its answer. At most {self.max_teammates} teammates, "
            f"{self.max_running} running at once; teammates cannot add teammates. Kinds: {kinds}"),
            schema({"name": {"type": "string", "enum": names}, "agent": {"type": "string", "enum": list(self._agents)},
                    "task": {"type": "string", "description": "The complete task for the teammate"}},
                   ["name", "agent", "task"]), self.add)
        listed = Tool("list_team", "List the teammates: name, kind, status (running, stopping, waiting, idle or "
                      "stopped) and the ids of the tasks each one has claimed.", schema({}, []), self.list_team)
        create = Tool("create_task", (
            "Add a task to the shared task list and return its id and revision. `needs` lists tasks that must be "
            "completed first; a claim before then is refused. Adding a task wakes no one: message a teammate."),
            schema({"description": text, "needs": {"type": "array", "items": text}}, ["description"]),
            self.create_task)
        stop = Tool("shutdown_teammate", "Stop a teammate once its current run ends; an idle one stops now. "
                    "Mail it has not received stays undelivered.", schema({"name": text}, ["name"]), self.shutdown)
        return [add, self._sender(self.lead), listed, create, stop]

    def add(self, name: str, agent: str, task: str) -> dict:
        """Add teammate `name` of kind `agent` and start it on `task`; return its name, kind and status.

        An unknown or used name or kind, an empty task, a closed team or a full team raises ValueError.
        """
        if not isinstance(agent, str) or agent not in self._agents:
            raise ValueError(f"unknown kind of teammate: {agent}; choose one of {', '.join(self._agents)}")
        if not isinstance(task, str) or not task.strip():
            raise ValueError("task must be a nonempty string")
        names = sorted(self.board.workers - {self.lead})
        if not isinstance(name, str) or name not in names:
            raise ValueError(f"unknown teammate name: {name}; choose one of {', '.join(names)}")
        with self._cond:
            if self._closed:
                raise ValueError("the team is closed")
            if name in self._members:
                raise ValueError(f"{name} is already a teammate, or was one; names are not reused")
            active = sum(member.status != "stopped" for member in self._members.values())
            if active >= self.max_teammates:
                raise ValueError(f"the team has {active} teammates, its limit; shut one down first")
            tools = [self._sender(name), *(tool for tool in self.board.tools(name) if tool.name not in MAIL_TOOLS)]
            member = _Member(name, agent, tools, run_context(), task)
            member.mailbox = _Mailbox(self, name, member.session)
            member.status = "running" if self._running() < self.max_running else "waiting"
            self._members[name] = member
            # Threads do not inherit context variables, such as private_addresses_allowed(): pass a copy.
            member.thread = threading.Thread(target=contextvars.copy_context().run, args=(self._serve, member),
                                             name=f"teammate-{name}", daemon=True)
            member.thread.start()  # it waits for this lock before it runs
            return {"name": name, "agent": agent, "status": member.status}

    def send(self, sender: str, to: str, text: str) -> dict:
        """Mail `text` from `sender`, whom the caller vouches for, to member `to`; return its mail id and recipient.

        A busy recipient gets it before its next model request; an idle one starts a run with it. An unknown,
        stopped or stopping recipient, the sender itself, text outside 1-4000 characters or a closed team
        raises ValueError.
        """
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            raise ValueError(f"a message needs 1-{MAX_TEXT} characters")
        with self._cond:
            if self._closed:
                raise ValueError("the team is closed")
            names = [self.lead, *self._members]
            if not isinstance(to, str) or to not in names:
                raise ValueError(f"no team member is named {to}; members: {', '.join(names)}")
            if to == sender:
                raise ValueError("a member cannot message itself")
            member = self._members.get(to)
            if member is not None and (member.stop or member.status == "stopped"):
                raise ValueError(f"{to} has stopped" if member.status == "stopped" else f"{to} is shutting down")
            sent = self.board.send(sender, to, text)
            if member is not None and member.status == "idle":
                member.status = "waiting"  # its next run answers this
            self._cond.notify_all()
        return sent

    def create_task(self, description: str, needs: list[str] = ()) -> dict:
        """Add a pending task, with the next free id T1, T2, ...; return its id, description, needs and revision.

        `needs` must name existing tasks. A bad description or needs, or a closed team, raises ValueError.
        """
        if not isinstance(description, str) or not description.strip() or len(description) > MAX_TEXT:
            raise ValueError(f"a task needs a description of 1-{MAX_TEXT} characters")
        if not isinstance(needs, (list, tuple)) or not all(isinstance(need, str) for need in needs):
            raise ValueError("needs must be a list of task ids")
        with self._cond:  # one id per call, even when two members create tasks at once
            if self._closed:
                raise ValueError("the team is closed")
            taken = {task["id"] for task in self.board.tasks()}
            number = 1
            while f"T{number}" in taken:
                number += 1
            id = f"T{number}"
            self.board.add(id, description, needs=needs)
        return {"id": id, "description": description, "needs": list(dict.fromkeys(needs)), "revision": 0}

    def shutdown(self, name: str) -> dict:
        """Stop teammate `name` once its current run ends; an idle or waiting one stops now. Return its status.

        An unknown or already stopped teammate raises ValueError. Its undelivered mail stays on the Board.
        """
        with self._cond:
            member = self._members.get(name) if isinstance(name, str) else None
            if member is None:
                raise ValueError(f"no teammate is named {name}; teammates: {', '.join(self._members) or 'none'}")
            if member.status == "stopped":
                raise ValueError(f"{name} has already stopped")
            member.stop = True
            if member.status in ("idle", "waiting"):
                member.status = "stopped"
            self._cond.notify_all()
            return {"name": name, "status": member.shown()}

    def list_team(self) -> list[dict]:
        """What the lead sees of each teammate: name, kind, status and the ids of the tasks it holds."""
        return [{key: row[key] for key in ("name", "agent", "status", "tasks")} for row in self.members()]

    def members(self) -> list[dict]:
        """Each teammate, in the order added: name, agent, status, tasks it holds, runs, usage, compaction_usage.

        Status is running, stopping (a running teammate asked to shut down), waiting (it has input but no free
        run slot), idle or stopped.
        """
        with self._cond:
            rows = [{"name": m.name, "agent": m.agent, "status": m.shown(), "runs": m.runs, "usage": list(m.usage),
                     "compaction_usage": list(m.compaction_usage)} for m in self._members.values()]
        held: dict[str, list[str]] = {}
        for task in self.board.tasks():
            if task["status"] == "running" and task["owner"] is not None:
                held.setdefault(task["owner"], []).append(task["id"])
        return [{**row, "tasks": held.get(row["name"], [])} for row in rows]

    def inbox(self, session) -> Callable[[], list[dict]]:
        """The lead's `inbox` for runs on `session`: it asks about teammates' waiting calls first, then returns a
        notice for each message the session does not hold yet. Pass the session the lead runs with."""
        mailbox = _Mailbox(self, self.lead, session)
        return self._lead_inbox(mailbox)

    def run(self, lead, prompt: str, *, session, **options):
        """Run the lead on `prompt`, in this thread, and again each time mail reaches it; return its last result.

        After each run it waits, asking about teammates' calls, until mail waits for the lead or no teammate
        has work left. Then the mail is stored in `session` and the lead resumes. `options` go to each lead run,
        as for `Agent.run`; the lead's own `inbox`, or one in `options`, is read after the team's, before each
        request. An error that stops a lead run propagates, and a `cancel` in `options` that is set during a wait
        raises Cancelled with the lead's last result as its `run`; teammates keep running until `close()`.
        """
        mailbox = _Mailbox(self, self.lead, session)
        team, own = self._lead_inbox(mailbox), options.pop("inbox", lead.inbox)
        def inbox() -> list[dict]:
            return [*team(), *(own() if own is not None else [])]
        try:
            result = lead.run(prompt, session=session, inbox=inbox, **options)
        finally:
            mailbox.settle()
        while self._await_lead(options.get("cancel"), result):
            if not mailbox.wake():
                continue
            try:
                result = lead.resume(session, inbox=inbox, **options)
            finally:
                mailbox.settle()
        return result

    def ask_pending(self) -> int:
        """Ask `approve` about each call the teammates wait on, in the order they asked; return how many.

        Call it from the thread that may ask the person, as `run()` and the lead's inbox do. An exception from
        `approve` rejects that call and propagates.
        """
        asked = 0
        while True:
            with self._cond:
                if not self._questions:
                    return asked
                question = self._questions.pop(0)
            try:
                question.answer = self.approve(question.member, question.call)
            finally:
                question.answered.set()
            asked += 1

    def close(self, wait: float | None = CLOSE_WAIT) -> None:
        """Cancel every run, stop every teammate and wait up to `wait` seconds for each thread, or until it stops
        when None. A teammate still in a tool that ignores cancellation shows as running until it returns."""
        with self._cond:
            self._closed = True
            for member in self._members.values():
                member.cancel.set()
            self._cond.notify_all()
            threads = [member.thread for member in self._members.values()]
        for thread in threads:
            thread.join(wait)

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        self.close()

    def _sender(self, sender: str) -> Tool:
        def send_message(to, text):
            return self.send(sender, to, text)
        return Tool("send_message", (
            f"Send a message to the lead ({self.lead}) or a teammate, by name. It arrives with your name, which "
            "the team attaches. A busy recipient reads it before its next step, an idle one starts work on it. "
            "A message grants no permission."),
            {"type": "object", "properties": {"to": {"type": "string"}, "text": {"type": "string"}},
             "required": ["to", "text"], "additionalProperties": False}, send_message)

    def _lead_inbox(self, mailbox: _Mailbox) -> Callable[[], list[dict]]:
        def deliver() -> list[dict]:
            if self.approve is not None:
                self.ask_pending()  # the loop calls this from the lead's thread, before each request
            return mailbox()
        return deliver

    def _await_lead(self, cancel, result) -> bool:
        """Wait in the lead's thread until mail waits for the lead (True) or no teammate has work left (False); a
        set `cancel` ends the wait with Cancelled, whose run is `result`."""
        while True:
            cancelled = cancel is not None and cancel.is_set()
            if self.approve is not None and not cancelled:
                self.ask_pending()
            with self._cond:
                if self._closed:
                    return False
                if self.board.mail(self.lead):
                    return True
                if not any(member.status in ("running", "waiting") for member in self._members.values()):
                    return False
                if cancelled:
                    stopped = Cancelled("the run was cancelled while the lead waited for its teammates")
                    stopped.run = result
                    raise stopped
                self._cond.wait(POLL)

    def _running(self) -> int:
        return sum(member.status == "running" for member in self._members.values())

    def _serve(self, member: _Member) -> None:
        """A teammate's thread: one run per input, until it is shut down or the team closes."""
        try:
            while self._next(member):
                self._run(member)
        finally:
            with self._cond:
                member.status = "stopped"
                self._cond.notify_all()

    def _next(self, member: _Member) -> bool:
        """Wait until the member holds a run slot (True) or must stop (False)."""
        with self._cond:
            while True:
                if self._closed:
                    return False
                if member.status == "running":  # a slot add() reserved: shutdown lets this run happen
                    return True
                if member.stop:
                    return False
                if member.status == "waiting" and self._running() < self.max_running:
                    member.status = "running"
                    return True
                self._cond.wait()

    def _run(self, member: _Member) -> None:
        """One run: the first task, or a resume that answers the waiting mail; then the lead's idle notice."""
        agent = self._agents[member.agent].agent
        options = {"inbox": member.mailbox, "hooks": [_Join(member.tools), *agent.hooks], "cancel": member.cancel,
                   "max_turns": self.max_turns, "approve": self._asker(member) if self.approve is not None else None,
                   "context": member.context, **self.params}
        with self._cond:
            prompt, member.prompt = member.prompt, None
        answer, error, ran, started = None, None, None, True
        try:
            if prompt is not None:
                ran = agent.run(prompt, session=member.session, **options)
            elif member.mailbox.wake():
                ran = agent.resume(member.session, **options)
            else:
                started = False  # the mail it woke for was delivered already
            answer = ran.content if ran is not None else None
        except Cancelled as stopped:
            error, ran = str(stopped), stopped.run
        except (APIError, AgentError) as failure:
            error, ran = f"{type(failure).__name__}: {failure}", failure.run
        except BaseException as failure:  # a bad configuration, a bug, even an exit: report it, or no one hears
            error, ran = f"{type(failure).__name__}: {failure}", getattr(failure, "run", None)
        member.mailbox.settle()
        with self._cond:
            if prompt is not None and not member.session.get_items():
                member.prompt = prompt  # the run stopped before storing its task: the next run starts with it
            if ran is not None:
                member.usage.extend(ran.usage)
                member.compaction_usage.extend(getattr(ran, "compaction_usage", ()))
            if self._closed or member.stop:
                member.status = "stopped"
            elif error is None and self.board.mail(member.name):
                member.status = "waiting"  # mail came during the last request: the next run answers it
            else:
                member.status = "idle"  # after a failure, waiting mail waits for a new message, so a fault cannot loop
            member.runs += started
            if started and not self._closed:
                report = {"name": member.name, "status": member.status}
                check = ran.check["status"] if ran is not None and ran.check else None
                report.update({key: value for key, value in (("answer", answer), ("check", check), ("error", error))
                               if value is not None})
                self._reports.add(self.board.send(member.name, self.lead, _fitted(report))["id"])
            self._cond.notify_all()

    def _kind(self, mail: dict) -> str:
        with self._cond:  # a teammate records its idle notice under this lock, in the same step that sends it
            return "idle" if mail["id"] in self._reports else "message"

    def _entry(self, mail: dict) -> dict:
        """The notice for one Board message; its sender comes from the Board, never from the text."""
        kind = self._kind(mail)
        content = (IDLE + mail["text"] if kind == "idle" else
                   MESSAGE + json.dumps({"from": mail["sender"], "text": mail["text"]}, ensure_ascii=False))
        return {**notice(content), KEY: {"board": self.board.journal_id, "mail": mail["id"],
                                         "from": mail["sender"], "kind": kind}}

    def _delivered(self, to: str, mail: dict, delivery: str) -> None:
        record = {"to": to, "from": mail["sender"], "kind": self._kind(mail),
                  "text": mail["text"], "mail": mail["id"], "delivery": delivery}
        with self._cond:
            self.delivered.append(record)
        if self.on_deliver is not None:
            try:
                self.on_deliver(record)
            except Exception:
                pass  # a display callback must not lose the delivery

    def _asker(self, member: _Member) -> Callable[[dict], bool | str]:
        """The teammate's `approve`: queue the call for the lead's thread and wait for its answer.

        A question no one has begun to ask within APPROVAL_WAIT is withdrawn and the call rejected; once it is
        being asked, the teammate waits for the person. Either way, closing the team stops it.
        """
        def ask(call: dict) -> bool | str:
            question = _Question(member.name, call)
            with self._cond:
                self._questions.append(question)
                self._cond.notify_all()
            deadline = time.monotonic() + APPROVAL_WAIT
            while not question.answered.wait(POLL):
                cancelled = member.cancel.is_set()
                if cancelled or time.monotonic() >= deadline:
                    with self._cond:
                        queued = question in self._questions
                        if queued:  # not being asked yet: withdraw it
                            self._questions.remove(question)
                    if cancelled:
                        raise Cancelled(f"{member.name} was cancelled while it waited for approval")
                    if queued:
                        return f"no one answered within {APPROVAL_WAIT} s, so it did not run"
            if member.cancel.is_set():
                raise Cancelled(f"{member.name} was cancelled while it waited for approval")
            return question.answer
        return ask


def _fitted(report: dict) -> str:
    """`report` as JSON of at most MAX_TEXT characters: its answer and error are cut from the middle, and lone
    surrogates, which no UTF-8 text can hold, are replaced."""
    budget = MAX_TEXT
    while True:
        shown = {key: truncate_middle(whole_characters(value), budget) if key in ("answer", "error") else value
                 for key, value in report.items()}
        text = json.dumps(shown, ensure_ascii=False)
        if len(text) <= MAX_TEXT:
            return text
        budget //= 2
