"""Provided: everything context control does besides the four moments lesson 09 writes in control.py:
measuring requests, knowing each model's window, planning and running summaries, background summaries,
and saving this state.

`Request` and `Loop` in the annotations are agent.loop's. They are not imported: context control only
receives them, so this layer does not depend on the loop.
"""

from __future__ import annotations

from concurrent.futures import Future
from copy import deepcopy
from dataclasses import asdict, dataclass, field, replace
import hashlib
import json
import threading
from typing import Callable, Generator
from weakref import ref, ReferenceType

from agent.context.compaction import compaction_marker, marker_from_summary, plan_compaction
from agent.context.compaction_base import (capped_plan, CompactionPlan, estimate_tokens, prefix_summary_request,
                                           SUMMARY_MAX_TOKENS, summary_max_tokens, summary_output_limit)
from agent.context.window.checkpoint import check_control_state, ControlCheckpoint
from agent.errors import APIError, APIStatusError, ConfigError, ContextLimitExceeded, MaxTurnsExceeded
from agent.messages import model_messages
from agent.model.client import chat_body, client_limits, ModelClient, ModelLimits, origin_client
from agent.model.extract import extract_response
from agent.session.base import checked_report, RATIO_LIMITS, Session


BELIEVED_FROM = 0.4  # reported per estimated tokens: below this, as when OpenRouter silently compresses, no report


CALIBRATE_FROM = 1000  # estimated tokens: below this, what a request adds around its messages skews the ratio


@dataclass
class Background:
    """A summary of `snapshot` being made on another thread, which never touches the session."""
    snapshot: list[dict]
    future: Future
    owner: ReferenceType[Session]
    usage: list[dict | None] = field(default_factory=list)
    reported: bool = False


def request_summary(items: list[dict], model: str, chat: Callable, window: int, plan: CompactionPlan,
                     prefix: dict | None, usage: list, *, stage='prefix', progress=None) -> dict | None:
    """Produce a marker from a snapshot, trying its optional prefix before a transcript.

    Append every summary response's usage, including known partial usage on API
    errors. A prefix API error or unusable reply falls back; a transcript error
    propagates. This function touches neither the session nor the collecting run.
    """
    if prefix is not None and stage == 'prefix':
        if progress is not None:
            progress('prefix', usage)
        try:
            raw = chat(**prefix)
            reply = extract_response(raw)
        except APIError as error:
            if error.partial is not None and error.partial.get("usage") is not None:
                usage.append(error.partial["usage"])
        else:
            usage.append(reply["usage"])
            if not reply["tool_calls"] and reply["finish_reason"] == "stop" and not reply["refusal"]:
                if (reply["content"] or "").strip():
                    return marker_from_summary(items, plan, raw, window)[0]
    if progress is not None:
        progress('transcript', usage)
    try:
        marker, reported = compaction_marker(items, model, chat, window=window, plan=plan)
    except APIError as error:
        if error.partial is not None and error.partial.get("usage") is not None:
            usage.append(error.partial["usage"])
        raise
    usage.append(reported)
    return marker


def limits_or_unknown(client: ModelClient, model: str) -> ModelLimits:
    """What `client` reports for `model`; unknown when its model list cannot be read."""
    try:
        return client_limits(client, model)
    except APIError:
        return ModelLimits()


def output_tokens(params: dict) -> int:
    return next((params[key] for key in ("max_tokens", "max_completion_tokens")
                 if type(params.get(key)) is int), 0)


def reported_tokens(usage: dict) -> int:
    """Prompt and completion tokens, or the total when those say nothing."""
    parts = sum(n for n in (usage.get("prompt_tokens"), usage.get("completion_tokens")) if type(n) is int and n > 0)
    total = usage.get("total_tokens")
    return parts or (total if type(total) is int and total > 0 else 0)


class ContextControlBase:
    """When one session run compacts: before a request that may not fit, and once after the run.

    Sizes use the tokens the API last reported for the session, kept with it across
    runs, plus estimates of what was added since; with no report that still matches,
    such as after compaction, they estimate the whole view. Estimates are scaled by the
    model's ratio of reported to estimated tokens, kept with the session. A
    window where compaction stopped helping is not tried again during the run.
    The API decides whether a request fits; these checks only try to stay below.
    With request hooks, the initial schema budget waits for selection; later checks use the last actual
    definitions rather than the whole host catalog. Manual compaction reserves the configured registry.
    """

    def __init__(self, agent: "Agent", session: Session, client: ModelClient, output: int = 0, *, defer_tools=False,
                 background: bool = False, cancel=None):
        self.agent, self.session, self.client = agent, session, client
        self.background = background
        self.background_job = None
        self.cancel = cancel
        self.output = output  # the requested output cap: APIs count it toward the context
        self.definitions = 0 if defer_tools else estimate_tokens(agent.tools.definitions())
        self.known: dict[str, ModelLimits] = {}  # limits looked up during this run
        self.gave_up: set[int] = set()  # windows at which compaction stopped helping
        self.sent: list[dict] | None = None  # the last view sent, for a durable control record
        self.stated: int | None = None  # the window a refusal stated, which holds for the rest of the run
        self.responses = 0  # the responses already taken into the session's context report
        self.hooked = 0  # estimated messages the hooks added to the last request
        self.measured_at: int | None = None  # the window of the last view prepared
        report = self._report()
        self.ratios: dict[str, float] = report["ratios"] if report else {}  # reported tokens per estimated, by model
        self.request_model = agent.model  # the model of the last request as the hooks left it
        self.ratio = self.ratios.get(agent.model, 1.0)  # the ratio in use
        self.request_tokens = 0  # the estimate of the last request as the hooks left it
        self.last: tuple[dict, list[dict]] | None = None  # the last request's wire prefix and original view
        self.last_tokens: int | None = None  # the tokens reported for that request and its reply
        self.last_prompt: int | None = None  # the input tokens among them
        self.checked = None
        self.checkpoint: ControlCheckpoint | None = None
        self.reported, self.answered_model, self.has_response = None, None, False
        self.unmeasured = False  # a restored response, not yet taken into the session's context report
        self.summary, self.pending_generation, self.phase = None, None, 'idle'
        self.seen_usage, self.seen_models = 0, 0
        self.prepare_saved, self.prefix_checked = None, True
        self.ready_request, self.expected_request, self.streaming = None, None, False
        self.logical_turn, self.turn_open, self.published_length = 0, False, 0
        self.overflow_used = False

    def bind(self, loop: Loop, run: AgentResult, compact_after_run: bool) -> None:
        """Bind an optional owned checkpoint after the actual Run exists, and restore its control position."""
        factory = getattr(self.client, 'control_checkpoint', None)
        if factory is None:
            return
        config = {'version': 1, 'model': self.agent.model, 'system': self.agent.system_prompt,
                  'tools': self.agent.tools.definitions(), 'compact_at': self.agent.compact_at,
                  'context_window': self.agent.context_window, 'wait_at': self.agent.wait_at,
                  'summarize_with_prefix': self.agent.summarize_with_prefix, 'background': self.background,
                  'compact_after_run': compact_after_run, 'output': self.output,
                  'params': loop.params, 'stream': loop.stream, 'max_turns': loop.max_turns}
        if self.agent.summary_driver is not None:
            config.update(version=2, summary_driver=self.agent.summary_driver.configuration())
        self.checkpoint = factory(self.session, config)
        if self.checkpoint is None:
            return
        self.streaming = loop.stream
        loaded = (self.checkpoint.load(self.session.get_items(), validate_background=self.validate_background)
                  if self.agent.summary_driver is not None else self.checkpoint.load(self.session.get_items()))
        if loaded is not None:
            state = check_control_state(loaded['state'])
            for model, previous in state['windows'].items():
                try:
                    current = client_limits(self.client, model)
                except APIError as error:
                    raise ConfigError('cannot revalidate the saved model context window') from error
                if current.window is None and previous is not None:
                    raise ConfigError('cannot revalidate the saved model context window')
                if current.window != previous:
                    raise ConfigError('the saved model context window changed')
                self.known[model] = current
            for name in ('definitions', 'sent', 'reported', 'has_response', 'answered_model',
                         'summary', 'phase', 'ready_request', 'logical_turn', 'turn_open', 'overflow_used'):
                setattr(self, name, deepcopy(state[name]))
            self.gave_up = set(state['gave_up'])
            self.checked = tuple(state['checked']) if state['checked'] is not None else None
            self.last = ((deepcopy(state['last']['request']), deepcopy(state['last']['sent']))
                         if state['last'] is not None else None)
            self.background_job = deepcopy(state.get('background_job'))
            if self.background_job is not None:
                self.agent.summary_driver.status(self.session, self.background_job['handle'])
                self.agent._summary_jobs[self.agent._summary_key(self.session)] = self.background_job
            self.pending_generation = deepcopy(loaded['pending_generation'])
            self.prefix_checked = self.last is None
            for name, stored in state.get('sizing', {}).items():  # a record saved before these has none
                setattr(self, name, deepcopy(stored))
            self.ratio = self.ratios.get(self.answered_model or self.request_model, 1.0)
            self.unmeasured = self.has_response and self.pending_generation is None
            remaining = loop.max_turns - self.logical_turn + int(self.turn_open and not loaded['pending_tool'])
            run.audit.append({'type': 'control_restored', 'sequence': loaded['sequence'], 'phase': self.phase,
                              'logical_turn': self.logical_turn, 'remaining_turns': remaining})
            if remaining < 1:
                raise MaxTurnsExceeded(loop.max_turns)
            loop.max_turns = remaining
        self.published_length = len(run.messages)
        self.prepare_saved = lambda sent: loop.prepare_request(run, deepcopy(sent))
        old_response, old_history, old_continuing = loop.on_response, loop.on_history, loop.continuing
        def received(actual):
            self.received(actual)
            if old_response is not None:
                old_response(actual)
        def published(actual):
            batch = actual.messages[self.published_length:]
            self.published_length = len(actual.messages)
            self.published(batch)
            if old_history is not None:
                old_history(actual)
        loop.on_response, loop.on_history = received, published
        loop.continuing = lambda actual: (self.pending_generation is not None or
                                         old_continuing is not None and old_continuing(actual))

    def snapshot(self) -> dict:
        """Versioned control data; no current run context, credentials or historical Run metrics."""
        return deepcopy({'version': 2 if self.agent.summary_driver is not None else 1,
                         **({'background_job': self.background_job} if self.agent.summary_driver is not None else {}),
                         'definitions': self.definitions,
                         'windows': {model: limits.window for model, limits in self.known.items()},
                         'gave_up': sorted(self.gave_up), 'sent': self.sent, 'reported': self.reported,
                         'has_response': self.has_response, 'answered_model': self.answered_model,
                         'checked': list(self.checked) if self.checked is not None else None,
                         'last': {'request': self.last[0], 'sent': self.last[1]} if self.last is not None else None,
                         'summary': self.summary, 'phase': self.phase, 'ready_request': self.ready_request,
                         'logical_turn': self.logical_turn, 'turn_open': self.turn_open,
                         'overflow_used': self.overflow_used,
                         'sizing': {'ratios': self.ratios, 'stated': self.stated, 'hooked': self.hooked,
                                    'request_model': self.request_model, 'request_tokens': self.request_tokens,
                                    'measured_at': self.measured_at, 'last_tokens': self.last_tokens,
                                    'last_prompt': self.last_prompt}})

    def validate_background(self, state: dict, before: list[dict], after: list[dict]) -> bool:
        """Accept only the exact owned marker in the source-to-control commit gap, with no pending generation."""
        pending = state.get('background_job')
        if pending is None or not pending['reported']:
            return False
        receipt = self.agent.summary_driver.receipt(self.session, pending['handle'])
        added = after[len(before):]
        return (receipt is not None and receipt['status'] == 'published'
                and receipt['position'] >= len(before) and after[receipt['position']] == receipt['marker']
                and [item for item in added if item['role'] != 'notice'] == [receipt['marker']])

    def save(self) -> None:
        if self.checkpoint is not None:
            self.checkpoint.save(self.session.get_items(), self.snapshot())

    def received(self, run: AgentResult) -> None:
        """Record only newly received metadata; errors may add partial usage without another model value."""
        self.has_response = len(run.usage) > self.seen_usage
        if self.has_response:
            self.reported = deepcopy(run.usage[-1])
        if len(run.models) > self.seen_models:
            self.answered_model = next((m for m in reversed(run.models[self.seen_models:]) if m),
                                       self.answered_model)
        self.seen_usage, self.seen_models = len(run.usage), len(run.models)
        self.phase = 'received'
        self.expected_request = None
        self.save()

    def published(self, batch: list[dict]) -> None:
        """Observe a committed whole batch; notices may extend a pending frozen summary's history."""
        self.pending_generation = None
        self.expected_request = None
        if any(item['role'] == 'assistant' for item in batch):
            self.turn_open = False
        if self.summary is None:
            self.phase = 'idle'
        self.save()

    def revalidate_prefix(self) -> None:
        if self.prefix_checked or self.last is None or self.prepare_saved is None:
            return
        saved, sent = self.last
        request = self.prepare_saved(sent)
        definitions = request.tools.definitions()
        current = {'messages': request.chat_messages(), 'model': request.model,
                   **({'tools': definitions} if definitions else {})}
        canonical = lambda value: json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)
        if canonical(current) != canonical(saved):
            raise ConfigError('the saved summary prefix changed under current request policy')
        self.prefix_checked = True

    def limits(self, model: str | None = None) -> ModelLimits:
        """What `model` allows in this run: the client's limits, looked up once, with no more window than a
        refusal stated. An explicit `context_window` holds for every model and skips the lookup, so no output
        limit is known with it. The window is the smaller of the window and the input limit, since compaction
        can only shrink the input. Each limit is None when unknown."""
        model = model or self.agent.model
        if self.agent.context_window:
            found = ModelLimits(window=self.agent.context_window)
        else:
            if model not in self.known:
                self.known[model] = limits_or_unknown(self.client, model)
            found = self.known[model]
        window = min((limit for limit in (found.window, found.input) if limit), default=None)
        return replace(found, window=min(window, self.stated) if window and self.stated else window or self.stated)

    def window(self, model: str | None = None) -> int | None:
        """The context window `model` has in this run; see `limits`."""
        return self.limits(model).window

    def answered_window(self, run: AgentResult) -> int | None:
        """The window of the model that last answered: a router can pick one smaller than its own."""
        return self.window(next((model for model in reversed(run.models) if model), self.answered_model))

    def recheck(self, run: AgentResult, request: Request, sent: list[dict]) -> Generator[dict, None, list[dict] | None]:
        """The loop's `recheck`, after the hooks changed the request: compact when what they added would
        take it past `compact_at`, and return the view to build the request from again; None to keep it,
        which also keeps it as the last request, the prefix a later summary can resend."""
        if self.expected_request is not None:
            current = self.request_body(request)
            canonical = lambda value: json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False)
            if canonical(current) != canonical(self.expected_request):
                raise ConfigError('the prepared model request changed under current request policy')
            self._record_request(request, estimate_tokens(request.tools.definitions()),
                                 estimate_tokens(request.chat_messages()) - estimate_tokens(sent))
            view = None
        else:
            view = yield from self._recheck(run, request, sent)
        if view is None and self.agent.summarize_with_prefix:
            definitions = request.tools.definitions()
            prefix = {"messages": request.chat_messages(), "model": request.model,
                      **({"tools": definitions} if definitions else {})}
            self.last, self.last_tokens, self.last_prompt = (deepcopy(prefix), deepcopy(sent)), None, None
            self.prefix_checked = True
        if view is None:
            self.phase, self.has_response = 'ready', False
            if self.checkpoint is not None:
                self.ready_request = self.request_body(request)
            self.save()
        return view

    def request_body(self, request: Request) -> dict:
        definitions = request.tools.definitions()
        params = {**request.params, **({'tools': definitions} if definitions else {})}
        return chat_body(request.chat_messages(), request.model, self.streaming, params)

    def _recheck(self, run: AgentResult, request: Request,
                 sent: list[dict]) -> Generator[dict, None, list[dict] | None]:
        definitions = estimate_tokens(request.tools.definitions())
        hooked = estimate_tokens(request.chat_messages()) - estimate_tokens(sent)
        try:
            if self.checked is None:
                return None
            window, size = self.checked
            routed = self.window(request.model)
            # a hook sent it to a model with a smaller window, or one known where the agent's model has none
            narrower = routed is not None and (window is None or routed < window)
            window = routed if narrower else window
            if window is None or window in self.gave_up:
                return None
            added = (self._calibrated(hooked + definitions - self.definitions)
                     + output_tokens(request.params) - self.output)
            if (added <= 0 and not narrower) or size + added < self.agent.compact_at * window:
                return None
            if self.background:
                view = yield from self.while_running(run, window, size, max(added, 0))
            else:
                view = yield from self.compact_to_fit(run, window, max(added, 0), source='recheck',
                                                after_definitions=definitions)
            if view is not None:
                self.sent = view
                self.definitions, self.measured_at = definitions, window
                self.checked = window, self.measure_view(run, view) + self.output
            return view
        finally:
            self._record_request(request, definitions, hooked)

    def _record_request(self, request: Request, definitions: int, hooked: int) -> None:
        """What the reply to `request` is measured against: its estimate and what the hooks added to it."""
        self.definitions, self.hooked, self.request_model = definitions, hooked, request.model
        self.request_tokens = estimate_tokens(request.chat_messages()) + definitions

    def compact(self, window: int | None, *, plan: CompactionPlan | None = None,
                **params) -> tuple[bool, dict | None]:
        """Request a summary when there is something to summarize, and store its marker if it shrinks the view.

        Returns whether a marker was stored and the summary's usage, None when none
        was requested. `params` join the summary request, such as an explicit
        `max_tokens`, which replaces the computed cap.
        """
        window = window or self.agent.context_window
        if plan is None:
            plan = self.plan_summary(window, max_tokens=summary_output_limit(params))
        if plan is None:
            return False, None
        items = self.session.get_items()
        chat = origin_client(self.client, self.session, 'summary', lambda: items).chat
        marker, usage = compaction_marker(items, self.agent.model, chat,
                                          window=window, plan=plan, **params)
        if marker is not None:
            self.session.add_items([marker])
        return marker is not None, usage

    def try_summary(self, run: AgentResult, window: int, plan: CompactionPlan, *, source='prepare', extra=0,
             size=None, after_definitions=None, overflow=None) -> tuple[bool, bool]:
        """Compact and record the summary request on the run, also a failed one with known usage.

        Returns whether a marker was stored and whether a summary was paid for.
        With `summarize_with_prefix`, the prefix form is tried first.
        """
        if self.background and self.agent.summary_driver is not None:
            self.start_background(window, extra)
            if not self.has_background():
                return False, False
            return self.store_background(run)[0], True
        items = self.session.get_items()
        prefix = self._prefix_options(window, plan, items)
        if self.checkpoint is not None:
            self.summary = {'items': items, 'window': window, 'plan': asdict(plan), 'prefix': prefix,
                            'stage': 'prefix' if prefix is not None else 'transcript', 'source': source,
                            'extra': extra, 'size': size, 'after_definitions': after_definitions,
                            'resume_view': self.agent._messages(items, window), 'past_usage': [], 'overflow': overflow}
            self.phase = 'summary'
            return self.perform_summary(run)
        chat = origin_client(self.client, self.session, 'summary', lambda: items, run.audit.append).chat
        try:
            marker = request_summary(items, self.agent.model, chat, window, plan, prefix,
                                      run.compactions)
        except APIError:
            return False, True
        if marker is not None:
            self.session.add_items([marker])
            run.compacted = True
        return marker is not None, True

    def perform_summary(self, run: AgentResult) -> tuple[bool, bool]:
        """Continue one frozen summary stage; current invocation usage stays separate from historical prefix data."""
        pending = self.summary
        items, window = pending['items'], pending['window']
        if pending['stage'] == 'prefix':
            self.revalidate_prefix()
        start, previous = len(run.compactions), deepcopy(pending['past_usage'])
        storage_failed = False
        def progress(stage, usage):
            nonlocal storage_failed
            pending['stage'] = stage
            pending['past_usage'] = [*previous, *deepcopy(usage[start:])]
            try:
                self.save()
            except BaseException:
                storage_failed = True
                raise
        chat = origin_client(self.client, self.session, 'summary', lambda: items, run.audit.append,
                             self.snapshot).chat
        try:
            marker = request_summary(items, self.agent.model, chat, window, CompactionPlan(**pending['plan']),
                                      pending['prefix'], run.compactions, stage=pending['stage'], progress=progress)
        except APIError:
            if storage_failed:
                raise
            self.summary, self.phase = None, 'idle'
            return False, True
        current = self.session.get_items()
        if current[:len(items)] != items:
            raise ConfigError('the frozen summary history changed before publication')
        added = current[len(items):]
        if any(item['role'] == 'compaction' for item in added):
            marker = None
        if marker is not None:
            if added:
                marker = {**marker, 'keep': marker['keep'] + len(added), 'added': len(added)}
            self.session.add_items([marker])
            run.compacted = True
        self.summary, self.phase = None, 'idle'
        return marker is not None, True

    def resume_summary(self, run: AgentResult) -> list[dict] | None:
        """Finish a saved summary operation, preserving later batches; a newer marker supersedes the old work."""
        pending = deepcopy(self.summary)
        current = self.session.get_items()
        items = pending['items']
        if current[:len(items)] != items:
            raise ConfigError('the frozen summary history is no longer an ancestor')
        if any(item['role'] == 'compaction' for item in current[len(items):]):
            self.summary, self.phase, self.has_response = None, 'idle', False
            self.save()
            return None
        compacted, requested = self.perform_summary(run)
        window, extra = pending['window'], pending['extra']
        # A request whose summary for what hooks added was not kept goes out as built, at its view's own window.
        kept = pending['source'] == 'recheck' and not compacted
        if pending['source'] == 'recheck' and compacted:
            self.measured_at = window
        view = self.agent._messages(self.session.get_items(), self.measured_at if kept else window)
        known = (self.checked[1] - self.output + self._calibrated(estimate_tokens(current[len(items):]))
                 if kept else None)
        measured = self.measure_view(run, view, known)
        if pending['source'] == 'overflow':
            if not compacted:
                self.save()
                error = pending['overflow']
                cause = APIStatusError(**error['cause']) if error.get('cause') is not None else None
                failure = ContextLimitExceeded(error['message'], requested=error['requested'], window=error['window'])
                raise failure from cause
            self.checked = (window, measured + self.output) if window else None
            return view
        if (not compacted and requested or compacted and measured + self.output + extra
                >= self.agent.compact_at * window):
            self.gave_up.add(window)
        if pending['source'] == 'prepare':
            size = (measured + self.output if compacted
                    else pending['size'] + self._calibrated(estimate_tokens(current[len(items):])))
            self.checked = window, size
            if not compacted:
                self.measure_view(run, view, size - self.output)
        elif pending['after_definitions'] is not None:
            self.definitions = pending['after_definitions']
            self.checked = (window if compacted else self.checked[0]), measured + self.output
        return view

    def _prefix_options(self, window: int | None, plan: CompactionPlan, items: list[dict]) -> dict | None:
        """Build a summary request from the frozen last request and this snapshot; None for a transcript.

        It falls back when the view no longer extends what that request was built from,
        when request hooks omitted or rewrote any of that history,
        or when the request and a summary would not fit the window, or no window is known to say so.
        No session access or hooks are needed by the thread that sends the returned request.
        """
        if not self.agent.summarize_with_prefix or self.last is None or not window:
            return None
        request, sent = self.last
        view = self.agent._messages(items, window)
        if view[:len(sent)] != sent:  # compacted, or rebuilt for another window, since that request
            return None
        system = 1 if sent and sent[0]["role"] == "system" else 0
        found, at = [], system
        for original in sent[system:]:
            while at < len(request["messages"]) and request["messages"][at] != original:
                at += 1
            if at == len(request["messages"]):
                return None  # a filtering or rewriting hook omitted history this marker would replace
            found.append(at)
            at += 1
        if self.checkpoint is not None:
            self.revalidate_prefix()
        cut = len(view) - (len(plan.view) - plan.split)  # where the kept messages start
        # Inside the last request, it stops where that message went out, with what hooks added before it.
        repeated = request["messages"][:found[cut - system]] if cut < len(sent) else request["messages"]
        since = view[len(sent):cut]
        messages = prefix_summary_request([*repeated, *since])
        definitions = estimate_tokens(request.get("tools", []))
        if since and self.last_tokens is not None:  # reported for that request and the reply after it
            tokens = self.last_tokens + self._calibrated(estimate_tokens([*since[1:], messages[-1]]))
        elif not since and self.last_prompt is not None:  # its share of that request's reported tokens
            share = (estimate_tokens(repeated) + definitions) / (estimate_tokens(request["messages"]) + definitions)
            tokens = int(self.last_prompt * share) + self._calibrated(estimate_tokens(messages[-1:]))
        else:
            tokens = self._calibrated(estimate_tokens(messages) + definitions)
        cap = summary_max_tokens(window, tokens)
        if cap is not None and plan.max_tokens is not None:
            cap = min(cap, plan.max_tokens)  # the summary must also leave room for the view after it
        allowed = self.limits(request["model"]).output
        if cap is not None and allowed:
            cap = min(cap, allowed)
        if cap is None or cap < min(SUMMARY_MAX_TOKENS, window // 4, allowed or SUMMARY_MAX_TOKENS):
            return None
        return {**request, "messages": messages, "max_tokens": cap}

    def plan_summary(self, window: int | None, *, max_tokens: int | None = None, extra: int = 0,
              items: list[dict] | None = None) -> CompactionPlan | None:
        items = self.session.get_items() if items is None else items
        plan = plan_compaction(items, window, max_tokens=max_tokens, reserve_tokens=self._reserve(window, extra),
                               ratio=self.ratio)
        return capped_plan(plan, self.limits(self.agent.model).output)  # the model that writes a transcript summary

    def _reserve(self, window: int | None, extra: int = 0) -> int:
        """What the view after a summary must leave room for besides its history."""
        return (self._calibrated(estimate_tokens(self.agent._messages([], window)) + self.definitions)
                + self.output + extra)

    def while_running(self, run: AgentResult, window: int, size: int,
                       extra: int = 0) -> Generator[dict, None, list[dict] | None]:
        """Compaction with `compact_while_running`, before a request of `size` tokens plus `extra`.

        Store the background summary if it is ready, or wait for it from `wait_at`.
        Then, as without one: from `wait_at`, compact now; from `compact_at`, start
        one. A stored summary is followed by these checks on the new view, since the
        messages added while it was made can take that past either threshold again.
        Returns the new view, or None when the request can be sent as it is.
        """
        agent, view = self.agent, None
        pending = self.has_background()
        ready = pending and self.background_ready()
        if pending and (ready or size + extra >= agent.wait_at * window):
            if not ready:
                yield {"type": "compacting"}
            stored, unkept, added = self.store_background(run)
            if unkept:  # an unkept summary is not paid for again at this window
                self.gave_up.add(window)
            if stored:
                view = agent._messages(self.session.get_items(), window)
                size = self.measure_view(run, view) + self.output
                if not added and size + extra >= agent.compact_at * window:
                    self.gave_up.add(window)  # nothing came after it, so summarizing again would not help either
        if self.has_background() or window in self.gave_up:
            return view
        if size + extra >= agent.wait_at * window:
            compacted = yield from self.compact_to_fit(run, window, extra, size=size)
            return compacted if compacted is not None else view
        if size + extra >= agent.compact_at * window:
            self.start_background(window, extra)
        return view

    def start_background(self, window: int, extra: int = 0) -> None:
        """Summarize a snapshot of the session on a daemon thread; the thread never touches the session."""
        snapshot = self.session.get_items()
        plan = self.plan_summary(window, extra=extra, items=snapshot)
        if plan is None:
            return
        prefix = self._prefix_options(window, plan, snapshot)
        driver = self.agent.summary_driver
        if driver is not None:
            owner = self.checkpoint.identity() if self.checkpoint is not None else None
            handle = driver.start(self.session, snapshot=snapshot, plan=plan, model=self.agent.model,
                                  window=window, prefix=prefix, reserve_tokens=self._reserve(window, extra),
                                  owner=owner, ratio=self.ratio, output_limit=self.limits(self.agent.model).output)
            if handle is not None:
                self.background_job = {'handle': handle, 'reported': False}
                self.agent._summary_jobs[self.agent._summary_key(self.session)] = self.background_job
                self.save()
                driver.schedule(self.session, handle)
            return
        chat = origin_client(self.client, self.session, 'summary', lambda: snapshot).chat
        model, future = self.agent.model, Future()
        usage = []

        def work() -> None:
            try:
                future.set_result(request_summary(snapshot, model, chat, window, plan, prefix, usage))
            except BaseException as error:  # raised again on the thread that stores the result
                future.set_exception(error)

        entries, key = self.agent._background, id(self.session)
        owner = ref(self.session, lambda _: entries.pop(key, None))
        entries[key] = Background(snapshot, future, owner, usage)
        threading.Thread(target=work, name="agent-compaction", daemon=True).start()

    def store_background(self, run: AgentResult) -> tuple[bool, bool, int]:
        """`Agent._store_pending` for this run's session, recording the summary on the run."""
        driver = self.agent.summary_driver
        if driver is not None:
            pending = self._pending_background_job()
            def report(reports):
                if not pending['reported']:
                    run.compactions.extend(deepcopy(item['reported_usage']) for item in reports)
                    run.audit.append({'type': 'background_summary_collected', 'handle': deepcopy(pending['handle']),
                                      'reports': deepcopy(reports)})
                    pending['reported'] = True
                    self.save()
            outcome = driver.collect(self.session, pending['handle'], wait=True, cancel=self.cancel,
                                     before_publish=report)
            run.compacted = run.compacted or outcome['stored']
            del self.agent._summary_jobs[self.agent._summary_key(self.session)]
            self.background_job = None
            return outcome['applied'], outcome['unkept'], outcome['added']
        stored, unkept, added = self.agent._store_pending(self.session, run.compactions, cancel=self.cancel)
        run.compacted = run.compacted or stored
        return stored, unkept, added

    def _pending_background_job(self) -> dict | None:
        if self.background_job is None:
            self.background_job = self.agent._pending_summary_job(self.session)
            if self.background_job is not None:
                self.save()
        return self.background_job

    def has_background(self) -> bool:
        if self.agent.summary_driver is not None:
            return self._pending_background_job() is not None
        return id(self.session) in self.agent._background

    def background_ready(self) -> bool:
        driver = self.agent.summary_driver
        if driver is not None:
            handle = self._pending_background_job()['handle']
            driver.schedule(self.session, handle)
            return driver.status(self.session, handle)['ready']
        return self.agent._background[id(self.session)].future.done()

    def _calibrated(self, estimate: int) -> int:
        return round(estimate * self.ratio)

    def measure_view(self, run: AgentResult, view: list[dict], known: int | None = None) -> int:
        """A view's size, `known` or else its estimate scaled, and what relates the two for `run`."""
        whole = self._calibrated(estimate_tokens(view) + self.definitions)
        run.context_ratio, run.context_offset = self.ratio, (whole if known is None else known) - whole
        return whole if known is None else known

    def _report(self) -> dict | None:
        """The session's report as it should be, else None; a backend's failure here costs only an estimate."""
        try:
            return checked_report(self.session.get_context_report())
        except Exception:
            return None

    def remember(self, run: AgentResult, items: list[dict] | None = None) -> None:
        """Keep the latest response's reported tokens with the session, as covering history up to that reply,
        with the model's ratio to the estimate of what they count. A report without input tokens or too far below
        the estimate leaves the earlier one in place, and with it the base for later sizes. Total tokens alone
        give a report, and a ratio only for a model that has none. A small request leaves the ratio as it was.
        A control record's response from before a restart counts as the latest, since this Run never saw it."""
        if len(run.usage) > self.responses:
            self.responses = len(run.usage)
            usage, answered = run.usage[-1], run.model
        elif self.unmeasured and self.has_response:
            usage, answered = self.reported, self.answered_model
        else:
            return
        self.unmeasured = False
        if not isinstance(usage, dict):
            return
        items = self.session.get_items() if items is None else items
        covered = next((index for index in range(len(items), 0, -1) if items[index - 1]["role"] == "assistant"), 0)
        prompt, total = usage.get("prompt_tokens"), usage.get("total_tokens")
        if type(prompt) is int and prompt > 0:
            counted, estimated, calibrate = prompt, self.request_tokens, True
        elif type(total) is int and total > 0 and covered:
            counted, estimated = total, self.request_tokens + estimate_tokens(items[covered - 1:covered])
            calibrate = (answered or self.request_model) not in self.ratios
        else:
            return
        if not covered or counted < BELIEVED_FROM * estimated:
            return
        if calibrate and estimated >= CALIBRATE_FROM:
            self.ratio = max(RATIO_LIMITS[0], min(counted, RATIO_LIMITS[1] * estimated) / estimated)
            self.ratios.update({self.request_model: self.ratio, **({answered: self.ratio} if answered else {})})
        self.last_tokens = reported_tokens(usage)
        self.last_prompt = prompt if type(prompt) is int and prompt > 0 else None
        report = {"tokens": self.last_tokens, "entries": covered,
                  "digest": self._digest(items[:covered], self.measured_at),
                  "definitions": self.definitions, "hooked": self.hooked, "ratios": self.ratios}
        try:
            self.session.set_context_report(report)
        except Exception:  # the answer is already stored: this costs only an estimate later
            pass

    def _digest(self, covered: list[dict], window: int | None) -> str:
        """What a report was measured with: the history it covers, the system prompt, the model, and the window,
        which decides how much of that history a view keeps."""
        measured = [self.agent.system_prompt, self.request_model, window, covered]
        return hashlib.sha256(json.dumps(measured, sort_keys=True).encode()).hexdigest()

    def known_size(self, items: list[dict], window: int | None) -> int | None:
        """The session's last report plus scaled estimates of what joined since, without what hooks added to that
        request; None without a report that still matches.

        A later compaction, a change to what the report covers, or a different system prompt, model or window
        leaves it behind. A match also restores what the reported request carried.
        """
        report = self._report()
        if report is None or report["entries"] > len(items):
            return None
        rest = items[report["entries"]:]
        if (self._digest(items[:report["entries"]], window) != report["digest"]
                or any(item["role"] == "compaction" for item in rest)):
            return None
        self.definitions, self.hooked = report["definitions"], report["hooked"]
        return max(0, report["tokens"] + self._calibrated(estimate_tokens(model_messages(rest)))
                   - self._calibrated(report["hooked"]))
