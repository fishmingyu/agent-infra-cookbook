"""Provided: the parts of observability.py that lesson 27 · trajectory does not write.

Request fingerprints, bounded parent-run token budgets and trusted model routing.

Trace appends control metadata to Run.audit, not to model context. A stable configuration-prefix fingerprint
is not evidence of a provider KV-cache hit; inspect actual usage separately. Budget counts reported usage of
this invocation plus its known summaries and estimates the next input with an output reservation. Estimates
are not provider tokenization or a hard billing ceiling. Missing usage stops subsequent requests fail-closed.
Background children and earlier durable invocations require application-level accounting of their own.
"""

import math

from agent.loop.base import Hook


class TraceBase(Hook):
    """Place after request-mutating hooks to fingerprint the preparation it sees; no prompt/argument text is logged."""



class BudgetBase(Hook):
    """Stop a run before a model request that could take it past `max_tokens`; optionally route the model.

    A request costs the usage reported so far (responses and compaction summaries), plus its input, plus its output
    limit: the request's own `max_tokens` or `max_completion_tokens` when set, else `reserve_output`, an estimate
    that a longer answer can exceed. The input is the estimate as `run.context_ratio` and `run.context_offset`
    correct it, since a session run knows it from reported tokens. The request is sent as it is, apart from the
    model `choose(request)` returns; a configured `windows[model]` must hold the input and output limit too.
    It sees what hooks before it added, so place it after any hook that adds to the request.

    Raises TokenBudgetExceeded before a request that does not fit. Raises ConfigError when the budget cannot be
    enforced: a response without reported usage, or a route to a model missing from `windows`. A summary request
    is sent before hooks run, so it is counted once reported, not stopped in advance; one with no usage at all, as
    when it is refused, counts for nothing. A recovery request, which
    only finishes a recorded tool batch, is not checked.
    """

    def __init__(self, max_tokens: int, *, reserve_output: int = 256, choose=None, windows=None):
        if any(not math.isfinite(value) or value < 1 for value in (max_tokens, reserve_output)):
            raise ValueError('token budget and output reservation must be positive and finite')
        self.max_tokens, self.reserve = max_tokens, reserve_output
        self.choose = choose
        self.windows = dict(windows or {})
        if any(not math.isfinite(value) or value < 1 for value in self.windows.values()):
            raise ValueError('model windows must be positive and finite')
