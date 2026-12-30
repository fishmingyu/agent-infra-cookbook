"""Phase 1.1 + 1.2: one chat call, then pull fields out of the raw body."""

import argparse
import os

from agent import DEFAULT_MODEL, chat, extract_response, load_env
from examples._common import DIM, RESET, print_summary
from examples._offline import hello_chat

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use a scripted response, no API key needed")
args = parser.parse_args()

request = hello_chat if args.offline else chat
raw = request(messages=[{"role": "user", "content": "Say hello in one short sentence."}], model=MODEL)
print("---- raw body ----")
print(raw.strip())

r = extract_response(raw)
print("---- extracted ----")
if r["reasoning"]:
    print("reasoning:     ", DIM + r["reasoning"] + RESET)
print("content:       ", r["content"])
if r["refusal"]:
    print("refusal:       ", r["refusal"])
print_summary(r)
