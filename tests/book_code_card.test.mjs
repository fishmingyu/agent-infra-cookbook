import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SEARCH_STAGES } from "../book/learn/search-demo.mjs";

import {
  CODE_ROOM, aboutMarkup, codeCardMarkup, codeLines, command, docstringFold, lessonMarkdown, linesLabel, mergeRanges,
  needsKey, snippetFolds, stageGaps,
} from "../book/learn/code-card.mjs";
import { showLines } from "../book/learn/edges.mjs";
import { commandWords } from "../book/learn/highlight.mjs";
import { flowStages, hasFlow } from "../book/learn/flow.mjs";
import { lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { films, events } from "../book/learn/films.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = {
  id: "subagents", title: "Subagents", summary: "A subagent takes part of a task into a Session of its own.",
  takeaway: "A child gets **the task its parent sends**.", concepts: [{ title: "Starting a child", text: "An **ID**." }],
  doc: "docs/phase5-subagents.md", source: "agent/ext/agents/subagents.py", reading: [],
  example: "uv run python -m examples.10_subagents", exampleAbout: "Start two subagents.",
  snippets: [{ file: "agent/ext/agents/subagents.py", name: "Subagents.spawn", line: 155, text: "def spawn(self):\n    return 1" }],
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
  assert.match(markup, /<span class="code-line" data-line="155" style="--lead:\d+">.*def.*<\/span><span class="code-line" data-line="156" /s);
  assert.match(markup, /blob\/main\/agent\/ext\/agents\/subagents\.py#L155-L156/);
  assert.match(markup, /data-code-panel="run" aria-hidden="true" inert/);
  // The command's words stand whole, so on a phone it wraps between them and never after a flag's dashes.
  assert.match(markup, /><span class="cmd-word">uv<\/span> <span class="cmd-word">run<\/span> <span class="cmd-word">python<\/span> <span class="cmd-word">-m<\/span> <span class="cmd-word">examples\.<wbr><span class="cmd-name">10_<wbr>subagents<\/span><\/span><\/code>/);
  assert.equal(commandWords("python3 -m examples.08_safety --sandbox auto").replace(/<[^>]+>/g, ""),
    "python3 -m examples.08_safety --sandbox auto");
  assert.match(commandWords("x --sandbox"), /<span class="cmd-word">--sandbox<\/span>/);
  // A module path wider than a 360px phone's line breaks after its dot, never inside a name
  // ("examples.66_message_hist" / "ory", R7-06); a number keeps its point.
  // A name of words is a block of its own in the line, so it goes whole to the next line where it fits there, and
  // only a name wider than the line itself breaks, after an underscore between its words: at 360 Skills from
  // Experience's stood as "61_skills_from_experienc" over a lone "e" under both runners (R10-C2); it breaks as
  // "61_skills_from_" over "experience".
  assert.equal(commandWords("python -m examples.66_message_history"), '<span class="cmd-word">python</span> '
    + '<span class="cmd-word">-m</span> <span class="cmd-word">examples.<wbr><span class="cmd-name">66_<wbr>message_<wbr>'
    + 'history</span></span>');
  assert.match(commandWords("uv run python -m examples.61_skills_from_experience"),
    /<span class="cmd-word">examples\.<wbr><span class="cmd-name">61_<wbr>skills_<wbr>from_<wbr>experience<\/span><\/span>$/);
  assert.ok(!/<wbr>[^_<]*<wbr>|[a-z]<wbr>[a-z]/.test(commandWords("examples.61_skills_from_experience")));
  assert.match(readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8"),
    /:is\(\.code-command, \.more-list\) :is\(\.cmd-word, \.cmd-name\) \{ display: inline-block; max-width: 100%; \}/);
  assert.equal(commandWords("--wait 0.5"), '<span class="cmd-word">--wait</span> <span class="cmd-word">0.5</span>');
  // Go deeper's commands are set the same way ("examples.08_safety --" / "sandbox auto" broke there on a phone).
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /<code>\$\{commandWords\(escape\(lesson\.example\)\)\}<\/code>/);
  assert.match(app, /<code>\$\{commandWords\(escape\(more\.example\)\)\}<\/code>/);
  assert.match(readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8"),
    /:is\(\.code-command, \.more-list\) :is\(\.cmd-word, \.cmd-name\) \{ display: inline-block; max-width: 100%; \}/);
  assert.match(markup, /Runs offline/);
  assert.equal(codeCardMarkup({ id: "x" }), "");
});

test("the Run tab sets a command or flag the example's docstring puts in backticks as code that keeps on one line", () => {
  assert.equal(aboutMarkup("refuses `cat > ~/.ssh/config`; with `--sandbox auto` it <stops>"),
    "refuses <code>cat &gt; ~/.ssh/config</code>; with <code>--sandbox auto</code> it &lt;stops&gt;");
  assert.match(codeCardMarkup({ ...lesson, exampleAbout: "Run `sh setup.sh`." }),
    /<p class="code-about">Run <code>sh setup\.sh<\/code>\.<\/p>/);
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(css.match(/\.code-about code \{[^}]*\}/)[0], /white-space: nowrap/);
});

test("a lesson whose code is the example's own scaffolding says so over its code, and in the copied Markdown", () => {
  const about = "The scripted model: `STEPS` lists its calls.";
  const markup = codeCardMarkup({ ...lesson, codeAbout: about });
  const code = markup.slice(markup.indexOf('data-code-panel="code"'), markup.indexOf('data-code-panel="run"'));
  assert.ok(code.indexOf('<p class="code-about">') < code.indexOf('class="code-snippet"'), "the note stands over the code");
  assert.match(code, /<p class="code-about">The scripted model: <code>STEPS<\/code> lists its calls\.<\/p>/);
  assert.match(lessonMarkdown({ ...lesson, codeAbout: about }), /scripted model: `STEPS` lists its calls\.\n\n## Code:/);
  // Edit, Test, Fix shows the scripted model, and says what it is.
  const testloop = curriculum.lessons.find((item) => item.id === "testloop");
  assert.ok(testloop.code.every((reference) => reference.startsWith("examples/")));
  assert.match(testloop.codeAbout, /scripted model, a stand-in for a real one/);
});

test("the copied Markdown lists a note's rows under it, each with its tag", () => {
  const rows = [{ actor: "you", tag: "user", text: "Written by you." },
    { actor: "model", tag: "assistant", text: "By the model." },
    { actor: "runtime", tag: "app", aside: true, text: "Not a role. The gray rows show what the app does." }];
  const text = lessonMarkdown({ ...lesson, concepts: [{ title: "Roles", text: "Who wrote it.", rows }] });
  assert.match(text, /\*\*Roles\.\*\* Who wrote it\.\n- user: Written by you\.\n- assistant: By the model\./);
  // An aside speaks of the card's gray rows, which pasted text does not have.
  assert.doesNotMatch(text, /gray rows/);
});

test("only the two examples that call a real model need a key, and the Run tab and Go deeper both say so from one rule", () => {
  const keyed = [curriculum.introduction, ...curriculum.lessons].filter((item) => needsKey(item.example)).map((item) => item.id);
  assert.deepEqual(keyed, ["request"]);
  assert.ok(needsKey("uv run python -m examples.02_stream") && !needsKey("uv run python -m examples.66_message_history"));
  // Message History runs example 66 offline: its Run tab and its Go deeper line agree.
  const messages = curriculum.lessons.find((item) => item.id === "messages");
  assert.match(codeCardMarkup(messages), /Runs offline/);
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /\$\{\s*needsKey\(lesson\.example\) \? " · needs an API key" : ""\}/);
  assert.doesNotMatch(app, /\["request", "messages"\]\.includes/);
});

test("an example runs with uv as the README writes it, or with python3 from the checkout", () => {
  assert.equal(command("uv run python -m examples.04_agent_loop --offline", "uv"),
    "uv run python -m examples.04_agent_loop --offline");
  assert.equal(command("uv run python -m examples.04_agent_loop --offline", "python3"),
    "python3 -m examples.04_agent_loop --offline");
  assert.match(codeCardMarkup(lesson, "python3").replace(/<\/?span[^>]*>|<wbr>/g, ""), />python3 -m examples\.10_subagents</);
});

test("a lesson copies as Markdown: its question, idea, notes, code, example and links", () => {
  const text = lessonMarkdown(lesson);
  assert.ok(text.startsWith("# Subagents\n\nA subagent takes part of a task into a Session of its own.\n"));
  assert.match(text, /## The idea to keep\n\nA child gets \*\*the task its parent sends\*\*\./);
  assert.match(text, /\*\*Starting a child\.\*\* An \*\*ID\*\*\./);
  assert.match(text, /## Code: `Subagents\.spawn` in agent\/ext\/agents\/subagents\.py, from line 155\n\n```python\ndef spawn/);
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
  assert.match(markup, /data-line="156"[^>]*>.*One\..*data-code-fold="0".*aria-label="Show the docstring's other 3 lines"/s);
  assert.equal((markup.match(/data-folded="0"/g) ?? []).length, 3);
  // Inside <pre> a space between the control's tags would show as text, so it has none.
  assert.doesNotMatch(markup.match(/<button type="button" class="code-fold"[\s\S]*?<\/button>/)[0], />\s+</);
});

test("a stage whose marked lines stand further apart than the box shows folds the lines between them", () => {
  // Programmatic Tools' One Program and Sandbox's Start the command, as they mark ProgramTools.run and Bubblewrap.wrap.
  assert.deepEqual(stageGaps([[52, 52], [59, 61], [86, 86], [89, 89]]), [[53, 58], [62, 85]]);
  assert.deepEqual(stageGaps([[219, 219], [241, 241], [244, 244]]), [[220, 240]]);
  assert.deepEqual(stageGaps([[10, 12], [20, 21]]), []);
  const text = ["def f():", ...Array.from({ length: 39 }, (_, i) => `    x${i} = ${i}`)].join("\n");
  const markup = codeCardMarkup({ ...lesson, snippets: [{ file: "agent/x.py", name: "f", line: 1, text }],
    steps: { One: [[0, 2, 2], [0, 35, 36]], Two: [[0, 5, 6]] } });
  // Line 3 stays with a pill that only One shows; 4 to 34 fold under it while One is marked. Two folds nothing.
  assert.equal((markup.match(/data-gaps="0:3"/g) ?? []).length, 31);
  assert.match(markup, /data-line="3"[^>]*>[^\n]*data-code-gap="0:3" hidden style="--indent:4" aria-expanded="false" aria-label="Show the 31 lines/);
  assert.doesNotMatch(markup, /data-code-gap="1:/);
  assert.doesNotMatch(markup.match(/<button type="button" class="code-fold" data-code-gap[\s\S]*?<\/button>/)[0], />\s+</);
  // With their gaps folded, both stages' marked lines fit the box at once.
  const room = (ranges) => {
    const merged = mergeRanges(ranges);
    const span = merged.at(-1)[1] - merged[0][0] + 1;
    return span - stageGaps(ranges).reduce((sum, [first, last]) => sum + last - first, 0);
  };
  assert.ok(room([[52, 52], [59, 61], [86, 86], [89, 89]]) <= CODE_ROOM);
  assert.ok(room([[219, 219], [241, 241], [244, 244]]) <= CODE_ROOM);
  // The card folds a stage's gaps as the stage is marked, and the pill opens them.
  const card = readFileSync(new URL("../book/learn/code-card.mjs", import.meta.url), "utf8");
  assert.match(card, /showGaps\(snippet, stages\.indexOf\(stage\)\);/);
  // Two gaps of one stage are two pills, each over the lines of its own gap: One Program's "5 more lines" opens five.
  const program = ["def run(program):", ...Array.from({ length: 39 }, (_, i) => `    x${i} = ${i}`)].join("\n");
  const two = codeCardMarkup({ ...lesson, snippets: [{ file: "agent/x.py", name: "run", line: 52, text: program }],
    steps: { "One Program": [[0, 52, 52], [0, 59, 61], [0, 86, 86], [0, 89, 89]] } });
  const pills = two.split('<span class="code-line"').slice(1).flatMap((line) =>
    [...line.matchAll(/data-code-gap="([^"]+)"[^>]*><span data-text="(\d+) more lines"/g)]
      .map(([, gap, count]) => [Number(line.match(/data-line="(\d+)"/)[1]), gap, Number(count)]));
  assert.deepEqual(pills, [[53, "0:53", 5], [62, "0:62", 23]]);
  for (const [, gap, count] of pills) assert.equal((two.match(new RegExp(`data-gaps="${gap}"`, "g")) ?? []).length, count);
  // The card opens the gap its pill names, and no other; a stage marked anew folds its gaps again, so every line it
  // marks shows at once.
  assert.match(card, /key = `\$\{snippet\.dataset\.snippet\}:\$\{pill\.dataset\.codeGap\}`/);
  assert.match(card, /gapsOf\(line\)\.some\(\(gap\) => stageOf\(gap\) === at && !open\(gap\)\)/);
  assert.match(card, /if \(stage !== marked\) opened\.clear\(\);/);
  assert.match(readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8"),
    /\.code-line\.is-gapped, \.code-fold\[hidden\] \{ display: none; \}/);
});

test("as the page opens, each code box stands at the first lines the figure's stage marks, without moving the page", () => {
  const card = readFileSync(new URL("../book/learn/code-card.mjs", import.meta.url), "utf8");
  // On mount the stage the figure shows is marked, and each snippet's box scrolls to it at once as the card's panels
  // are first laid out, before they are painted; as the figure moves on, smoothly. Only the box scrolls.
  assert.match(card, new RegExp(String.raw`if \(figure\) \{\n\s+mark\(figure\.dataset\.figureStage, false\);\n\s+` +
    String.raw`const stop = laidOut\(card\.querySelector\("\.code-panels"\), \(\) => \{ ` +
    String.raw`if \(marked !== null\) mark\(marked, "instant"\); \}\);`));
  assert.match(card, new RegExp(String.raw`root\.addEventListener\("figure-stage", \(event\) => \{ ` +
    String.raw`if \(card\.isConnected\) mark\(event\.detail\.name, "smooth"\); \}`));
  assert.match(card, /if \(!scroll\) continue;\n\s+const block = snippet\.querySelector\("\.code-block"\);/);
  // It stops on the top of a line it can reach, so its upper edge never cuts a line through its letters (R5-04), and
  // the edge it holds more past fades over a line's height, so a mark in that band is not yet in view (showLines).
  assert.match(card, new RegExp(String.raw`const to = showLines\(\{ top: first\.offsetTop, ` +
    String.raw`bottom: last\.offsetTop \+ last\.offsetHeight, tops,\s+` +
    String.raw`at: block\.scrollTop, height: block\.clientHeight, ` +
    String.raw`max: block\.scrollHeight - block\.clientHeight,\s+` +
    String.raw`fade: parseFloat\(getComputedStyle\(block\)\.getPropertyValue\("--fade"\)\) \|\| 0 \}\);\s+` +
    String.raw`if \(to !== null\) block\.scrollTo\(\{ top: to,`));
  // Code scrolls sideways past a long line on a phone, and at 1024 in Updates & Expiry, Indexes, Retrieval and Caching:
  // the box fades each edge it holds more past, on both axes (R6C-01, ML6-01).
  assert.match(card, /\[\.\.\.card\.querySelectorAll\("\.code-block"\)\]\.map\(\(block\) => watchEdges\(block, "xy"\)\)/);
  const styles = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.code-block \{\s+--fade: 20px;/);
  assert.match(styles, /\[data-fade="xy"\]:not\(\[data-more=""\]\) \{\n {2}mask-image:\n {4}linear-gradient\(to bottom, var\(--more-above, black\)[^;]*\n {4}linear-gradient\(to right, var\(--more-left, black\)[^;]*;\n {2}mask-composite: intersect;/);
  for (const side of ["above", "below", "left", "right"])
    assert.match(styles, new RegExp(`\\[data-fade="xy"\\]\\[data-more~="${side}"\\] \\{ --more-${side}: transparent; \\}`));
  // The Run tab's command wraps rather than scrolling past the card's edge, so every word of it shows on a phone.
  assert.match(styles, /\.code-command > code \{\n {2}flex: 1; min-width: 0; color: var\(--ink\); white-space: pre-wrap; overflow-wrap: anywhere;/);
  assert.doesNotMatch(card, /scrollIntoView|window\.scroll/);
});

test("the code box shows a stage's marks clear of its fades, snapping down where the last mark drives it (R6-05)", () => {
  // The Agent Loop at "Request 1 · tool calls": 464px of marks from 159 in a 482px box that scrolls as far as 216,
  // its lines 20.8px apart from 12, fading 20px at an edge it holds more past. At 138 the last mark stood 3px under
  // the box; now both ends stand inside it, the same depth into a fade.
  const tops = Array.from({ length: 40 }, (_, i) => 12 + 20.8 * i);
  const box = { tops, height: 482, max: 216, fade: 20 };
  const at = showLines({ top: 159, bottom: 623, at: 138, ...box });
  assert.ok(159 >= at && 623 <= at + 482, String(at));
  assert.equal(at, 150);
  // Marks that fit between the fades stand clear of both, the box's top on a line's top, below the target if need be.
  const clear = showLines({ top: 300, bottom: 600, at: 0, ...box });
  assert.ok(tops.some((top) => Math.abs(top - clear) < 0.5) && 300 >= clear + 20 && 600 <= clear + 482 - 20, String(clear));
  // A mark in the foot's fade band is not yet in view; at the box's end the foot does not fade.
  assert.notEqual(showLines({ top: 450, bottom: 471, at: 0, ...box }), null);
  assert.equal(showLines({ top: 678, bottom: 698, at: 216, ...box }), null);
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

test("the Coding Agents, Why a Trial Failed and Evolve figures mark code at every stage they play", () => {
  for (const id of ["workspace", "testloop", "commands", "checkpoints", "trajectory", "evolve"]) {
    const item = curriculum.lessons.find((entry) => entry.id === id);
    const names = lessonDiagrams[id] ? lessonDiagrams[id].stages.map((stage) => stage.name)
      : flowStages(id).map((stage) => stage.name);
    assert.deepEqual(Object.keys(item.codeSteps), names, id);
  }
});

test("the first stage's figures mark code at every stage they play", () => {
  // Streaming marks the stream read piece by piece, the call's pieces fed into what the accumulator holds, and the
  // whole response returned once the stream ends.
  for (const id of ["messages", "system", "tools", "loop", "stream"]) {
    const item = curriculum.lessons.find((entry) => entry.id === id);
    assert.deepEqual(Object.keys(item.codeSteps), flowStages(id).map((stage) => stage.name), id);
  }
  const stream = curriculum.lessons.find((entry) => entry.id === "stream").codeSteps;
  assert.deepEqual(stream["Stream ends"], [["result = accumulator.result()", 3]]);
});

test("a Run tab whose example's docstring uses another lesson's words says the run in the page's own", () => {
  // The examples call the process they stop a worker, as their code does; the book keeps "worker" for a process that
  // runs a harness. Tracing's docstring says what its process leaves out and where the crash is tested, which its tab
  // does not need. Steering's docstring says "initial delivery", and the rollback that examples/50_workspace.py ends on
  // is taught in Checkpoints, after Workspace Tools and Edit, Test, Fix.
  for (const id of ["durable", "steering", "tracing", "workspace", "testloop"]) {
    const about = curriculum.lessons.find((entry) => entry.id === id).exampleAbout;
    assert.ok(about?.startsWith("Offline: ") && !/\bworker|\breader|delivery|rolled back/.test(about), id);
  }
  // Steering's tab tells the run in the order it goes: the stop and the reopening, which its page leaves to the chapter,
  // then the two inputs.
  const steering = curriculum.lessons.find((entry) => entry.id === "steering").exampleAbout;
  const [stop, inputs] = ["stops the run once", "a steering message and a follow-up are typed"].map((part) => steering.indexOf(part));
  assert.ok(stop >= 0 && stop < inputs, `${stop}, ${inputs}`);
  // On the page Kim reads each diff and decides; examples/59_workspace_layers.py prints each diff and decides for
  // her, so the tab says the example stands in for her.
  const layers = curriculum.lessons.find((entry) => entry.id === "layers").exampleAbout;
  assert.ok(layers?.startsWith("Offline: ") && !/diff decides/.test(layers) && /stands in for Kim/.test(layers));
  // examples/47_system_prompt.py calls the system prompt configuration, examples/06_session.py speaks of user
  // requests and explicit failure recovery, and examples/37_branches.py names this page the Branches lesson and its
  // later lines exploration branches and a paid summary: none of these words is on the pages, so each tab says its
  // run in the page's own.
  const own = { system: /configuration/, sessions: /user requests|failure recovery/,
    branches: /Branches lesson|exploration|paid summary/ };
  for (const [id, words] of Object.entries(own)) {
    const about = curriculum.lessons.find((entry) => entry.id === id).exampleAbout;
    assert.ok(about?.startsWith("Offline: ") && !words.test(about), id);
  }
  // examples/86_repeated_trials.py's task has a version, which its page leaves out; examples/64_resolved.py's task is
  // shaped as SWE-bench's, which its page names only in its notes; and examples/87_test_the_grader.py says that each
  // grader closes a gap of the one before and that a seed draws the amounts, neither of which its page says.
  // examples/63_self_edit.py stops where no sandbox can hide the grader's files, which its page says only in a row or
  // a note, so its tab says it.
  const later = { eval: /version/i, resolved: /SWE-bench/, "final-state": /\bgap\b|seed/ };
  for (const id of ["eval", "resolved", "final-state", "evolve", "self-edit"]) {
    const about = curriculum.lessons.find((entry) => entry.id === id).exampleAbout;
    assert.ok(about?.startsWith("Offline: ") && !(later[id] ?? /SWE-bench|OSWorld|τ-bench/).test(about), id);
    if (id === "self-edit") assert.match(about, /bubblewrap or Seatbelt.*`--sandbox none`/, id);
  }
});

// Every phase a film plays under any of its settings, one setting changed at a time.
const filmPhases = (id) => [{}, ...(films[id].controls ?? []).flatMap((control) =>
  control.options.map((option) => ({ [control.key]: option.value })))]
  .flatMap((settings) => events(id, settings).phases.map((phase) => phase.title));

test("every stage a lesson marks code for is a stage its figure plays", () => {
  for (const item of curriculum.lessons.filter((entry) => entry.codeSteps)) {
    const names = lessonDiagrams[item.id] ? lessonDiagrams[item.id].stages.map((stage) => stage.name)
      : hasFlow(item.id) ? flowStages(item.id).map((stage) => stage.name)
        : films[item.id] ? filmPhases(item.id) : [];
    // Search Indexes' demo names a stage for each index it runs, beside its film's phases.
    if (item.id === "indexes") names.push(...SEARCH_STAGES);
    // A lesson may play a second flow beside its own, which its block's `figure` names.
    for (const block of item.resources ?? [])
      if (block.kind === "flow" && block.figure) names.push(...flowStages(block.figure).map((stage) => stage.name));
    for (const stage of Object.keys(item.codeSteps)) assert.ok(names.includes(stage), `${item.id}: ${stage}`);
  }
});

test("a lesson folds the machinery its figure does not teach, each block under its first line, one control each", () => {
  const card = { ...lesson, snippets: [{ ...lesson.snippets[0],
    text: 'def spawn(self):\n    """One.\n\n    Two.\n    """\n    if busy:\n        wait()\n        wait()\n    return 1' }],
  folds: [[0, 160, 162], [1, 160, 161]] };
  // The docstring's fold and the lesson's, in order; a range of another snippet is not this one's.
  assert.deepEqual(snippetFolds(card.snippets[0], card.folds, 0), [[1, 4, true], [5, 7, false]]);
  const markup = codeCardMarkup(card);
  assert.match(markup, /data-line="160"[^>]*>.*if.*busy:<button type="button" class="code-fold" data-code-fold="1" style="--indent:8" aria-expanded="false" aria-label="Show the 2 lines folded under this one"><span data-text="2 more lines"><\/span>/);
  assert.deepEqual([...markup.matchAll(/data-line="(\d+)" data-folded="1"/g)].map((match) => Number(match[1])), [161, 162]);
  // Lines fold until the reader, or a stage that marks one, opens their block.
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.code-line\[data-folded\]:not\(\.is-unfolded\) \{ display: none; \}/);
});

test("The Agent Loop marks what each request runs, and folds the rest, so a request's lines fit the code's box", () => {
  // As the build resolves the loop's anchors, numbered as in agent/loop.py (tests/test_book.py runs the build's own
  // check that each anchor names one line, and that no fold hides a marked line).
  const loop = curriculum.lessons.find((item) => item.id === "loop");
  // The figure's three requests, and the film's in the Run trace, which plays the sum under the same names.
  const names = flowStages("loop").map((stage) => stage.name);
  assert.deepEqual(names, ["Request 1 · tool calls", "Request 2 · tool calls", "Request 3 · the answer"]);
  assert.ok(names.every((name) => filmPhases("loop").includes(name)));
  assert.deepEqual(Object.keys(loop.codeSteps), names);
  const said = (stage) => JSON.stringify(loop.codeSteps[stage]);
  // A request with calls runs the batch and asks again; it never reaches `return run`. The answer never runs a batch.
  for (const stage of ["Request 1 · tool calls", "Request 2 · tool calls"]) {
    assert.match(said(stage), /for call in calls:/);
    assert.doesNotMatch(said(stage), /run\.content, run\.reasoning|self\._commit\(run, \[response\.message\]\)/);
  }
  for (const stage of ["Request 3 · the answer"]) {
    assert.match(said(stage), /self\._commit\(run, \[response\.message\]\)/);
    assert.match(said(stage), /run\.content, run\.reasoning = response\.content, response\.reasoning",2/);
    assert.doesNotMatch(said(stage), /for call in calls:|self\._execute/);
  }
  // Every request builds its request, sends it and checks for calls.
  for (const stage of Object.keys(loop.codeSteps))
    assert.match(said(stage), /self\._build\(run\).*self\._send\(run, request\).*calls = response\.tool_calls/);
  assert.equal(loop.codeFolds.length, 2);
});

test("no line of a code card carries two fold controls, whatever its lesson folds and its stages mark", () => {
  // The course as the build resolves it: each lesson's snippets, the lines its stages mark and the blocks it folds.
  const script = "import json, sys; sys.path.insert(0, '.'); from scripts.build_book import with_code; "
    + "print(json.dumps(with_code(json.load(open('book/learn/curriculum.json', encoding='utf-8')))))";
  let built;
  try {
    built = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", script],
      { cwd: new URL("../", import.meta.url), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  let lines = 0;
  for (const item of [built.introduction, ...built.lessons].filter((entry) => entry.snippets)) {
    for (const line of codeCardMarkup(item).split('<span class="code-line"').slice(1)) {
      lines++;
      const controls = (line.match(/class="code-fold"/g) ?? []).length;
      assert.ok(controls <= 1, `${item.id}: ${line.match(/data-line="(\d+)"/)?.[1]} has ${controls} fold controls`);
    }
  }
  assert.ok(lines > 1000, lines);
  // A snippet its lesson folds gets no stage gaps of its own, so its folds alone must bring each stage's marked lines
  // within the code's box: the lines that still show from a stage's first mark to its last fit CODE_ROOM.
  let checked = 0;
  for (const item of [built.introduction, ...built.lessons].filter((entry) => entry.folds?.length && entry.steps)) {
    item.snippets.forEach((snippet, index) => {
      if (!item.folds.some(([at]) => at === index)) return;
      const shut = snippetFolds(snippet, item.folds, index);
      const hidden = (at) => shut.some(([first, last]) => at > first && at <= last);
      for (const [stage, ranges] of Object.entries(item.steps)) {
        const mine = ranges.filter(([at]) => at === index);
        if (!mine.length) continue;
        const from = Math.min(...mine.map(([, first]) => first)) - snippet.line;
        const to = Math.max(...mine.map(([, , last]) => last)) - snippet.line;
        let shown = 0;
        for (let at = from; at <= to; at++) if (!hidden(at)) shown++;
        assert.ok(shown <= CODE_ROOM, `${item.id}, ${stage}: ${shown} lines show between its marks`);
        checked++;
      }
    });
  }
  assert.ok(checked >= 10, checked);
});

test("a card the reader audits named shows the functions its figure plays, two at most where a lesson has sketches", () => {
  const code = (id) => curriculum.lessons.find((item) => item.id === id).code.map((ref) => ref.split("::")[1]);
  assert.deepEqual(code("stream"), ["_streamed"]);
  assert.deepEqual(code("harness"), ["drive"]);
  assert.deepEqual(code("subagents"), ["Subagents.spawn", "Subagents.wait", "Subagents.finished"]);
  assert.deepEqual(code("indexes"), ["Chunk.indexed", "BM25Index.scores", "VectorIndex.scores", "fuse"]);
  assert.deepEqual(code("self-edit"), ["Evaluator.run"]);
  for (const id of ["workers", "ask", "switch"]) assert.equal(code(id).length, 2, id);
  // The note over Search Indexes' code still names the function that writes the contexts, which the card leaves out.
  assert.match(curriculum.lessons.find((item) => item.id === "indexes").codeAbout, /`contextualize`/);
});

test("on a phone a line of code wraps between names under its own start, its indent halved, the text unchanged", () => {
  const text = "    def run(self):\n        for call in self.pipeline.extensions:\n            yield call";
  const markup = codeCardMarkup({ id: "phone", snippets: [{ file: "agent/loop.py", name: "Loop.run", line: 10, text }] });
  // The block knows the snippet's least indent, each line its own, and the indent is a span of its own.
  assert.match(markup, /<pre class="code-block" data-scroll-name="Loop\.run, code"\s+style="--base:4">/);
  const lines = [...markup.matchAll(
    /<span class="code-line" data-line="(\d+)" style="--lead:(\d+)">(.*?)<\/span>(?=<span class="code-line"|<\/code>)/gs)];
  assert.deepEqual(lines.map(([, line, lead]) => [Number(line), Number(lead)]), [[10, 4], [11, 8], [12, 12]]);
  assert.match(lines[1][3], /^<span class="code-lead"> {8}<\/span>/);
  // A line may break after a dot between names, never inside one; what a reader copies is the code as it is.
  assert.match(lines[1][3], /self\.<wbr>pipeline\.<wbr>extensions:/);
  const decode = (html) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  assert.deepEqual(lines.map(([, , , html]) => decode(html)), text.split("\n"));
  // A phone's browser keeps the book's sizes, Safari's enlarged code included; under 600px the lines wrap, the number
  // and the indent in the line's padding, and a fold stands at the indent of the lines it holds.
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(css, /html \{[^}]*-webkit-text-size-adjust: 100%;\n {2}text-size-adjust: 100%;/);
  const phone = css.slice(css.indexOf("@media (max-width: 600px) {\n  .code-block code"));
  assert.match(phone, /^@media \(max-width: 600px\) \{\n {2}\.code-block code \{ width: auto; white-space: pre-wrap;/);
  assert.match(phone,
    /padding-left: calc\(var\(--gutter\) \+ \(max\(var\(--lead, 0\) - var\(--base, 0\), 0\) \* 0\.5 \+ 2\)/);
  assert.match(phone, /\.code-lead \{ position: absolute; width: 0; overflow: hidden; \}/);
});
