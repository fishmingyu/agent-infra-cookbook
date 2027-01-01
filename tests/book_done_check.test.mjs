// Done Check's figure plays three runs of examples/83_done_check.py: an answer refused and then fixed, a model that
// never fixes it, and a check that cannot run. Each row is what the session or the ruling of that run holds, and the
// Run trace plays the same runs and the two others the example has.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { CHECK_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "done-check");
const frames = flowStages("done-check").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("done-check", s, frame) })));

// The example's own models, command and check, run as the example runs them, and what each session then holds.
const SCRIPT = `import json, runpy
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, JSONSession, Policy, choose, file_tools
from agent.ext.verification.gate import DoneCheck
ns, sandbox = runpy.run_module("examples.83_done_check"), choose()
def run(model, command=ns["COMMAND"]):
    with TemporaryDirectory() as directory:
        folder = Path(directory)
        for name in ("checks", "work"):
            (folder / name).mkdir()
        (folder / "checks/check_report.py").write_text(ns["CHECK_REPORT"], encoding="utf-8")
        session = JSONSession()
        result = Agent(model="scripted", tools=file_tools(folder / "work"), client=ns["scripted"](ns[model])).run(
            ns["TASK"], session=session, done_check=DoneCheck(command, sandbox, Policy(folder)))
        report = folder / "work/reports/july.csv"
        return {"items": session.get_items(), "check": result.check, "requests": result.turns,
                "report": report.read_text(encoding="utf-8").splitlines() if report.exists() else None}
print(json.dumps([run("fixes"), run("says_saved"), run("says_saved", "checks/july.sh")]))
sandbox.close()`;

test("the done check figure's rows are what the example's sessions hold and how its check ruled", (t) => {
  let out;
  try {
    out = execFileSync(process.env.PYTHON ?? "python3", ["-c", SCRIPT],
      { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return t.skip("python3 is not installed");
    throw error;
  }
  const [fixed, never, missing] = JSON.parse(out);
  // The refused answer, the notice behind it with what the check printed, the write, its result and the next answer.
  const [user, claim, refusal, call, result, answer] = fixed.items;
  assert.equal(fixed.items.length, 6);
  assert.deepEqual([user, claim, answer].map((item) => item.content),
    [CHECK_RUN.prompt, CHECK_RUN.claim, CHECK_RUN.answer]);
  const shown = (notice) => notice.content.split("\n");
  const begins = (line, text) => assert.ok(line.startsWith(text.replace(/ …$/, " ")), `${line}: ${text}`);
  begins(shown(refusal)[0], CHECK_RUN.refused);
  assert.deepEqual(shown(refusal).slice(1), [`| ${CHECK_RUN.printed}`, CHECK_RUN.fix]);
  const { name, arguments: args } = call.tool_calls[0].function;
  begins(`${name} ${args}`, CHECK_RUN.call.replace(" …}", " …"));
  assert.equal(result.content, CHECK_RUN.written);
  assert.deepEqual(fixed.report, CHECK_RUN.report);
  assert.deepEqual([refusal.check.exit_code, fixed.check.exit_code], [1, 0]);
  assert.deepEqual([fixed.check.status, fixed.check.round, fixed.requests], ["verified", 2, 3]);
  assert.equal(fixed.check.rounds, CHECK_RUN.rounds);
  // The model that never writes the file: two refusals, then the mark before the third answer.
  assert.deepEqual(never.items.map((item) => item.role),
    ["user", "assistant", "notice", "assistant", "notice", "notice", "assistant"]);
  const [, , one, , two, mark, kept] = never.items;
  assert.deepEqual([one, two, mark].map((notice) => [notice.check.status, notice.check.round]),
    [["refused", 1], ["refused", 2], ["unverified", 3]]);
  begins(shown(mark)[0], CHECK_RUN.unverified);
  assert.deepEqual([shown(mark)[1], kept.content, never.report], [`| ${CHECK_RUN.printed}`, CHECK_RUN.claim, null]);
  // The check whose command is missing: one mark and the answer. The shell that says so words it in its own way.
  assert.deepEqual(missing.items.map((item) => item.role), ["user", "notice", "assistant"]);
  assert.deepEqual([missing.check.status, missing.check.exit_code, missing.requests], ["could_not_run", 127, 1]);
  begins(shown(missing.items[1])[0], CHECK_RUN.unchecked);
  for (const line of [CHECK_RUN.notFound, shown(missing.items[1])[1]]) {
    assert.match(line, /checks\/july\.sh: .*not found/i);
  }
});

test("the figure stores an answer only once its check has ruled, and its counters follow the three runs", () => {
  const names = flowStages("done-check").map((stage) => stage.name);
  assert.deepEqual(names, ["The answer", "Sent back", "Checked again", "Never fixed", "Check missing"]);
  // The marks of the code stand for the figure's stages, one for each.
  assert.deepEqual(Object.keys(lesson.codeSteps), names);
  const first = (key) => frames.findIndex((state) => state.things[key].show);
  assert.ok(first("one3") < first("a1") && first("two3") <= first("a2"));
  const end = (stage) => frames.findLast((state) => state.stage === stage).metrics;
  assert.deepEqual(names.slice(1).map((name) => ["check", "round", "requests"].map((key) => end(name)[key][0])), [
    ["refused", "1 of 3", "2"], ["verified", "2 of 3", "3"], ["unverified", "3 of 3", "3"],
    ["could not run", "1 of 3", "1"]]);
  // Kim's check is the app's own code, so the map and the figure draw it with no part of the runtime's.
  assert.match(flowMarkup("done-check"), /data-part="check"[^>]*>[\s\S]{0,200}Done Check/);
});

test("the Run trace plays the example's runs: offered as a tool, fixed, never fixed, missing and observed", () => {
  const settings = ["tool", "fixed", "never", "missing", "observes"];
  const ending = (check) => events("done-check", { check }).events.at(-1);
  assert.deepEqual(settings.map((check) => ending(check).counter.value),
    ["never run", "verified", "unverified", "could_not_run", "observed"]);
  const requests = (check) =>
    events("done-check", { check }).events.filter((event) => event.label.startsWith("request #"));
  assert.deepEqual(settings.map((check) => requests(check).length), [1, 3, 3, 1, 1]);
  // What the third request holds: the task, the refused answer, its notice, and the call with its result.
  assert.match(requests("fixed").at(-1).label, / · 5 entries$/);
  // Every ruling comes before the answer is stored, so the session never holds an answer the check has not seen.
  for (const check of ["fixed", "never", "missing", "observes"]) {
    const run = events("done-check", { check }).events;
    const ruled = run.findIndex((event) => event.tag === "verdict");
    assert.ok(run.slice(0, ruled).every((event) => event.bars.session.length === 1), check);
  }
});
