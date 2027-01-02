// Done Check's figure plays three runs of examples/83_done_check.py: an answer refused and then fixed, a model that
// never fixes it, and a check that cannot run. Each row is what the session or the ruling of that run holds, and the
// Run trace plays the same runs and the two others the example has.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { events } from "../book/learn/films.mjs";
import { CHECK_RULED, CHECK_RUN, flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { studies } from "../book/learn/studies.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const lesson = JSON.parse(read("book/learn/curriculum.json")).lessons.find((item) => item.id === "done-check");
const frames = flowStages("done-check").flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState("done-check", s, frame) })));

// The example's own models, command and check, run as the example runs them, and what each session then holds. Then a
// model that asks Ada a question, under the check alone and under an app's function that lets a question stand.
const SCRIPT = `import json, runpy
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, JSONSession, Policy, Verdict, choose, file_tools
from agent.ext.verification.gate import DoneCheck
ns, sandbox = runpy.run_module("examples.83_done_check"), choose()
ns["asks"] = lambda messages: ns["answer"]("Which currency should the report use?")
def may_ask(check):
    return lambda answer: Verdict("observed") if answer.content.endswith("?") else check(answer)
def run(model, command=ns["COMMAND"], wrap=lambda check: check):
    with TemporaryDirectory() as directory:
        folder = Path(directory)
        for name in ("checks", "work"):
            (folder / name).mkdir()
        (folder / "checks/check_report.py").write_text(ns["CHECK_REPORT"], encoding="utf-8")
        session = JSONSession()
        result = Agent(model="scripted", tools=file_tools(folder / "work"), client=ns["scripted"](ns[model])).run(
            ns["TASK"], session=session, done_check=wrap(DoneCheck(command, sandbox, Policy(folder))))
        report = folder / "work/reports/july.csv"
        return {"items": session.get_items(), "check": result.check, "requests": result.turns,
                "report": report.read_text(encoding="utf-8").splitlines() if report.exists() else None}
print(json.dumps([run("fixes"), run("says_saved"), run("says_saved", "checks/july.sh"), run("asks"),
                  run("asks", wrap=may_ask)]))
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
  const [fixed, never, missing, asked, allowed] = JSON.parse(out);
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
  // A question back to Ada, as the page's note says: the check fails it like any answer, and an app's own function
  // around the check lets it stand, unchecked.
  assert.deepEqual([asked.items.map((item) => item.role), asked.check.status],
    [["user", "assistant", "notice", "assistant", "notice", "notice", "assistant"], "unverified"]);
  assert.deepEqual([allowed.items.map((item) => item.role), allowed.check], [["user", "assistant"], null]);
  const question = leadSections("done-check").find((section) => section.title === "A question back to Ada").text;
  assert.match(question, /answers with \*\*a question\*\* for Ada, the check fails that too.*\*\*a function of its own\*\*/);
});

test("Ada asks for the report and reads the answer, and Kim, who reviews her reports, wrote the check", () => {
  // The page opens on the run that ends on a claim, then says the check and the notice that stop it.
  const [claim, check, rounds] = leadSections("done-check");
  assert.match(claim.text, /^Ada asks for July’s report\. .*\*\*“Saved\.”\*\*.*\*\*ends on that answer\*\*\.$/);
  assert.match(check.text, /a \*\*notice\*\*, an entry the runtime adds to the conversation in a role of its own\.$/);
  assert.match(check.note, /^Kim, who reviews Ada’s reports, wrote this check/);
  assert.match(rounds.text, /is a \*\*round\*\*, and one run may have up to \*\*three\*\*\./);
  assert.equal(CHECK_RUN.rounds, 3);
  // The example says the same of both, and so do the case, the figure and the Run trace.
  assert.match(read("examples/83_done_check.py"),
    /^Ada asks for July's report in reports\/july\.csv\. Kim, who reviews her reports, wrote the check/m);
  assert.match(studies.find((study) => study.lesson === "done-check").question, /^Ada asks the assistant/);
  const said = [...frames.map((state) => state.caption), ...["tool", "fixed", "never", "missing", "observes"]
    .flatMap((place) => events("done-check", { check: place }).events.map((event) => event.note))];
  assert.ok(said.some((text) => /^Ada asks/.test(text)) && said.some((text) => /Ada reads/.test(text)));
  for (const text of said) assert.doesNotMatch(text, /Kim (asks|reads|gets|is told)|Kim’s (request|app)/, text);
});

test("the figure stores an answer only once its check has ruled, and its rulings follow the three runs", () => {
  const names = flowStages("done-check").map((stage) => stage.name);
  assert.deepEqual(names, ["The answer", "Sent back", "Checked again", "Never fixed", "Check missing"]);
  // The marks of the code stand for the figure's stages, one for each.
  assert.deepEqual(Object.keys(lesson.codeSteps), names);
  const first = (key) => frames.findIndex((state) => state.things[key].show);
  assert.ok(first("one3") < first("a1") && first("two3") <= first("a2"));
  // The rulings that stand in Kim's panel as each stage ends, one for each answer of that run.
  const rulings = (stage) => {
    const { things } = frames.findLast((state) => state.stage === stage);
    return Object.keys(CHECK_RULED).filter((key) => things[`${key}3`].show)
      .map((key) => CHECK_RULED[key][2][0].replaceAll("\u00a0", " "));
  };
  assert.deepEqual(names.slice(1).map(rulings), [["refused, round 1 of 3"],
    ["refused, round 1 of 3", "verified, round 2 of 3"],
    ["refused, round 1 of 3", "refused, round 2 of 3", "unverified, round 3 of 3"], ["could_not_run, round 1 of 3"]]);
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
