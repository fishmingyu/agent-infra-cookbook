"""Lesson 27 · trajectory: you write Budget.before_request and Trace.before_request: stop before a request that
could exceed the budget, and
fingerprint what each request was prepared from.

The rest is provided in observability_base.py.
"""

from dataclasses import replace
import hashlib
import json

from agent.context.compaction_base import estimate_tokens
from agent.errors import ConfigError, TokenBudgetExceeded
from agent.ext.observability_base import BudgetBase, TraceBase


class Trace(TraceBase):
    """Place after request-mutating hooks to fingerprint the preparation it sees; no prompt/argument text is logged."""

    def before_request(self, request):
        if request.recovery:  # finishing a recorded batch sends no request
            return request
        prefix = {'model': request.model, 'system': request.system, 'tools': request.tools.definitions()}
        digest = hashlib.sha256(json.dumps(prefix, sort_keys=True, ensure_ascii=True).encode()).hexdigest()
        request.run.audit.append({'kind': 'request_preparation', 'model': request.model,
            'prefix_sha256': digest, 'tools': [t.name for t in request.tools],
            'estimated_input': estimate_tokens(request.chat_messages()) + estimate_tokens(prefix['tools'])})
        return request


class Budget(BudgetBase):
    """Stop a run before a model request that could take it past `max_tokens`; optionally route the model."""

    def before_request(self, request):
        if request.recovery:
            return request
        spent = 0
        summaries = [usage for usage in getattr(request.run, 'compactions', []) if usage is not None]
        for usage in [*request.run.usage, *summaries]:
            usage = usage or {}
            total = usage.get('total_tokens')
            if total is None and all(type(usage.get(k)) is int for k in ('prompt_tokens', 'completion_tokens')):
                total = usage['prompt_tokens'] + usage['completion_tokens']
            if type(total) is not int or total < 0:
                raise ConfigError('cannot enforce the token budget: a response reported no valid usage')
            spent += total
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
