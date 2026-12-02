"""A system prompt precedes each request; configuration is kept separately from conversation messages.

The agent's rule is set once, and the project's AGENTS.md joins it under a heading that names the file. Each request
carries both, in one system message in front of the conversation so far, and the session that keeps the
conversation never stores it.
"""

import argparse
from pathlib import Path
import tempfile

from agent import Agent, Hook, JSONSession, ScriptedClient, load_env
from agent.runtime import join_project_instructions, project_instructions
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
    rule = "Answer in one sentence."
    with tempfile.TemporaryDirectory() as workspace:  # a project whose people wrote down one rule of their own
        (Path(workspace) / "AGENTS.md").write_text("Count text in tokens.\n", encoding="utf-8")
        project = project_instructions(workspace)
    agent = Agent(system_prompt=join_project_instructions(rule, project), hooks=[ShowRequest()])
    session = JSONSession()
    options = {"client": ScriptedClient(system_prompt_chat())} if args.offline else {}

    print("system:   ", rule)
    print("AGENTS.md:", project)
    for question in ["What is a context window?", "And what is a token?"]:
        print("user:     ", question)
        result = agent.run(question, session=session, **options)
        print("assistant:", result.content)
    print("session:  ", ", ".join(message["role"] for message in session.get_items()))


if __name__ == "__main__":
    main()
