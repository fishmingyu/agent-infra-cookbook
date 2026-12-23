// Workspace Layers plays examples/59_workspace_layers.py: the file tools write to an Overlay, the workspace's report
// changes only on a commit, and a command writes the workspace itself. The film's data is checked here against the
// example's script, whose output tests/test_examples.py pins, and against agent/ext/workspace/overlay.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REPORT, RUNS, SED } from "../book/learn/film-layers.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const curriculum = JSON.parse(read("book/learn/curriculum.json"));
const lesson = curriculum.lessons.find((item) => item.id === "layers");
const example = read("examples/59_workspace_layers.py");
const overlay = read("agent/ext/workspace/overlay.py");
const python = (text) => JSON.stringify(text).slice(1, -1); // a Python string literal as the example writes it
const lastLine = (segments) => segments.at(-1).label;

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
  const concepts = lesson.concepts.map((concept) => concept.text).join(" ");
  assert.match(concepts, /run_command runs in the \*\*workspace itself\*\*/);
  // The page opens on what the specimen shows and on Kim, who reads the diff, named before the specimen does; no row
  // of the report is named after a person the book follows.
  const [opening] = leadSections("layers");
  assert.match(opening.text, /Kim, who reviews/);
  assert.ok(!/^(Ada|Kim),/m.test(REPORT), REPORT);
  // The specimen shows the example's report and the second fix's diff.
  const [lower, upper, diff] = lesson.resources.find((block) => block.kind === "specimen").parts;
  assert.equal(`${lower.code}\n`, REPORT);
  assert.equal(`${upper.code}\n`, REPORT.replace(RUNS[1].edit.old_text, RUNS[1].edit.new_text));
  // The diff is the example's output for the second run, in the code's type: the path and change, then the lines.
  assert.deepEqual(diff.code.split("\n"), ["july_report.csv modified", ...RUNS[1].diff]);
  assert.ok(example.includes(`print(f"diff: {entry['path']} {entry['change']}")`));
  // Before the run's first event the workspace already holds the report, line for line, and the layer nothing.
  const { start } = events("layers");
  assert.deepEqual(start.workspace.map((segment) => segment.label),
    ["header", ...REPORT.trim().split("\n").slice(1).map((line) => line.split(",").filter(Boolean).join(" "))]);
  assert.deepEqual(start.upper, []);
  assert.match(read("book/learn/player.mjs"), /bars: run\.start \?\? /);
  // The page has no stepped figure, only the Run trace under Go deeper, far below the code card: the card marks
  // nothing rather than marks a reader could not see change.
  assert.ok(!lesson.resources.some((block) => ["flow", "diagram"].includes(block.kind)));
  assert.equal(lesson.codeSteps, undefined);
});

test("after the idea to keep, the other ways name who uses each and what it covers, the layer and checkpoints among them", () => {
  // The page's own path is the layer: the ways other agents keep changes apart stand after the idea to keep, where
  // the lesson's other further reading is, and no table of them stands between the specimen and the code.
  assert.ok(!lesson.resources.some((block) => block.kind === "comparison"));
  const others = leadSections("layers").find((section) => section.title === "Other ways to keep changes apart");
  assert.ok(others && leadIn("layers", "end").includes(">Other ways to keep changes apart<"));
  const rows = [...others.figure.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, "")));
  assert.deepEqual(rows[0], ["Way", "Who uses it", "What it covers"]);
  // Every way has who uses it and what it covers.
  assert.ok(rows.slice(1).every((row) => row.length === 3 && row.every(Boolean)));
  const way = (words) => rows.find(([name]) => name.includes(words));
  assert.match(way("before it changes")[1], /checkpoints here/);
  // A restore puts back what the file tools saved, whatever changed it since; a file only a command wrote is not
  // saved, by checkpoints here or in Claude Code.
  assert.match(way("before it changes")[2], /only a command changed is not saved/);
  assert.match(way("upper layer")[2], /commands see the workspace/);
  // overlayfs, container images and AgentFS (a FUSE or NFS mount) sit under every process, so a command's writes
  // land in their upper layer too; only this lesson's layer is one the file tools alone write.
  assert.equal(way("upper layer")[1], "this lesson");
  assert.match(way("under every process")[1], /overlayfs, container images, AgentFS/);
  assert.match(way("under every process")[2], /a command’s too/);
  assert.match(way("worktree")[2], /commands included/);
  assert.match(others.text, /also covers \*\*commands\*\*/);
  const markup = lessonResourcesMarkup(lesson);
  assert.doesNotMatch(markup, /<table/);
  assert.match(markup, /<dl[ >]/);
  assert.doesNotMatch(markup, /\*\*/);
});

test("the page opens on the fix Kim discards, and the specimen shows the one she commits", () => {
  // The first run deletes Lena's row to make the report add up; its diff is the reason to review, and discard()
  // leaves the workspace as it was. The second run's diff is the specimen's, and commit() writes its total.
  const [opening] = leadSections("layers");
  assert.match(opening.text, /the model \*\*deleted Lena’s row\*\*/);
  assert.match(opening.text, /\*\*discarded\*\* it\.$/);
  const shown = [...opening.figure.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, text]) => text);
  assert.deepEqual(shown, ["july_report.csv modified", ...RUNS[0].diff]);
  assert.ok(example.includes('print(f"discarded: {\', \'.join(overlay.discard())}")'));
  const specimen = lesson.resources.find((block) => block.kind === "specimen");
  assert.match(specimen.text, /Kim approves its diff, and \*\*commit\(\)\*\* writes total,,1005 to the workspace\.$/);
  assert.ok(specimen.text.includes(RUNS[1].edit.new_text));
  // The words the page defines are the ones it uses: a discard, not a whiteout the page never shows.
  const words = lesson.resources.find((block) => block.kind === "terms").items.map(([word]) => word);
  assert.deepEqual(words, ["Lower layer", "Upper layer", "Discard", "Commit"]);
  // They are defined before the specimen labels its parts with them and its sentence names commit().
  assert.deepEqual(lesson.resources.map((block) => block.kind), ["terms", "specimen"]);
});
