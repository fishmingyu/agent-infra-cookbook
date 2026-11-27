import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SEARCH_STAGES } from "../book/learn/search-demo.mjs";
import { TOOLS_STAGES } from "../book/learn/tools-walkthrough.mjs";

import { codeCardMarkup, codeLines, command, docstringFold, lessonMarkdown, linesLabel } from "../book/learn/code-card.mjs";
import { flowStages, hasFlow } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { films, events } from "../book/learn/films.mjs";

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
  assert.match(markup, /<span class="code-line" data-line="155">.*def.*<\/span><span class="code-line" data-line="156">/s);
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

test("highlighted code is cut into lines that each close the spans they open", () => {
  const lines = codeLines('<span class="syntax-string">&quot;&quot;&quot;One\ntwo\n&quot;&quot;&quot;</span>\nx = 1');
  assert.deepEqual(lines, ['<span class="syntax-string">&quot;&quot;&quot;One</span>', '<span class="syntax-string">two</span>',
    '<span class="syntax-string">&quot;&quot;&quot;</span>', "x = 1"]);
});

test("a docstring of three lines or more folds under its first line; a shorter one or a body does not", () => {
  assert.deepEqual(docstringFold('def f(a,\n      b):\n    """One.\n\n    Two.\n    """\n    return a'), [2, 5]);
  assert.equal(docstringFold('def f():\n    """One line."""\n    return 1'), null);
  assert.equal(docstringFold('def f():\n    """One.\n    """\n    return 1'), null);
  assert.equal(docstringFold("def f():\n    return 1"), null);
  const markup = codeCardMarkup({ ...lesson, snippets: [{ ...lesson.snippets[0],
    text: 'def spawn(self):\n    """One.\n\n    Two.\n    """\n    return 1' }] });
  assert.match(markup, /class="code-snippet is-folded"/);
  assert.match(markup, /data-line="156">.*One\..*data-code-fold.*aria-label="Show the docstring's other 3 lines"/s);
  assert.equal((markup.match(/data-folded/g) ?? []).length, 3);
  // Inside <pre> a space between the control's tags would show as text, so it has none.
  assert.doesNotMatch(markup.match(/<button type="button" class="code-fold"[\s\S]*?<\/button>/)[0], />\s+</);
});

test("a stage's lines are named under the code, every stage's words laid in one cell", () => {
  assert.equal(linesLabel([[86, 86], [98, 100]]), "lines 86, 98–100");
  assert.equal(linesLabel([[12, 12]]), "line 12");
  // A range names its snippet: Elsewhere marks line 155 of a second snippet, which this card does not have here.
  const markup = codeCardMarkup({ ...lesson, steps: { Spawn: [[0, 155, 155]], Elsewhere: [[1, 155, 156]] } });
  assert.match(markup, /data-steps="\{&quot;Spawn&quot;:\[\[0,155,155\]\]/);
  assert.match(markup, /data-code-now="Spawn" aria-hidden="true"><i><\/i>Spawn · line 155</);
  assert.doesNotMatch(markup, /data-code-now="Elsewhere"/);
  assert.match(markup, /class="code-snippet" data-snippet="0"/);
});

test("the Coding Agents, Outcomes and Evolve figures mark code at every stage they play", () => {
  for (const id of ["workspace", "testloop", "checkpoints", "trajectory", "evolve"]) {
    const item = curriculum.lessons.find((entry) => entry.id === id);
    const names = lessonDiagrams[id] ? lessonDiagrams[id].stages.map((stage) => stage.name)
      : flowStages(id).map((stage) => stage.name);
    assert.deepEqual(Object.keys(item.codeSteps), names, id);
  }
});

test("every stage a lesson marks code for is a stage its figure plays", () => {
  for (const item of curriculum.lessons.filter((entry) => entry.codeSteps)) {
    const names = lessonDiagrams[item.id] ? lessonDiagrams[item.id].stages.map((stage) => stage.name)
      : hasFlow(item.id) ? flowStages(item.id).map((stage) => stage.name)
        : films[item.id] ? events(item.id).phases.map((phase) => phase.title)
          : item.id === "tools" ? TOOLS_STAGES : [];
    // Search Indexes' demo names a stage for each index it runs, beside its film's phases.
    if (item.id === "indexes") names.push(...SEARCH_STAGES);
    for (const stage of Object.keys(item.codeSteps)) assert.ok(names.includes(stage), `${item.id}: ${stage}`);
  }
});
