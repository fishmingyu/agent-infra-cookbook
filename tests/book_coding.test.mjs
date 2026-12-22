// The Coding Agents figures show what their examples print. Workspace tools, Edit, test, fix and Checkpoints play
// examples/50_workspace.py; Commands & Tests plays examples/68_commands.py. Each example is run here for real and
// its output read back against the figure's files, calls, results and numbers.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { flowMarkup, flowMotionPlan, flowStages, flowState, flowTimeline } from "../book/learn/flow.mjs";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: root, encoding: "utf8", timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const skip = { skip: python(["--version"]) === null };

// What a figure draws for a thing, as words: its markup up to the next thing, without tags.
const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'" };
function thing(id, key) {
  const markup = flowMarkup(id);
  const start = markup.indexOf(`data-thing="${key}">`);
  assert.ok(start > 0, `${id}: ${key}`);
  const next = markup.indexOf('<div class="flow-thing"', start + 1);
  const end = next < 0 ? markup.indexOf('<div class="flow-foot', start) : next;
  return markup.slice(start, end).replace(/^[^>]*>/, "").replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/g, (entity) => ENTITY[entity] ?? entity).replace(/\s+/g, " ").trim();
}
// Every frame of a figure, in order, with the name of its stage, and the last frame of a stage.
const frames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
const atEnd = (id, name) => frames(id).filter((state) => state.stage === name).at(-1);
const metric = (state, key) => state.metrics[key].join(" ").trim();
// A Python string the example defines as NAME = '''...'''.
const source = (path, name) => read(path).match(new RegExp(`^${name} = '''([\\s\\S]*?)'''`, "m"))[1]
  .replace(/\\\\/g, "\\");

// The tool a call pill calls, and the calls a figure makes, in the order they first show, as [thing, tool, words].
const toolOf = (id, key) => flowMarkup(id).split(`data-thing="${key}">`)[1].split('class="flow-thing"')[0]
  .match(/data-tool="([^"]+)"/)?.[1];
function calls(id) {
  const made = [];
  let before = {};
  for (const state of frames(id)) {
    for (const [key, { show }] of Object.entries(state.things)) {
      if (show && !before[key]?.show && toolOf(id, key)) made.push([key, toolOf(id, key), thing(id, key)]);
    }
    before = state.things;
  }
  return made;
}
// The calls the example's scripted model makes, as it prints them: [tool, arguments, what came back].
const exampleCalls = (out) => [...out.matchAll(/^\[tool\] (\w+) (\{.*\})\n {2}-> (.*)$/gm)]
  .map(([, tool, args, result]) => [tool, JSON.parse(args), result]);

test("the workspace figure's file, calls and results are the example's", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  const lines = source("examples/50_workspace.py", "EXPORT").split("\n").slice(0, -1);
  // The file has 15 lines; expenses[1:] is on line 5, in total(), and on line 15, in reminders().
  assert.equal(thing("workspace", "head"), `${lines.length} lines`);
  // The request sizes over the two figures are the book's, for a larger file: the notes say so, as the example
  // prints no token count, and name the size of the file the figure edits.
  assert.doesNotMatch(out, /tokens/);
  assert.match(leadSections("workspace")[0].note,
    new RegExp(`Sizes are illustrative; the example prints none, and the figure below edits a ${lines.length}-line file\\.$`));
  assert.equal(leadSections("testloop")[1].note, "Sizes are illustrative; the example prints none.");
  assert.equal(lines.filter((line) => line.includes("expenses[1:]")).length, 2);
  for (const key of ["l4", "l5", "l15"]) {
    const [, n, words] = thing("workspace", key).match(/^(\d+) · (.+)$/);
    const want = lines[n - 1].trim();
    assert.ok(words.includes("…") ? words.split("…").every((piece) => want.includes(piece.trim()))
      : want === words, `${key}: ${words} / ${want}`);
    assert.ok(want.includes("expenses[1:]") === words.includes("expenses[1:]"), key);
  }
  // The search finds line 4, the read returns lines 4 and 5: two lines of the file in Context.
  assert.match(out, /-> report_export\.py:4: def total\(expenses\):/);
  assert.equal(thing("workspace", "found"), "report_export.py:4: def total(…)");
  assert.match(out, /"offset": 4, "limit": 2/);
  assert.equal(metric(atEnd("workspace", "Read two lines"), "seen"), `2 of ${lines.length}`);
  // The first edit names text that occurs twice and is refused, with the count; the second changes line 5.
  assert.match(out, /"old_text": "expenses\[1:\]", "new_text": "expenses"\}\n {2}-> \{"error": \{"type": "ValueError", "message": "old_text occurs 2 times in report_export\.py/);
  assert.equal(thing("workspace", "twice"), "old_text occurs 2 times");
  assert.match(out, /Edited report_export\.py: from line 5, 1 line replaced by 1 line\./);
  assert.equal(thing("workspace", "edited"), "from line 5, 1 line replaced");
  assert.equal(metric(atEnd("workspace", "Unique"), "changed"), "1 ok");
  // Its calls are the example's file-tool calls in their order; the test runs between them are the next lesson's.
  assert.deepEqual(calls("workspace").map(([, tool]) => tool),
    exampleCalls(out).map(([tool]) => tool).filter((tool) => tool !== "run_command"));
});

test("what the file tools refuse is the whole PROTECTED list, said by why it is there", () => {
  // PROTECTED is .git and every other file something outside the workspace runs, loads or writes, as files.py's
  // docstring says; the page names .git and says the rest by that reason, not by .git alone.
  const paths = leadSections("workspace").find((section) => section.title === "Paths stay in the workspace");
  assert.match(paths.text, /So is a write to \.git or a file that something outside the workspace runs\.$/);
  assert.match(read("agent/tools/shell/sandbox.py"), /PROTECTED = \("\.git", "\.codex", "\.vscode"/);
  assert.match(read("agent/tools/files.py").replace(/\s+/g, " "),
    /such as \.git and shell profiles, because something outside the workspace runs them/);
});

test("Edit, test, fix makes the example's six calls in its order, and passes on its exit code", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  const made = exampleCalls(out);
  const drawn = calls("testloop");
  assert.deepEqual(drawn.map(([, tool]) => tool), made.map(([tool]) => tool));
  assert.deepEqual(made.map(([tool]) => tool),
    ["run_command", "search_files", "read_file", "edit_file", "edit_file", "run_command"]);
  // Each drawn call says what the example's arguments ask for.
  const [run1, search, read1, edit1, edit2] = made.map(([, args]) => args);
  const words = Object.fromEntries(drawn.map(([key, , text]) => [key, text]));
  const command = read("examples/50_workspace.py").match(/^TEST_COMMAND = "([^"]+)"/m)[1];
  assert.equal(run1.command, command);
  assert.equal(thing("testloop", "running"), command);
  assert.equal(words.search, `search “${search.pattern}”`);
  assert.equal(words.read, `read from line ${read1.offset}, ${read1.limit} lines`);
  assert.equal(words.edit1, `replace “${edit1.old_text}”`);
  assert.ok(edit2.old_text.endsWith(words.edit2.match(/^replace “… (.+)”$/)[1]), words.edit2);
  // What came back: the failure, the line the search found, the refusal with its count, the one line changed.
  const [failed, found, , refused, edited, passed] = made.map(([, , result]) => result);
  assert.equal(failed, "exit code 1");
  assert.ok(thing("testloop", "fail").startsWith("exit 1 · "));
  const lines = source("examples/50_workspace.py", "EXPORT").split("\n");
  assert.equal(found, `report_export.py:4: ${lines[3]}`);
  for (const key of ["l4", "l5", "l15"]) {
    const [, n, text] = thing("testloop", key).match(/^(\d+) · (.+)$/);
    assert.ok(text.split("…").every((piece) => lines[n - 1].includes(piece.trim())), `${key}: ${text}`);
  }
  assert.match(refused, /old_text occurs 2 times in report_export\.py/);
  assert.deepEqual(lines.flatMap((line, n) => line.includes(edit1.old_text) ? [n + 1] : []), [5, 15]);
  assert.equal(edited, "Edited report_export.py: from line 5, 1 line replaced by 1 line.");
  assert.equal(passed, "exit code 0");
  // The example's test expects 585 from 310 and 275; the bug leaves out the first, so the total is 275.
  const tests = source("examples/50_workspace.py", "TESTS");
  assert.ok(tests.includes('"amount": 310') && tests.includes('"amount": 275') && tests.includes('"total,585"'));
  assert.equal(thing("testloop", "fail"), "exit 1 · total 275, not 585");
  // The numbers over the figure end as the example does: two runs, the last passing, one line changed.
  const end = atEnd("testloop", "Run again");
  assert.deepEqual(["runs", "exit", "changed"].map((key) => metric(end, key)),
    [String(made.filter(([tool]) => tool === "run_command").length), "0 ok", "1 ok"]);
  assert.ok(end.things.l5new.show && !end.things.l5.show && end.things.l15.show);
  // The answer is the example's.
  assert.match(out, /answer: total\(\) began at the second expense\. It now adds every one, and the tests pass\./);
  assert.equal(thing("testloop", "answer"), "“… and the tests pass.”");
  assert.equal(lesson("testloop").source, "agent/tools/shell/command.py");
});

test("Edit, test, fix marks the call each stage makes, tags only its fix, and says where the example runs the tests", skip, () => {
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
  // The calls each stage of the figure draws, as the figure's pills name their tools.
  const drawn = Object.fromEntries(flowStages("testloop").map((stage) => [stage.name, []]));
  let before = {};
  for (const state of frames("testloop")) {
    for (const [key, { show }] of Object.entries(state.things))
      if (show && !before[key]?.show && toolOf("testloop", key)) drawn[state.stage].push(toolOf("testloop", key));
    before = state.things;
  }
  for (const stage of Object.keys(drawn)) assert.deepEqual(tools(stage), drawn[stage], stage);
  // No two stages mark the same lines; the first shows how the model takes a step, the last how it answers.
  const marked = Object.values(steps).map((ranges) => JSON.stringify(ranges));
  assert.equal(new Set(marked).size, marked.length);
  assert.match(lineOf(1, steps["Run first"][1][1]), /done = sum\(1 for message in messages/);
  assert.match(lineOf(1, steps["Run again"][1][1]), /passed = json\.loads/);
  // Running the tests first is the habit taught, not a problem: the opening frame carries no tag, and the Problem tag
  // stands from the failure the run finds; the last stage is the fix.
  const tagged = frames("testloop").map((state) => [state.stage, state.tag]);
  assert.deepEqual(tagged[0], ["Run first", ""]);
  assert.equal(frames("testloop").find((state) => state.tag === "problem").caption, "One test fails: the total is 275, not 585.");
  assert.deepEqual([...new Set(tagged.filter(([stage]) => stage !== "Run first").map((pair) => pair.join(":")))],
    ["Read what it names:", "Change one line:", "Run again:fix"]);
  // The figure draws the tests in a sandbox, as the example's default runs them where the machine has one; without
  // one it approves the test command alone, and the note says what that leaves open.
  const example = read("examples/50_workspace.py");
  assert.match(example, /"--sandbox", choices=\["auto", "bwrap", "seatbelt", "docker", "none"\], default="auto"/);
  assert.match(example, /approve=lambda call: json\.loads\(call\["function"\]\["arguments"\]\)\.get\(\s+"command"\) == TEST_COMMAND/);
  const after = leadIn("testloop", "after").replace(/<[^>]+>/g, "");
  // The sandbox is said for what it does before it is named, since this lesson does not need Sandbox first.
  assert.ok(after.includes("A sandbox keeps the workspace read-only to them"), after);
  assert.ok(after.includes("The example runs the tests in bubblewrap on Linux or Seatbelt on macOS. Without either, the app "
    + "approves only the test command, and nothing keeps it from writing files."), after);
});

test("Commands & Tests shows a test's verdict once the import has brought the code into the shell", () => {
  const plan = flowTimeline("commands");
  let verdicts = 0;
  for (let to = 1; to <= plan.end; to++) {
    const motion = flowMotionPlan("commands", to - 1, to);
    if (!motion.lanes.reads?.draw) continue;
    // The line draws from the Workspace into /bin/sh; what the shell shows next appears as it lands.
    const lane = motion.lanes.reads;
    const shown = Object.values(motion.things).filter((item) => item.kind === "appear");
    assert.ok(shown.length, `frame ${to}`);
    for (const item of shown) assert.ok(item.moment >= lane.land, `frame ${to}: ${item.moment} before ${lane.land}`);
    verdicts++;
  }
  assert.equal(verdicts, 3);
  assert.match(read("book/learn/flow.mjs"), /\{ id: "reads", label: "import", y: 124, from: 830, to: 720, nameAt: 758 \}/);
});

test("the failure the Edit, test, fix lead-in shows is what the example's tests print under its command", skip, () => {
  const command = read("examples/50_workspace.py").match(/^TEST_COMMAND = "([^"]+)"/m)[1];
  const directory = mkdtempSync(join(tmpdir(), "testloop-"));
  try {
    writeFileSync(join(directory, "report_export.py"), source("examples/50_workspace.py", "EXPORT"));
    writeFileSync(join(directory, "test_report_export.py"), source("examples/50_workspace.py", "TESTS"));
    const [program, ...args] = command.split(" ");
    const run = spawnSync(process.env.PYTHON ?? program, args, { cwd: directory, encoding: "utf8", timeout: 30000 });
    assert.equal(run.status, 1);
    const shown = leadIn("testloop", "before").match(/<div class="sf-doc"><h4>([^<]+)<\/h4>([\s\S]*?)<\/div>/);
    assert.equal(shown[1], command);
    const rows = [...shown[2].matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, text]) => text
      .replace(/&quot;/g, "\"").replace(/&#39;/g, "'"));
    assert.equal(rows.at(-1), `exit code ${run.status}`);
    // The traceback names the test file by its whole path; the lead-in names it from the workspace.
    const printed = [directory, realpathSync(directory)].reduce((text, path) => text.replaceAll(`${path}/`, ""), run.stderr);
    for (const row of rows.slice(0, -1)) assert.ok(printed.includes(row.trim()), row);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Commands & Tests draws the runs of examples/68_commands.py, with their limits and what came back", skip, () => {
  assert.equal(lesson("commands").example, "uv run python -m examples.68_commands");
  const out = python(["-m", "examples.68_commands"]);
  const calls = out.split("[tool] run_command ").slice(1);
  const [tests, exported, search, killed, passed, variables] = calls;
  // The tests: exit 1, all of the output.
  assert.equal(thing("commands", "ask"), "python3 -B -m unittest -q test_report_export");
  assert.ok(tests.startsWith('{"command": "python3 -B -m unittest -q test_report_export"}'));
  assert.match(tests, /exit code 1, timed out: no[\s\S]*all of it/);
  const start = atEnd("commands", "Start");
  assert.deepEqual(["exit", "kept", "timed"].map((key) => metric(start, key)), ["1 bad", "all of it", "no"]);
  // The export's log: its size, what comes back, and the total it prints last.
  assert.equal(thing("commands", "ask2"), JSON.parse(exported.split("\n")[0]).command);
  const [, printed, kept] = exported.match(/stdout: ([\d,]+) bytes printed, ([\d,]+) came back/);
  assert.equal(thing("commands", "noisy"), `${printed} bytes of log`);
  const long = atEnd("commands", "Long output");
  assert.equal(metric(long, "kept"), `${kept} of ${printed} bytes warn`);
  assert.equal(metric(long, "exit"), "1 bad");
  assert.match(exported, /it ends: total 275, not 585\./);
  // The cut names the file that holds all of the log; the model searches it for a row from the middle.
  const [, file] = exported.match(/; all of it is in (\S+) \.\.\.\]/);
  assert.equal(file, ".agent-output/<id>.stdout");
  assert.equal(thing("commands", "result2"), `first 8,000 bytes … ${file} last 8,000 bytes`);
  // The frame that says the wrong total comes back shows it, as the line the output ends on.
  const [, last] = exported.match(/it ends: (.+)/);
  assert.equal(thing("commands", "result2end"), `first 8,000 bytes … ${file} last 8,000 bytes ends: ${last}`);
  const total = frames("commands").find((state) => state.caption.startsWith("Its last line, a wrong total,"));
  assert.ok(total.things.result2end.show && !total.things.result2.show);
  assert.equal(thing("commands", "saved"), `${file.replace("<id>", " <id>")} all ${printed} bytes`);
  assert.equal(thing("commands", "ask5"), JSON.parse(search.split("\n")[0]).command);
  const [, line, row] = search.match(/it ends: (\d+):exported row +(\d+)/);
  assert.equal(thing("commands", "hit"), `row ${row}, on line ${line}`);
  assert.deepEqual(["exit", "kept", "timed"].map((key) => metric(atEnd("commands", "Saved whole"), key)),
    ["0 ok", "all of it", "no"]);
  // The slow test under a limit of 1 second: killed, no exit code, nothing printed.
  const limit = (text) => JSON.parse(text.split("\n")[0]).timeout;
  const slow = Number(read("examples/68_commands.py").match(/time\.sleep\((\d+)\)/)[1]);
  assert.equal(thing("commands", "ask3"), `python3 -B -m unittest -q test_slow_export timeout ${limit(killed)}`);
  assert.equal(thing("commands", "slow"), `the slow test: ${slow} s`);
  assert.equal(thing("commands", "killed"), `killed at ${limit(killed)} s`);
  assert.match(killed, /exit code none, timed out: yes\n {5}stdout: nothing\n {5}stderr: nothing/);
  const tooSlow = atEnd("commands", "Too slow");
  assert.deepEqual(["exit", "kept", "timed"].map((key) => metric(tooSlow, key)), ["none", "nothing", "yes bad"]);
  // Under a limit of 5 it passes, after its 2 seconds.
  assert.equal(thing("commands", "ask4"), `python3 -B -m unittest -q test_slow_export timeout ${limit(passed)}`);
  assert.match(passed, new RegExp(`exit code 0, timed out: no[\\s\\S]*Ran 1 test in ${slow}\\.\\d+s · OK`));
  assert.equal(thing("commands", "done"), `passed after ${slow} s`);
  assert.deepEqual(["exit", "timed"].map((key) => metric(atEnd("commands", "A longer limit"), key)), ["0 ok", "no"]);
  // The variable named like a token never reaches the command.
  assert.match(variables, /year=2026 token=unset/);
  assert.equal(thing("commands", "env"), "no KEY, SECRET or TOKEN variables");
});

test("Checkpoints opens checkpoint 1, saves report_export.py before its edit and puts it back", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  assert.match(out, /^checkpoint 1 opened$/m);
  assert.match(out, /^checkpoint 1: report_export\.py saved$/m);
  assert.match(out, /^restored: report_export\.py$/m);
  // The refused edit saves nothing: the checkpoint is written only once a write's checks have passed.
  assert.ok(out.indexOf("old_text occurs 2 times") < out.indexOf("Edited report_export.py"));
  assert.ok(flowMarkup("checkpoints").includes(">Checkpoint 1<"));
  // Nothing opens a checkpoint by itself: the app calls mark() as the message arrives, as the example does.
  assert.match(read("examples/50_workspace.py"), /checkpoints\.mark\(task\)/);
  assert.match(leadIn("checkpoints", "before").replace(/<[^>]+>/g, ""), /The app opens one as Ada’s message arrives/);
  // The fork it is set beside is the one Branches teaches, linked where it is named.
  assert.match(leadIn("checkpoints", "before"),
    /<a href="#\/lesson\/branches\/0">fork<\/a> goes back to an earlier message/);
  assert.match(frames("checkpoints")[0].caption, /, and the app opens checkpoint 1\.$/);
  assert.equal(thing("checkpoints", "copy"), "report_export.py · copy");
  const restored = atEnd("checkpoints", "Restore");
  assert.ok(restored.things.back.show && !restored.things.edit2.show);
  assert.equal(metric(restored, "file"), "as found ok");
  // The code card shows mark, save and restore, in the order the figure plays them.
  assert.deepEqual(lesson("checkpoints").code, ["agent/ext/workspace/checkpoints.py::Checkpoints.mark",
    "agent/ext/workspace/checkpoints.py::Checkpoints.save", "agent/ext/workspace/checkpoints.py::Checkpoints.restore"]);
  // The example saves, edits and restores one file, and only one of its edits lands; the page says so, and names the
  // test that makes the figure's second edit and new file under one checkpoint.
  const after = leadIn("checkpoints", "after").replace(/<[^>]+>/g, "");
  const saved = out.match(/^checkpoint 1: (.+) saved$/m)[1];
  assert.equal(saved, "report_export.py");
  assert.equal(out.match(/^ {2}-> Edited /gm).length, 1);
  assert.ok(after.includes(`In the example, ${saved} is saved, edited once and put back after the run.`), after);
  assert.ok(after.includes("The figure adds a second edit and a new file, as tests/test_checkpoints.py does."), after);
  const pinned = read("tests/test_checkpoints.py").split("\ndef ")
    .find((body) => body.startsWith("test_a_restore_puts_back_changed_files_and_removes_created_ones"));
  assert.equal(pinned.match(/call\("edit_file", path="export\.py"/g).length, 2);
  assert.equal(pinned.match(/checkpoints\.mark\(/g).length, 1);
  assert.match(pinned, /call\("write_file"/);
  assert.match(pinned, /assert not \(workspace/);
});

test("Checkpoints says each saved file's write as it travels: the save first, then the write, each its own sentence", () => {
  // Every frame that sends a write after a save, the edit and the new notes.md alike, says the write; the save's
  // sentence ("...did not exist") stays with the save, and never with the write that follows it (R8-C3).
  for (const [stage, sent, landed] of [
    ["Save, then write", "the edit", "The edit is written: report_export.py now holds edit 1."],
    ["A new file", "the write", "The workspace now holds notes.md, a file it did not have."]]) {
    const states = frames("checkpoints").filter((state) => state.stage === stage);
    const saved = states.findIndex((state) => state.active.includes("save"));
    const writes = states.map((state, n) => [state, n]).filter(([state]) => state.active.includes("write"));
    assert.ok(saved >= 0 && writes.length === 1 && writes[0][1] > saved, stage);
    const [write, n] = writes[0];
    assert.equal(write.caption, `Only then does ${sent} go on to the workspace.`);
    // The write lands with a sentence of its own: the file it writes shows there.
    assert.equal(states[n + 1].caption, landed);
    assert.notEqual(write.caption, states[saved].caption);
  }
});
