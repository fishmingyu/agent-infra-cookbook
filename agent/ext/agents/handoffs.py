"""Handoffs: one conversation, several roles, and the model passes it from one role to the next.

A role is a section of the system prompt and a set of tools. One role is active at a time: its section joins the
system prompt, and only its tools are offered, with one `transfer_to_<name>` tool, which takes no arguments, for
each role it may hand to. A transfer changes the active role in the extension's state, which is stored with the
whole tool batch, so the next request carries the new role's section and tools over the same history, and a saved,
resumed or compacted session goes on with that role. A subagent returns to its parent; a handoff does not return:
the new role answers until it transfers again. The loop is unchanged. See docs/phase20-handoffs.md.
"""

from dataclasses import dataclass
import re

from agent.errors import ConfigError
from agent.loop import Extension
from agent.messages import is_request
from agent.tools.registry import Tool, run_context

PREFIX = "transfer_to_"
NAME = re.compile(r"[A-Za-z0-9_-]{1,52}")  # with the prefix, within the 64 characters of a function name
NO_ARGUMENTS = {"type": "object", "properties": {}, "additionalProperties": False}


@dataclass(frozen=True)
class Role:
    """One role: `prompt`, its section of the system prompt, `tools`, offered only while it is active, and `to`,
    the roles it may hand the conversation to; empty means every other role."""

    prompt: str
    tools: list[Tool]
    to: tuple[str, ...] = ()


class Handoffs:
    """Roles that pass one conversation between them: `Agent(tools=handoffs.tools(), extensions=[handoffs])`.

    `roles` maps a name to its `Role`, and `start` is the role that answers first. The roles' tools go in the
    agent's registry, through `tools()`; the extension gives each request the active role's prompt section, adds
    its transfer tools and leaves only those and the active role's tools in the request. Any other tool, the
    agent's own included, is not offered, and a call to it is answered as an unknown tool.

    The state, `{"active": name, "handoffs": n, "user_requests": k}`, names the active role, and counts the
    transfers made while answering the k-th user request of the history. Only a transfer tool changes it, through
    the `handoffs.transfer` action, and the change is visible from the request after its batch. In one batch the
    first transfer counts; a later one is refused with the name of the role that took over. A transfer past
    `max_handoffs` for one user request is refused too, so two roles cannot pass a request back and forth for
    ever. A refusal is the tool's error, which the model reads; the active role stays. A new user request starts
    the count again; a resumed one keeps it.

    An empty `roles`, a role name that cannot follow `transfer_to_` in a tool name, a `to` naming no other role,
    two different tools with one name, a role tool named like a transfer tool, an unknown `start` or
    `max_handoffs` below 1 raise ValueError. A session whose saved active role is not in `roles` stops with
    ConfigError before the request.
    """

    def __init__(self, roles: dict[str, Role], *, start: str, max_handoffs: int = 8):
        if not roles:
            raise ValueError("handoffs need at least one role")
        transfers = {PREFIX + name for name in roles}
        self.roles, self.targets, tools = dict(roles), {}, {}
        for name, role in self.roles.items():
            if not NAME.fullmatch(name):
                raise ValueError(f"role name {name!r} must be 1-52 letters, digits, '_' or '-'")
            wrong = [target for target in role.to if target not in roles or target == name]
            if wrong:
                raise ValueError(f"role {name} hands to {', '.join(map(repr, wrong))}, which is not another role")
            for tool in role.tools:
                if tool.name in transfers:
                    raise ValueError(f"role {name} has a tool named like a transfer tool: {tool.name}")
                if tools.setdefault(tool.name, tool) != tool:  # one name must mean one tool in the registry
                    raise ValueError(f"two different tools are named {tool.name}")
            self.targets[name] = tuple(dict.fromkeys(role.to)) or tuple(other for other in roles if other != name)
        if start not in roles:
            raise ValueError(f"start {start!r} is not a role")
        if max_handoffs < 1:
            raise ValueError("max_handoffs must be a positive integer")
        self.start, self.max_handoffs, self._tools = start, max_handoffs, list(tools.values())

    def tools(self) -> list[Tool]:
        """Every role's tools, each once, for the agent's registry; the extension offers only the active role's."""
        return list(self._tools)

    def active(self, state) -> str:
        """The active role in an extension state; a saved name that is not a role raises ConfigError."""
        name = state.get("active")
        if name not in self.roles:
            raise ConfigError(f"the session's active role {name!r} is not one of the roles: {', '.join(self.roles)}")
        return name

    def transfer(self, active: str, target: str, requests: int) -> Tool:
        """The tool that hands the conversation from `active` to `target`, in a history with `requests` user
        requests. It returns {"from", "to"}; the change waits for the end of its batch."""
        def transfer():
            run_context().request("handoffs.transfer", {"from": active, "to": target, "user_requests": requests})
            return {"from": active, "to": target}
        return Tool(PREFIX + target, f"Hand this conversation to {target}, which answers from the next reply on with "
                    f"its own instructions and tools. It does not hand it back unless it transfers again.",
                    NO_ARGUMENTS, transfer)

    def after(self, value, state) -> dict:
        """The state after the transfer `value` describes, or ValueError, which the model reads as the tool's result.

        A transfer from a role that is no longer active was not the first of its batch: the role in `state` took
        over already. The count starts again when `value` counts other user requests than `state` does."""
        active = state["active"]
        if value["from"] != active:
            raise ValueError(f"{active} took over earlier in this batch; only the first transfer counts")
        count = state["handoffs"] if state["user_requests"] == value["user_requests"] else 0
        if count >= self.max_handoffs:
            raise ValueError(f"this request has been handed on {count} times, the most allowed; "
                             f"answer it as {active}")
        return {"active": value["to"], "handoffs": count + 1, "user_requests": value["user_requests"]}

    def extension(self) -> Extension:
        """The extension: the active role's section, its transfer tools, and only its tools allowed."""
        handoffs = self
        class Active(Extension):
            name = "handoffs"
            def initial_state(self): return {"active": handoffs.start, "handoffs": 0, "user_requests": 0}
            def prompt(self, view): return handoffs.roles[handoffs.active(view.state)].prompt or None
            def tools(self, view):
                active = handoffs.active(view.state)
                requests = sum(1 for entry in view.history if is_request(entry))
                return [handoffs.transfer(active, target, requests) for target in handoffs.targets[active]]
            def allowed_tools(self, view):
                active = handoffs.active(view.state)
                return ({tool.name for tool in handoffs.roles[active].tools}
                        | {PREFIX + target for target in handoffs.targets[active]})
            def request(self, action, value, state):
                if action != "handoffs.transfer":
                    return super().request(action, value, state)
                return handoffs.after(value, state)
        return Active()
