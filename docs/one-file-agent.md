# An agent in one file

Write a working agent yourself before you read a big one: 70 lines of Python in
one file, with nothing to install. Each of the four steps runs, and each falls
short of something that the next one adds.

## The question

A model takes text and returns text. It forgets you between two requests, and it
cannot open a file. What is the least you have to write so that it can answer
"Which receipt in receipts.csv is the largest?" from the file on your disk?

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.88_one_file_agent
```

```text
1. Call the model
you:   Hi, I'm Ada.
model: Hi, Ada!
you:   What is my name?
model: You have not told me your name.

2. Keep the messages, and send them all
you:   Hi, I'm Ada.
model: Hi, Ada!
you:   What is my name?
model: Your name is Ada.

3. Offer it a tool
you:   Which receipt in receipts.csv is the largest?
model: run_command {"command": "cat receipts.csv"}  (a call, and nothing runs it)

4. Run the call, add its result and ask again
you:   Which receipt in receipts.csv is the largest?
  run 'cat receipts.csv'? [y/N] y
model: The hotel, 310.
```

Scripted replies stand in for the model, and each is made from the messages its
request carries and nothing else, as a model's is. The command in step 4 really
runs.

## Write it in four steps

Make a file `my_agent.py`, and set a key from [OpenRouter](https://openrouter.ai/):

```bash
export OPENROUTER_API_KEY=sk-or-...
```

### 1. Call the model

A request is a list of messages, and the reply is one more message.

```python
import json
import os
from urllib.request import Request, urlopen

URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = os.environ.get("OPENROUTER_MODEL", "deepseek/deepseek-v4.1-flash")


def ask(messages):
    """Send all the messages to the model and return its reply, which is one more message."""
    body = json.dumps({"model": MODEL, "messages": messages}).encode()
    headers = {"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json"}
    with urlopen(Request(URL, body, headers), timeout=120) as response:
        return json.load(response)["choices"][0]["message"]


print(ask([{"role": "user", "content": "Hi, I'm Ada."}])["content"])
print(ask([{"role": "user", "content": "What is my name?"}])["content"])
```

The second answer does not know your name. The model keeps nothing between two
requests, and the second one never mentions Ada.

### 2. Who remembers the conversation?

You do. Keep every message, yours and the model's, and send the whole list each
time. Replace the two `print` lines:

```python
messages = []
while text := input("you: "):  # an empty line ends the conversation
    messages.append({"role": "user", "content": text})
    reply = ask(messages)
    messages.append(reply)
    print("agent:", reply["content"])
```

Now it knows your name. It also means that each request is longer than the one
before, and that a long conversation will one day no longer fit in what the model
can read.

Ask it about `receipts.csv`. It says that it cannot see your files, or it makes
an answer up.

### 3. How does it get at a file?

You could paste the file into your message. That works for one file, if you
know which one the answer is in. So turn it round, and let the model say what it
wants to see. Tell it about a function it may ask for, a **tool**:

```python
TOOLS = [{"type": "function", "function": {
    "name": "run_command",
    "description": "Run a shell command and return what it prints.",
    "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]},
}}]


def run_command(command):
    if input(f"  run {command!r}? [y/N] ").strip().lower() != "y":
        return "The user said no."
    done = subprocess.run(command, shell=True, capture_output=True, text=True, timeout=60)
    return f"exit code {done.returncode}\n{done.stdout}{done.stderr}"[:20_000]
```

Add `import subprocess` at the top, and `"tools": TOOLS` to the body that `ask`
sends. One tool is enough: a shell command can list, read, search and write
files. That is also why `run_command` asks you first.

Ask about the receipts again, and print the whole `reply`. It has no text this
time, but a new field:

```text
"tool_calls": [{"id": "call-1", "type": "function",
                "function": {"name": "run_command", "arguments": "{\"command\": \"cat receipts.csv\"}"}}]
```

The model only writes. It wrote which function it wants and with what, and there
it stops: nobody has run anything.

### 4. Who runs the call?

Your program does. It runs the function, adds what it returned to the messages
and asks again. The model may want to see something else then, so this repeats
until a reply has no call in it. That reply is the answer.

```python
def call_tool(call):
    """Run one call the model asked for. An error is a result too: the model reads it and can try again."""
    try:
        function = {"run_command": run_command}[call["function"]["name"]]
        return function(**json.loads(call["function"]["arguments"]))
    except Exception as error:
        return f"{type(error).__name__}: {error}"


def run(messages, max_turns=10):
    """Ask, run the calls and ask again with their results, until a reply has no call: that is the answer."""
    for _ in range(max_turns):
        reply = ask(messages)
        calls = reply.get("tool_calls")
        if not calls:
            messages.append(reply)
            return reply["content"]
        results = [{"role": "tool", "tool_call_id": call["id"], "content": call_tool(call)} for call in calls]
        messages += [reply, *results]
    raise RuntimeError(f"no answer after {max_turns} requests")
```

Each result names the call it answers, since one reply can hold several.
`max_turns` ends a run whose model never stops asking. In the conversation, `run`
takes the place of `ask`, and a first message tells the model where it is:

```python
SYSTEM = f"You are a coding assistant, working in {os.getcwd()}. Look with your tool before you answer."


if __name__ == "__main__":
    messages = [{"role": "system", "content": SYSTEM}]  # all the agent remembers, sent whole with every request
    while text := input("you: "):  # an empty line ends the conversation
        messages.append({"role": "user", "content": text})
        print("agent:", run(messages))
```

This is an agent: a model, tools and a loop.
[examples/one_file_agent.py](../examples/one_file_agent.py) is the whole file.
Start it in a folder of yours and ask what is in there.

## What does a real one add?

Each of these goes wrong sooner or later, and the rest of the cookbook is about
them:

| What goes wrong | What answers it |
| --- | --- |
| You say yes to every command, and then to one that you should have read | A [sandbox](phase5-safety.md) that limits what a command can reach |
| The server is busy for a second, and your conversation ends in an error | [Retries](phase1-model.md) |
| You stare at nothing until the whole answer is there | [Streaming](phase1-model.md) |
| You close the terminal, and it has forgotten everything | [Sessions](phase4-context.md) kept on disk |
| The conversation no longer fits in a request | [Compaction](phase4-context.md): a summary in place of the oldest turns |
| It rewrites a file, and you want the old one back | [Checkpoints](phase18-workspace.md) |
| It says "Done." and it is not | A [done check](phase28-done-check.md) of your own |

The loop stays the same through all of it: `Loop.run` in
[agent/loop.py](../agent/loop.py) has the shape of `run` above, as
[The agent loop](phase3-agent-loop.md#follow-the-core-loop) shows.

## Boundaries

- The question before each command is the only guard. A command you allow can do
  whatever your account can.
- A failed request ends the program. So does a model that still asks for tools
  after 10 requests.
- The price of a conversation grows with its length, since every request sends all
  of it again.

## Reference

Rahul Joshi's [Build your own Claude Code](https://blog.crypticsaiyan.me/2026/12/29/Build-your-own-Claude-Code.html)
builds its harness in the same four steps, in TypeScript, and then tells what it
took to make a real one of it, mistakes included. The order of the steps here
follows it; the code and the example are this cookbook's own.
