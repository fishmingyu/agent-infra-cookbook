"""Lesson 17 · async: you write AsyncTools.start_task, _execute, _take, finished and wait: a tool call returns a
receipt at once, and its
result reaches the model at a later request boundary.

The rest is provided in async_tools_base.py.
"""

import contextvars
from dataclasses import replace
import json
import threading

from agent.errors import Cancelled
from agent.messages import notice
from agent.tools.tool import Tool, cancel_requested, run_context
from agent.tools.registry import ToolRegistry
from agent.ext.async_tools_base import AsyncToolsBase, BackgroundTask, NOTIFICATION, TaskCancellation


class AsyncTools(AsyncToolsBase):
    """Wrap tool handlers in bounded background execution, with first-completion delivery."""

    def start_task(self, tool: Tool, **arguments) -> dict:
        if cancel_requested():
            raise Cancelled("cancelled before background dispatch")
        parent = contextvars.copy_context()
        context = run_context()
        encoded = json.dumps(arguments, ensure_ascii=False, allow_nan=False)
        with self._changed:
            if self._closed:
                raise RuntimeError("background tool pool is closed")
            if sum(task.status == "running" for task in self._tasks.values()) >= self.max_running:
                raise RuntimeError("background task limit reached; wait for a completion first")
            task = BackgroundTask(f"task-{self._namespace}-{next(self._ids)}", tool.name, encoded)
            cancel = TaskCancellation(task.cancel, parent.copy())
            task.cancel_check = cancel.is_set
            self._tasks[task.id] = task
            task.thread = threading.Thread(target=self._execute, args=(task, tool, parent, context, cancel),
                                           daemon=True)
            try:
                task.thread.start()
            except BaseException:
                del self._tasks[task.id]
                raise
            return {"id": task.id, "tool": task.tool, "status": "running"}

    def _execute(self, task: BackgroundTask, tool: Tool, parent: contextvars.Context, context,
                 cancel: TaskCancellation) -> None:

        def invoke(**arguments):
            if cancel.is_set():
                task.interrupted = True
                raise Cancelled("cancelled before background execution")
            try:
                return tool.function(**arguments)
            except Cancelled:
                task.interrupted = True
                raise

        status, content, failure = "failed", None, None
        try:
            if cancel.is_set():
                status = "cancelled"
            else:
                approved = replace(tool, function=invoke, needs_approval=False)
                registry = ToolRegistry([approved], max_result_bytes=self.max_result_bytes)
                call = {"id": task.id, "function": {"name": task.tool, "arguments": task.arguments}}
                message = parent.run(registry.execute, call, cancel=cancel, context=context)
                content, failure = self.filter_report(tool, message["content"], bounded=True)
                if failure is not None:
                    return
                status = "cancelled" if task.interrupted else "completed"
        except BaseException as error:
            try:
                failure = f"{type(error).__name__}: {error}"
            except BaseException:
                failure = type(error).__name__
            failure = failure.encode("utf-8", errors="replace").decode("utf-8")
            filtered, filter_error = self.filter_report(tool, failure, bounded=False)
            failure = filter_error if filter_error is not None else filtered
        finally:
            with self._changed:
                task.cancellation_at_finish = cancel.is_set()
                task.cancel_check = None
                task.status, task.content, task.error = status, content, failure
                self._ready.append(task.id)
                self._changed.notify_all()

    def _take(self) -> list[dict]:
        reports = [self._tasks[id].report() for id in self._ready]
        self._ready.clear()
        self.delivered.extend(dict(report) for report in reports)
        return reports

    def finished(self) -> list[dict]:
        """Drain unreported completions as notice entries; Agent calls this before a model request."""
        with self._changed:
            return [notice(NOTIFICATION + json.dumps(report, ensure_ascii=False)) for report in self._take()]

    def wait(self, timeout: float = 30) -> dict:
        """Wait for any unreported completion; consume and return completed reports with pending ids in Python.

        Raise ValueError for an unbounded or negative wait, or Cancelled if the submitting run is cancelled.
        A timeout returns an empty completed list. Reports consumed here are not delivered again by the inbox.
        The model's wait_tasks instead returns readiness counts, leaving full reports queued for inbox delivery.
        """
        with self._changed:
            self.await_tasks(timeout)
            pending = [task.id for task in self._tasks.values() if task.status == "running"]
            return {"completed": self._take(), "pending": pending}
