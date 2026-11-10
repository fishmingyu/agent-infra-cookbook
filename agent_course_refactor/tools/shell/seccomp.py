"""Provided.

Runs inside bubblewrap: refuse Unix sockets, io_uring and new namespaces with seccomp, then run a command.

    python -I seccomp.py -- COMMAND...

A read-only mount does not stop connect() on a Unix socket, and some sockets,
such as docker.sock or a session bus, start programs outside any sandbox. As in
Codex and sandbox-runtime, a seccomp filter makes socket(AF_UNIX, ...) fail with
EPERM wherever the socket lives. socketpair() stays allowed: pipes between
related processes need it and reach nothing outside. io_uring is refused too,
since it can create sockets without calling socket(). A process running
another architecture's system calls, such as 32-bit code, is killed.

As in sandbox-runtime, the command cannot build a sandbox of its own either:
unshare() and clone() with a new user or mount namespace, setns(), mount(),
umount2(), pivot_root() and the newer mount calls fail with EPERM, and
clone3(), whose flags sit in memory the filter cannot read, fails with
ENOSYS, which sends libc and language runtimes back to clone(). A namespace
of its own would let a command remount what the sandbox hides.

The filter is installed in this process, which then becomes COMMAND, so the
command and everything it starts keep it; it cannot be removed. Only x86_64
and aarch64 are supported; elsewhere the bwrap sandbox is not available.

It is started by path with -I and imports only the standard library.
"""

import ctypes
import os
import platform
import struct
import sys

# Classic BPF over struct seccomp_data: nr at offset 0, arch at 4, args[i] at 16 + 8 * i
# (the low 32 bits on little-endian machines). See seccomp(2).
LD_ABS = 0x20  # BPF_LD | BPF_W | BPF_ABS
JEQ = 0x15     # BPF_JMP | BPF_JEQ | BPF_K
JGE = 0x35     # BPF_JMP | BPF_JGE | BPF_K
JSET = 0x45    # BPF_JMP | BPF_JSET | BPF_K
RET = 0x06     # BPF_RET | BPF_K
RET_KILL_PROCESS = 0x80000000
RET_ERRNO = 0x00050000
RET_ALLOW = 0x7FFF0000
EPERM = 1
ENOSYS = 38
AF_UNIX = 1
CLONE_NEWNS = 0x00020000
CLONE_NEWUSER = 0x10000000


class Arch:
    def __init__(self, audit, x32, *, socket, clone, unshare, setns, mount, umount2, pivot_root):
        self.audit, self.x32, self.socket = audit, x32, socket  # x32: the x32 system call bit, if any
        self.namespace_flags = (clone, unshare)  # refused with CLONE_NEWUSER or CLONE_NEWNS
        self.refused = (setns, mount, umount2, pivot_root, *SHARED_REFUSED)


# Numbered alike on every architecture: io_uring_setup, _enter and _register; open_tree,
# move_mount, fsopen, fsconfig, fsmount, fspick and mount_setattr.
SHARED_REFUSED = (425, 426, 427, 428, 429, 430, 431, 432, 433, 442)
CLONE3 = 435
X86_64 = Arch(0xC000003E, 0x40000000, socket=41, clone=56, unshare=272, setns=308, mount=165, umount2=166,
              pivot_root=155)
AARCH64 = Arch(0xC00000B7, None, socket=198, clone=220, unshare=97, setns=268, mount=40, umount2=39,
               pivot_root=41)
ARCHES = {"x86_64": X86_64, "amd64": X86_64, "aarch64": AARCH64, "arm64": AARCH64}

PR_SET_NO_NEW_PRIVS = 38
PR_SET_SECCOMP = 22
SECCOMP_MODE_FILTER = 2


def supported(machine: str | None = None) -> bool:
    return (machine or platform.machine()).lower() in ARCHES and sys.byteorder == "little"


def program(machine: str | None = None) -> bytes:
    """The filter for `machine` (this one by default), as packed struct sock_filter entries."""
    machine = (machine or platform.machine()).lower()
    if not supported(machine):
        raise OSError(f"no seccomp filter for {machine}")
    arch = ARCHES[machine]
    lines = [
        (LD_ABS, 4, None, None),
        (JEQ, arch.audit, None, "kill"),
        (LD_ABS, 0, None, None),
        *([(JGE, arch.x32, "deny", None)] if arch.x32 else []),  # x32 calls share x86_64's arch value
        (JEQ, arch.socket, "socket", None),
        *((JEQ, nr, "flags", None) for nr in arch.namespace_flags),
        (JEQ, CLONE3, "enosys", None),
        *((JEQ, nr, "deny", None) for nr in arch.refused),
        (RET, RET_ALLOW, None, None),
        "socket",
        (LD_ABS, 16, None, None),
        (JEQ, AF_UNIX, "deny", None),
        (RET, RET_ALLOW, None, None),
        "flags",
        (LD_ABS, 16, None, None),
        (JSET, CLONE_NEWUSER | CLONE_NEWNS, "deny", None),
        (RET, RET_ALLOW, None, None),
        "deny",
        (RET, RET_ERRNO | EPERM, None, None),
        "enosys",
        (RET, RET_ERRNO | ENOSYS, None, None),
        "kill",
        (RET, RET_KILL_PROCESS, None, None),
    ]
    return _assemble(lines)


def _assemble(lines) -> bytes:
    """Pack (code, k, true label, false label) entries; a label names the entry after it."""
    positions, index = {}, 0
    for line in lines:
        if isinstance(line, str):
            positions[line] = index
        else:
            index += 1
    packed, index = [], 0
    for line in lines:
        if isinstance(line, str):
            continue
        code, k, true, false = line
        jump = lambda label: 0 if label is None else positions[label] - index - 1  # noqa: E731
        packed.append(struct.pack("=HBBI", code, jump(true), jump(false), k))
        index += 1
    return b"".join(packed)


class _SockFprog(ctypes.Structure):
    _fields_ = [("len", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


def install(filter_program: bytes) -> None:
    """Apply `filter_program` to this process and every process it starts."""
    libc = ctypes.CDLL(None, use_errno=True)
    buffer = ctypes.create_string_buffer(filter_program, len(filter_program))
    fprog = _SockFprog(len(filter_program) // 8, ctypes.cast(buffer, ctypes.c_void_p))
    zero = ctypes.c_ulong(0)
    if libc.prctl(PR_SET_NO_NEW_PRIVS, ctypes.c_ulong(1), zero, zero, zero) != 0:
        raise OSError(ctypes.get_errno(), "prctl(PR_SET_NO_NEW_PRIVS) failed")
    if libc.prctl(PR_SET_SECCOMP, ctypes.c_ulong(SECCOMP_MODE_FILTER), ctypes.byref(fprog), zero, zero) != 0:
        raise OSError(ctypes.get_errno(), "prctl(PR_SET_SECCOMP) failed")


def main(argv):
    if len(argv) < 2 or argv[0] != "--":
        sys.exit("usage: seccomp.py -- COMMAND...")
    try:
        install(program())
    except OSError as error:  # never run the command without its filter
        sys.exit(f"sandbox: cannot install the seccomp filter: {error}")
    try:
        os.execvp(argv[1], argv[1:])
    except OSError as error:
        print(f"sandbox: cannot run {argv[1]}: {error}", file=sys.stderr)
        sys.exit(127)


if __name__ == "__main__":
    main(sys.argv[1:])
