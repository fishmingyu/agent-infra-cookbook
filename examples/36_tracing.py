"""July's report lacks an amount, and its trace says why: one trace across two processes, offline.

The assistant has the hotel's amount, and hands the train receipt to a reader, an agent in a process of its own. The
Model API, here a local server, answers every request with HTTP 503: the reader's Model Client sends its request once
more and gives up, so the report is written without the train. Each piece of this work is a span, saved in one file
before the work starts, under the span that started it. The last lines open that file and print the trace as a tree.
The assistant's own part is plain code here, and sends no request. tests/test_tracing.py kills a process in the middle
of its work, and marks the spans that it left open.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from agent import Agent, Client
from agent.ext.long_running.tracing import TraceContext, TraceJournal


class ModelAPI(BaseHTTPRequestHandler):
    """Out of service: it answers every request with HTTP 503."""

    def do_POST(self):
        self.rfile.read(int(self.headers['Content-Length']))
        self.send_error(503)

    def log_message(self, *args):
        pass


def trace_file(folder: str) -> TraceJournal:
    """The file in which both processes save their spans."""
    return TraceJournal(Path(folder, 'trace.sqlite'), scope='reports')


def assistant(folder: str, endpoint: str) -> str:
    """Process A: hands the train receipt to a reader, with two ids: the trace's and its own span's."""
    command = [sys.executable, '-m', 'examples.36_tracing', '--reader', folder, endpoint]
    with trace_file(folder).span('assistant') as span:
        ids = span.context.carrier()
        child = subprocess.run(
            [*command, 'Train, July 12: 275 EUR', ids], capture_output=True, text=True, timeout=30)
        return f"hotel 310 EUR, train {child.stdout.strip() or 'missing'}"


def reader(folder: str, endpoint: str, receipt: str, ids: str) -> None:
    """Process B: saves its span under the assistant's, and the span of each request under its own."""
    trace = trace_file(folder)
    client = Client(base_url=endpoint, api_key='offline', max_retries=1, on_attempt=trace.observer('request'))
    with trace.span('reader', parent=TraceContext.parse(ids)):
        print(Agent(client=client, compact_at=None).run(f'Which amount is on this receipt? {receipt}').content)


def print_tree(spans: list[dict], parent: str | None = None, depth: int = 0) -> None:
    """Print each span under the one that started it: its name, its state, and the HTTP status it ended with."""
    for span in spans:
        if span['parent'] == parent:
            status = (span['terminal'] or {}).get('http_status')
            print(f"{'  ' * depth}{span['name']}: {span['state']}{f', HTTP {status}' if status else ''}")
            print_tree(spans, span['id'], depth + 1)


def main() -> None:
    server = ThreadingHTTPServer(('127.0.0.1', 0), ModelAPI)
    Thread(target=server.serve_forever, kwargs={'poll_interval': .01}, daemon=True).start()
    try:
        with TemporaryDirectory() as folder:
            print("July's report:", assistant(folder, f'http://127.0.0.1:{server.server_port}'))
            print_tree(trace_file(folder).spans())
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reader', nargs=4, metavar=('FOLDER', 'ENDPOINT', 'RECEIPT', 'IDS'), help='run as Process B')
    args = parser.parse_args()
    if args.reader:
        reader(*args.reader)
    else:
        main()
