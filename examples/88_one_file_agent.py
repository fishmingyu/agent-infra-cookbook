"""Phase 3, offline: four steps from one model request to examples/one_file_agent.py, and what each still lacks.

The functions are that file's own, and only the network is replaced: a scripted model answers each request from the
messages it carries and nothing else, as a real one must. The command in step 4 really runs, in a temporary folder.
"""

import io
import json
import os
import re
import tempfile
from pathlib import Path

from examples import one_file_agent as agent

RECEIPTS = "item,amount\ntaxi,18\nhotel,310\nlunch,24\n"


def scripted(request, timeout):
    """Stand in for the model's server: one reply to the messages in `request`."""
    messages = json.loads(request.data)["messages"]
    last, call = messages[-1], None
    if last["role"] == "tool":  # the command's output came back, so the answer is in it
        item, amount = max(re.findall(r"^(\w+),(\d+)$", last["content"], re.MULTILINE), key=lambda row: int(row[1]))
        text = f"The {item}, {amount}."
    elif "receipts.csv" in last["content"]:
        text = None
        call = {"id": "call-1", "type": "function",
                "function": {"name": "run_command", "arguments": '{"command": "cat receipts.csv"}'}}
    elif "my name" in last["content"]:
        names = [name for message in messages for name in re.findall(r"I'm (\w+)", message["content"])]
        text = f"Your name is {names[0]}." if names else "You have not told me your name."
    else:
        text = "Hi, Ada!"
    message = {"role": "assistant", "content": text, **({"tool_calls": [call]} if call else {})}
    return io.BytesIO(json.dumps({"choices": [{"message": message}]}).encode())


def yes(question):
    print(question + "y")
    return "y"


def user(text):
    print("you:  ", text)
    return {"role": "user", "content": text}


agent.urlopen, agent.input = scripted, yes
os.environ.setdefault("OPENROUTER_API_KEY", "not used offline")
home = os.getcwd()
with tempfile.TemporaryDirectory() as folder:
    Path(folder, "receipts.csv").write_text(RECEIPTS, encoding="utf-8")
    os.chdir(folder)
    try:
        print("1. Call the model")
        print("model:", agent.ask([user("Hi, I'm Ada.")])["content"])
        print("model:", agent.ask([user("What is my name?")])["content"])

        print("\n2. Keep the messages, and send them all")
        messages = [user("Hi, I'm Ada.")]
        messages.append(agent.ask(messages))
        print("model:", messages[-1]["content"])
        messages.append(user("What is my name?"))
        messages.append(agent.ask(messages))
        print("model:", messages[-1]["content"])

        print("\n3. Offer it a tool")
        question = "Which receipt in receipts.csv is the largest?"
        reply = agent.ask([*messages, user(question)])
        function = reply["tool_calls"][0]["function"]
        print(f"model: {function['name']} {function['arguments']}  (a call, and nothing runs it)")

        print("\n4. Run the call, add its result and ask again")
        messages.append(user(question))
        print("model:", agent.run(messages))
    finally:
        os.chdir(home)
