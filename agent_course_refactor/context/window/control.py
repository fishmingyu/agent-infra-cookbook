"""Lesson 09 · compaction-trigger: you write ContextControl.prepare, compact_to_fit, after_run and overflow: when a
session run compacts, before a request that may not fit, when the API refuses one as too large, and after the run.

The measuring, planning and background summaries they call are provided in ContextControlBase (base.py).
`AgentResult` in the annotations is agent.runtime's; it is not imported.
"""

from __future__ import annotations

from typing import Generator, Iterator

from agent.context.window.base import ContextControlBase, reported_tokens
from agent.errors import APIStatusError, ContextLimitExceeded


class ContextControl(ContextControlBase):
    def prepare(self, run: AgentResult) -> Generator[dict, None, list[dict]]:
        """The loop's `prepare`: send the session's view, compacting first when it may be too large."""
        if self.checkpoint is not None and not self.turn_open:
            self.logical_turn += 1
            self.turn_open = True
            self.overflow_used = False
        if self.pending_generation is not None:
            pending, self.pending_generation = self.pending_generation, None
            view, self.expected_request = pending['view'], pending['request']
            self.sent = view
            self.measure_view(run, view, self.known_size(self.session.get_items(), self.measured_at))
            return view
        if self.summary is not None:
            yield {'type': 'compacting'}
            view = self.resume_summary(run)
            if view is not None:
                self.sent, self.has_response = view, False
                self.save()
                return view
        items = self.session.get_items()
        self.remember(run, items)
        compact_at = self.agent.compact_at
        window = self.answered_window(run) if compact_at is not None else self.agent.context_window
        view = self.agent._messages(items, window)
        self.checked = None  # the window and the size this request was checked at, for recheck()
        self.measured_at = window
        self.ratio = self.ratios.get(run.model or self.request_model, 1.0)
        # What hooks add is checked in recheck(), each time anew.
        size = self.measure_view(run, view, self.known_size(items, window))
        if compact_at is not None and window:
            size += self.output
            if self.background:
                compacted = yield from self.while_running(run, window, size)
            elif window not in self.gave_up and size >= compact_at * window:
                compacted = yield from self.compact_to_fit(run, window, size=size)
            else:
                compacted = None
            if compacted is not None:
                view, size = compacted, self.measure_view(run, compacted) + self.output
            self.checked = window, size
        elif compact_at is not None:  # a hook may still send it to a model whose window is known
            self.checked = None, size + self.output
        self.sent = view
        self.has_response = False
        return view

    def compact_to_fit(self, run: AgentResult, window: int, extra: int = 0, *, source='prepare', size=None,
                 after_definitions=None) -> Generator[dict, None, list[dict] | None]:
        """Summarize the older history to fit `extra` more tokens besides; the new view, or None if none was
        stored. A window where it did not help is not tried again during the run."""
        plan = self.plan_summary(window, extra=extra)
        if plan is None:
            return None
        yield {"type": "compacting"}
        compacted, requested = self.try_summary(run, window, plan, source=source, extra=extra, size=size,
                                         after_definitions=after_definitions)
        if not compacted:
            if requested:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            self.save()
            return None
        view = self.agent._messages(self.session.get_items(), window)
        if self.measure_view(run, view) + self.output + extra >= self.agent.compact_at * window:
            self.gave_up.add(window)
        self.has_response = False
        self.save()
        return view

    def after_run(self, run: AgentResult) -> Iterator[dict]:
        """Compact once the last request used `compact_at` of the context window.

        A failure leaves the history as it was, since the next request may still fit.
        """
        if self.has_background() and self.background_ready() and self.store_background(run)[0]:
            return  # the last request's usage predates this summary
        usage = (run.usage[-1] if run.usage else None) or {}
        tokens = reported_tokens(usage)
        if self.agent.compact_at is None or not tokens:
            return
        window = self.window(run.model)  # the model that answered, which a router such as openrouter/auto varies
        if self.agent.summary_driver is not None and window in self.gave_up:
            return
        if window and self.background:
            if tokens >= self.agent.wait_at * window:
                if self.has_background():  # still being made: wait for it
                    yield {"type": "compacting"}
                    if self.store_background(run)[0]:
                        return
                plan = self.plan_summary(window)
                if plan is not None:
                    yield {"type": "compacting"}
                    self.try_summary(run, window, plan)
            elif tokens >= self.agent.compact_at * window and not self.has_background():
                self.start_background(window)
            return
        if window and tokens >= self.agent.compact_at * window:
            plan = self.plan_summary(window)
            if plan is not None:
                yield {"type": "compacting"}
                self.try_summary(run, window, plan)

    def overflow(self, run: AgentResult, error: ContextLimitExceeded) -> Generator[dict, None, list[dict] | None]:
        """The loop's `overflow`: compact for a request the API refused as too large; the new view, or None.

        A background summary is stored first, waiting for it if it is still being
        made; unless that brings the view below `compact_at`, older history is then
        summarized at once. A window the API stated holds for the rest of the run.
        """
        self.stated = error.window or self.stated
        if self.checkpoint is not None:
            if self.overflow_used:
                return None
            self.overflow_used = True
            self.save()
        agent = self.agent
        if agent.compact_at is None:
            return None
        # The refused request's model, or a smaller one a router answered with before.
        windows = [w for w in (self.window(self.request_model), self.answered_window(run)) if w]
        window = self.measured_at = min(windows) if windows else None
        view = None
        if self.has_background():
            if not self.background_ready():
                yield {"type": "compacting"}
            if self.store_background(run)[0]:
                view = agent._messages(self.session.get_items(), window)
        if view is None or (window and self.measure_view(run, view) + self.output >= agent.compact_at * window):
            plan = self.plan_summary(window)
            if plan is not None:
                yield {"type": "compacting"}
                cause = error.__cause__
                overflow = {'message': str(error), 'requested': error.requested, 'window': error.window,
                            'cause': {'status': cause.status, 'body': cause.body, 'message': cause.message}
                            if isinstance(cause, APIStatusError) else None}
                if self.try_summary(run, window, plan, source='overflow', overflow=overflow)[0]:
                    view = agent._messages(self.session.get_items(), window)
        if view is not None:  # the retry's recheck starts from this size, not the refused one
            self.sent = view
            self.has_response = False
            size = self.measure_view(run, view)
            self.checked = (window, size + self.output) if window else None
        self.save()
        return view
