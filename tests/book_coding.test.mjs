// The Coding Agents figures show what their examples print and the files they write. Workspace Tools, Edit, Test,
// Fix and Checkpoints play examples/50_workspace.py; Command Limits plays examples/68_commands.py. Each example is
// run here for real, and so are the commands its figure shows the output of, and the figure's panels are read back
// against their files, calls, results and output.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CHECKPOINT_LABEL, COMMAND_FILES, FIXED_LINE, REPORT_EXPORT, SAVED, TEST_COMMAND, flowMarkup, flowMotionPlan,
  flowStages, flowState, flowSubjectRows, flowTimeline } from "../book/learn/flow.mjs";
import { flowRows } from "../book/learn/flow-motion.mjs";
import { TESTLOOP_BYTES, leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { rowsFocus, stageZoom } from "../book/learn/timeline.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args, options = {}) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args,
      { cwd: root, encoding: "utf8", timeout: 120000, ...options });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = { skip: python(["--version"]) === null };

// A thing's markup, up to the next thing.
function markupOf(id, key) {
  const markup = flowMarkup(id);
  const start = markup.indexOf(`data-thing="${key}">`);
  assert.ok(start > 0, `${id}: ${key}`);
  const next = markup.indexOf('<div class="flow-thing"', start + 1);
  return markup.slice(start, next < 0 ? markup.indexOf('<div class="flow-foot', start) : next);
}
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'" };
const decode = (text) => text.replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity);
// The lines a row of a panel shows, as the model reads them: each line's text, spaces kept, without the role, the
// tag at the row's end or the notes after a line; and those notes, line by line.
function said(id, key) {
  const markup = markupOf(id, key).replace(/<span class="player-chip[^"]*">[^<]*<\/span>/, "")
    .replace(/<span class="flow-(tag|source)">[^<]*<\/span>/g, "");
  const lines = markup.includes("flow-said-lines") ? markup.split('class="flow-said-lines">')[1] : markup;
  return [...lines.matchAll(/<span(?: class="is-added")?>([^<]*)(?:<i class="flow-note">([^<]*)<\/i>)?<\/span>/g)]
    .map(([, text, note = ""]) => ({ text: decode(text), note }));
}
const text = (id, key) => said(id, key).map((line) => line.text);
// A row's lines as one, the way a call's arguments read when its row breaks them.
const joined = (id, key) => text(id, key).map((line) => line.trim()).join(" ");
// The text a line of the file panel shows, after its number.
const code = (id, key) => {
  const [, n, body] = markupOf(id, key).match(/<span class="flow-ln">(\d+)<\/span><span>(.*)<\/span><\/div>/);
  return [Number(n), decode(body.replace(/<[^>]+>/g, ""))];
};
// Every frame of a figure, in order, with the name of its stage; the last frame of a stage; and the frame a stage's
// frame is in the timeline.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const atEnd = (id, name) => frames(id).filter((state) => state.stage === name).at(-1);
// A Python string the example defines as NAME = '''...'''.
const source = (path, name) => read(path).match(new RegExp(`^${name} = '''([\\s\\S]*?)'''`, "m"))[1]
  .replace(/\\\\/g, "\\");
// The calls the example's scripted model makes, as it prints them: [tool, arguments as printed, what came back].
const exampleCalls = (out) => [...out.matchAll(/^\[tool\] (\w+) (\{.*\})\n {2}-> ((?:.*)(?:\n {5}.*)*)$/gm)]
  .map(([, tool, args, result]) => [tool, args, result.replace(/\n {5}/g, "\n")]);
// The calls a figure's Context shows, in the order they first show: [thing, tool, arguments].
function callsOf(id) {
  const made = [];
  let before = {};
  for (const state of frames(id)) {
    for (const [key, { show }] of Object.entries(state.things)) {
      const call = show && !before[key]?.show && joined(id, key).match(/^Tool call: (\w+) (\{.*\})$/);
      if (call) made.push([key, call[1], call[2]]);
    }
    before = state.things;
  }
  return made;
}
// A command run in a fresh directory holding `files`, as the example's workspace does: its stdout and stderr, with the
// directory's path taken out of the traceback, as the figure and the lead-in name a file from the workspace.
function runIn(files, command) {
  const directory = mkdtempSync(join(tmpdir(), "coding-"));
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(directory, name), body);
    const [program, ...args] = command.split(" ");
    const run = spawnSync(program === "python3" ? process.env.PYTHON ?? program : program, args,
      { cwd: directory, encoding: "utf8", timeout: 120000, maxBuffer: 1 << 24 });
    const strip = (text) => [directory, realpathSync(directory)]
      .reduce((all, path) => all.replaceAll(`${path}/`, ""), text);
    return { status: run.status, stdout: run.stdout, stderr: strip(run.stderr) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const EXPORT = source("examples/50_workspace.py", "EXPORT");

test("Workspace Tools' panel is report_export.py line by line, and its calls and results are the example's", skip,
() => {
  const out = python(["-m", "examples.50_workspace"]);
  const lines = EXPORT.split("\n").slice(0, -1);
  // The file has 15 lines, each drawn with its number as the file has it; expenses[1:] is on lines 5 and 15.
  assert.deepEqual(REPORT_EXPORT, lines);
  for (const [n, line] of lines.entries()) assert.deepEqual(code("workspace", `f${n + 1}`), [n + 1, line]);
  const lit = lines.flatMap((line, n) =>
    markupOf("workspace", `f${n + 1}`).includes('class="flow-hit"') ? [n + 1] : []);
  assert.deepEqual(lit, [5, 15]);
  // The lines are colored as Python, as the book's other Python is: line 1's docstring, line 4's def and the name it
  // defines, and the mark on line 15 around expenses[1:]'s own tokens.
  assert.match(markupOf("workspace", "f1"), /class="syntax-string">&quot;Export the expense report as CSV\.&quot;</);
  assert.match(markupOf("workspace", "f4"), /class="syntax-keyword">def<\/span> <span class="syntax-def">total</);
  assert.match(markupOf("workspace", "f15"),
    /class="syntax-keyword">return<\/span> <span class="flow-hit">expenses\[<span class="syntax-number">1<\/span>:\]</);
  // The request sizes over the lead-in are the book's, for a larger file, and the example prints no token count: the
  // note calls them estimates, says what they count by, and names the size of the file the figure edits.
  assert.doesNotMatch(out, /tokens/);
  const [bars] = leadSections("workspace");
  assert.equal(bars.note,
    `Estimates, at 25 tokens a line of code. The figure below uses a file of ${lines.length} lines.`);
  // Each bar is what a request holds before a file, 1,200 tokens, and what its step adds: 400 lines read whole, then
  // written back whole.
  for (const sum of [1200 + 400 * 25, 1200 + 2 * 400 * 25])
    assert.ok(bars.figure.includes(`${sum.toLocaleString("en-US")} tokens`), String(sum));
  // Its calls are the example's file-tool calls in their order, with the arguments as the model sends them; the test
  // runs between them are the next lesson's. Each result is the one the example prints for it.
  const made = exampleCalls(out).filter(([tool]) => tool !== "run_command");
  const drawn = callsOf("workspace");
  assert.deepEqual(drawn.map(([, tool, args]) => [tool, args]), made.map(([tool, args]) => [tool, args]));
  const results = { search: "searched", readCall: "readBack", edit: "refused", edit2: "edited" };
  for (const [[key], [, , result]] of drawn.map((call, n) => [call, made[n]]))
    assert.equal(text("workspace", results[key]).join("\n").replace(/\n(?=in report_export)/, " "), result, key);
  // The first edit's text occurs twice and changes nothing, and the refusal says so; the second changes line 5 alone,
  // to the line the panel then shows.
  const [, , , edit1, edit2] = exampleCalls(out).map(([, args]) => JSON.parse(args));
  assert.deepEqual(lines.flatMap((line, n) => line.includes(edit1.old_text) ? [n + 1] : []), [5, 15]);
  assert.equal(FIXED_LINE, lines[4].replace(edit2.old_text, edit2.new_text));
  assert.deepEqual(code("workspace", "fixed"), [5, FIXED_LINE]);
  const fixed = atEnd("workspace", "Unique").things;
  assert.ok(fixed.fixed.show && !fixed.f5.show && fixed.f15.show);
  assert.equal(atEnd("workspace", "Not unique").things.refused.is, "is-stopped");
  // Line 15 is reminders(), which leaves out the first expense on purpose, as its docstring says.
  assert.match(lines[13], /The expenses after the first/);
});

test("the file tools refuse a path out of the workspace and the PROTECTED list, which the page says by .git", () => {
  // PROTECTED is .git and every other file something outside the sandbox runs, loads or writes, as files.py's
  // docstring and sandbox.py's comment say. The page names .git alone, by the whole chain: a script put in .git/hooks,
  // which git runs at the next commit, outside the sandbox ("which git runs outside any sandbox" left a reader asking
  // what git runs in there, and when). A path out is named by how it leaves: `..`, a symbolic link or an absolute path
  // ("up" named nothing a reader knows). The line by the title says why the tools check at all.
  const paths = leadSections("workspace").find((section) => section.title === "Paths stay in the workspace");
  assert.equal(paths.sub, "The file tools run outside the sandbox, so they check each path");
  assert.match(paths.text,
    /^A path that leads \*\*out of the workspace\*\*, by `\.\.`, a symbolic link or an absolute path, is refused\. /);
  assert.ok(paths.text.endsWith(
    "So is a write to `.git`: at the next commit, git would run a script put in `.git/hooks`, outside the sandbox."));
  assert.match(read("agent/tools/shell/sandbox.py"),
    /keeps read-only, because something outside the sandbox runs, loads/);
  assert.match(read("agent/tools/shell/sandbox.py"), /PROTECTED = \("\.git", "\.codex", "\.vscode"/);
  assert.match(read("agent/tools/files.py").replace(/\s+/g, " "),
    /such as \.git and shell profiles, because something outside the workspace runs them/);
});

test("Edit, Test, Fix lands the tests' real failure in Context, then their pass, and answers as the example does", skip,
() => {
  const out = python(["-m", "examples.50_workspace"]);
  const made = exampleCalls(out);
  assert.deepEqual(made.map(([tool]) => tool),
    ["run_command", "search_files", "read_file", "edit_file", "edit_file", "run_command"]);
  // The search, the read and the refused edit replay Workspace Tools, the lesson before, and frame by frame took 35s
  // of Play (R22-C1): one frame says the search and draws the read, and the refused edit is left out, as the line over
  // the code says. The calls it draws are the example's, in their order, without the search and that edit.
  const drawn = callsOf("testloop");
  assert.deepEqual(drawn.map(([, tool, args]) => [tool, args]),
    made.filter((_, n) => n !== 1 && n !== 3).map(([tool, args]) => [tool, args]));
  assert.equal(joined("testloop", "readBack"), made[2][2].replace(/\n/g, " "));
  const reading = frames("testloop").find((state) => state.things.readBack.show);
  assert.equal(reading.caption,
    "So it finds `def total`, which adds it up, and reads lines 4 and 5, as in the last lesson.");
  assert.ok(reading.things.readCall.show && reading.active.includes("f4") && reading.active.includes("f5"));
  // The edit that lands takes two frames, the call and then the change, as in one frame "Edited report_export.py" stood
  // in Context before the line had changed. The second says that the change is not proven yet.
  const asked = frames("testloop").find((state) => state.things.edit2.show);
  assert.equal(asked.caption, "The model asks `edit_file` to take out `[1:]`, which skips the first expense.");
  assert.ok(asked.things.f5.show && asked.things.f5.is === "is-once" && !asked.things.fixed.show);
  const edited = frames("testloop").find((state) => state.things.edited.show);
  assert.equal(edited.caption,
    "Tools changes line 5, which should now add every expense. Whether it does, only a test can show.");
  assert.ok(JSON.parse(made[3][1]).old_text === "expenses[1:]" && /occurs 2 times/.test(made[3][2]));
  assert.match(lesson("testloop").codeAbout,
    / The figure leaves out the refused edit, which the last lesson showed\.$/);
  assert.ok(edited.things.fixed.show && !edited.things.f5.show);
  assert.equal(read("examples/50_workspace.py").match(/^TEST_COMMAND = "([^"]+)"/m)[1], TEST_COMMAND);
  // What the first run prints is the failure the example's tests give under its command, from the test's name to the
  // count: each line of the result is a line of it, the fields the run's, exit code 1.
  const tests = source("examples/50_workspace.py", "TESTS");
  const failed = runIn({ "report_export.py": EXPORT, "test_report_export.py": tests }, TEST_COMMAND);
  assert.equal(failed.status, 1);
  assert.match(made[0][2], /^exit code 1$/);
  const [fields, ...stderr] = text("testloop", "failed");
  assert.equal(fields, 'exit_code: 1, stdout: "", timed_out: false');
  assert.equal(failed.stdout, "");
  assert.equal(stderr[0].replace(/^stderr: /, ""), failed.stderr.split("\n")[1].split(" (")[0]);
  // Each line after the first stands under the first's text, 8 spaces in, with its own indent after them.
  for (const line of stderr.slice(1))
    assert.ok(failed.stderr.split("\n").some((real) => real && real.startsWith(line.slice(8))), line);
  assert.ok(stderr.some((line) => line.includes("AssertionError: 'total,275' != 'total,585'")));
  // The example's test expects 585 from 310 and 275; the bug leaves out the first, so the total is 275.
  assert.ok(tests.includes('"amount": 310') && tests.includes('"amount": 275') && tests.includes('"total,585"'));
  // After the fix the same command passes, exit code 0, and says so on stderr.
  const passed = runIn({ "report_export.py": EXPORT.replace(made[4][1] && JSON.parse(made[4][1]).old_text,
    JSON.parse(made[4][1]).new_text), "test_report_export.py": tests }, TEST_COMMAND);
  assert.equal(passed.status, 0);
  assert.match(made[5][2], /^exit code 0$/);
  const [ok, ran, done] = text("testloop", "passed");
  assert.equal(ok, 'exit_code: 0, stdout: "", timed_out: false');
  assert.match(ran, /^stderr: Ran 1 test in \d\.\d{3}s$/);
  assert.match(passed.stderr, /\nRan 1 test in \d\.\d{3}s\n\nOK\n$/);
  assert.equal(done.trim(), "OK");
  // The answer is the example's, and comes after the run that passed.
  const [, answer] = out.match(/^answer: (.+)$/m);
  assert.equal(joined("testloop", "answer"), answer);
  const end = atEnd("testloop", "Run again").things;
  assert.ok(end.passed.show && end.answer.show && end.fixed.show && !end.f5.show);
  assert.equal(lesson("testloop").source, "agent/tools/shell/command.py");
});

// The bytes of each tool result examples/50_workspace.py's run gets back, and how long its workspace's path is.
const RESULT_BYTES = `
import contextlib, io, json, runpy, sys
sys.argv = ['50_workspace']
with contextlib.redirect_stdout(io.StringIO()):
    found = runpy.run_path('examples/50_workspace.py', run_name='__main__')
sizes = [len(m['content'].encode()) for m in found['result'].messages if m['role'] == 'tool']
print(json.dumps({'sizes': sizes, 'path': len(str(found['workspace']))}))
`;

test("Edit, Test, Fix's bars, under Go deeper, are the bytes of the tool results the example's run gets back", skip,
() => {
  const { sizes, path } = JSON.parse(python(["-c", RESULT_BYTES]).trim().split("\n").at(-1));
  const [failed, ...rest] = sizes;
  // The search, the read and the two edits are the same bytes in every run, and so is the passing run; the failure's
  // traceback names the workspace's path, which the bars' run had 45 characters long.
  assert.equal(rest.slice(0, 4).reduce((sum, size) => sum + size, 0), TESTLOOP_BYTES.files);
  assert.equal(rest[4], TESTLOOP_BYTES.passed);
  assert.ok(Math.abs(failed - path - (TESTLOOP_BYTES.failed - 45)) <= 120, `${failed} with a path of ${path}`);
  // They say what a request weighs, which the lesson does without, so they stand under Go deeper alone: the figure
  // comes straight after the failure it plays, and the stage's table straight after the figure.
  const sections = leadSections("testloop");
  assert.ok(leadIn("testloop", "deeper").includes("<h3>Every test run is sent again</h3>"));
  for (const where of ["before", "after", "end"])
    assert.ok(!leadIn("testloop", where).includes("Every test run is sent again"), where);
  const bars = sections.find((section) => section.title === "Every test run is sent again");
  assert.match(bars.note,
    /^Each bar holds the tool results the next request carries, in bytes, from one run of the example\./);
  const total = TESTLOOP_BYTES.failed + TESTLOOP_BYTES.files + TESTLOOP_BYTES.passed;
  assert.ok(bars.figure.includes(`${total.toLocaleString("en-US")} bytes`));
});

test("after Edit, Test, Fix's figure one table says what can go wrong with a change, a row for each lesson of its stage",
  () => {
  const stage = course.lessons.filter((item) => item.group === lesson("testloop").group);
  // What catches each, in the order of the stage's lessons: the two the reader has read, then the three optional ones.
  assert.deepEqual(stage.map(({ id, path }) => [id, path === "deep-dive"]), [["workspace", false], ["testloop", false],
    ["commands", true], ["checkpoints", true], ["layers", true]]);
  const table = leadSections("testloop").find((section) => section.title === "What can go wrong with a change");
  const rows = [...table.figure.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, "")));
  assert.deepEqual(rows, [["What goes wrong", "What catches it"],
    ["An edit in the wrong place", "The edit names the exact text it replaces"],
    ["A fix that does not work", "The project’s own tests"],
    ["A test that never ends", "A limit on its time, and on its output"],
    ["A change you want undone", "The file as it was, saved before the change"],
    ["A change nobody has read", "A copy, which reaches the workspace once someone has read it"]]);
  assert.equal(rows.length - 1, stage.length);
  assert.equal(table.sub, "Each lesson of this stage catches one, in this order");
  // It stands after this figure and nowhere else in the stage.
  for (const { id } of stage) for (const where of ["before", "after", "end", "deeper"])
    assert.equal(leadIn(id, where).includes("What can go wrong with a change"), id === "testloop" && where === "after",
      `${id} ${where}`);
});

test("Edit, Test, Fix marks the calls each stage makes, tags only its fix, and says where the example runs the tests",
  skip, () => {
  // The code card as the build resolves it: the example's STEPS, then the scripted model that takes them.
  const script = "import json, sys; sys.path.insert(0, 'scripts'); import build_book; "
    + "lesson = next(l for l in json.load(open('book/learn/curriculum.json', encoding='utf-8'))['lessons'] if l['id'] == 'testloop'); "
    + "snippets = [build_book.snippet(r) for r in lesson['code']]; "
    + "print(json.dumps({'snippets': snippets, 'steps': build_book.code_steps(lesson['codeSteps'], snippets)}))";
  const { snippets, steps } = JSON.parse(python(["-c", script]));
  assert.deepEqual(snippets.map(({ name }) => name), ["STEPS", "model"]);
  const lineOf = (index, number) => snippets[index].text.split("\n")[number - snippets[index].line];
  // The tools of the STEPS lines a stage marks, in order; the comment over the edits explains the refused one.
  const tools = (stage) => steps[stage].filter(([index]) => index === 0).flatMap(([, first, last]) =>
    Array.from({ length: last - first + 1 }, (_, i) => lineOf(0, first + i).match(/^\s*\("(\w+)"/)?.[1]).filter(Boolean));
  // The calls each stage of the figure shows in Context; a stage that passes Workspace Tools' calls in a frame draws
  // the last of them. Its code lines mark every call the example makes from the one after the last stage's up to it.
  const drawn = Object.fromEntries(flowStages("testloop").map((stage) => [stage.name, []]));
  let before = {};
  for (const state of frames("testloop")) {
    for (const [key, { show }] of Object.entries(state.things)) {
      const call = show && !before[key]?.show && joined("testloop", key).match(/^Tool call: (\w+)/);
      if (call) drawn[state.stage].push(call[1]);
    }
    before = state.things;
  }
  const made = ["run_command", "search_files", "read_file", "edit_file", "edit_file", "run_command"];
  let from = 0;
  for (const stage of Object.keys(drawn)) {
    const marks = tools(stage);
    assert.deepEqual(marks, made.slice(from, from + marks.length), stage);
    assert.deepEqual(drawn[stage], [marks.at(-1)], stage);
    from += marks.length;
  }
  assert.equal(from, made.length);
  // No two stages mark the same lines; the first shows how the model takes a step, the last how it answers.
  const marked = Object.values(steps).map((ranges) => JSON.stringify(ranges));
  assert.equal(new Set(marked).size, marked.length);
  assert.match(lineOf(1, steps["Run first"][1][1]), /done = sum\(1 for message in messages/);
  assert.match(lineOf(1, steps["Run again"][1][1]), /passed = json\.loads/);
  // Running the tests first is the habit taught, not a problem: the opening frame carries no tag, and the Problem tag
  // stands from the failure the run finds. The Fix tag stands from the run that passes, and not from the edit: until
  // then nothing shows that the change works, which is what the lesson is about.
  const tagged = frames("testloop").map((state) => [state.stage, state.tag]);
  assert.deepEqual(tagged[0], ["Run first", ""]);
  assert.equal(frames("testloop").find((state) => state.tag === "problem").caption,
    "One test fails, with exit code 1. The result lands in Context: the total is 275, not 585.");
  assert.equal(frames("testloop").find((state) => state.tag === "fix").caption,
    "Exit code 0 lands in Context: 1 test ran, and it passed.");
  assert.deepEqual([...new Set(tagged.filter(([stage]) => stage !== "Run first").map((pair) => pair.join(":")))],
    ["Find the cause:", "Change one line:", "Run again:", "Run again:fix"]);
  // The figure draws the tests in a sandbox, as the example's default runs them where the machine has one. Its policy
  // lets a command read the workspace and write nothing there, where the Sandbox lesson's lets one write its project,
  // and a note says both, since the reader learned the other first. What happens without a sandbox, where the example
  // approves the test command alone, is the chapter's.
  const example = read("examples/50_workspace.py");
  assert.match(example, /"--sandbox", choices=\["auto", "bwrap", "seatbelt", "docker", "none"\], default="auto"/);
  assert.match(example, /command_tool\(sandbox, Policy\(workspace\.resolve\(\), deny_read=hidden\)\)/);
  assert.match(read("agent/tools/shell/sandbox.py"), /^ {4}writable: bool = False /m);
  assert.match(lesson("sandbox").example, /examples\.08_safety/);
  assert.match(read("examples/08_safety.py"), /command_tool\(sandbox, Policy\(project, writable=True\)\)/);
  const notes = lesson("testloop").concepts;
  assert.deepEqual(notes.map(({ title }) => title),
    ["Exit code 0 is the pass", "Where the tests run", "The model decides when"]);
  assert.equal(notes[1].text, "Here the app’s sandbox lets the tests read the workspace and **write nothing in it**, "
    + "so every change goes through the file tools. In [Sandbox](#/lesson/sandbox/0) a command could write in its "
    + "project folder: the app chooses.");
  assert.match(example, /approve=lambda call: json\.loads\(call\["function"\]\["arguments"\]\)\.get\(\s+"command"\) == TEST_COMMAND/);
  assert.match(read("docs/phase18-workspace.md").replace(/\s+/g, " "),
    /they run without a sandbox, and the approve callback allows only the test command\./);
  // The last note leads on: no part of the loop waits for a passing run, and the next stage's first lesson begins there.
  assert.match(notes[2].text, /^Nothing in the loop waits for a test run that passes/);
  const ids = course.lessons.map(({ id }) => id);
  const next = course.lessons[ids.findIndex((id) => id === "layers") + 1];
  assert.equal(next.id, "done-check");
  assert.ok(notes[2].text.includes("[Done Check](#/lesson/done-check/0), the next stage’s first lesson,"), notes[2].text);
});

test("a coding figure's result lands in Context's panel as the line into Context lands, after the run comes back",
  () => {
  // A command's output comes back from the Sandbox to Tools, then to the Loop, which adds it to Context: the result's
  // row appears in the panel as that last line lands, never before the output has left the Sandbox.
  let results = 0;
  for (const id of ["testloop", "commands"]) {
    const plan = flowTimeline(id);
    for (let to = 1; to <= plan.end; to++) {
      const motion = flowMotionPlan(id, to - 1, to);
      if (!motion.lanes.output?.draw || !motion.lanes.add?.draw) continue;
      const shown = Object.entries(motion.things).filter(([, item]) => item.kind === "appear");
      assert.ok(shown.length, `${id} ${to}`);
      for (const [key, item] of shown) {
        assert.equal(item.moment, motion.lanes.add.land, `${id} ${to}: ${key}`);
        assert.ok(motion.lanes.output.land <= motion.lanes.result.depart, `${id} ${to}`);
      }
      results++;
    }
  }
  // Two test runs in Edit, Test, Fix; in Command Limits the tests, the search, the killed test and the one that
  // passes. The export's cut output comes back a frame after its output reaches Tools, which saves the log first.
  assert.equal(results, 6);
  // What Tools writes in the Workspace appears in its panel as the line into the Workspace lands: the edited line in
  // Workspace Tools, the saved log in Command Limits, which goes on to Context only in the next frame. The export's
  // run and the log Tools saves are one frame, so the frame changes what it says (R14-C1).
  const write = flowMotionPlan("workspace", 10, 11);
  assert.equal(write.things.fixed.moment, write.lanes.write.land);
  const saved = flowMotionPlan("commands", 3, 4);
  assert.equal(flowState("commands", 1, 1).caption,
    "It prints 2,000,000 bytes, far over the limit of 16,000. Tools saves the whole log in a file.");
  assert.ok(saved.lanes.output.draw && !saved.lanes.add?.draw);
  assert.equal(saved.things.saved.moment, saved.lanes.write.land);
});

test("the failure the Edit, Test, Fix lead-in shows is what the example's tests print under its command", skip, () => {
  const tests = source("examples/50_workspace.py", "TESTS");
  const run = runIn({ "report_export.py": EXPORT, "test_report_export.py": tests }, TEST_COMMAND);
  assert.equal(run.status, 1);
  const shown = leadIn("testloop", "before").match(/<div class="sf-doc"><h4>([^<]+)<\/h4>([\s\S]*?)<\/div>/);
  assert.equal(shown[1], TEST_COMMAND);
  const rows = [...shown[2].matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, line]) => line
    .replace(/&quot;/g, "\"").replace(/&#39;/g, "'"));
  assert.equal(rows.at(-1), `exit code ${run.status}`);
  // The traceback names the test file by its whole path; the lead-in names it from the workspace.
  for (const row of rows.slice(0, -1)) assert.ok(run.stderr.includes(row.trim()), row);
});

test("Command Limits draws the runs of examples/68_commands.py: the cut output, the saved log and the killed test",
  skip, () => {
  assert.equal(lesson("commands").example, "uv run python -m examples.68_commands");
  const out = python(["-m", "examples.68_commands"]);
  const example = read("examples/68_commands.py");
  const made = exampleCalls(out);
  const [tests, exported, search, killed, passed] = made;
  // Its calls are the example's first five, with the arguments as the model sends them; the sixth, about the variables
  // a command sees, is the chapter's, and the line over the Run tab says so.
  assert.deepEqual(callsOf("commands").map(([, tool, args]) => [tool, args]), made.slice(0, 5).map(([tool, args]) =>
    [tool, args]));
  assert.match(made[5][2], /year=2026 token=unset/);
  assert.match(lesson("commands").exampleAbout, /The last call is about which variables a command sees, which the full chapter explains\.$/);
  // The workspace's files, each with what the example's docstring calls it. None has a size beside it: a count of lines
  // set this report_export.py against the longer one the two lessons before edit, which is why the first sentence
  // calls this a new, smaller project. Only the saved log has one, which the lesson is about.
  const docstring = example.split('"""')[1].replace(/\s+/g, " ");
  const sources = { "report_export.py": "EXPORT", "test_report_export.py": "TESTS", "test_slow_export.py": "SLOW_TEST",
    "export_log.py": "EXPORT_LOG" };
  assert.deepEqual(COMMAND_FILES.map(([name]) => name), Object.keys(sources));
  for (const [n, [name, does]] of COMMAND_FILES.entries()) {
    assert.ok(docstring.includes(does.replace("’", "'")), does);
    assert.ok(!markupOf("commands", `file${n + 1}`).includes("flow-tag"), name);
  }
  const count = (path, name) => source(path, name).split("\n").length - 1;
  assert.ok(count("examples/68_commands.py", "EXPORT") < count("examples/50_workspace.py", "EXPORT"));
  assert.equal(frames("commands")[0].caption,
    "Ada asks what fails in a new, smaller report project. The model runs its tests with `run_command`.");
  // The tests fail, and all of their output comes back: the lines the figure shows are lines of it.
  assert.match(tests[2], /^exit code 1, timed out: no\nstdout: nothing\nstderr: [\d,]+ bytes, all of it;/);
  const files = Object.fromEntries(Object.entries(sources)
    .map(([name, key]) => [name, source("examples/68_commands.py", key)]));
  const failed = runIn(files, JSON.parse(tests[1]).command);
  const [fields, ...stderr] = said("commands", "testsFailed");
  assert.equal(fields.text, 'exit_code: 1, stdout: "", timed_out: false');
  // The lines it shows are lines of stderr, in order; where the figure leaves lines out, words in parentheses say what
  // they are, and that they are only not drawn: the traceback between the failure's name and its error, and the count
  // of tests run before the verdict (R17-C1). An "…" there read as one more cut of Tools, beside the tag that says it
  // cut nothing.
  const real = failed.stderr.split("\n");
  assert.equal(stderr[0].text.replace(/^stderr: /, ""), real[1].split(" (")[0]);
  const shown = stderr.filter(({ note }) => !note).map(({ text: line }) => line.replace(/^stderr: /, "").trim());
  const at = shown.map((line) => real.findIndex((each) => each.startsWith(line)));
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? 0)), String(at));
  assert.deepEqual(stderr.filter(({ note }) => note).map(({ text: line, note }) => [line.trim(), note]),
    [["", "(the traceback, not drawn here)"], ["", "(the test count, not drawn here)"]]);
  assert.ok(real.slice(at[0], at[1]).some((line) => line.startsWith("Traceback")));
  assert.ok(real.slice(at[1], at[2]).some((line) => line.startsWith("Ran 1 test")));
  assert.ok(markupOf("commands", "testsFailed").includes('<span class="flow-tag">nothing cut</span>'));
  // The export prints 2,000,000 bytes; the first and last 8,000 come back, with the line Tools leaves between them,
  // which names the file the whole log is saved in. The rows the figure shows are the head's and the tail's first and
  // last, and its notes count the rows between them, which the figure leaves out and the model reads.
  const log = runIn(files, JSON.parse(exported[1]).command);
  assert.equal(log.status, 1);
  const limit = read("agent/tools/shell/command.py").match(/^OUTPUT_LIMIT = ([\d_]+)/m)[1];
  const half = Number(limit.replaceAll("_", "")) / 2;
  assert.equal(half, 8000);
  const [, printed, kept, marker] = exported[2]
    .match(/stdout: ([\d,]+) bytes printed, ([\d,]+) came back, cut in the middle: (.+)/);
  const bytes = (count) => Number(count.replaceAll(",", ""));
  assert.deepEqual([bytes(printed), bytes(kept)], [log.stdout.length, 2 * half]);
  const [head, tail] = [log.stdout.slice(0, half), log.stdout.slice(-half)].map((part) => part.trimEnd().split("\n"));
  const cut = said("commands", "cut");
  assert.equal(cut[0].text, 'exit_code: 1, stderr: "", timed_out: false');
  const rows = cut.slice(1).map(({ text: line, note }) => [line.replace(/^stdout: /, "").trim(), note]);
  const markerLines = marker.replace(/ (\.agent-output)/, "\n$1").split("\n").map((line) => [line, ""]);
  const undrawn = (part) => ["", `(${part.length - 2} rows, not drawn here)`];
  assert.deepEqual(rows, [[head[0], ""], undrawn(head), [head.at(-1), ""],
    ...markerLines, [tail[0], ""], undrawn(tail), [tail.at(-1), ""]]);
  assert.match(exported[2], new RegExp(`it ends: ${tail.at(-1).replace(".", "\\.")}`));
  // Only that line is what Tools added, and only it takes the new fill.
  assert.equal((markupOf("commands", "cut").match(/class="is-added"/g) ?? []).length, 2);
  assert.equal(marker, `[... ${log.stdout.length - 2 * half} bytes omitted; all of it is in ${SAVED} ...]`);
  assert.equal(said("commands", "saved").length, 1);
  const savedRow = decode(markupOf("commands", "saved"));
  assert.ok(savedRow.includes(`>${SAVED}<`) && savedRow.includes(`>${printed} bytes<`), savedRow);
  // The search reads the saved file, and the row from the middle comes back whole.
  assert.equal(JSON.parse(search[1]).command, `grep -n -w 50000 ${SAVED}`);
  const [, found] = search[2].match(/it ends: (.+)/);
  assert.deepEqual(text("commands", "found"), ['exit_code: 0, stderr: "", timed_out: false', `stdout: ${found}`]);
  assert.equal(found, `${log.stdout.split("\n").indexOf("exported row  50000") + 1}:exported row  50000`);
  // The slow test under a limit of 1 second: killed, no exit code, nothing printed. Under 5 it passes after its 2. The
  // sentence says whose mistake the limit is and that it stands under the default, which would have let the test pass.
  const slow = Number(example.match(/time\.sleep\((\d+)\)/)[1]);
  const standard = Number(read("agent/tools/shell/command.py").match(/^DEFAULT_TIMEOUT = (\d+)/m)[1]);
  assert.deepEqual([JSON.parse(killed[1]).timeout, JSON.parse(passed[1]).timeout], [1, 5]);
  assert.ok(slow < standard);
  assert.ok(frames("commands").some((state) => state.caption === "The model runs the slow test and sets its limit too "
    + `low: 1 second, not the default ${standard}. The test takes ${slow}.`));
  assert.match(killed[2], /^exit code none, timed out: yes\nstdout: nothing\nstderr: nothing$/);
  assert.deepEqual(text("commands", "timedOut"), ['exit_code: null, stdout: "", stderr: "", timed_out: true']);
  assert.equal(atEnd("commands", "Too slow").things.timedOut.is, "is-stopped");
  // The kill is what the lesson teaches, so it has no tag: the problem is the result that leaves the model without an
  // answer, and the fix the run that gives one.
  assert.deepEqual(frames("commands").filter((state) => state.tag).map(({ tag, caption }) => [tag, caption]),
    [["problem", "The result says it timed out. With no exit code, the model cannot tell whether the test passes."],
      ["fix", "Exit code 0 comes back: the test passes. It was only slow."]]);
  const [ok, ran, done] = text("commands", "slowPassed");
  assert.equal(ok, 'exit_code: 0, stdout: "", timed_out: false');
  assert.match(ran, new RegExp(`^stderr: Ran 1 test in ${slow}\\.\\d{3}s$`));
  assert.match(passed[2], new RegExp(`Ran 1 test in ${slow}\\.\\d{3}s · OK`));
  assert.equal(done.trim(), "OK");
});

test("Checkpoints opens checkpoint 1, saves report_export.py before its edit and puts it back", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  assert.match(out, /^checkpoint 1 opened$/m);
  assert.match(out, /^checkpoint 1: report_export\.py saved$/m);
  assert.match(out, /^restored: report_export\.py$/m);
  // The checkpoint's label is the task, which the app gives mark() as it arrives, as the example does.
  assert.equal(out.match(/^you: (.+)$/m)[1], CHECKPOINT_LABEL);
  assert.equal(joined("checkpoints", "label"), CHECKPOINT_LABEL);
  assert.match(read("examples/50_workspace.py"), /checkpoints\.mark\(task\)/);
  // The page opens on the trouble, an edit that leaves nothing of the old file, and only then says what the app opens.
  assert.match(leadIn("checkpoints", "before").replace(/<[^>]+>/g, ""),
    /An edit writes over the file, and the old text is gone\. So as each message of Ada’s arrives, the app opens a checkpoint/);
  assert.equal(frames("checkpoints")[0].caption,
    "Ada’s message arrives. The app opens checkpoint 1 and labels it with her message.");
  // The restore is Ada's: the edit passed, and she would rather make it herself, so the app restores the checkpoint
  // for her. The example restores to show the way back, so the caption gives her reason as a supposition.
  assert.equal(frames("checkpoints").find((state) => state.stage === "Restore").caption,
    "If Ada would rather fix line 5 herself, the app restores checkpoint 1.");
  // A restore keeps its checkpoint, and the next message opens the next one: mark() counts on from the newest.
  assert.equal(frames("checkpoints").at(-1).caption,
    "Checkpoint 1 stays, so Ada can go back to it again. Her next message opens checkpoint 2.");
  assert.equal(python(["-c", `
import tempfile
from pathlib import Path
from agent.ext.workspace.checkpoints import Checkpoints
with tempfile.TemporaryDirectory() as folder:
    (workspace := Path(folder).resolve() / "workspace").mkdir()
    checkpoints = Checkpoints(workspace, workspace.with_name("store"))
    checkpoints.mark("the first message")
    checkpoints.restore(1)
    print(checkpoints.restore(1), checkpoints.mark("the next message"))
`]), "[] 2\n");
  // What a restore leaves alone stands after the figure: what Ada changes after the run, which the example's close()
  // and its test hold, and the conversation, whose way back is the fork that Branches teaches, linked where it is
  // named.
  assert.match(leadIn("checkpoints", "after"),
    /<strong>conversation<\/strong> stays too: to go back there, <a href="#\/lesson\/branches\/0">fork<\/a> it at an/);
  assert.match(leadIn("checkpoints", "after"),
    /<strong>Ada changes<\/strong> after the agent’s run stays as she left it/);
  assert.match(read("examples/50_workspace.py"),
    /agent\.run\(task[\s\S]+?checkpoints\.close\(\)[\s\S]+?checkpoints\.restore\(1\)/);
  assert.match(read("tests/test_checkpoints.py"), /def test_a_restore_keeps_what_a_person_changed_after_the_run\(/);
  // The refused edit saves nothing: the checkpoint is written only once a write's checks have passed, so the
  // checkpoint still holds no file when the second edit's save comes.
  assert.ok(out.indexOf("old_text occurs 2 times") < out.indexOf("Edited report_export.py"));
  assert.match(read("agent/tools/files.py"),
    /`before_write\(file\)` is called with the absolute path once every check has passed/);
  const refused = frames("checkpoints")
    .find((state) => state.caption.startsWith("The first edit names text that occurs twice, so it is refused."));
  assert.ok(refused.things.nothing.show && !refused.things.copy.show);
  // The copy holds the file as it was: its 15 lines, line 5 as the example prints it after the restore.
  const lines = EXPORT.split("\n").slice(0, -1);
  const [about, line5] = text("checkpoints", "copy");
  assert.ok(about.startsWith(`report_export.py: a copy of its ${lines.length} lines`), about);
  assert.equal(line5, `5\t${lines[4]}`);
  assert.equal(out.match(/^line 5 again: (.+)$/m)[1], lines[4].trim());
  // Saved before the write: the copy appears as the save lands, and the edited line only in the next frame, as the
  // write lands; the restore puts line 5 back as the restore line lands.
  const offsets = flowTimeline("checkpoints").offsets;
  const plays = (stage, frame) => flowMotionPlan("checkpoints", offsets[stage] + frame - 1, offsets[stage] + frame);
  const [save, write] = [plays(1, 1), plays(1, 2)];
  assert.equal(save.things.copy.moment, save.lanes.save.land);
  assert.ok(!save.lanes.write?.draw && write.lanes.write.draw && !write.lanes.save?.draw);
  assert.equal(write.things.fixed.moment, write.lanes.write.land);
  const restore = plays(2, 1);
  assert.equal(restore.things.f5.moment, restore.lanes.restore.land);
  const restored = atEnd("checkpoints", "Restore").things;
  assert.ok(restored.f5.show && !restored.fixed.show && restored.copy.show);
  // The code card shows mark, save and restore, in the order the figure plays them.
  assert.deepEqual(lesson("checkpoints").code, ["agent/ext/workspace/checkpoints.py::Checkpoints.mark",
    "agent/ext/workspace/checkpoints.py::Checkpoints.save", "agent/ext/workspace/checkpoints.py::Checkpoints.restore"]);
  // The example saves, edits and restores one file, and the figure plays it; the page says what the figure leaves
  // out, as the test that makes a second edit and a new file under one checkpoint checks it.
  assert.equal(out.match(/^ {2}-> Edited /gm).length, 1);
  const after = leadIn("checkpoints", "after").replace(/<[^>]+>/g, "");
  assert.ok(after.includes(
    "A second edit of the file adds no copy, so a restore puts back the file as it was before the first."), after);
  assert.ok(after.includes("A file that was not there before has no copy, so a restore deletes it."), after);
  const pinned = read("tests/test_checkpoints.py").split("\ndef ")
    .find((body) => body.startsWith("test_a_restore_puts_back_changed_files_and_removes_created_ones"));
  assert.equal(pinned.match(/call\("edit_file", path="export\.py"/g).length, 2);
  assert.match(pinned, /call\("write_file"/);
  assert.match(pinned, /assert \(workspace \/ "export\.py"\)\.read_text\(\) == "v1\\n"/);
  assert.match(pinned, /assert not \(workspace/);
});

test("the four Coding Agents figures draw one overview, which a part joins in the first lesson that uses it", () => {
  // The same parts in the same places in all four, and the same lines between them; only the panels differ.
  const ids = ["workspace", "testloop", "commands", "checkpoints"];
  const PARTS = ["model", "loop", "tools", "context", "store", "files", "sandbox"];
  const overview = (id) => Object.fromEntries([...flowMarkup(id).replace(/\s+/g, " ")
    .matchAll(/data-part="(model|loop|tools|context|store|files|sandbox)"[^>]*style="([^"]*)"/g)]
    .map(([, part, style]) => [part, style]));
  const lanes = (id) => Object.fromEntries([...flowMarkup(id).matchAll(/data-edge="(\w+)"\s+d="([^"]+)"/g)]
    .map(([, edge, d]) => [edge, d]));
  const [whole, lines] = [overview("checkpoints"), lanes("checkpoints")];
  assert.deepEqual(Object.keys(whole).sort(), [...PARTS].sort());
  for (const id of ids) {
    for (const [part, style] of Object.entries(overview(id))) assert.equal(style, whole[part], `${id}: ${part}`);
    for (const [edge, d] of Object.entries(lanes(id))) assert.equal(d, lines[edge], `${id}: ${edge}`);
  }
  // A part stands in a figure from the first lesson that uses it on, and its lines with it, so no figure names a part
  // its reader has not met: the Sandbox comes in Edit, Test, Fix, the Checkpoints in their own lesson.
  const used = (id) => new Set(frames(id).flatMap((state) => state.active));
  const met = new Set();
  for (const id of ids) {
    for (const part of PARTS) if (used(id).has(part)) met.add(part);
    assert.deepEqual(Object.keys(overview(id)).sort(), PARTS.filter((part) => met.has(part)).sort(), id);
  }
  assert.deepEqual(ids.map((id) => Object.keys(overview(id)).length), [5, 6, 6, 7]);
  const ends = { save: "store", restore: "store", run: "sandbox", output: "sandbox", open: "sandbox" };
  for (const id of ids) assert.deepEqual(Object.keys(lanes(id)),
    Object.keys(lines).filter((edge) => !ends[edge] || ends[edge] in overview(id)), id);
  // A part a later lesson does without stands faded: the Sandbox in Checkpoints.
  const off = (id) => [...new Set(flowStages(id).flatMap((stage, s) => flowState(id, s, 0).off))].sort();
  assert.deepEqual(ids.map(off), [[], [], [], ["sandbox"]]);
  for (const id of ids) for (const part of off(id)) assert.ok(!used(id).has(part), `${id}: ${part}`);
});

test("on a phone the coding figures stand their panels under the overview, every line folded to fit, nothing cut",
  () => {
  // At 390px the wide stage scrolled inside its card and stood on its left edge: line 5's boxed expenses[1:], the
  // tests' AssertionError and the cut output's marker stood past the view's right edge. A phone draws its own layout,
  // the same frames on a stage 336 wide, its panels under the overview and their lines folded.
  const phone = { layout: "phone" }, ids = ["workspace", "testloop", "commands", "checkpoints"];
  const ROW = /data-thing="(\w+)">([\s\S]*?)(?=<div class="flow-thing"|<div class="flow-foot)/g;
  const rows = (id, layout) => Object.fromEntries([...flowMarkup(id, layout).matchAll(ROW)]
    .map(([, key, row]) => [key, row]));
  const plain = (row) => decode(row.replace(/<span class="player-chip[^"]*">[^<]*<\/span>/, "")
    .replace(/<span class="flow-(ln|tag|source)">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, ""));
  const SAID = /<span(?: class="is-added")?>([^<]*)(?:<i class="flow-note">[^<]*<\/i>)?<\/span>/g;
  const saidLines = (row) => [...(row.split('class="flow-said-lines">')[1] ?? "").matchAll(SAID)]
    .map(([, line]) => line);
  // A line's width in characters, where a tab stops every 2, as the panel sets it.
  const columns = (line) => line.replace(/^\d+\t/, (lead) => " ".repeat((Math.floor((lead.length - 1) / 2) + 1) * 2))
    .length;
  const css = read("book/learn/tools-walkthrough.css");
  assert.match(css, /\[data-flow="checkpoints"\]\) \.flow-stage \{\n {2}--row-width: 312px;/);
  assert.match(css, /\[data-flow="checkpoints"\]\) \.flow-said-lines > span \{\n {2}tab-size: 2;/);
  const PART = /data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g;
  for (const id of ids) {
    const html = flowMarkup(id, phone);
    const [width, height] = html.match(/class="flow-stage[^"]*" style="width:(\d+)px;height:(\d+)px"/).slice(1)
      .map(Number);
    // A 360px screen's card leaves its stage 269 wide, a 390px one's 299: the stage stands whole in either.
    const zoom = stageZoom(299, width, true);
    assert.ok(width * 0.8 <= 269 && width * zoom <= 299, `${id}: ${width}`);
    // The two panels, 328 wide, stand under the overview, the Workspace's first, and the stage ends with the second.
    // Edit, Test, Fix, Command Limits and Checkpoints open on a row of their other panel, the tests' call or the
    // checkpoint's label, which stood under the Workspace's, out of the first screen at 360x780 (R14-C1): there that
    // panel stands first. Context's rows stand from its top, as every panel's do (R10 UI: at its foot, a short set
    // stood under an empty band).
    const boxes = [...html.matchAll(PART)].map(([, part, ...box]) => ({ id: part, box: box.map(Number) }));
    const overview = boxes.filter((box) => !box.id.startsWith("detail"));
    const [first, second] = boxes.filter((box) => box.id.startsWith("detail")).sort((a, b) => a.box[1] - b.box[1]);
    assert.equal(first.id, { testloop: "detailContext", commands: "detailContext", checkpoints: "detailStore" }[id]
      ?? "detailFiles", id);
    assert.ok(first.box[1] > Math.max(...overview.map(({ box: [, y, , h] }) => y + h)), id);
    for (const { box: [x, , w] } of [first, second]) assert.deepEqual([x, w], [4, 328], id);
    assert.equal(second.box[1] + second.box[3], height, id);
    // A row holds what it holds on a desktop, folded: the same characters, only its spaces moved. A message's line
    // fits 37 characters, and a line of the file 35 after its number: the rows are 312 wide, and a character of the
    // code stands under 8 wide there.
    const [desk, small] = [rows(id), rows(id, phone)];
    assert.deepEqual(Object.keys(small), Object.keys(desk), id);
    const heights = {};
    for (const [key, row] of Object.entries(small)) {
      assert.equal(plain(row).replace(/\s+/g, ""), plain(desk[key]).replace(/\s+/g, ""), `${id} ${key}`);
      for (const line of saidLines(row)) assert.ok(columns(decode(line)) <= 37, `${id} ${key}: ${decode(line)}`);
      const file = row.match(/<span class="flow-ln">\d+<\/span><span>([\s\S]*)<\/span><\/div>/);
      for (const line of file ? plain(file[1]).split("\n") : []) assert.ok(line.length <= 35, `${id} ${key}: ${line}`);
      // How tall the row stands (tools-walkthrough.css): 18 a line of the file; a message or a field 30 for its role
      // or name and 18 a line; a file of the Workspace 44; else 32.
      heights[key] = file ? 18 * file[1].split("\n").length : row.includes("is-listed") ? 44
        : row.includes("flow-said-lines") ? 30 + 18 * saidLines(row).length : 32;
    }
    const lanes = [...html.matchAll(/<path data-edge="([^"]+)"\s+d="([^"]+)"/g)]
      .map(([, lane, d]) => ({ id: lane, d }));
    const plan = flowTimeline(id);
    const at = (to, layout) => {
      const stage = plan.offsets.findLastIndex((offset) => offset <= to);
      return flowState(id, stage, to - plan.offsets[stage], { layout });
    };
    for (let to = 0; to <= plan.end; to++) {
      // The same frames as the wide layout: each caption, part and thing as it is there; only where it stands differs.
      const [wide, after] = [at(to), at(to, "phone")];
      const frame = ({ caption, hide, off, down, active, about, tag }) =>
        [caption, hide, off, down, active, about, tag];
      assert.deepEqual(frame(after), frame(wide), `${id} ${to}`);
      for (const [key, thing] of Object.entries(after.things)) {
        assert.deepEqual([thing.show, thing.is], [wide.things[key].show, wide.things[key].is], `${id} ${to} ${key}`);
        if (thing.show) assert.ok(thing.at[0] - 156 >= 0 && thing.at[0] + 156 <= width, `${id} ${to} ${key}`);
      }
      if (to === 0) {
        // Each figure first comes into view on what its first frame names (`about`): the file Workspace Tools has, the
        // task Edit, Test, Fix sends, the call Command Limits makes, the checkpoint Checkpoints opens. At 360x780
        // and 390x844, where the page first rests with the card's top under the header, the stage 143px down, the
        // page goes as a step's would (flow.mjs `firstView`), only down: a row stands whole in the room the held foot
        // leaves, and a panel taller than the room stands from its top. The view stood on the overview there, the
        // task and the call cut by the foot and the file one line in (R16-C1).
        const subject = flowSubjectRows(id, 0, heights, phone);
        assert.ok(subject, id);
        for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
          const [low, high] = subject.map((y) => 143 + y * scale);
          const by = rowsFocus({ span: [low, high] }, { above: 56, below }) ?? 0;
          assert.ok(by >= 0, `${id} goes down`);
          const fits = high - low <= below - 56 - 24;
          if (fits) assert.ok(low - by >= 56 + 11 && high - by <= below - 11, `${id} ${scale}`);
          else assert.ok(Math.abs(low - by - (56 + 12)) <= 1, `${id} ${scale}`);
        }
        continue;
      }
      // What a step marks stands in the room the held foot leaves (rowsFocus, with the span, the end and the marks
      // the page's follow gives it, flow.mjs `followRows`): at 360x780, under the 56px header and over a foot of 143
      // and its 16px fade, and at 390x844. Wherever the reader stood, the page ends with each row the step marks in
      // that room: one that appears, takes a mark or is lit, as the lines an edit names or writes, the failure the
      // tests print or the marker of a cut output.
      const before = at(to - 1, "phone");
      const span = flowRows(before, after, { boxes, lanes }, heights);
      const look = (state, key) =>
        JSON.stringify([state.things[key].show, state.things[key].is, state.active.includes(key)]);
      const marked = Object.keys(after.things).filter((key) => after.things[key].show
        && look(before, key) !== look(after, key)
        && (after.things[key].is || after.active.includes(key) || after.about.includes(key)));
      // The tests' second run calls the changed code: line 5 lights in the file's panel, where a phone's view stands,
      // since the parts that run them stand above it there and nothing in view changed (R19-C1).
      if (id === "testloop" && after.caption.startsWith("The test calls the changed code"))
        assert.ok(marked.includes("fixed"), `${id} ${to}`);
      for (const [scale, below] of [[0.8, 780 - 143 - 16], [zoom, 844 - 143 - 16]]) {
        for (const top of [-800, -600, -400, -200, 0, 150, 300, 450]) {
          const screen = ([a, b]) => [top + a * scale, top + b * scale];
          const by = span && rowsFocus({ span: screen(span.span), end: span.end && screen(span.end),
            adds: span.adds && screen(span.adds), marks: span.marks && screen(span.marks),
            brings: span.brings && span.brings.map(screen),
            shown: span.shown && span.shown.map(screen) }, { above: 56, below });
          for (const key of marked) {
            const [, y] = after.things[key].at;
            const [low, high] = screen([y - heights[key] / 2, y + heights[key] / 2]).map((edge) => edge - (by ?? 0));
            assert.ok(low >= 56 - 1 && high <= below + 1, `${id} ${to} ${key} from ${top}: ${low}–${high}`);
          }
        }
      }
    }
  }
});
