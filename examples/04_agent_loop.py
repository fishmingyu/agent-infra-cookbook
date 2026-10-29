"""Phase 3: independent calls, a dependent call, then the final answer."""

import argparse

from agent import Agent, ScriptedClient, load_env
from examples._common import print_agent_result
from examples._offline import arithmetic_chat

load_env()
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use scripted replies, no API key needed")
parser.add_argument("--tools", help="replace the default tool registration file")
parser.add_argument("--system-prompt", help="replace the default system prompt file")
args = parser.parse_args()
client = ScriptedClient(arithmetic_chat()) if args.offline else None
agent = Agent.from_files(tools_path=args.tools, system_prompt_path=args.system_prompt, client=client)
result = agent.run("Compute (2 + 3) + (4 + 5).", max_turns=5)
print_agent_result(result)
