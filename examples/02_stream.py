"""Phase 1.3: stream the answer and print it as it arrives."""

import os

from agent import StreamAccumulator, chat_stream, iter_sse_data, load_env
from examples._common import print_summary

load_env()
MODEL = os.environ.get("OPENROUTER_MODEL", "deepseek/deepseek-v4.1-flash")

lines = chat_stream([{"role": "user", "content": "Count from 1 to 10, one number per line."}], model=MODEL)

acc = StreamAccumulator()
for chunk in iter_sse_data(lines):
    if text := acc.feed(chunk):
        print(text, end="", flush=True)

print("\n---- extracted ----")
print_summary(acc.result())
