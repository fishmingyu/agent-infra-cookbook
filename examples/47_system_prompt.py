"""A system prompt precedes each request; configuration is kept separately from conversation messages.

The agent's rule is set once. Each request carries it in front of the conversation so far, and the session that keeps
the conversation never stores it.
"""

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

    print("system:   ", agent.system_prompt)
    for question in ["What is a context window?", "And what is a token?"]:
        print("user:     ", question)
        result = agent.run(question, session=session, **options)
        print("assistant:", result.content)
    print("session:  ", ", ".join(message["role"] for message in session.get_items()))


if __name__ == "__main__":
    main()
