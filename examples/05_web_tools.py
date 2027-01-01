"""Phase 3: read a JSON API and a web page, then summarize the results."""

import argparse
from contextlib import nullcontext

from agent import Agent, ScriptedClient, load_env, private_addresses_allowed
from examples._common import print_agent_result
from examples._offline import local_web, web_chat

load_env()
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--offline", action="store_true", help="use a local HTTP fixture, no API key needed")
parser.add_argument("--tools", help="replace the default tool registration file")
parser.add_argument("--system-prompt", help="replace the default system prompt file")
parser.add_argument("--api-url", default="https://api.github.com/repos/python/cpython")
parser.add_argument("--page-url", default="https://www.python.org/")
args = parser.parse_args()
agent = Agent.from_files(tools_path=args.tools, system_prompt_path=args.system_prompt)
endpoints = local_web() if args.offline else nullcontext((args.api_url, args.page_url))
local = private_addresses_allowed() if args.offline else nullcontext()  # the fixture runs on 127.0.0.1
with endpoints as (api_url, page_url), local:
    options = {"client": ScriptedClient(web_chat(api_url, page_url))} if args.offline else {}
    result = agent.run(f"Read the JSON API at {api_url} and the page at {page_url}.",
                       max_turns=5, **options)
    print_agent_result(result)
