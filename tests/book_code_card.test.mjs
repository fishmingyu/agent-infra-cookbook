import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { codeCardMarkup, command, lessonMarkdown } from "../book/learn/code-card.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = {
  id: "subagents", title: "Subagents", summary: "A **subagent** takes part of a task into a Session of its own",
  takeaway: "A child gets **the task its parent sends**.", concepts: [{ title: "Starting a child", text: "An **ID**." }],
  doc: "docs/phase5-subagents.md", source: "agent/ext/subagents.py", reading: [],
  example: "uv run python -m examples.10_subagents", exampleAbout: "Start two subagents.",
  snippets: [{ file: "agent/ext/subagents.py", name: "Subagents.spawn", line: 155, text: "def spawn(self):\n    return 1" }],
};

test("every question names the code it shows, as a file of this repository and a name defined in it", () => {
  for (const item of [curriculum.introduction, ...curriculum.lessons]) {
    assert.ok(item.code.length >= 1, item.id);
    for (const reference of item.code) assert.match(reference, /^(agent|examples)\/[\w/]+\.py::[A-Za-z_][\w.]*$/);
  }
});

test("the card shows the code with its own line numbers and links to those lines; Run waits unseen in the same cell", () => {
  const markup = codeCardMarkup(lesson);
  assert.match(markup, /aria-selected="true"[^>]*data-code-tab="code">Code/);
  assert.match(markup, /data-code-tab="run">Run/);
  assert.match(markup, /<span class="code-lines" aria-hidden="true">155\n156<\/span>/);
  assert.match(markup, /blob\/main\/agent\/ext\/subagents\.py#L155-L156/);
  assert.match(markup, /data-code-panel="run" aria-hidden="true" inert/);
  assert.match(markup, />uv run python -m examples\.10_subagents</);
  assert.match(markup, /Runs offline/);
  assert.equal(codeCardMarkup({ id: "x" }), "");
});

test("an example runs with uv as the README writes it, or with python3 from the checkout", () => {
  assert.equal(command("uv run python -m examples.04_agent_loop --offline", "uv"),
    "uv run python -m examples.04_agent_loop --offline");
  assert.equal(command("uv run python -m examples.04_agent_loop --offline", "python3"),
    "python3 -m examples.04_agent_loop --offline");
  assert.match(codeCardMarkup(lesson, "python3"), />python3 -m examples\.10_subagents</);
});

test("a lesson copies as Markdown: its question, idea, notes, code, example and links", () => {
  const text = lessonMarkdown(lesson);
  assert.ok(text.startsWith("# Subagents\n\nA subagent takes part of a task into a Session of its own.\n"));
  assert.match(text, /## The idea to keep\n\nA child gets \*\*the task its parent sends\*\*\./);
  assert.match(text, /\*\*Starting a child\.\*\* An \*\*ID\*\*\./);
  assert.match(text, /## Code: `Subagents\.spawn` in agent\/ext\/subagents\.py, from line 155\n\n```python\ndef spawn/);
  assert.match(text, /```bash\nuv run python -m examples\.10_subagents\n```/);
  assert.match(text, /- Chapter: https:\/\/github\.com\/.+\/docs\/phase5-subagents\.md/);
});
