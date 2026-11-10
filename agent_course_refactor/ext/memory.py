"""Lesson 11 · memory: you write Memory.scope_of, facts, remember, forget and hook, and ShowFacts.before_request:
facts kept per scope,
and shown at the start of every later conversation in that scope.

The rest is provided in memory_base.py.
"""

from dataclasses import replace

from agent.loop.base import Hook, Request
from agent.tools.tool import run_context
from agent.ext.memory_base import HEADING, MAX_FACT_CHARS, MemoryBase, ShowFactsBase


class Memory(MemoryBase):
    """Facts by scope, kept in `path` after every change, or only in this process when `path` is None."""

    def scope_of(self, context=None) -> str:
        """The scope for a run's `context`, by default that of the run whose tool is executing."""
        context = run_context() if context is None else context
        return self.scope(context) if self.scope is not None else "default"

    def facts(self, scope: str = "default") -> list[dict]:
        """The facts of one scope, oldest first: `{"id": ..., "text": ...}`."""
        with self._lock:
            return [dict(fact) for fact in self.read_scopes().get(scope, ())]

    def remember(self, text: str) -> dict:
        """Save a fact in the current run's scope and return it with its id."""
        if not isinstance(text, str) or not text.strip():
            raise ValueError("text must be a nonempty string")
        if len(text) > MAX_FACT_CHARS:
            raise ValueError(f"a fact is at most {MAX_FACT_CHARS} characters; save a shorter one")
        scope = self.scope_of()
        with self._lock:
            scopes = self.read_scopes()
            facts = scopes.get(scope, [])
            if len(facts) >= self.max_facts:
                raise ValueError(f"the memory is full at {self.max_facts}; forget a fact first")
            fact = {"id": self._next_id, "text": text.strip()}
            self.write_scopes({**scopes, scope: [*facts, fact]})
        return fact

    def forget(self, id: int) -> dict:
        """Drop a fact of the current run's scope by its id."""
        if type(id) is not int:  # from the model: true or 1.0 would match fact 1
            raise ValueError("id must be an integer")
        scope = self.scope_of()
        with self._lock:
            scopes = self.read_scopes()
            facts = scopes.get(scope, [])
            kept = [fact for fact in facts if fact["id"] != id]
            if len(kept) == len(facts):
                raise ValueError(f"no fact has id {id}")
            self.write_scopes({**scopes, scope: kept})
        return {"forgot": id}

    def hook(self) -> Hook:
        """A hook that lists the facts of the run's scope after each request's system prompt."""
        return ShowFacts(self)


class ShowFacts(ShowFactsBase):
    def before_request(self, request: Request) -> Request:
        facts = self.memory.facts(self.memory.scope_of(request.context))
        if not facts:
            return request
        listed = "\n".join(f"[{fact['id']}] {fact['text']}" for fact in facts)
        return replace(request, system=f"{request.system}\n\n{HEADING}\n{listed}".strip())
