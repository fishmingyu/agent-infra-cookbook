"""How a session run judges a request's size: the last reported tokens, kept with the session, plus estimates since."""

import json
import os

import pytest

from agent import JSONSession, SQLiteSession


def test_a_saved_file_without_a_report_still_loads(tmp_path):
    path = tmp_path / "session.json"
    path.write_text(json.dumps({"version": 1, "messages": [{"role": "user", "content": "hi"}]}))
    assert JSONSession.load(path).get_context_report() is None


@pytest.mark.parametrize("report", ["nonsense", {"tokens": "many"},
                                    {"tokens": 1, "entries": 0, "digest": "x", "definitions": 0, "hooked": 0},
                                    {"tokens": True, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0,
                                     "ratio": 1.0},
                                    {"tokens": 1, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0}])
def test_a_malformed_stored_report_is_ignored(report, tmp_path):
    path = tmp_path / "session.json"
    path.write_text(json.dumps({"version": 1, "messages": [{"role": "user", "content": "hi"}],
                                "context_report": report}))
    assert JSONSession.load(path).get_context_report() is None


def test_a_malformed_report_row_is_ignored(tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', 'not json')")
        assert session.get_context_report() is None


def test_a_database_opened_read_only_still_reads(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path) as session:
        session.add_items([{"role": "user", "content": "hi"}])
    os.chmod(path, 0o444)
    try:
        with SQLiteSession(path) as session:
            assert session.get_items()[0]["content"] == "hi" and session.get_context_report() is None
            assert session.conversations()[0][1] == 1
    finally:
        os.chmod(path, 0o644)


def test_a_json_subclass_that_skips_init_still_saves(tmp_path):
    class Bare(JSONSession):
        def __init__(self):
            self._messages = []

    session = Bare()
    session.add_items([{"role": "user", "content": "hi"}])
    session.save(tmp_path / "session.json")
    assert "context_report" not in json.loads((tmp_path / "session.json").read_text())


@pytest.mark.parametrize("field, value", [("tokens", 0), ("entries", 0), ("digest", 1), ("definitions", "x"),
                                          ("hooked", None), ("ratios", "x"), ("ratios", {"m": 0}),
                                          ("ratios", {"m": 1e308}),
                                          ("ratios", {"m": 0.1}), ("ratios", {"m": True})])
def test_each_field_of_a_stored_report_is_checked(field, value, tmp_path):
    good = {"tokens": 1, "entries": 1, "digest": "x", "definitions": 0, "hooked": 0, "ratios": {"m": 1.0}}
    path = tmp_path / "session.json"
    messages = [{"role": "user", "content": "hi"}]
    path.write_text(json.dumps({"version": 1, "messages": messages, "context_report": good}))
    assert JSONSession.load(path).get_context_report() == good
    path.write_text(json.dumps({"version": 1, "messages": messages, "context_report": {**good, field: value}}))
    assert JSONSession.load(path).get_context_report() is None


@pytest.mark.parametrize("row", ["null", "[]", '{"tokens": 1}'])
def test_a_report_row_of_the_wrong_shape_is_ignored(row, tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', ?)", (row,))
        assert session.get_context_report() is None


def test_a_null_report_row_is_ignored(tmp_path):
    with SQLiteSession(tmp_path / "sessions.db") as session:
        with session._connection:
            session._connection.execute("CREATE TABLE context_reports (session_id TEXT PRIMARY KEY, report TEXT)")
            session._connection.execute("INSERT INTO context_reports VALUES ('default', NULL)")
        assert session.get_context_report() is None
