"""Trusted identity/argument capabilities and explicit provenance for untrusted tool data.

Policy narrows request tools and checks arguments before approval. Identity comes only from run context,
never from a model argument or fetched text. Rules must return exactly True; errors deny. A provenance label
is evidence for the reader/model, not a prompt-injection detector or a security boundary by itself. Actual
world-facing handlers still enforce filesystem, network and backend policy. Calls a program or plan makes
pass the same before_tool check through run_guard().
"""

from dataclasses import replace
import json

from agent.loop import Extension, Hook
from agent.tools.registry import ToolRequestContext, run_context


class Capabilities(Hook):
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

    def extension(self):
        """Intersect permissions after every tool contribution, and retain nested-call checks and provenance."""
        policy = self
        class Permissions(Extension):
            name = "capabilities"
            security = True
            def allowed_tools(self, view): return set(policy.rules.get(policy.identity(view.context), {}))
            def allow_call(self, call, view):
                if policy.allowed(call["name"], call["arguments"], view.context):
                    return None
                return "operation exceeds the current capability"
            def after_tool(self, call, message, request): return policy.after_tool(call, message, request)
            def observe(self, event):
                if event["type"] == "call_check" and event["extension"] == self.name:
                    return {"kind": "capability", "tool": event["call"]["name"],
                            "principal": policy.identity(event["context"]), "allowed": event["allowed"]}
        return Permissions()

    def identity(self, context):
        context = context.value if isinstance(context, ToolRequestContext) else context
        try:
            identity = self.principal(context)
            return identity if isinstance(identity, str) and identity in self.rules else None
        except Exception:
            return None

    def allowed(self, name, arguments, context):
        context = context.value if isinstance(context, ToolRequestContext) else context
        identity = self.identity(context)
        rule = self.rules.get(identity, {}).get(name)
        if rule is None:
            return False
        try:
            return rule(arguments, context) is True
        except Exception:
            return False

    def check(self, name, arguments):
        return None if self.allowed(name, arguments, run_context()) else 'operation exceeds the current capability'

    def before_request(self, request):
        names = self.rules.get(self.identity(request.context), {})
        return replace(request, tools=request.tools.only(t.name for t in request.tools if t.name in names))

    def before_tool(self, name, arguments, request):
        # An entry point the registry keeps, such as find_tools, grants nothing; its rules are those of what it reaches.
        allowed = name in request.tools.kept() or self.allowed(name, arguments, request.context)
        request.run.audit.append({'kind': 'capability', 'tool': name,
            'principal': self.identity(request.context), 'allowed': allowed})
        return None if allowed else 'operation exceeds the current capability'

    def after_tool(self, call, message, request):
        name = call['function']['name']
        record = next((row for row in reversed(request.run.audit)
                       if row.get('kind') == 'tool_execution' and row.get('call_id') == call['id']), {})
        if name not in self.untrusted or record.get('ran') is False:
            return message
        content = message['content']
        text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
        payload = {'provenance': {'source_tool': name, 'trust': 'untrusted-data'}, 'data': text}
        return {**message, 'content': json.dumps(payload, ensure_ascii=False)}
