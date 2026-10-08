"""Phase 2: one model request, then execute its tools without a feedback loop."""

import argparse
import json
import os

from agent import DEFAULT_MODEL, ToolRegistry, chat, extract_response, load_env
from examples._common import print_summary
from examples._offline import one_tool_chat

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use a scripted response, no API key needed")
parser.add_argument("--tools", help="replace the default tool registration file")
args = parser.parse_args()
registry = ToolRegistry.from_file(args.tools) if args.tools else ToolRegistry.from_file()
request = one_tool_chat if args.offline else chat
raw = request(messages=[{"role": "user", "content": "Use add to calculate 2 + 3."}],
              model=MODEL, tools=registry.definitions())
print("---- raw body ----")
print(raw.strip())
r = extract_response(raw)
print("---- extracted ----")
print("content:       ", r["content"])
print("tool_calls:    ", json.dumps(r["tool_calls"], ensure_ascii=False))
print_summary(r)
print("---- tool results ----")
for call in r["tool_calls"]:
    print(json.dumps(registry.execute(call), ensure_ascii=False))
