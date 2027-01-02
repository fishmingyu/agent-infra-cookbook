"""Always-on agents: an agent that sleeps until something wakes it, runs once on its session, and sleeps again.

`AlwaysOn(agent, session, task)` keeps one agent on one Session with no person at the keyboard. Three things wake
it: a schedule, `every` seconds by `clock`; an event that code puts on it with `put()`, such as a webhook handler,
a file watcher or a finished subagent through `Subagents(on_finish=...)`; and `stop()`, which ends it. A wake
stores each event as a notice with a `wake` record, and what the agent's inbox holds, then resumes the agent on the
session: that is one run. The first run stores `task` first, as the session's request.

Runs never overlap. An event that arrives during a run waits for the next one, and every event waiting when a run
starts joins it, at most `max_events`, so a busy agent answers several events in one run. A wake with nothing to
tell, such as a finished child whose report the last run already read, runs nothing. `runs` records what woke each
run and how it ended. The queue and the schedule live in memory: with a DurableSession each run's tool calls are
journaled, as docs/phase8-durable.md describes, but an event not yet stored is lost with the process. See
docs/phase22-always-on.md.
"""

from dataclasses import dataclass
import math
import threading
import time
from typing import Callable

from agent.errors import Cancelled
from agent.loop import ToolCheckpoint
from agent.messages import is_request, notice, truncate_middle, whole_characters
from agent.tools.registry import DEFAULT_MAX_RESULT_BYTES

WAKE = "[Wake] "  # starts each notice that says what woke the agent
KEY = "wake"  # a wake notice's record: the run it woke, its source and when it arrived
TICK = "It is time for the scheduled check."  # what a schedule tick tells the agent
OWN_OPTIONS = ("session", "cancel")  # set for each run here; the inbox is an option of its own


@dataclass(frozen=True)
class Event:
    """Something that woke the agent: where it came from, what it says, and when it arrived by the runner's clock.

    An event with no `text` tells the agent nothing itself: its news is in the agent's inbox, as a finished
    subagent's report is.
    """

    source: str
    text: str | None
    at: float


class AlwaysOn:
    """One agent on one Session, run once whenever something wakes it, one run at a time.

        runner = AlwaysOn(agent, session, "Keep the July expense report up to date.", every=3600)
        subagents.on_finish = lambda record: runner.put("child")  # its report is in the agent's inbox
        threading.Thread(target=runner.serve, daemon=True).start()
        runner.put("receipts", "A receipt arrived: Hotel Lumen, 412.00 EUR.")
        ...
        runner.stop()

    `serve()` sleeps until a run is due, runs it, and repeats until `stop()`; a host with a loop of its own calls
    `wait()` and `step()` instead. `inbox`, the agent's own by default, is read as each run starts, so that its news
    wakes an idle agent, and by the loop before each request of the run. `on_run(record)` is called after each run,
    from the thread that ran it. `options` join every run, such as `client`, `max_turns` or `approve`; the session,
    the inbox and the cancel event are set here.

    A wake that can store nothing, since a call of an earlier run waits for approval or the session's file is locked,
    puts its events back and keeps what it read from the inbox. The next event or tick starts the next wake, so a host
    that has answered the approval puts an event.
    """

    def __init__(self, agent, session, task: str, *, every: float | None = None, tick: str = TICK,
                 inbox: Callable[[], list[dict]] | None = None, clock: Callable[[], float] = time.monotonic,
                 on_run: Callable[[dict], None] | None = None, max_events: int = 20, **options):
        if not isinstance(task, str) or not task.strip():
            raise ValueError("task must be a nonempty string: it is the request every run answers")
        if every is not None and (type(every) not in (int, float) or not math.isfinite(every) or every <= 0):
            raise ValueError("every must be a positive number of seconds or None")
        if type(max_events) is not int or max_events < 1:
            raise ValueError("max_events must be a positive integer")
        if set(options) & set(OWN_OPTIONS):
            raise ValueError(f"AlwaysOn sets {', '.join(sorted(set(options) & set(OWN_OPTIONS)))} for each run")
        if isinstance(session, ToolCheckpoint) and session.pending() is not None:
            # A wake stored now would stand in front of the batch: finish it first, as phase 8 does after a crash.
            raise ValueError("the session has an unfinished tool batch; finish it with agent.resume(session) first")
        self.agent, self.session, self.task, self.every, self.tick = agent, session, task, every, tick
        self.inbox = inbox if inbox is not None else getattr(agent, "inbox", None)
        self.clock, self.on_run, self.max_events, self.options = clock, on_run, max_events, options
        self.runs: list[dict] = []  # one record per wake, in order
        self._events: list[Event] = []  # put and not yet taken by a run
        self._ready = False  # whether they are due: once a wake has had to put its own back, only when put() adds one
        self._news: list[dict] = []  # read from the inbox and not yet stored
        self._next = clock() + every if every is not None else None  # when the next tick is due
        self._stopped = False
        self._cancel = threading.Event()  # set by stop(cancel=True): the run in progress stops early
        self._cond = threading.Condition()
        self._running = threading.Lock()  # held while a run goes on: one at a time

    @property
    def status(self) -> str:
        """`running` while a run goes on, `stopped` after stop(), else `idle`."""
        return "stopped" if self._stopped else "running" if self._running.locked() else "idle"

    def put(self, source: str, text: str | None = None) -> None:
        """Wake the agent with an event: `text` is what it is told. Safe from any thread, also while a run goes on.

        During a run the event waits for the next one. With no `text`, its news is in the agent's inbox. `text` comes
        from outside the process, so it is cut from its middle to the bytes a tool result may hold, and half an emoji
        in it becomes U+FFFD.
        """
        if text is not None:
            text = truncate_middle(whole_characters(text), DEFAULT_MAX_RESULT_BYTES)
        with self._cond:
            self._events.append(Event(source, text, self.clock()))
            self._ready = True
            self._cond.notify_all()

    def pending(self) -> list[Event]:
        """The events waiting for a run, oldest first."""
        with self._cond:
            return list(self._events)

    def wait(self, timeout: float | None = None) -> bool:
        """Sleep until a run is due, at most `timeout` seconds of real time; return whether one is.

        The schedule follows `clock`, so a test that injects one advances it and calls step() instead of waiting.
        """
        deadline = None if timeout is None else time.monotonic() + timeout
        with self._cond:
            while not self._stopped and not self._due():
                left = None if deadline is None else deadline - time.monotonic()
                if left is not None and left <= 0:
                    return False
                tick = None if self._next is None else max(self._next - self.clock(), 0)
                naps = [nap for nap in (left, tick) if nap is not None]
                self._cond.wait(min(naps) if naps else None)
            return not self._stopped

    def step(self) -> dict | None:
        """Run the agent once, with a tick whose time has come and the events that wait, if there are any.

        Return the run's record, or None when nothing is due or the runner has stopped. A second caller waits for the
        run in progress.
        """
        with self._running:
            with self._cond:
                if self._stopped:
                    return None
                events = self._take()
            return self._run(events) if events else None

    def serve(self) -> None:
        """Sleep until a run is due, run it, and repeat until stop(). Call it on a thread of its own."""
        while self.wait():
            self.step()

    def stop(self, *, cancel: bool = False) -> list[Event]:
        """Start no more runs and wake serve() so it returns; with `cancel`, the run in progress stops before its
        next request or tool call. Return the events that were waiting, which no run will take."""
        with self._cond:
            self._stopped = True
            if cancel:
                self._cancel.set()
            self._cond.notify_all()
            return list(self._events)

    def _due(self) -> bool:
        return (self._ready and bool(self._events)) or (self._next is not None and self.clock() >= self._next)

    def _take(self) -> list[Event]:
        """The events a run starts with: a tick if one is due, then the events waiting, oldest first."""
        events = []
        now = self.clock()
        if self._next is not None and now >= self._next:
            if not any((event.source, event.text) == ("schedule", self.tick) for event in self._events):  # put back
                events.append(Event("schedule", self.tick, self._next))
            # Ticks missed while a run took longer than `every` are not stacked: the next is the first one ahead.
            self._next += (math.floor((now - self._next) / self.every) + 1) * self.every
        self._ready = False  # here and not when events go back: one that arrives during the wake is due after it
        taken, self._events = self._events[:self.max_events], self._events[self.max_events:]
        return sorted(events + taken, key=lambda event: event.at)

    def _run(self, events: list[Event]) -> dict:
        number = len(self.runs) + 1
        record = {"run": number, "woke": [{"source": e.source, "text": e.text, "at": e.at} for e in events],
                  "status": "skipped", "answer": None, "error": None, "result": None, "finished": None,
                  "started": self.clock()}
        keep = True  # the events and the inbox's news, for a later wake, until the session has stored or refused them
        try:
            if isinstance(self.session, ToolCheckpoint) and self.session.pending() is not None:
                # A run left its tool batch unfinished, as one paused for approval does, and nothing may be stored
                # in front of it: finish it first.
                record["finished"] = self.agent.resume(self.session, cancel=self._cancel, inbox=self.inbox,
                                                       **self.options)
            entries = [] if any(is_request(item) for item in self.session.get_items()) else [
                {"role": "user", "content": self.task}]
            told = [{**notice(f"{WAKE}{event.source}: {event.text}"),
                     KEY: {"run": number, "source": event.source, "at": event.at}} for event in events if event.text]
            if self.inbox is not None:
                self._news += self.inbox()
            batch = [*entries, *told, *self._news]
            try:
                if batch:
                    self.session.add_items(batch)
                keep = False
            except (TypeError, ValueError):  # refused, and it would be every time: kept, it would stop every later wake
                keep = False
                raise
            if batch:
                result = self.agent.resume(self.session, cancel=self._cancel, inbox=self.inbox, **self.options)
                record.update(status="completed", answer=result.content, result=result)
        except Cancelled as stopped:
            record.update(status="cancelled", error=str(stopped), result=stopped.run)
        except Exception as failure:  # a failed run is recorded; the next wake resumes the session
            record.update(status="failed", error=f"{type(failure).__name__}: {failure}",
                          result=getattr(failure, "run", None))
        finally:
            with self._cond:
                if keep:  # back in front, where they start no wake by themselves: it would fail as this one did
                    self._events[:0] = events
                else:
                    self._news, self._ready = [], True
                    self._cond.notify_all()
        record["ended"] = self.clock()
        with self._cond:
            self.runs.append(record)
        if self.on_run is not None:
            try:
                self.on_run(record)
            except Exception:
                pass  # a display callback must not stop the runner
        return record
