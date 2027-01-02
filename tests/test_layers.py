"""The package's layers only call down, and no module reaches into another's private names."""

import ast
from importlib.util import resolve_name
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent / "agent"

# Each layer, and the layers it may import from besides its own. See docs/design.md.
LAYERS = {
    "vocabulary": set(),                                   # errors, messages, http, env
    "model": {"vocabulary"},
    "tools": {"vocabulary"},
    "mcp": {"vocabulary", "tools"},                        # a server's tools become registry tools
    "context": {"vocabulary", "model"},                    # a summary is a model response
    "loop": {"vocabulary", "model", "tools"},
    "runtime": {"vocabulary", "model", "tools", "context", "loop"},
    "ext": {"vocabulary", "model", "tools", "context", "loop", "runtime"},
    "cli": {"vocabulary", "model", "tools", "mcp", "context", "loop", "runtime", "ext", "package"},
    "package": {"vocabulary", "model", "tools", "context", "loop", "runtime"},
}


def layer(module: str) -> str:
    parts = module.split(".")
    if parts == ["agent"]:
        return "package"
    if parts[1] in ("errors", "messages", "http", "env"):
        return "vocabulary"
    if parts[1] == "__main__":
        return "cli"
    return parts[1]


def parse(source, package):
    """The syntax tree of a module in `package`, its relative imports written out in full."""
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level:
            node.module, node.level = resolve_name("." * node.level + (node.module or ""), package), 0
    return tree


def modules():
    for path in sorted(ROOT.rglob("*.py")):
        parts = path.relative_to(ROOT.parent).with_suffix("").parts
        yield ".".join(parts).removesuffix(".__init__"), parse(path.read_text(encoding="utf-8"), ".".join(parts[:-1]))


def imports(tree):
    """Each import from the package: its module, and the names it binds here with the name each has there."""
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module.split(".")[0] == "agent":
            yield node.module, {alias.asname or alias.name: alias.name for alias in node.names}
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] == "agent":
                    yield alias.name, {alias.asname or "agent": ""}


def upward(module, tree):
    allowed = LAYERS[layer(module)] | {layer(module)}
    return [target for target, _ in imports(tree) if layer(target) not in allowed]


def is_private(name):
    return name.startswith("_") and not name.endswith("__")


def private(tree):
    """The private names a module takes from others in the package: imported, or reached through what it imported."""
    taken = list(imports(tree))
    bound = {name for _, names in taken for name in names}
    reached = [node for node in ast.walk(tree) if isinstance(node, ast.Attribute) and is_private(node.attr)]
    return ([f"{target}.{name}" for target, names in taken for name in names.values() if is_private(name)]
            + [path for path in map(ast.unparse, reached) if path.split(".")[0] in bound])


@pytest.mark.parametrize("module, tree", list(modules()), ids=lambda value: value if isinstance(value, str) else "")
def test_imports_go_down_the_layers(module, tree):
    assert upward(module, tree) == [], f"{module} ({layer(module)}) imports from a layer above it"


@pytest.mark.parametrize("module, tree", list(modules()), ids=lambda value: value if isinstance(value, str) else "")
def test_no_private_names_cross_modules(module, tree):
    assert private(tree) == []


def test_a_break_is_found_however_it_is_written():
    for line in ("from agent.context.session import JSONSession", "from ..context.session import JSONSession",
                 "from .. import context", "import agent.context.session as sessions"):
        assert upward("agent.tools.files", parse(line, "agent.tools")), line
    for lines in ("from agent.tools.files import _text", "from .files import _text",
                  "from agent.tools import files\nfiles._text", "from . import files as opened\nopened._text",
                  "import agent.tools.files\nagent.tools.files._text"):
        assert private(parse(lines, "agent.tools")), lines
    allowed = "import os\nfrom ..errors import AgentError\nfrom . import files\nos._exit, files.__doc__, self._own"
    assert upward("agent.tools.web", parse(allowed, "agent.tools")) == [] == private(parse(allowed, "agent.tools"))
