@AGENTS.md

## Claude Code

- Skills are linked from `.agents/skills/` into `.claude/skills/`; run them as
  `/verify`, `/add-capability` and `/writing-guide`, and edit them under `.agents/`.
- `.claude/settings.json` turns off commit and pull request attribution and runs
  `.agents/hooks/no_attribution.py` before every Bash command.
- For a review against the checklist in AGENTS.md, use the `reviewer` subagent.
