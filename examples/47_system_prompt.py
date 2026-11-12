"""A system prompt precedes each request; configuration is kept separately from conversation messages."""

import argparse

from agent import Agent, Hook, JSONSession, ScriptedClient, load_env
from examples._offline import system_prompt_chat


class ShowRequest(Hook):
    """Print the roles of the messages a request carries, in order."""

    def before_request(self, request):
        print("request:  ", ", ".join(message["role"] for message in request.chat_messages()))
        return request


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="scripted replies that follow the system message sent")
    args = parser.parse_args(argv)
    load_env()
    agent = Agent(system_prompt="Answer in one sentence.", hooks=[ShowRequest()])
    session = JSONSession()
    options = {"client": ScriptedClient(system_prompt_chat())} if args.offline else {}

    for question, rule in [("What is a context window?", None), ("And what is a token?", "Answer in French.")]:
        if rule:
            agent.system_prompt = rule  # the next request records configuration outside conversation messages
        print("system:   ", agent.system_prompt)
        print("user:     ", question)
        result = agent.run(question, session=session, **options)
        print("assistant:", result.content)
    print("session:  ", ", ".join(message["role"] for message in session.get_items()))


if __name__ == "__main__":
    main()
