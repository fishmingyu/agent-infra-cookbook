"""Phase 3: independent calls, a dependent call, then the final answer."""

import argparse
import os

from agent import DEFAULT_MODEL, ToolRegistry, load_env, run_agent
from examples._common import print_agent_result
from examples._offline import arithmetic_chat

load_env()
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use scripted replies, no API key needed")
args = parser.parse_args()
registry = ToolRegistry.from_file()
model = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
options = {"chat_fn": arithmetic_chat()} if args.offline else {}
result = run_agent([{"role": "user", "content": "Compute (2 + 3) + (4 + 5)."}],
                   model, registry, max_turns=5, **options)
print_agent_result(result)
