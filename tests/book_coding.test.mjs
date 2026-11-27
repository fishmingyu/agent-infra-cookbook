// The Coding Agents figures show what their examples print. Workspace tools, Edit, test, fix and Checkpoints play
// examples/50_workspace.py; Commands & Tests plays examples/68_commands.py. Each example is run here for real and
// its output read back against the figure's files, calls, results and numbers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";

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

test("the workspace figure's file, calls and results are the example's", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  const lines = source("examples/50_workspace.py", "EXPORT").split("\n").slice(0, -1);
  // The file has 15 lines; expenses[1:] is on line 5, in total(), and on line 15, in reminders().
  assert.equal(thing("workspace", "head"), `${lines.length} lines`);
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
});

test("Edit, test, fix runs the example's test command, and passes on its exit code", skip, () => {
  const out = python(["-m", "examples.50_workspace"]);
  const command = read("examples/50_workspace.py").match(/^TEST_COMMAND = "([^"]+)"/m)[1];
  assert.equal(thing("testloop", "running"), command);
  // The example's test expects 585 from 310 and 275; the bug leaves out the first, so the total is 275.
  const tests = source("examples/50_workspace.py", "TESTS");
  assert.ok(tests.includes('"amount": 310') && tests.includes('"amount": 275') && tests.includes('"total,585"'));
  assert.equal(thing("testloop", "fail1"), "exit 1 · total 275, not 585");
  // The tests fail before the fix and pass after it; the figure's last exit code is the example's last.
  const exits = [...out.matchAll(/-> exit code (\d+)/g)].map((match) => match[1]);
  assert.deepEqual(exits, ["1", "0"]);
  assert.equal(metric(atEnd("testloop", "Read, then fix"), "exit"), "0 ok");
  // The fix is one line, the one the read showed, and the answer is the example's.
  assert.match(out, /answer: total\(\) began at the second expense\. It now adds every one, and the tests pass\./);
  assert.equal(thing("testloop", "answer"), "“… and the tests pass.”");
  // The guess is put back before the fix, so the workspace ends with one change: the total.
  const end = atEnd("testloop", "Read, then fix");
  assert.ok(end.things.exporter.show && !end.things.exportEdited.show && end.things.totalFixed.show);
  assert.equal(lesson("testloop").source, "agent/tools/shell/command.py");
});

test("Commands & Tests draws the runs of examples/68_commands.py, with their limits and what came back", skip, () => {
  assert.equal(lesson("commands").example, "uv run python -m examples.68_commands");
  const out = python(["-m", "examples.68_commands"]);
  const calls = out.split("[tool] run_command ").slice(1);
  const [tests, exported, killed, passed, variables] = calls;
  // The tests: exit 1, all of the output.
  assert.equal(thing("commands", "ask"), "python3 -B -m unittest -q test_report_export");
  assert.ok(tests.startsWith('{"command": "python3 -B -m unittest -q test_report_export"}'));
  assert.match(tests, /exit code 1, timed out: no[\s\S]*all of it/);
  const start = atEnd("commands", "Start");
  assert.deepEqual(["exit", "kept", "timed"].map((key) => metric(start, key)), ["1 bad", "all of it", "no"]);
  // The export's log: its size, what comes back, and the total it prints last.
  const [, printed, kept] = exported.match(/stdout: ([\d,]+) bytes printed, ([\d,]+) came back/);
  assert.equal(thing("commands", "noisy"), `${printed} bytes of log`);
  const long = atEnd("commands", "Long output");
  assert.equal(metric(long, "kept"), `${kept} of ${printed} bytes warn`);
  assert.equal(metric(long, "exit"), "1 bad");
  assert.match(exported, /it ends: total 275, not 585\./);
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
  assert.equal(thing("checkpoints", "copy"), "report_export.py · copy");
  const restored = atEnd("checkpoints", "Restore");
  assert.ok(restored.things.back.show && !restored.things.edit2.show);
  assert.equal(metric(restored, "file"), "as found ok");
  // The code card shows save before restore, in the order the figure plays them.
  assert.deepEqual(lesson("checkpoints").code, ["agent/ext/checkpoints.py::Checkpoints.save",
    "agent/ext/checkpoints.py::Checkpoints.restore"]);
});
