"""Request fingerprints, bounded parent-run token budgets and trusted model routing.

Trace appends control metadata to Run.audit, not to model context. A stable configuration-prefix fingerprint
is not evidence of a provider KV-cache hit; inspect actual usage separately. Budget counts reported usage of
this invocation plus its known summaries and estimates the next input with an output reservation. Estimates
are not provider tokenization or a hard billing ceiling. Missing usage stops subsequent requests fail-closed.
Background children and earlier durable invocations require application-level accounting of their own.
"""

from dataclasses import replace
import hashlib
import json
import math
import warnings

from agent.context.compaction import estimate_tokens
from agent.errors import ConfigError, TokenBudgetExceeded
from agent.loop import Extension, Hook


class Trace(Hook):
    """Place after request-mutating hooks to fingerprint the preparation it sees; no prompt/argument text is logged."""

    def extension(self):
        """Observe only actual dispatches, after all rebuilds and final checks."""
        class DispatchTrace(Extension):
            name = "trace"
            def observe(self, event):
                if event["type"] != "request": return None
                request = event["request"]
                prefix = {"model": request.model, "system": request.system,
                          "tools": request.tools}
                encoded = json.dumps(prefix, sort_keys=True, ensure_ascii=True, default=dict).encode()
                digest = hashlib.sha256(encoded).hexdigest()
                return {"kind": "request_preparation", "model": request.model, "prefix_sha256": digest,
                        "tools": [tool["function"]["name"] for tool in request.tools],
                        "estimated_input": event["input_tokens"]}
        return DispatchTrace()

    def before_request(self, request):
        if request.recovery:  # finishing a recorded batch sends no request
            return request
        prefix = {'model': request.model, 'system': request.system, 'tools': request.tools.definitions()}
        digest = hashlib.sha256(json.dumps(prefix, sort_keys=True, ensure_ascii=True).encode()).hexdigest()
        request.run.audit.append({'kind': 'request_preparation', 'model': request.model,
            'prefix_sha256': digest, 'tools': [t['function']['name'] for t in prefix['tools']],
            'estimated_input': estimate_tokens(request.chat_messages()) + estimate_tokens(prefix['tools'])})
        return request


class Budget(Hook):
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
    when it is refused, counts for nothing. A recovery request, which only finishes a recorded tool batch, is not
    checked. A request that fits leaves the numbers it was checked with in `Run.audit`, as a `budget` row.
    """

    def __init__(self, max_tokens: int, *, reserve_output: int = 256, choose=None, windows=None):
        if any(not math.isfinite(value) or value < 1 for value in (max_tokens, reserve_output)):
            raise ValueError('token budget and output reservation must be positive and finite')
        self.max_tokens, self.reserve = max_tokens, reserve_output
        if choose is not None:
            warnings.warn("Budget(choose=...) is deprecated; use Agent(route=...)", DeprecationWarning, stacklevel=2)
        if windows is not None:
            warnings.warn("Budget(windows=...) is deprecated; context control owns model windows",
                          DeprecationWarning, stacklevel=2)
        self.choose = choose
        self.windows = dict(windows or {})
        if any(not math.isfinite(value) or value < 1 for value in self.windows.values()):
            raise ValueError('model windows must be positive and finite')

    def extension(self):
        """Check spending against the final calibrated size, after context control has compacted it."""
        budget = self
        class Spending(Extension):
            name = "budget"
            order = 100
            def check(self, request, view):
                spent = _reported(view.usage, view.compaction_usage)
                output = request.params.get("max_completion_tokens", request.params.get("max_tokens", budget.reserve))
                if type(output) is not int or output < 1:
                    raise ValueError("output reservation must be a positive integer")
                size = view.input_tokens or estimate_tokens(request.messages) + estimate_tokens(request.tools)
                if spent + size + output > budget.max_tokens:
                    raise TokenBudgetExceeded(f"the next request could exceed the token budget: "
                                              f"{spent} reported, {size} input, {output} output")
                self.checked = {"kind": "budget", "model": request.model, "reported_spent": spent,
                                "estimated_input": size, "reserved_output": output}
            def observe(self, event):  # a check has no Run to record on; the request it let through is observed next
                return self.checked if event["type"] == "request" else None
        return Spending()

    def before_request(self, request):
        if request.recovery:
            return request
        spent = _reported(request.run.usage, getattr(request.run, 'compaction_usage', ()))
        model = self.choose(request) if self.choose is not None else request.model
        if not isinstance(model, str) or not model or (self.windows and model not in self.windows):
            raise ConfigError('cannot enforce the token budget: the router chose an unconfigured model')
        output_key = 'max_completion_tokens' if 'max_completion_tokens' in request.params else 'max_tokens'
        output = request.params.get(output_key, self.reserve)
        if type(output) is not int or output < 1:
            raise ValueError(f'{output_key} must be a positive integer')
        size = estimate_tokens(request.chat_messages()) + estimate_tokens(request.tools.definitions())
        fitted = round(size * request.run.context_ratio) + request.run.context_offset
        if spent + fitted + output > self.max_tokens:
            raise TokenBudgetExceeded(f'the next request could exceed the token budget: {spent} reported, '
                                      f'about {fitted} input and {output} output, of {self.max_tokens}')
        if self.windows and fitted + output > self.windows[model]:
            raise TokenBudgetExceeded(f'the next request could exceed the window of {model}')
        request.run.audit.append({'kind': 'budget', 'model': model, 'reported_spent': spent,
                                  'estimated_input': size, 'reserved_output': output})
        return replace(request, model=model)


def _reported(usage, summaries) -> int:
    """The tokens a run's responses and summary requests reported, for both forms of Budget. A summary with no usage
    at all counts for nothing; a response without one, or a count that is not valid, raises ConfigError."""
    spent = 0
    for entry in (*usage, *(entry for entry in summaries if entry is not None)):
        entry = entry or {}
        total = entry.get('total_tokens')
        if total is None and all(type(entry.get(key)) is int for key in ('prompt_tokens', 'completion_tokens')):
            total = entry['prompt_tokens'] + entry['completion_tokens']
        if type(total) is not int or total < 0:
            raise ConfigError('cannot enforce the token budget: a response reported no valid usage')
        spent += total
    return spent
