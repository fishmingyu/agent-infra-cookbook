"""Provided.

Runs inside a sandbox without a network: forward a local port to the domain proxy, then run a command.

    python -I bridge.py SOCKET PORT -- COMMAND...

bubblewrap gives the command a network namespace with only a loopback
interface, so the host's proxy cannot be reached over TCP. Its Unix socket is
mounted into the sandbox instead, and this script, started in the sandbox,
listens on 127.0.0.1:PORT and copies each connection to that socket, as
sandbox-runtime does with socat. It then runs COMMAND and exits as it did.

COMMAND runs under the seccomp filter, but this process may still open Unix
sockets, so it makes itself non-dumpable first: without CAP_SYS_PTRACE, which
the sandbox drops, nothing can then trace it or read and write its memory
through /proc.

It is started by path with -I and imports only the standard library.
"""

import ctypes
import os
import socket
import subprocess
import sys
import threading

PR_SET_DUMPABLE = 4


def _pump(source, target):
    try:
        while data := source.recv(65536):
            target.sendall(data)
    except OSError:
        pass
    try:
        target.shutdown(socket.SHUT_WR)
    except OSError:
        pass


def _forward(client, path):
    with client, socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as upstream:
        try:
            upstream.connect(path)
        except OSError:
            return
        other = threading.Thread(target=_pump, args=(upstream, client), daemon=True)
        other.start()
        _pump(client, upstream)
        other.join()


def _serve(listener, path):
    while True:
        client, _ = listener.accept()
        threading.Thread(target=_forward, args=(client, path), daemon=True).start()


def main(argv):
    if len(argv) < 4 or argv[2] != "--":
        sys.exit("usage: bridge.py SOCKET PORT -- COMMAND...")
    path, port, command = argv[0], int(argv[1]), argv[3:]
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(PR_SET_DUMPABLE, ctypes.c_ulong(0), ctypes.c_ulong(0), ctypes.c_ulong(0), ctypes.c_ulong(0)):
        sys.exit(f"bridge: cannot make itself non-dumpable: {os.strerror(ctypes.get_errno())}")
    listener = socket.create_server(("127.0.0.1", port))  # listening before the command starts
    threading.Thread(target=_serve, args=(listener, path), daemon=True).start()
    code = subprocess.call(command)
    sys.exit(128 - code if code < 0 else code)  # as a shell reports a signal: PID 1 cannot raise one on itself


if __name__ == "__main__":
    main(sys.argv[1:])
