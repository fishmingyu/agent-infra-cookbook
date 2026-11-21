"""Background runs: start a run, leave, and read what it did later.

See docs/reference/background-runs.md for the contract and examples/51_background.py for a run.
"""

from contextlib import closing
import json
import sqlite3
import threading
import uuid

from agent.errors import Cancelled


class BackgroundRuns:
    """Start runs of `agent` that go on after the caller stops waiting, each known by an id.

    `start()` returns a run's id at once and runs it on a thread of its own with `agent.run_stream()`. What the run
    does is saved, numbered from 1, in the SQLite file at `path` as it happens: each tool call before it runs, each
    tool result, the final answer, and last how the run ended. `events(id, after=n)` returns the events after the
    n-th, the same ones every time it is asked, so a reader that left reads on from the last event it saw, from this
    process or another. `cancel(id)` asks a run of this process to stop: a step under way finishes, and the run stops
    before its next model request; its last event then says "cancelled". Text is saved as whole answers, not as the
    pieces a stream delivers.

    A run belongs to the process that started it. If that process stops, the file keeps the events saved so far,
    the run stays "running" there, and nothing resumes it. Runs of one agent share it across threads: give each
    its own session, or none.
    """

    def __init__(self, agent, path):
        self.agent, self.path = agent, str(path)
        self._cancels: dict[str, threading.Event] = {}
        self._threads: dict[str, threading.Thread] = {}
        with self._db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, state TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS events (run TEXT NOT NULL, n INTEGER NOT NULL, event TEXT NOT NULL,
                                                   PRIMARY KEY (run, n));""")

    def _db(self):
        connection = sqlite3.connect(self.path, timeout=30)
        return _Committing(connection)

    def start(self, prompt: str, **options) -> str:
        """Start a run of `prompt` and return its id; `options` go to `agent.run_stream()`, except `cancel`."""
        if "cancel" in options:
            raise ValueError("a background run has its own cancel event; stop it with cancel(id)")
        run_id = uuid.uuid4().hex[:12]
        with self._db() as db:
            db.execute("INSERT INTO runs (id, state) VALUES (?, 'running')", (run_id,))
        self._cancels[run_id] = threading.Event()
        thread = threading.Thread(target=self._work, args=(run_id, prompt, options), name=f"run-{run_id}", daemon=True)
        self._threads[run_id] = thread
        thread.start()
        return run_id

    def state(self, run_id: str) -> str:
        """How the run stands: "running", "cancelling", "done", "cancelled" or "failed"."""
        with self._db() as db:
            row = db.execute("SELECT state FROM runs WHERE id = ?", (run_id,)).fetchone()
        if row is None:
            raise ValueError(f"no run {run_id!r}")
        return row[0]

    def events(self, run_id: str, after: int = 0) -> list[dict]:
        """The run's events numbered after `after`, in order, each with its number as "n"."""
        self.state(run_id)
        with self._db() as db:
            rows = db.execute("SELECT n, event FROM events WHERE run = ? AND n > ? ORDER BY n", (run_id, after))
            return [{"n": n, **json.loads(event)} for n, event in rows.fetchall()]

    def cancel(self, run_id: str) -> bool:
        """Ask a running run of this process to stop. Returns whether it was running here and is now asked to."""
        self.state(run_id)
        cancel = self._cancels.get(run_id)
        if cancel is None:
            return False
        with self._db() as db:
            asked = db.execute("UPDATE runs SET state = 'cancelling' WHERE id = ? AND state = 'running'",
                               (run_id,)).rowcount == 1
        if asked:
            cancel.set()
        return asked

    def wait(self, run_id: str, timeout: float | None = None) -> str:
        """Wait for a run of this process to end, at most `timeout` seconds, and return its state."""
        thread = self._threads.get(run_id)
        if thread is not None:
            thread.join(timeout)
        return self.state(run_id)

    def _work(self, run_id, prompt, options):
        number = 0

        def save(event):
            nonlocal number
            number += 1
            with self._db() as db:
                db.execute("INSERT INTO events (run, n, event) VALUES (?, ?, ?)",
                           (run_id, number, json.dumps(event, ensure_ascii=False, default=str)))

        names, ended = {}, {"type": "ended", "state": "done"}
        try:
            for event in self.agent.run_stream(prompt, cancel=self._cancels[run_id], **options):
                if event["type"] == "tool_call":
                    call = event["call"]
                    names[call["id"]] = call["function"]["name"]
                    save({"type": "tool_call", "tool": call["function"]["name"],
                          "arguments": call["function"]["arguments"]})
                elif event["type"] == "tool_result":
                    message = event["message"]
                    save({"type": "tool_result", "tool": names.get(message.get("tool_call_id"), message.get("name")),
                          "content": message.get("content")})
                elif event["type"] == "done":
                    answer = event["result"].content
                    if answer is not None:
                        save({"type": "answer", "text": answer})
        except Cancelled:
            ended["state"] = "cancelled"
        except Exception as error:  # a failed run is reported through its last event, not raised on a thread
            ended.update(state="failed", error=f"{type(error).__name__}: {error}")
        save(ended)
        with self._db() as db:
            db.execute("UPDATE runs SET state = ? WHERE id = ?", (ended["state"], run_id))
        self._cancels.pop(run_id, None)


class _Committing:
    """A connection that commits what was done in its `with` block and is closed after it."""

    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, kind, value, traceback):
        with closing(self.connection):
            if kind is None:
                self.connection.commit()
        return False
