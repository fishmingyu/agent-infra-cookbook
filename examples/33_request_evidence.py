"""Reconstruct final request bodies after a real local HTTP retry, including transient hook changes."""

from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from agent import Agent, Client, Hook, Tool, ToolRegistry
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.requests import RequestJournal
from examples._offline import request_evidence_replies


class ReadOnly(Hook):
    def before_request(self, request):
        lookup = Tool('lookup', 'Look up one record', {}, lambda: 'found')
        return replace(request, system='Use read-only tools.', tools=ToolRegistry([lookup]),
                       params={'temperature': 0, 'max_tokens': 64})


def main():
    replies = iter(request_evidence_replies())
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            self.rfile.read(int(self.headers['Content-Length']))
            status, text = next(replies)
            data = text.encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Retry-After', '0')
            self.end_headers()
            self.wfile.write(data)
    http = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
    thread.start()
    try:
        with TemporaryDirectory() as directory:
            path = Path(directory)
            journal = RequestJournal(path / 'requests.sqlite')
            ledger = TokenLedger(path / 'tokens.sqlite', 'job', 500)
            observe = journal.observer('parent', protocol='chat-completions', target='owned local fixture',
                policy_version='read-only-v2',
                admit=ledger.observer('parent', estimate=lambda body: 20, reserve_output=80))
            client = Client(base_url=f'http://127.0.0.1:{http.server_port}', api_key='offline',
                            max_retries=1, on_attempt=observe)
            Agent(client=client, hooks=[ReadOnly()], route=lambda view: 'routed-model',
                  compact_at=None).run('Read record 42.')
            reopened = RequestJournal(journal.path)
            attempts = reopened.attempts()
            body = reopened.reconstruct(attempts[-1]['id'])
            print('physical attempts:', len(attempts))
            print('retry series:', len({attempt['series'] for attempt in attempts}))
            print('transport outcomes:', ', '.join(attempt['outcome'] for attempt in attempts))
            print('reconstructed model:', body['model'])
            print('selected tools:', ', '.join(tool['function']['name'] for tool in body['tools']))
            print('policy version:', attempts[-1]['policy_version'])
            print('shared spent:', ledger.snapshot()['spent'])
    finally:
        http.shutdown()
        http.server_close()
        thread.join(5)


if __name__ == '__main__':
    main()
