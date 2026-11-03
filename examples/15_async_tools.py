"""Phase 7, offline: fetch contacts while HTML is still pending, then send only after its dependencies finish."""

import threading

from agent import Agent, ScriptedClient, Tool
from agent.ext.async_tools import AsyncTools
from examples._offline import async_tools_chat

html_started = threading.Event()
release_html = threading.Event()
pdf_ready = threading.Event()
contacts_ready = threading.Event()
style_ready = threading.Event()
observed = {}


def read_html():
    html_started.set()
    if not release_html.wait(3):
        raise RuntimeError("the dependent branch never released the HTML read")
    return {"title": "Opening keynote", "text": "Systems have independent resources."}


def read_xls():
    return [{"name": "Ada", "email": "ada@example.test"}]


def read_style():
    style_ready.set()
    return {"font": "sans-serif"}


def fetch_contacts(rows):
    if not html_started.wait(2):
        raise RuntimeError("HTML did not start")
    observed["fetch_while_html_pending"] = not release_html.is_set()
    contacts = [row["email"] for row in rows] + ["chair@example.test"]
    contacts_ready.set()
    release_html.set()
    return contacts


def save_pdf(html):
    document = {"path": "event.pdf", "summary": html["title"] + ": " + html["text"]}
    pdf_ready.set()
    return document


def send(pdf, contacts, style):
    ready = pdf_ready.is_set() and contacts_ready.is_set() and style_ready.is_set()
    if not ready:
        raise RuntimeError("send was proposed before all dependencies completed")
    observed["send_waited_for_inputs"] = ready
    return {"answer": f"Prepared {pdf['path']} for {len(contacts)} contacts using {style['font']}.",
            "network_messages_sent": 0}


specs = [
    Tool("read_html", "Read the webpage", {"type": "object", "properties": {}}, read_html),
    Tool("read_xls", "Read attendee rows", {"type": "object", "properties": {}}, read_xls),
    Tool("read_style", "Read style settings", {"type": "object", "properties": {}}, read_style),
    Tool("fetch_contacts", "Use attendee rows to resolve contacts", {"type": "object",
         "properties": {"rows": {"type": "array"}}, "required": ["rows"]}, fetch_contacts),
    Tool("save_pdf", "Summarize the HTML into an in-memory PDF record", {"type": "object",
         "properties": {"html": {"type": "object"}}, "required": ["html"]}, save_pdf),
    Tool("send", "Prepare the final message without sending any network message", {"type": "object",
         "properties": {"pdf": {"type": "object"}, "contacts": {"type": "array"}, "style": {"type": "object"}},
         "required": ["pdf", "contacts", "style"]}, send),
]

try:
    with AsyncTools(specs) as background:
        agent = Agent(model="offline", tools=background.tools(), inbox=background.finished, compact_at=None,
                      client=ScriptedClient(async_tools_chat()))
        result = agent.run("Summarize the page and prepare an announcement for attendees and the chair.", max_turns=30)
finally:
    release_html.set()
print("mode: turn-boundary asynchronous tools")
print("fetch started while HTML was pending:", observed["fetch_while_html_pending"])
print("send waited for all inputs:", observed["send_waited_for_inputs"])
print("answer:", result.content)
print("network messages sent: 0")
