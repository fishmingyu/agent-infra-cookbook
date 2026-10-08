"""Phase 1.1 + 1.2: one chat call, then pull fields out of the raw body."""

import os

from agent import chat, extract_response, load_env
from examples._common import DIM, RESET, print_summary

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", "deepseek/deepseek-v4.1-flash")

raw = chat([{"role": "user", "content": "Say hello in one short sentence."}], model=MODEL)
print("---- raw body ----")
print(raw.strip())

r = extract_response(raw)
print("---- extracted ----")
if r["reasoning"]:
    print("reasoning:     ", DIM + r["reasoning"] + RESET)
print("content:       ", r["content"])
print_summary(r)
