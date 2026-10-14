"""The seccomp filter: Unix sockets and io_uring refused, everything else allowed, other architectures killed."""

import struct

import pytest

from agent import seccomp
from agent.seccomp import AF_UNIX, EPERM, RET_ALLOW, RET_ERRNO, RET_KILL_PROCESS

AF_INET = 2
X86_64, AARCH64, I386 = 0xC000003E, 0xC00000B7, 0x40000003


def evaluate(program: bytes, arch: int, nr: int, *args: int) -> int:
    """Run the filter on one system call, as the kernel would; supports only the instructions it uses."""
    data = struct.pack("=iIQ6Q", nr, arch, 0, *(list(args) + [0] * (6 - len(args))))
    instructions = [struct.unpack("=HBBI", program[i:i + 8]) for i in range(0, len(program), 8)]
    pc, accumulator = 0, 0
    while True:
        code, jt, jf, k = instructions[pc]
        if code == seccomp.LD_ABS:
            accumulator = struct.unpack_from("=I", data, k)[0]
        elif code in (seccomp.JEQ, seccomp.JGE):
            taken = accumulator == k if code == seccomp.JEQ else accumulator >= k
            pc += jt if taken else jf
        elif code == seccomp.RET:
            return k
        else:
            raise AssertionError(f"unexpected instruction {code:#x}")
        pc += 1


DENIED = RET_ERRNO | EPERM


@pytest.mark.parametrize("machine, arch, socket_nr, socketpair_nr", [
    ("x86_64", X86_64, 41, 53), ("aarch64", AARCH64, 198, 199)])
def test_unix_sockets_and_io_uring_are_refused_and_the_rest_allowed(machine, arch, socket_nr, socketpair_nr):
    program = seccomp.program(machine)
    assert evaluate(program, arch, socket_nr, AF_UNIX) == DENIED
    assert evaluate(program, arch, socket_nr, AF_UNIX | 1 << 32) == DENIED  # the kernel reads an int
    assert evaluate(program, arch, socket_nr, AF_INET) == RET_ALLOW
    assert evaluate(program, arch, socketpair_nr, AF_UNIX) == RET_ALLOW  # pipes between related processes
    for nr in (425, 426, 427):
        assert evaluate(program, arch, nr) == DENIED
    assert evaluate(program, arch, 0) == RET_ALLOW


def test_other_architectures_and_x32_calls_cannot_slip_past():
    program = seccomp.program("x86_64")
    assert evaluate(program, I386, 359, AF_UNIX) == RET_KILL_PROCESS  # socket through the 32-bit table
    assert evaluate(program, AARCH64, 198, AF_UNIX) == RET_KILL_PROCESS
    assert evaluate(program, X86_64, 0x40000000 | 41, AF_UNIX) == DENIED  # x32 socket
    assert evaluate(seccomp.program("aarch64"), X86_64, 41, AF_UNIX) == RET_KILL_PROCESS


@pytest.mark.parametrize("machine", ["amd64", "ARM64"])
def test_machine_aliases_are_recognized(machine):
    assert seccomp.supported(machine) and seccomp.program(machine)


@pytest.mark.parametrize("machine", ["riscv64", "i686", "armv7l", "ppc64le"])
def test_unsupported_machines_have_no_filter(machine):
    assert not seccomp.supported(machine)
    with pytest.raises(OSError, match=f"no seccomp filter for {machine}"):
        seccomp.program(machine)


def test_bwrap_is_unavailable_where_there_is_no_filter(monkeypatch):
    from agent.sandbox import Bubblewrap
    monkeypatch.setattr("agent.seccomp.platform.machine", lambda: "riscv64")
    assert Bubblewrap().available() is False


def test_the_launcher_refuses_to_run_a_command_without_its_filter(monkeypatch, capsys):
    monkeypatch.setattr("agent.seccomp.platform.machine", lambda: "riscv64")
    monkeypatch.setattr("agent.seccomp.os.execvp", lambda *args: pytest.fail("ran without the filter"))
    with pytest.raises(SystemExit, match="cannot install the seccomp filter: no seccomp filter for riscv64"):
        seccomp.main(["--", "true"])
