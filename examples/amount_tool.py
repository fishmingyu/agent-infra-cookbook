"""The July report assistant's read_amount tool: the amount one receipt line names.

Example 63 lets the assistant improve a copy of this file. A child may change only the lines between the evolve
markers; the file imports nothing from the agent package, so a copy runs on its own in a sandbox.
"""

import re


# EVOLVE-BLOCK-START
def read_amount(line: str) -> str:
    """The amount a receipt line names, such as "1234.50"; "" when it names none."""
    text = line.strip()
    match = re.search(r"\d+\.\d\d", text)
    return match.group(0) if match else ""
# EVOLVE-BLOCK-END


PARAMETERS = {"type": "object", "properties": {"line": {"type": "string", "description": "One receipt line"}},
              "required": ["line"], "additionalProperties": False}
