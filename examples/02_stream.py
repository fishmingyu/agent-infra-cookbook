"""Phase 1.3: stream the answer and print it as it arrives.

When the model exposes reasoning, print it dimmed under its own heading.
"""

import argparse
import os
from contextlib import closing

from agent import DEFAULT_MODEL, StreamAccumulator, chat_stream, iter_sse_data, load_env
from examples._common import DIM, RESET, print_summary
from examples._offline import count_stream

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use a scripted stream, no API key needed")
args = parser.parse_args()

request = count_stream if args.offline else chat_stream
messages = [{"role": "user", "content": "Count from 1 to 10, one number per line."}]
acc = StreamAccumulator()
section = None  # which output heading we are printing under
headings = {"reasoning": "thinking", "content": "answer", "refusal": "refusal"}
# closing() releases the connection however the block is left, even on an early break or error.
with closing(request(messages=messages, model=MODEL)) as lines:
    for chunk in iter_sse_data(lines):
        for kind, text in acc.feed(chunk).items():
            if not text:
                continue
            if kind != section:
                print(("\n" if section else "") + f"---- {headings[kind]} ----")
                section = kind
            print(DIM + text + RESET if kind == "reasoning" else text, end="", flush=True)

print("\n---- extracted ----")
print_summary(acc.result())
