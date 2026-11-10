"""Provided: the parts of capabilities.py that lesson 21 · capabilities does not write.

Trusted identity/argument capabilities and explicit provenance for untrusted tool data.

Policy narrows request tools and checks arguments before approval. Identity comes only from run context,
never from a model argument or fetched text. Rules must return exactly True; errors deny. A provenance label
is evidence for the reader/model, not a prompt-injection detector or a security boundary by itself. Actual
world-facing handlers still enforce filesystem, network and backend policy. Calls a program or plan makes
pass the same before_tool check through run_guard().
"""

from agent.loop.base import Hook
from agent.tools.tool import run_context


class CapabilitiesBase(Hook):
    """Offer and allow each identity only its tools, with rules over their arguments; label untrusted results.

    `rules` maps an identity to {tool name: rule}, where rule(arguments, context) must return exactly True to
    allow the call; anything else, or an exception, denies it. `principal(context)` reads the identity from the
    run's context; an identity missing from `rules`, or a failure, has no tools. Each decision is appended to
    `Run.audit`. The result of a tool named in `untrusted` that ran is sent as {provenance, data}; a refusal or
    rejection the runtime answered for the tool is not the tool's data and stays as it is. check(name,
    arguments) applies the same rules for a registry outside a run, with run_context() as the context.
    """

    def __init__(self, rules, *, principal=lambda context: context['user'], untrusted=()):
        self.rules = {identity: dict(tools) for identity, tools in rules.items()}
        self.principal = principal
        self.untrusted = frozenset(untrusted)

    def check(self, name, arguments):
        return None if self.allowed(name, arguments, run_context()) else 'operation exceeds the current capability'
