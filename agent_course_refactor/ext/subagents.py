"""Lesson 24 · subagents: you write Subagents.spawn, wait, finished, deliver_report and _run: a child is a separate
run, and its result reaches
the parent as a notice.

The rest is provided in subagents_base.py.
"""

import contextvars
import math
import threading
import time

from agent.errors import APIError, AgentError, Cancelled
from agent.session.json_session import JSONSession
from agent.tools.tool import run_context
from agent.ext.subagents_base import ChildRecord, MAX_WAIT, POLL, SubagentsBase, child_notice


class Subagents(SubagentsBase):
    """Starts, tracks and reports the children of one parent agent."""

    def spawn(self, agent: str, task: str) -> dict:
        if agent not in self._specs:
            raise ValueError(f"unknown subagent: {agent}; choose one of {', '.join(self._specs)}")
        if not isinstance(task, str) or not task.strip():
            raise ValueError("task must be a nonempty string")
        with self._lock:
            running = sum(child.status == "running" for child in self._children.values())
            if running >= self.max_running:
                raise ValueError(f"{running} subagents are already running; wait for or cancel one first")
            child = ChildRecord(f"agent-{next(self._ids)}", agent, task)
            self._children[child.id] = child
        # Threads do not inherit context variables, such as private_addresses_allowed(): pass a copy.
        child.thread = threading.Thread(target=contextvars.copy_context().run, args=(self._run, child),
                                        name=child.id, daemon=True)
        child.thread.start()
        return {"id": child.id, "status": "running"}

    def wait(self, id: str, timeout: float = 60) -> dict:
        if type(timeout) not in (int, float) or not math.isfinite(timeout) or not 0 <= timeout <= MAX_WAIT:
            raise ValueError(f"timeout must be a number of seconds in [0, {MAX_WAIT}]")
        child = self.child_of(id)
        deadline = time.monotonic() + timeout
        while True:  # answering the children's questions, which only this thread may ask
            self.ask_pending()
            remaining = deadline - time.monotonic()
            if not child.thread.is_alive() or remaining <= 0:
                break
            child.thread.join(min(POLL, remaining))
        with self._lock:
            if child.status != "running":
                self.deliver_report(child)
            return child.report()

    def finished(self) -> list[dict]:
        """Notification messages for children that stopped and were not reported yet; the loop's inbox.

        It asks about the children's waiting calls first, since it runs in the parent's thread.
        """
        if self.approve is not None:
            self.ask_pending()
        with self._lock:
            ready = [child for child in self._children.values() if child.status != "running" and not child.reported]
            notices = [child_notice(child) for child in ready]  # built before any child counts as reported
            for child in ready:
                self.deliver_report(child)
        return notices

    def deliver_report(self, child: ChildRecord) -> None:
        if not child.reported:
            child.reported = True
            self.delivered.append(child.record())

    def _run(self, child: ChildRecord) -> None:
        agent = self._specs[child.name].agent
        status, answer, error, ran = "failed", None, None, None
        try:
            # The thread started with a copy of the spawning call's variables: run_context() is the parent's.
            options = {"context": run_context(), **self.params}
            ran = agent.run(child.task, session=JSONSession(), compact_after_run=False, max_turns=self.max_turns,
                            cancel=child.cancel, approve=self.make_asker(child) if self.approve else None, **options)
            status, answer = "completed", ran.content
        except Cancelled as stopped:
            status, error, ran = "cancelled", str(stopped), stopped.run
        except (APIError, AgentError) as failure:
            error, ran = f"{type(failure).__name__}: {failure}", failure.run
        except Exception as failure:  # a bad configuration or a bug: report it rather than lose it
            error = f"{type(failure).__name__}: {failure}"
            ran = getattr(failure, "run", None)
        with self._lock:
            child.status, child.answer, child.error = status, answer, error
            if ran is not None:
                child.turns = ran.turns
                child.usage, child.compactions = list(ran.usage), list(ran.compactions)
                child.messages = list(ran.messages)
            record = child.record()
        if self.on_finish is not None:
            try:
                self.on_finish(record)
            except Exception:
                pass  # a display callback must not lose the child's result
