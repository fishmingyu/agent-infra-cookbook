"""A reader started in a new process finds its parent in the trace journal, and its retried request is two spans
side by side under it, offline. tests/test_tracing.py kills a worker mid-run, and the host marks the spans it
left open interrupted.

The new process remembers nothing of its caller, as a worker that starts again after a crash does. Two callers
that wait on one piece of shared work are links to it, and it has no parent. All replies are authored by a local
HTTP server.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from agent import Agent, Client
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.requests import RequestJournal
from agent.ext.long_running.tracing import TraceHook, TraceJournal
from examples._offline import request_evidence_replies


def configuration(path, endpoint):
    trace = TraceJournal(path / 'traces.sqlite', scope='workflow')
    evidence = RequestJournal(path / 'requests.sqlite')
    ledger = TokenLedger(path / 'tokens.sqlite', 'job', 500)
    observe = trace.observer('model.attempt', admit=evidence.observer('worker', protocol='chat-completions',
        target='local fixture', policy_version='v1',
        admit=ledger.observer('worker', estimate=lambda body: 20, reserve_output=80)))
    agent = Agent(client=Client(base_url=endpoint, api_key='offline', max_retries=1, on_attempt=observe),
                  hooks=[TraceHook()], compact_at=None)
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
        replay_safe=True)], parent='supervisor')
    return trace, children, evidence, ledger


def main():
    replies, received = request_evidence_replies(), []
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            received.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            status, text = replies[len(received) - 1]
            data = text.encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Retry-After', '0')
            self.end_headers()
            self.wfile.write(data)
    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=http.serve_forever, kwargs={'poll_interval': .01}, daemon=True)
    thread.start()
    try:
        with TemporaryDirectory() as directory:
            path = Path(directory)
            endpoint = f'http://127.0.0.1:{http.server_port}'
            trace, children, evidence, ledger = configuration(path, endpoint)
            # The parent saves the reader's parent in the trace journal before the child journal admits the work, and
            # its own span ends before any worker starts.
            with trace.span('parent.run') as caller:
                trace.admit_child(children, 'accepted-work', 'reader', 'Read one record')
            with trace.span('other.run') as other:
                pass
            with trace.span('shared.work', parent=None, links=[caller.context, other.context]) as shared:
                pass
            subprocess.run([sys.executable, '-m', 'examples.36_tracing', '--worker', directory, endpoint],
                           check=True, capture_output=True, text=True, timeout=15)
            reopened = TraceJournal(trace.path, scope='workflow')
            activation = next(s for s in reopened.spans() if s['name'] == 'child.activation')
            attempts = [s for s in reopened.spans() if s['name'] == 'model.attempt']
            print('restored caller:', activation['parent'] == caller.context.span_id)
            print('physical attempts:', len(attempts))
            print('retry siblings:', all(a['parent'] == activation['id'] for a in attempts))
            ids = {next(e['attributes']['request_id'] for e in reopened.events(a['id'])
                        if e['kind'] == 'admitted') for a in attempts}
            print('request receipts linked:', ids == {a['id'] for a in evidence.attempts()})
            record = reopened.get(shared.context.span_id)
            print('shared work parents: 0; links:', len(record['links']))
            print('known usage:', ledger.snapshot()['spent'])
            print('passive reopen adds requests:', len(received) - len(attempts))
            names = {span['id']: span['name'] for span in reopened.spans()}
            for span in reopened.spans(caller.context.trace_id):
                print(f"span {span['name']}: under {names.get(span['parent'], '-')}, {span['state']}")
    finally:
        http.shutdown()
        http.server_close()
        thread.join(5)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--worker', nargs=2, metavar=('DIRECTORY', 'LOCAL_ENDPOINT'))
    args = parser.parse_args()
    if args.worker:
        trace, children, _, _ = configuration(Path(args.worker[0]), args.worker[1])
        [child] = children.children()
        assert trace.activate_child(children, child['id'])['status'] == 'completed'
    else:
        main()
