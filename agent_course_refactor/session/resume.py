"""Lesson 18 · sessions: you write check_resumable and new_request: what resume() needs from a saved conversation,
and
the note a new request gets when the one before it was never answered.
"""

from agent.session.base import Session


UNANSWERED = "[No answer was given to the request above: it was interrupted or failed.]"


def check_resumable(session: Session) -> None:
    stored = [item for item in session.get_items() if item["role"] not in ("compaction", "branch_summary")]
    if not stored or stored[-1]["role"] not in ("user", "input", "notice", "tool"):
        raise ValueError("session has no unfinished request to resume")


def new_request(session: Session, user: dict) -> list[dict]:
    """Prepend an unanswered-request note when the last message of the conversation is a request."""
    stored = [item for item in session.get_items() if item["role"] in ("user", "input", "assistant", "tool")]
    if stored and stored[-1]["role"] in ("user", "input"):
        return [{"role": "user", "content": UNANSWERED}, user]
    return [user]
