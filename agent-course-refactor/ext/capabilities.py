"""Lesson 21 · capabilities: you write Capabilities.identity, allowed, before_request, before_tool and after_tool:
tools and arguments allowed per
trusted identity, checked when a call runs, and untrusted results marked.

The rest is provided in capabilities_base.py.
"""

from dataclasses import replace
import json

from agent.ext.capabilities_base import CapabilitiesBase


class Capabilities(CapabilitiesBase):
    """Offer and allow each identity only its tools, with rules over their arguments; label untrusted results."""

    def identity(self, context):
        try:
            identity = self.principal(context)
            return identity if isinstance(identity, str) and identity in self.rules else None
        except Exception:
            return None

    def allowed(self, name, arguments, context):
        identity = self.identity(context)
        rule = self.rules.get(identity, {}).get(name)
        if rule is None:
            return False
        try:
            return rule(arguments, context) is True
        except Exception:
            return False

    def before_request(self, request):
        names = self.rules.get(self.identity(request.context), {})
        return replace(request, tools=request.tools.only(t.name for t in request.tools if t.name in names))

    def before_tool(self, name, arguments, request):
        allowed = self.allowed(name, arguments, request.context)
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
