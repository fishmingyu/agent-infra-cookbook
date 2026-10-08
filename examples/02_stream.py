"""Phase 1.3: stream the answer and print it as it arrives.

Reasoning models think before they answer; their thinking is streamed too
and printed dimmed under its own heading.
"""

import os
from contextlib import closing

from agent import DEFAULT_MODEL, StreamAccumulator, chat_stream, iter_sse_data, load_env
from examples._common import DIM, RESET, print_summary

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", DEFAULT_MODEL)

acc = StreamAccumulator()
section = None  # which output heading we are printing under
headings = {"reasoning": "thinking", "content": "answer", "refusal": "refusal"}
# closing() releases the connection however the block is left, even on an early break or error.
with closing(chat_stream([{"role": "user", "content": "Count from 1 to 10, one number per line."}], model=MODEL)) as lines:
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
