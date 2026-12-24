"""Phase 7, offline: the model starts three reads at once; the contact lookup starts from the attendee sheet while
the event page is still being read, and the announcement is prepared only once the PDF, the contacts and the style
are in. Each request is printed with the results that joined it and what the model asked for.

Scripted replies stand in for the model, and functions in memory for the files and the announcement; nothing is
sent. Events keep the run in the order the lesson draws (ASYNC_RUN in book/learn/film-async.mjs).
"""

import json
import threading
import time

from agent import Agent, ScriptedClient, Tool
from agent.ext.scale.async_tools import NOTIFICATION, AsyncTools
from examples._offline import async_tools_chat

# The request each task ends during, once that request is out and never sooner: the sheet while request 2 waits,
# the style while request 3 is being written, the page while request 4 waits, the contacts while request 5 is being
# written, the PDF and the announcement while requests 6 and 8 wait.
ENDS = {"read_xls": 2, "read_style": 3, "read_html": 4, "fetch_contacts": 5, "save_pdf": 6, "send": 8}
out = [threading.Event() for _ in range(10)]  # out[n] is set once request n has gone out
lookup_started = threading.Event()
finished = set()
observed = {}


def ends(tool, value):
    """Return a task's value once the request it ends during has gone out, and note that the task has ended."""
    if not out[ENDS[tool]].wait(5):
        raise RuntimeError(f"request {ENDS[tool]} never went out")
    finished.add(tool)
    return value


def read_html():
    if not lookup_started.wait(5):  # the page is still being read when the contact lookup starts
        raise RuntimeError("the contact lookup never started")
    return ends("read_html", {"title": "Opening keynote", "text": "Systems have independent resources."})


def read_xls():
    return ends("read_xls", [{"name": "Noor", "email": "noor@example.test"}])


def read_style():
    return ends("read_style", {"font": "sans-serif"})


def fetch_contacts(rows):
    observed["lookup started while the page was read"] = "read_html" not in finished
    lookup_started.set()
    return ends("fetch_contacts", [row["email"] for row in rows] + ["chair@example.test"])


def save_pdf(html):
    return ends("save_pdf", {"path": "event.pdf", "summary": html["title"] + ": " + html["text"]})


def send(pdf, contacts, style):
    observed["send waited for all inputs"] = {"save_pdf", "fetch_contacts", "read_style"} <= finished
    if not observed["send waited for all inputs"]:
        raise RuntimeError("send was proposed before all its inputs were in")
    return ends("send", {"answer": f"Prepared {pdf['path']} for {len(contacts)} contacts using {style['font']}.",
                         "network_messages_sent": 0})


chat = async_tools_chat()


def model(messages, **kwargs):
    """The scripted model at the lesson's pace. A task that ends while request n is being written, not while a
    wait_tasks call waits, has ended before the reply comes back; the reply was fixed by what the request carried."""
    number = sum(message["role"] == "assistant" for message in messages) + 1
    out[number].set()
    reply = chat(messages, **kwargs)
    if '"wait_tasks"' not in reply:
        for tool in [tool for tool, during in ENDS.items() if during == number]:
            while any(task["tool"] == tool and task["status"] == "running" for task in background.records):
                time.sleep(0.01)
    return reply


specs = [
    Tool("read_html", "Read the event page", {"type": "object", "properties": {}}, read_html),
    Tool("read_xls", "Read the attendee sheet's rows", {"type": "object", "properties": {}}, read_xls),
    Tool("read_style", "Read the style settings", {"type": "object", "properties": {}}, read_style),
    Tool("fetch_contacts", "Look up contacts from the attendee rows", {"type": "object",
         "properties": {"rows": {"type": "array"}}, "required": ["rows"]}, fetch_contacts),
    Tool("save_pdf", "Summarize the event page into a PDF record held in memory", {"type": "object",
         "properties": {"html": {"type": "object"}}, "required": ["html"]}, save_pdf),
    Tool("send", "Prepare the announcement without sending any network message", {"type": "object",
         "properties": {"pdf": {"type": "object"}, "contacts": {"type": "array"}, "style": {"type": "object"}},
         "required": ["pdf", "contacts", "style"]}, send),
]

try:
    with AsyncTools(specs) as background:
        agent = Agent(model="offline", tools=background.tools(), inbox=background.finished, compact_at=None,
                      client=ScriptedClient(model))
        result = agent.run("Summarize the event page and prepare the announcement.", max_turns=30)
finally:
    for request in out:
        request.set()
    lookup_started.set()
print("mode: turn-boundary asynchronous tools")
replies = {message["tool_call_id"]: json.loads(message["content"]) for message in result.messages
           if message["role"] == "tool"}


def asked(call):
    """A call by its tool's name; a wait_tasks call with the counts it returned."""
    name, reply = call["function"]["name"], replies[call["id"]]
    if name != "wait_tasks":
        return name
    return f"{name} -> {json.dumps({key: reply[key] for key in ('ready', 'pending')})}"


# Each request, with the reports its inbox took, and what the model asked for in reply.
joined, number = [], 0
for message in result.messages:
    if message["role"] == "notice":
        joined.append(json.loads(message["content"].removeprefix(NOTIFICATION))["tool"])
    elif message["role"] == "assistant":
        number += 1
        calls = ", ".join(asked(call) for call in message.get("tool_calls") or [])
        print(f"request {number} with {', '.join(joined) or 'no results'}: {calls or 'the answer'}")
        joined = []
print("lookup started while the page was read:", observed["lookup started while the page was read"])
print("send waited for all inputs:", observed["send waited for all inputs"])
print("answer:", result.content)
print("network messages sent: 0")
