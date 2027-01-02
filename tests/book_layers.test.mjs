// Workspace Layers plays examples/59_workspace_layers.py: the file tools write to an Overlay, the workspace's report
// changes only on a commit, and a command writes the workspace itself. The film's data is checked here against the
// example's script, whose output tests/test_examples.py pins, and against agent/ext/workspace/overlay.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REPORT, RUNS, SED } from "../book/learn/film-layers.mjs";
import { events } from "../book/learn/films.mjs";
import { LAYERS_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const curriculum = JSON.parse(read("book/learn/curriculum.json"));
const lesson = curriculum.lessons.find((item) => item.id === "layers");
const example = read("examples/59_workspace_layers.py");
const overlay = read("agent/ext/workspace/overlay.py");
const chapter = read("docs/phase18-workspace.md").replace(/\s+/g, " ");
const python = (text) => JSON.stringify(text).slice(1, -1); // a Python string literal as the example writes it
const lastLine = (segments) => segments.at(-1).label;
const frames = flowStages("layers").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("layers", s, frame) })));
// The lines a row of the figure shows: a file's line after its number, a diff's after its sign.
const said = (key) => flowMarkup("layers").match(new RegExp(`data-thing="${key}">([\\s\\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)`))[1]
  .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("the film's report, tasks, edits and answers are the example's", () => {
  assert.ok(example.includes(`REPORT = "${python(REPORT)}"`));
  for (const run of RUNS) {
    for (const text of [run.task, run.answer, python(run.edit.old_text)]) assert.ok(example.includes(text), text);
    assert.ok(example.includes(`"new_text": "${python(run.edit.new_text)}"`), run.edit.new_text);
  }
  // What each edit leaves is what the diff shows: Lena's row gone, then the total line changed.
  assert.ok(!REPORT.replace(RUNS[0].edit.old_text, RUNS[0].edit.new_text).includes("Lena"));
  assert.deepEqual(RUNS.map((run) => run.diff), [["-Lena,travel,310"], ["-total,,695", "+total,,1005"]]);
  // The command form makes the same change as the second edit.
  const [, from, to] = SED.match(/s\/(.+?)\/(.+?)\//);
  assert.deepEqual([from, to], [RUNS[1].edit.old_text, RUNS[1].edit.new_text]);
});

test("with edit_file the workspace's report changes only at the commit, and the layer empties at each choice", () => {
  const run = events("layers").events;
  const at = (label) => run.findIndex((e) => e.label.startsWith(label));
  const commit = at("commit()");
  run.slice(0, commit).forEach((e) => assert.equal(lastLine(e.bars.workspace), "total 695", e.label));
  assert.equal(lastLine(run[commit].bars.workspace), "total 1005");
  // The first fix leaves four lines in the copy, and the discard drops them.
  const first = run.find((e) => e.tool === "edit_file");
  assert.deepEqual(first.bars.upper.map((s) => s.label), ["header", "Bo meals 275", "Omar software 420", "total 695"]);
  assert.deepEqual(run[at("discard()")].bars.upper, []);
  assert.deepEqual(run[commit].bars.upper, []);
  // Each run reads the report as the workspace holds it, since the layer is empty when it starts.
  assert.ok(run.filter((e) => e.tool === "read_file").every((e) => e.label.endsWith("total,,695")));
});

test("with run_command the second fix lands in the workspace at once, and no diff shows it", () => {
  const run = events("layers", { writer: "run_command" }).events;
  const command = run.findIndex((e) => e.tool === "run_command");
  assert.equal(lastLine(run[command].bars.workspace), "total 1005");
  assert.deepEqual(run[command].bars.upper, []);
  assert.equal(run.find((e) => e.label.startsWith("diff ·") && run.indexOf(e) > command).label, "diff · no change");
  assert.equal(run.at(-1).label, "commit() → nothing");
  // The answer after the command says the workspace already holds the change; after an edit, that it does not yet.
  const answers = (settings) => events("layers", settings).events.filter((e) => RUNS.some((r) => r.answer === e.label));
  assert.equal(answers({ writer: "run_command" })[1].note, "The answer. The workspace already holds the change.");
  assert.ok(answers({ writer: "edit_file" }).every((e) => e.note === "The answer. Nothing in the workspace has changed yet."));
});

test("the layer the page describes is the one agent/ext/workspace/overlay.py keeps", () => {
  for (const method of ["source", "write", "files", "delete", "diff", "commit", "discard"])
    assert.match(overlay, new RegExp(`    def ${method}\\(self`), method);
  // Outside the workspace, and refused inside it; a commit checks the workspace's file first.
  assert.match(overlay, /store must be outside the workspace/);
  assert.match(overlay, /changed in the workspace after the layer first touched it/);
  // What it does not cover: a command's writes, and the merged view a sandbox would have to mount.
  assert.match(overlay, /A run_command command runs in the workspace itself/);
  assert.match(overlay, /bubblewrap's --overlay option does from release 0\.11/);
  // The first note says what that means for the tests a reader has learned to run after every edit: they read the
  // workspace, so an edit is committed before it is tested.
  assert.match(lesson.concepts[0].text, /^run_command runs in the \*\*workspace itself\*\*, so tests run after an edit still read the old file: to test an edit, \*\*commit it first\*\*\./);
  assert.match(chapter, /`run_command` runs in the workspace itself: the tests it runs see the workspace's files, not the fix in the layer/);
  // Kim, who reads the diff, is introduced before the figure names her; no row of the report is named after a person
  // the book follows.
  const before = leadSections("layers").filter((section) => leadIn("layers", "before").includes(`>${section.title}<`));
  assert.ok(before.some((section) => section.sub?.includes("Kim, who reviews Ada’s reports,")));
  assert.ok(!/^(Ada|Kim),/m.test(REPORT), REPORT);
  // The figure's workspace holds the example's report, and its layer the second fix's copy, line for line.
  assert.deepEqual(LAYERS_RUN.report, REPORT.trim().split("\n"));
  LAYERS_RUN.report.forEach((line, n) => assert.equal(said(`w${n + 1}`), `${n + 1} ${line}`));
  const fixed = REPORT.replace(RUNS[1].edit.old_text, RUNS[1].edit.new_text).trim().split("\n");
  fixed.forEach((line, n) => assert.equal(said(`v${n + 1}`), `${n + 1} ${line}`));
  // Each diff is the example's output for its run, in the code's type: the path and change, then the lines.
  assert.deepEqual([said("d1"), said("d2")], RUNS.map((run) => ["july_report.csv modified",
    ...run.diff.map((line) => `${line[0]} ${line.slice(1)}`)].join(" ")));
  assert.ok(example.includes(`print(f"diff: {entry['path']} {entry['change']}")`));
  // Before the run's first event the workspace already holds the report, line for line, and the layer nothing.
  const { start } = events("layers");
  assert.deepEqual(start.workspace.map((segment) => segment.label),
    ["header", ...REPORT.trim().split("\n").slice(1).map((line) => line.split(",").filter(Boolean).join(" "))]);
  assert.deepEqual(start.upper, []);
  assert.match(read("book/learn/player.mjs"), /bars: run\.start \?\? /);
  // The page steps the edit_file runs in its figure; the Run trace under Go deeper plays run_command too. Each stage
  // marks in the code what it does to the layer: an edit reads through source() and writes through write(), a discard
  // drops the copies, and a commit writes them to the workspace and empties the layer.
  assert.ok(lesson.resources.some((block) => block.kind === "flow"));
  assert.deepEqual(Object.keys(lesson.codeSteps), flowStages("layers").map((stage) => stage.name));
  for (const stage of ["Edit", "Edit again"])
    assert.deepEqual(lesson.codeSteps[stage], ["return copy if held and copy.exists() else file", "replace_file(copy, data)"]);
  assert.match(JSON.stringify(lesson.codeSteps.Discard), /dropped = /);
  assert.match(JSON.stringify(lesson.codeSteps.Commit), /for target, copy in plan:.*self\._clear\(\)/);
});

test("the page teaches the layer alone: its words where they are first used, the other ways in the chapter", () => {
  // Two tables left the page: four words defined before the reader had seen one in use, and seven ways other agents
  // keep changes apart. The figure is the page's one block; no table stands on it.
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["flow"]);
  const page = ["before", "after", "end", "deeper"].map((where) => leadIn("layers", where)).join("")
    + lessonResourcesMarkup(lesson);
  assert.doesNotMatch(page, /<table|<dl[ >]/);
  assert.doesNotMatch(page, /\*\*/);
  // The chapter names each way and who uses it: checkpoints, the layer, and what covers commands too.
  const ways = chapter.slice(chapter.indexOf("Other agents keep changes apart in other ways"));
  for (const way of ["Cline", "shadow git repository", "Claude Code", "Codex", "Cursor", "worktree", "overlayfs",
    "container image layers", "AgentFS", "LangChain Deep Agents", "Firecracker", "E2B", "Modal"])
    assert.ok(ways.includes(way), way);
  // One word for one thing: the page calls it the layer, and the line over the code says what the code calls it.
  assert.doesNotMatch([page, flowMarkup("layers"), ...frames.map((state) => state.caption), lesson.takeaway,
    ...lesson.concepts.map((concept) => concept.text)].join(" "), /upper layer|lower layer/i);
  assert.ok(lesson.codeAbout.endsWith(" The code calls the layer the upper layer, since it lies over the workspace."),
    lesson.codeAbout);
  assert.match(overlay, /upper layer/);
});

test("the figure steps the fix Kim discards, then the one she commits", () => {
  // The page opens on the problem, a July report of three expenses whose total leaves one out, then on the layer, told
  // apart from the checkpoint the reader comes from, and leaves the two fixes to the figure: the first deletes Lena's
  // row to make the report add up, and Kim discards it; the second corrects the total, and her commit writes it.
  const [trouble, opening] = leadSections("layers");
  assert.match(trouble.text, /^This July report has three expenses, and its total, 695, leaves out Lena’s 310\. Told to make it add up, the model \*\*deletes her row\*\*\./);
  assert.equal(REPORT.trim().split("\n").slice(1, -1).length, 3);
  assert.match(opening.text, /^A \*\*layer\*\* is a folder of copies, and the file tools write only there\. .* A \[checkpoint\]\(#\/lesson\/checkpoints\/0\) keeps a file’s old version; a layer keeps its new one\.$/);
  for (const section of [opening, trouble]) assert.ok(!section.figure && !section.note, section.title);
  assert.equal(leadSections("layers").length, 2);
  assert.deepEqual(flowStages("layers").map((stage) => stage.name), ["Edit", "Discard", "Edit again", "Commit"]);
  const end = (name) => frames.filter((state) => state.stage === name).at(-1);
  assert.equal(end("Discard").caption, "The diff removes Lena’s 310, so Kim discards it: the copy is dropped.");
  assert.ok(example.includes('print(f"discarded: {\', \'.join(overlay.discard())}")'));
  // The second copy changes the total line alone, and the commit puts it in the workspace.
  assert.equal(said("v5"), `5 ${RUNS[1].edit.new_text.trim()}`);
  assert.equal(said("w6"), `5 ${RUNS[1].edit.new_text.trim()}`);
  assert.ok(end("Commit").things.w6.show && !end("Commit").things.w5.show);
  // The layer is explained before the figure names a part with it; a discard and a commit, in the frame that first
  // says each, by what it does to the copy.
  const first = (word) => frames.find((state) => new RegExp(`\\b${word}`, "i").test(state.caption)).caption;
  assert.match(first("discard"), /Kim discards it: the copy is dropped\.$/);
  assert.equal(first("commit"), "Kim commits: the copy replaces the report in the workspace.");
  // The idea to keep says both again, in two sentences.
  assert.equal(lesson.takeaway, "The file tools change **copies in a layer**, and the workspace stays as it was. A "
    + "**commit** writes the copies into the workspace; a **discard** drops them.");
});
