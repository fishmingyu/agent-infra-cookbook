import os

import pytest

from agent.model.client import chat, chat_stream
from agent.env import load_env
from agent.errors import ConfigError


@pytest.fixture(autouse=True)
def restore_environ():
    """load_env writes to os.environ directly; undo it so other tests see a clean environment."""
    saved = dict(os.environ)
    yield
    os.environ.clear()
    os.environ.update(saved)


def test_load_env(tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text(
        "# comment\n"
        "\n"
        "PLAIN=abc\n"
        "export EXPORTED=1\n"
        'DOUBLE="has # hash"  # trailing comment\n'
        "SINGLE='x y'\n"
        "INLINE=val # comment\n"
        "ALREADY=from-file\n"
        "not a setting\n"
    )
    for k in ("PLAIN", "EXPORTED", "DOUBLE", "SINGLE", "INLINE"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("ALREADY", "from-shell")

    load_env(env)

    assert os.environ["PLAIN"] == "abc"
    assert os.environ["EXPORTED"] == "1"
    assert os.environ["DOUBLE"] == "has # hash"
    assert os.environ["SINGLE"] == "x y"
    assert os.environ["INLINE"] == "val"
    assert os.environ["ALREADY"] == "from-shell"  # the shell wins over the file


def test_missing_file_is_fine(tmp_path):
    load_env(tmp_path / "nope.env")


def test_missing_api_key(monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    with pytest.raises(ConfigError, match="OPENROUTER_API_KEY is not set"):
        chat([{"role": "user", "content": "hi"}], "m")
    with pytest.raises(ConfigError):
        chat_stream([{"role": "user", "content": "hi"}], "m")  # on the call itself, not on iteration


def test_bom_and_empty_key(tmp_path, monkeypatch):
    monkeypatch.delenv("BOMKEY", raising=False)
    env = tmp_path / ".env"
    env.write_text("BOMKEY=1\n=no-key\n", encoding="utf-8-sig")
    load_env(env)
    assert os.environ["BOMKEY"] == "1"
