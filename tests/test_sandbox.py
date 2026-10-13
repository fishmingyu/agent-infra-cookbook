"""Sandbox backends turn a command's argv into one that runs under their restrictions."""

from pathlib import Path

import pytest

from agent.sandbox import Policy, Sandbox, choose


def test_the_none_backend_runs_the_argv_as_it_is(tmp_path):
    sandbox = choose("none")
    assert (sandbox.name, sandbox.isolated, sandbox.available()) == ("none", False, True)
    assert sandbox.wrap(["/bin/sh", "-c", "ls"], Policy(tmp_path), timeout=10) == ["/bin/sh", "-c", "ls"]


def test_an_unknown_sandbox_is_an_error():
    with pytest.raises(ValueError, match="unknown sandbox 'jail'"):
        choose("jail")


def test_policy_needs_an_absolute_existing_directory(tmp_path):
    for workspace in (Path("relative"), tmp_path / "missing", str(tmp_path)):
        with pytest.raises(ValueError):
            Policy(workspace)
    with pytest.raises(ValueError):
        Policy(tmp_path, writable="yes")
    assert isinstance(Sandbox().wrap(["true"], Policy(tmp_path), timeout=1), list)
