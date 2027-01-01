"""The package's layers only call down, and no module reaches into another's private names."""

import ast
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


def modules():
    for path in sorted(ROOT.rglob("*.py")):
        name = ".".join(path.relative_to(ROOT.parent).with_suffix("").parts).removesuffix(".__init__")
        yield name, ast.parse(path.read_text(encoding="utf-8"))


def imports(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and node.module.split(".")[0] == "agent":
            yield node.module, [alias.name for alias in node.names]
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] == "agent":
                    yield alias.name, []


@pytest.mark.parametrize("module, tree", list(modules()), ids=lambda value: value if isinstance(value, str) else "")
def test_imports_go_down_the_layers(module, tree):
    allowed = LAYERS[layer(module)] | {layer(module)}
    upward = [target for target, _ in imports(tree) if layer(target) not in allowed]
    assert upward == [], f"{module} ({layer(module)}) imports from a layer above it"


@pytest.mark.parametrize("module, tree", list(modules()), ids=lambda value: value if isinstance(value, str) else "")
def test_no_private_names_cross_modules(module, tree):
    private = [f"{target}.{name}" for target, names in imports(tree) for name in names if name.startswith("_")]
    assert private == []

