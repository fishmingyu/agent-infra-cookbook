import { expandedControls, expandedDefaults } from "../book/learn/expanded-models.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { engineeringSpec, renderEngineering, renderRuntimeMap } from "../book/learn/engineering.mjs";
import { flowMarkup, flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";
import {
  assembleRequest, assemblyComplete, cardsComplete, cardsResult, cardsStart, compare, debugView, edit, emptyPrediction, ready,
} from "../book/learn/predict.mjs";
import { renderScene, sceneModel, stories } from "../book/learn/scenes.mjs";
import { durableRecovery } from "../book/learn/durable-model.mjs";
import {
  lessonNumber,
  migrateProgress,
  nextLesson,
  pathLessons,
  pathProgress,
  resumeLesson,
  unitPages,
} from "../book/learn/learning-path.mjs";
import { asyncSchedule, compareAsync } from "../book/learn/async-schedule.mjs";
import { events as filmEvents, films } from "../book/learn/films.mjs";

import {
  contextBudget,
  defaults,
  evidence,
  forget,
  loopTrace,
  newMemory,
  remember,
  schedule,
  simulate,
} from "../book/learn/labs.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url)));
const { MARKS } = await import("../book/learn/marks.mjs");
// The lessons with a prediction and an experiment behind them. A lesson without is a figure, an idea and readings.
const experiments = curriculum.lessons.filter((lesson) => lesson.predict);

test("the core route skips deep dives while the full course follows the same stable lesson links", () => {
  const lessons = curriculum.lessons;
  const lesson = (id) => lessons.find((item) => item.id === id);
  assert.equal(pathLessons(lessons, "core").length, 18);
  assert.equal(pathLessons(lessons, "full").length, 34);
  // A stage's deep dives come after its core lessons, so Branches follows Context Compaction.
  assert.equal(nextLesson(lessons, lesson("sessions"), "full").id, "compaction");
  assert.equal(nextLesson(lessons, lesson("compaction"), "full").id, "branches");
  assert.equal(nextLesson(lessons, lesson("sessions"), "core").id, "compaction");
  assert.equal(nextLesson(lessons, lesson("loop"), "core").id, "sessions");
  assert.equal(nextLesson(lessons, lesson("loop"), "full").id, "stream");
  assert.equal(nextLesson(lessons, lesson("output"), "core").id, "sessions");
  // Tools at Scale has only deep dives, so the core route goes from the sandbox to subagents.
  assert.equal(nextLesson(lessons, lesson("sandbox"), "core").id, "subagents");
  assert.equal(nextLesson(lessons, lesson("sandbox"), "full").id, "discovery");
  assert.equal(nextLesson(lessons, lesson("async"), "full").id, "subagents");
  assert.equal(nextLesson(lessons, lesson("subagents"), "core").id, "planning");
  // Coding Agents comes before Evaluation: its two core lessons, then its deep dives.
  assert.equal(nextLesson(lessons, lesson("planning"), "core").id, "workspace");
  assert.equal(nextLesson(lessons, lesson("workspace"), "core").id, "testloop");
  assert.equal(nextLesson(lessons, lesson("testloop"), "core").id, "eval");
  assert.equal(nextLesson(lessons, lesson("testloop"), "full").id, "commands");
  assert.equal(nextLesson(lessons, lesson("checkpoints"), "full").id, "eval");
  assert.equal(nextLesson(lessons, lesson("subagents"), "full").id, "coordination");
  assert.equal(nextLesson(lessons, lesson("approvals"), "core").id, "workspace");
  assert.equal(nextLesson(lessons, lesson("trajectory"), "core"), undefined);
});

test("saved ids survive reordering and route changes without counting deep dives as core progress", () => {
  const lessons = curriculum.lessons;
  const progress = { completed: ["messages", "memory", "durable", "messages", "old-id"], last: "retrieval" };
  const before = structuredClone(progress);
  assert.equal(pathProgress(lessons, progress).completed, 1);
  assert.equal(resumeLesson(lessons, progress).id, "system");
  assert.equal(pathProgress(lessons, { ...progress, path: "full" }).completed, 3);
  assert.equal(resumeLesson(lessons, { ...progress, path: "full" }).id, "retrieval");
  assert.deepEqual(progress, before);
  const completed = pathLessons(lessons, "core").map((lesson) => lesson.id);
  assert.equal(resumeLesson(lessons, { completed, path: "core", last: "trajectory" }), undefined);
  assert.equal(resumeLesson(lessons, { completed, path: "full", last: "trajectory" }).id, "stream");
});

test("progress saved under a renamed lesson id follows the lesson's content, once", () => {
  const saved = {
    completed: ["messages", "sessions", "context"],
    last: "context",
    notes: { sessions: "what survives a crash" },
    firstTry: { context: true },
    path: "core",
  };
  const moved = migrateProgress(saved);
  assert.deepEqual(moved.completed, ["messages", "sessions", "hooks"]);
  assert.equal(moved.last, "hooks");
  assert.deepEqual(moved.notes, { sessions: "what survives a crash" });
  assert.deepEqual(moved.firstTry, { hooks: true });
  // Progress that is already current keeps a completion of the new "sessions" lesson where it is.
  const later = { ...moved, completed: [...moved.completed, "sessions"] };
  assert.equal(migrateProgress(later), later);
  assert.deepEqual(saved.completed, ["messages", "sessions", "context"]);
  // Both lessons completed under the old ids collapse to one entry each.
  assert.deepEqual(migrateProgress({ completed: ["sessions", "resume"], notes: {}, firstTry: {} }).completed, ["sessions"]);
});

test("the parts of a unit share its number and leave the later numbers alone", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const page = (id) => pages.find((item) => item.id === id);
  const number = (id) => lessonNumber(pages, page(id));
  assert.deepEqual(["request", "messages", "system", "tools", "loop"].map(number), ["01", "02-a", "02-b", "03", "04"]);
  assert.equal(number(pages.at(-1).id), String(pages.filter((item) => !item.parent).length).padStart(2, "0"));
  assert.deepEqual(unitPages(pages, page("system")).map((item) => item.id), ["messages", "system"]);
  assert.deepEqual(unitPages(pages, page("messages")), unitPages(pages, page("system")));
  assert.deepEqual(unitPages(pages, page("tools")), []);
  assert.equal(page("messages").unit, "Messages");
  // A part is still a lesson of its own on the route.
  assert.equal(nextLesson(pages, page("messages"), "core").id, "system");
  const map = renderRuntimeMap(pages);
  // On the map a tab carries the unit's number without a part's letter. The two parts of Messages hang on
  // different parts of the runtime, so 02 stands twice; the two parts of Sessions hang on one, so 07 stands once.
  const tabs = [...map.matchAll(/class="e-text e-badge-text"[^>]*><tspan[^>]*>([^<]+)</g)].map((match) => match[1]);
  assert.ok(tabs.every((label) => /^\d\d$/.test(label)), tabs.join(" "));
  assert.deepEqual(["02", "03", "07", "11"].map((label) => tabs.filter((tab) => tab === label).length), [2, 1, 1, 1]);
  assert.ok(map.includes('aria-label="Lesson 07: Sessions"') && map.includes('href="#/lesson/sessions/0" aria-label="Lesson 07:'));
  // The key under the map draws a tab as a pill with a number and calls it a lesson. The regions are named on the
  // map and the parts told apart by colour, so neither a runtime part nor an outside system is keyed.
  assert.ok(map.includes(">lesson<") && !map.includes("opens the question") && map.includes(">storage<"));
  assert.ok(!map.includes(">runtime component<") && !map.includes(">external system<") && !map.includes("e-divider\" d="));
  // A part's colour says what it does in a run, and the key names the four colours: the loop and more loops,
  // the conversation's data, the parts that reach an outside system, and what the application supplies.
  const colours = Object.fromEntries([...map.matchAll(/class="e-block k-\w+ (c-\w+)?[^"]*"[^>]*data-component="(\w+)"/g)]
    .map(([, colour = "", id]) => [id, colour]));
  assert.deepEqual(colours, { loop: "c-loop", multi: "c-runs", context: "c-data", session: "c-data", memory: "c-data",
    client: "c-reach", tools: "c-reach", mcp: "c-reach", sandbox: "c-reach", interface: "c-yours", hooks: "c-yours",
    provider: "c-outside", world: "c-outside", servers: "c-outside" });
  // Every key is a short noun in lower case, and the keys stand on equal columns, one row under the other.
  const keys = [...map.matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\)">.*?class="e-text e-legend"[^>]*><tspan[^>]*>([^<]+)</gs)]
    .map(([, x, y, label]) => [Number(x), Number(y), label]);
  assert.deepEqual(keys.map(([, , label]) => label),
    ["agent loop", "call", "reply", "storage", "lesson", "control", "conversation", "outside access", "your code"]);
  assert.deepEqual(keys.slice(5).map(([x]) => x), keys.slice(0, 4).map(([x]) => x));
  assert.ok(keys.slice(1, 5).every(([x], i) => Math.abs(x - keys[i][0] - (keys[1][0] - keys[0][0])) < 0.01));
});

test("the introduction counts once in core and full progress, including saved completions", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const fresh = { path: "core", completed: [] };
  assert.equal(pathProgress(pages, fresh).total, 19);
  assert.equal(pathProgress(pages, fresh).completed, 0);
  assert.equal(resumeLesson(pages, fresh).id, "request");
  const sent = { ...fresh, introDone: true };
  assert.equal(pathProgress(pages, sent).completed, 1);
  assert.equal(resumeLesson(pages, sent).id, "messages");
  const saved = { ...sent, completed: ["messages", "messages", "memory", "request"] };
  assert.equal(pathProgress(pages, saved).completed, 2);
  const full = pathProgress(pages, { ...saved, path: "full" });
  assert.equal(full.total, 35);
  assert.equal(full.completed, 3);
  const allDone = { ...sent, completed: curriculum.lessons.map(lesson => lesson.id) };
  assert.equal(pathProgress(pages, allDone).completed, 19);
  assert.equal(resumeLesson(pages, allDone), undefined);
  assert.equal(pathProgress(pages, { ...allDone, path: "full" }).completed, 35);
  assert.equal(resumeLesson(pages, { ...allDone, path: "full" }), undefined);

});

test("the nine stages have earlier prerequisites and every core prerequisite stays on the core route", () => {
  const { lessons, groups } = curriculum;
  assert.equal(groups.length, 9);
  assert.equal(curriculum.introduction.group, groups[0].id);
  assert.deepEqual(
    [...new Set(lessons.map((lesson) => lesson.group))],
    groups.map((group) => group.id),
  );
  assert.deepEqual(
    lessons.map((lesson) => lesson.group),
    groups.flatMap((group) => lessons.filter((lesson) => lesson.group === group.id).map((lesson) => lesson.group)),
  );
  for (const group of groups) {
    assert.ok(group.label && group.milestone && group.checkpoint);
  }
  for (const [index, lesson] of lessons.entries()) {
    assert.ok(lesson.project && lesson.referenceLabel);
    for (const id of lesson.prerequisites) {
      const before = lessons.findIndex((item) => item.id === id);
      assert.ok(before >= 0 && before < index, `${lesson.id} requires earlier ${id}`);
      if (lesson.path === "core") assert.equal(lessons[before].path, "core");
    }
  }
});

test("the final permitted request never executes its proposed tool calls", () => {
  const first = loopTrace(1);
  assert.equal(first.requests, 1);
  assert.equal(first.calls, 0);
  assert.equal(first.storedResults, 0);
  assert.equal(first.answer, null);
  const second = loopTrace(2);
  assert.equal(second.calls, 2);
  assert.equal(second.storedResults, 2);
  assert.equal(second.answer, null);
  const complete = loopTrace(3);
  assert.equal(complete.requests, 3);
  assert.equal(complete.calls, 3);
  assert.equal(complete.answer, 14);
  assert.equal(loopTrace(5).requests, 3);
});

test("a proposal needs a handler and valid object arguments to execute", () => {
  assert.equal(simulate("tools", { execute: false }).stats[0].value, "0");
  assert.equal(simulate("tools", { execute: true }).stats[0].value, "1");
  assert.equal(simulate("tools", { execute: true, arguments: "invalid" }).stats[0].value, "0");
});

test("omitted conversation facts do not reach the request payload", () => {
  assert.equal(simulate("messages", { history: false }).payload.length, 1);
  assert.equal(simulate("messages", { history: true }).payload[0].content, "My name is Ada.");
});

test("a JSON session needs an explicit save while SQLite commits the completed batch", () => {
  assert.equal(simulate("resume", { backend: "json", save: false }).payload.length, 0);
  for (const settings of [
    { backend: "json", save: true },
    { backend: "sqlite", save: false },
  ]) {
    const result = simulate("resume", settings);
    assert.equal(result.payload.length, 2);
    assert.equal(result.payload[0].role, "assistant");
    assert.equal(result.payload[1].role, "tool");
  }
});

test("compaction changes the model view and reserves output without erasing history", () => {
  const compact = contextBudget(18000, 1000, true);
  assert.equal(compact.history, 18000);
  assert.equal(compact.view, 3000);
  assert.equal(compact.total, 6000);
  assert.equal(compact.fits, true);
  assert.equal(contextBudget(18000, 1000, false).fits, false);
  assert.equal(contextBudget(3000, 1000, true).compacted, false);
  assert.equal(contextBudget(18000, 16000, true).fits, false);
  assert.match(simulate("compaction", { history: 18000, output: 16000 }).title, /still exceeds/);
});

test("an approved operation still has to satisfy the sandbox policy", () => {
  for (const approval of [false, true]) {
    assert.equal(simulate("safety", { approval, target: "outside" }).stats[2].value, "0");
  }
  assert.equal(simulate("safety", { approval: true, target: "inside" }).stats[2].value, "1");
});

test("evaluation distinguishes at-least-one success from consistent success", () => {
  assert.deepEqual(evidence(2, 1, 3), { any: 1, all: 0, single: 2 / 3 });
  assert.deepEqual(evidence(3, 0, 3), { any: 1, all: 1, single: 1 });
  assert.deepEqual(evidence(0, 0, 3), { any: null, all: null, single: null });
  assert.equal(evidence(1, 1, 3).any, null);
  assert.deepEqual(simulate("eval", { errors: 0 }).stats, simulate("eval", { errors: 3 }).stats);
});

test("adding workers cannot schedule a comparison before both dependencies finish", () => {
  assert.equal(schedule(1).total, 7);
  assert.equal(schedule(2).total, 5);
  assert.equal(schedule(4).total, 5);
  for (const workers of [1, 2, 3, 4]) {
    const { tasks } = schedule(workers);
    assert.equal(tasks[2].start, Math.max(tasks[0].end, tasks[1].end));
  }
});

test("all async policies serialize LLM work and wait for delivered dependency inputs", () => {
  for (const settings of [
    {},
    { htmlTime: 14, prefill: 2 },
    { prefill: 0, turnOverhead: 0 },
    { order: "fetch-first", turnBatch: 1, summarizeDecode: 2, fetchTime: 12 },
  ]) {
    for (const result of compareAsync(settings)) {
      const decoded = result.llm.filter((event) => event.kind === "decode");
      assert.equal(new Set(result.executor.map((event) => event.task)).size, 6);
      assert.equal(new Set(result.deliveries.map((event) => event.task)).size, 6);
      result.llm.forEach((event, i) => {
        assert.ok(event.end > event.start);
        if (i) assert.ok(event.start >= result.llm[i - 1].end, result.mode);
      });
      for (const task of result.tasks) {
        const generation = decoded.find((event) => event.task === task.id);
        const execution = result.executor.find((event) => event.task === task.id);
        const delivery = result.deliveries.find((event) => event.task === task.id);
        assert.ok(execution.start >= generation.end, task.id);
        assert.ok(delivery.start >= execution.end, task.id);
        assert.equal(delivery.end - delivery.start, settings.prefill ?? 1);
        for (const id of task.needs) {
          const input = result.deliveries.find((event) => event.task === id);
          assert.ok(generation.start >= input.end, `${result.mode}: ${task.id} needs ${id}`);
        }
      }
      assert.equal(result.total, result.deliveries.find((event) => event.task === "send").end);
      assert.ok(result.idle >= 0);
    }
  }
});

test("batch parallelism releases calls together and holds fast results behind the slowest peer", () => {
  const result = asyncSchedule("parallel");
  const reads = result.executor.filter((event) => ["html", "xls", "style"].includes(event.task));
  assert.equal(new Set(reads.map((event) => event.start)).size, 1);
  const slowest = Math.max(...reads.map((event) => event.end));
  const xls = result.deliveries.find((event) => event.task === "xls");
  assert.ok(xls.start >= slowest);
  assert.ok(xls.completed < slowest);
  assert.equal(result.hidden, 0);
  assert.equal(asyncSchedule("sync").hidden, 0);
});

test("turn async receives XLS and starts the dependent branch before delivering HTML", () => {
  const result = asyncSchedule("turn");
  const contacts = result.llm.find((event) => event.kind === "decode" && event.task === "contacts");
  const html = result.deliveries.find((event) => event.task === "html");
  const xls = result.deliveries.find((event) => event.task === "xls");
  assert.ok(contacts.start >= xls.end);
  assert.ok(contacts.start < html.start);
  assert.ok(result.hidden > 0);
  assert.equal(result.barriers.length, 0);
});

test("a result completing inside decode is queued until a complete-call boundary", () => {
  const result = asyncSchedule("token");
  const summary = result.llm.find((event) => event.kind === "decode" && event.task === "pdf");
  const style = result.deliveries.find((event) => event.task === "style");
  assert.ok(style.completed < summary.start);
  // It arrived during the previous prefill snapshot and waits through this complete call.
  assert.equal(style.start, summary.end);
  for (const delivery of result.deliveries) {
    assert.ok(
      !result.llm.some(
        (event) => event.kind === "decode" && event.start < delivery.start && delivery.start < event.end,
      ),
    );
  }
  const turn = asyncSchedule("turn");
  const pdf = turn.llm.find((event) => event.kind === "decode" && event.task === "pdf");
  const contacts = turn.deliveries.find((event) => event.task === "contacts");
  assert.ok(contacts.completed > pdf.start && contacts.completed < pdf.end);
  assert.equal(contacts.start, pdf.end);
});

test("decode order and per-request overhead have visible scheduling costs", () => {
  const saveFirst = asyncSchedule("token");
  const fetchFirst = asyncSchedule("token", { order: "fetch-first" });
  assert.ok(fetchFirst.total < saveFirst.total);
  assert.deepEqual(fetchFirst.tasks, saveFirst.tasks);
  assert.equal(saveFirst.requests, 1);
  assert.equal(asyncSchedule("sync").requests, 6);
  for (const result of compareAsync({ turnOverhead: 2 })) {
    const startups = result.llm.filter((event) => event.kind === "request");
    assert.equal(startups.length, result.requests);
    assert.ok(startups.every((event) => event.end - event.start === 2));
  }
  assert.ok(
    asyncSchedule("turn", { turnBatch: 1 }).executor.find((event) => event.task === "html").start <
      asyncSchedule("turn", { turnBatch: 3 }).executor.find((event) => event.task === "html").start,
  );
});

test("invalid timing inputs fail instead of hanging the discrete-event simulator", () => {
  for (const settings of [
    { htmlTime: Infinity },
    { prefill: -1 },
    { fetchTime: NaN },
    { turnBatch: 0 },
    { turnBatch: 1.5 },
    { turnOverhead: "unknown" },
  ]) {
    assert.throws(() => compareAsync(settings), /Timing must be finite/);
  }
  assert.throws(() => asyncSchedule("native-provider"), /Unknown execution mode/);
  assert.ok(
    compareAsync({ htmlTime: 0, fetchTime: 0, summarizeDecode: 0, prefill: 0 }).every((result) =>
      Number.isFinite(result.total),
    ),
  );
});

test("MCP refresh discovers capabilities without expanding a narrowed registry", () => {
  assert.deepEqual(simulate("mcp", { refresh: false }).lists[1].items, ["echo", "write_file"]);
  assert.deepEqual(simulate("mcp", { refresh: true }).lists[1].items, ["echo", "write_file", "weather"]);
  assert.deepEqual(simulate("mcp", { refresh: true, scope: "narrow" }).lists[1].items, ["echo"]);
});

test("a hook refuses one proposed write and leaves no trace of its request line in the session", () => {
  const guarded = simulate("hooks", { guard: true }).payload;
  const open = simulate("hooks", { guard: false }).payload;
  assert.deepEqual(guarded.written, ["drafts/plan.md"]);
  assert.deepEqual(open.written, ["config.env", "drafts/plan.md"]);
  assert.ok(guarded.system.includes("Today is Friday."));
  assert.ok(!JSON.stringify(guarded.stored_messages).includes("Today is Friday."));
  assert.ok(!open.system.includes("Today is Friday."));
});

test("structured output is the first answer whose values have the types the schema asks for", () => {
  const number = simulate("output", { populationType: "number" });
  assert.deepEqual(number.output, { country: "France", population: 68000000 });
  assert.equal(number.stats[0].value, "3");
  assert.deepEqual(number.history.filter((m) => m.role === "notice").map((m) => m.content), [
    "the answer is not JSON",
    "$.population should be number, not string",
  ]);
  const string = simulate("output", { populationType: "string" });
  assert.deepEqual(string.output, { country: "France", population: "68 million" });
  assert.equal(string.stats[0].value, "2");
  assert.equal(string.history.filter((m) => m.role === "notice").length, 1);
  assert.equal(string.payload.output_schema.properties.population.type, "string");
});

test("memory reaches a new conversation only when the agent has it, and never reuses a forgotten fact id", () => {
  const empty = newMemory();
  const saved = remember(empty, "default", "Keep it brief.");
  assert.equal(empty.scopes.default.length, 0);
  assert.equal(simulate("memory", { memory: true }, saved).facts.length, 1);
  assert.equal(simulate("memory", { memory: false }, saved).facts.length, 0);
  const forgotten = forget(saved, "default", 1);
  const replacement = remember(forgotten, "default", "Show examples.");
  assert.equal(replacement.scopes.default[0].id, 2);
  assert.throws(() => forget(replacement, "default", 1), /No fact has id 1/);
  assert.throws(() => remember(empty, "default", " "), /nonempty/);
});

test("every published question has a runnable experiment with finite, inspectable results", () => {
  for (const lesson of experiments) {
    assert.ok(defaults[lesson.id], lesson.id);
    const result = simulate(lesson.id);
    assert.ok(result.events.length > 0, lesson.id);
    assert.ok(
      result.stats.every((item) => !/NaN|Infinity|undefined/.test(item.value)),
      lesson.id,
    );
  }
});

// What each prediction row means in a simulation result, so the stored answers cannot drift from the labs.
const stat = (result, label) => result.stats.find((s) => s.label.startsWith(label))?.value;
const yes = (value) => (value ? "yes" : "no");
const observed = {
  // The newer lessons read the modeled state, not the evidence object each model also writes out.
  skills: ({ data }) => ({ call: yes(data.active), schema: data.active ? "loaded" : "hidden", body: yes(data.body) }),
  planning: ({ data }) => ({
    next: yes(data.verified),
    check: !data.checking ? "skipped" : data.valid ? "pass" : "fail",
    correct: yes(data.verified && data.valid),
  }),
  program: ({ data }) => ({
    requests: String(data.requests),
    raw: data.local ? "local" : "visible",
    answer: data.complete ? "published" : "withheld",
  }),
  approvals: ({ data }) => ({
    run: yes(data.execute),
    attempts: String(data.attempts),
    binding: data.changed ? "new approval" : "same call",
  }),
  coordination: ({ data }) => ({
    published: yes(data.publish),
    version: String(data.version),
    drafts: data.isolated ? "separate" : "overwritten",
  }),
  // Identity always comes from the run context and the page is always data: rows that hold in every condition.
  capabilities: ({ data }) => ({ effect: yes(data.effect), authority: "run context", trust: "untrusted data" }),
  trajectory: ({ data, payload: { settings } }) => ({
    answerCheck: data.answer ? "pass" : "fail",
    outcome: data.passed ? "passed" : "failed",
    next:
      settings.reported + settings.inputSize + data.reserve <= settings.budget &&
      settings.inputSize + data.reserve <= data.window
        ? "allow"
        : "stop",
  }),
  durable: (r) => ({
    retry: r.recovery.retry ? "yes" : "no",
    effects: String(r.recovery.after.effects),
    result: r.recovery.after.result,
  }),
  messages: (r) => ({
    earlier: yes(r.payload.some((m) => m.content === "My name is Ada.")),
    name: yes(stat(r, "Earlier facts") !== "0"),
  }),
  system: (r) => ({ stored: yes(stat(r, "Stored messages rewritten") !== "0"), language: stat(r, "Answer language") }),
  tools: (r) => ({ runs: yes(stat(r, "Handler") !== "0"), result: yes(stat(r, "Tool results") !== "0") }),
  stream: (r) => {
    const ran = stat(r, "Successful") !== "0";
    return { runs: yes(ran), when: ran ? "after the validated response" : "never" };
  },
  sessions: (r) => ({ second: yes(r.payload.run2.length > 1), third: yes(r.payload.run3.length > 1) }),
  resume: (r) => ({
    file: stat(r, "External effects") === "1" ? "there" : "gone",
    memory: "gone",
    disk: stat(r, "Durable") === "1" ? "there" : "gone",
  }),
  compaction: (r) => ({
    stored: yes(stat(r, "Stored history") === "14,000"),
    sent: r.budget.view < r.budget.history ? "a summary + recent turns" : "all 14,000 units",
    fits: yes(r.budget.fits),
  }),
  safety: (r) => ({ starts: yes(stat(r, "User approval") === "Granted"), written: yes(stat(r, "Effects") !== "0") }),
  eval: (r) => ({ single: r.stats[0].value, any: r.stats[1].value, all: r.stats[2].value }),
  async: (r) => {
    const by = (mode) => r.schedules.find((s) => s.mode === mode);
    const contacts = (s) => s.llm.find((e) => e.kind === "decode" && e.task === "contacts").start;
    const delivered = (s, task) => s.deliveries.find((d) => d.task === task).end;
    const [parallel, turn] = [by("parallel"), by("turn")];
    const whole = (s) => contacts(s) >= Math.max(...["html", "xls", "style"].map((t) => delivered(s, t)));
    return {
      parallel: whole(parallel) ? "the whole first batch" : "XLS is delivered",
      turn: !whole(turn) && contacts(turn) >= delivered(turn, "xls") ? "XLS is delivered" : "the whole first batch",
      first: turn.total < parallel.total ? "Turn-boundary async" : "Batch-parallel",
    };
  },
  subagents: (r) => ({ finish: String(r.total) }),
  mcp: (r) => {
    const offered = r.lists[1].items;
    const mark = (tool) => (offered.includes(tool) ? "offered" : "not offered");
    return { echo: mark("echo"), write: mark("write_file"), weather: mark("weather") };
  },
  hooks: (r) => ({
    config: yes(r.payload.written.includes("config.env")),
    plan: yes(r.payload.written.includes("drafts/plan.md")),
    stored: yes(JSON.stringify(r.payload.stored_messages).includes("Today is Friday.")),
  }),
  output: (r) => ({ output: stat(r, "Model requests"), rejected: stat(r, "Rejected answers") }),
  retrieval: (r) => ({
    passages: String(r.payload.passages.length),
    fits: yes(r.payload.total <= r.payload.window),
    source: yes(r.payload.answer !== null),
  }),
  revisions: (r) => ({ count: String(r.payload.found.length), old: r.payload.revived ? "returned" : "hidden" }),
  memory: (r) => ({
    fact: yes(r.facts.some((f) => f.text === "Short answers, please.")),
    messages: yes(stat(r, "Earlier messages") !== "0"),
  }),
};

test("every prediction's answer is what the simulation shows under its condition", () => {
  for (const lesson of experiments) {
    const p = lesson.predict;
    if (p.type === "turns") {
      const trace = loopTrace(p.answer.length);
      assert.equal(trace.requests, p.answer.length);
      assert.equal(
        trace.calls,
        p.answer.reduce((n, turn) => n + turn.calls.length, 0),
      );
      assert.equal(p.answer.at(-1).reply, "final");
      continue;
    }
    const memory = (p.seed || []).reduce((m, [person, text]) => remember(m, person, text), newMemory());
    for (const column of p.columns) {
      const result = simulate(lesson.id, { ...defaults[lesson.id], ...column.condition }, memory);
      const actual = observed[lesson.id](result);
      for (const row of p.rows) {
        assert.ok(row.options.includes(p.answer[column.id][row.id]), `${lesson.id}/${column.id}/${row.id}`);
        assert.equal(actual[row.id], p.answer[column.id][row.id], `${lesson.id}/${column.id}/${row.id}`);
      }
    }
  }
});

test("every wrong mark is explained and every trace has one culprit", () => {
  for (const lesson of experiments) {
    const p = lesson.predict;
    assert.ok(p.feedback.right, lesson.id);
    if (p.type === "turns")
      for (const key of ["early", "repeat", "extra", "other"]) assert.ok(p.feedback[key], `${lesson.id}/${key}`);
    else
      for (const column of p.columns)
        for (const row of p.rows)
          for (const option of row.options)
            if (option !== p.answer[column.id][row.id])
              assert.ok(
                p.feedback[`${row.id}=${option}@${column.id}`] || p.feedback[`${row.id}=${option}`],
                `${lesson.id}: no feedback for ${row.id}=${option} in ${column.id}`,
              );
    const d = lesson.debug;
    if (!d) continue; // a lesson may end without a check
    if (d.type === "assemble") {
      assert.ok(d.followup.options.every((option) => option.why.length > 10), lesson.id);
      continue;
    }
    if (d.type === "cards") {
      assert.ok(d.cards.length >= 3 && d.cards.every((card) => card.text && card.why.length > 10), lesson.id);
      assert.equal(new Set(d.cards.map((card) => card.id)).size, d.cards.length, lesson.id);
      if (d.mode === "order") {
        // Every position once, and the cards are not handed over already in order.
        assert.deepEqual(d.cards.map((card) => card.answer).sort(), d.cards.map((_, i) => i + 1), lesson.id);
        assert.ok(!cardsResult(d, cardsStart(d)).correct, lesson.id);
      } else {
        const groups = d.groups.map((group) => group.id);
        assert.ok(d.cards.every((card) => groups.includes(card.answer)), lesson.id);
        assert.ok(groups.every((id) => d.cards.some((card) => card.answer === id)), lesson.id);
      }
      continue;
    }
    if (d.type === "choice") {
      assert.ok(d.options.length >= 2 && d.options.every((o) => (o.text || o.request.length) && o.why.length > 10), lesson.id);
      assert.equal(d.options.filter((option) => option.why.startsWith("This is it")).length, 1, lesson.id);
      assert.ok(d.options[d.answer].why.startsWith("This is it"), lesson.id);
      continue;
    }
    assert.ok(d.lines[d.answer], lesson.id);
    assert.equal(d.lines.filter((line) => line.why.startsWith("This is it")).length, 1, lesson.id);
    assert.ok(d.lines[d.answer].why.startsWith("This is it"), lesson.id);
    assert.ok(
      d.lines.every((line) => line.why.length > 10),
      lesson.id,
    );
  }
});

test("every lesson names one to three pages from other agents: whose it is, its point, and the page", () => {
  // openai.com is there for one article: the provider's own account of constrained decoding, which the lesson
  // on structured output plays and no agent's documentation explains.
  const hosts = ["code.claude.com", "learn.chatgpt.com", "docs.langchain.com", "opencode.ai", "earendil.com", "x.com",
    "developers.openai.com", "platform.claude.com", "openai.com"];
  // Each source has a mark, kept in the repository as logo-<name>.svg.
  const marks = { "Claude Code": "claude", "Claude Agent SDK": "claude", Codex: "openai", Pi: "pi",
    "DeepSeek Harness": "deepseek", OpenCode: "opencode", LangChain: "langchain", "LangChain Deep Agents": "langchain",
    LangGraph: "langgraph", "Claude API": "claude", "OpenAI API": "openai" };
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  for (const [source, mark] of Object.entries(marks)) {
    assert.ok(existsSync(new URL(`../book/learn/logo-${mark}.svg`, import.meta.url)), mark);
    assert.ok(new RegExp(`"?${source}"?: "${mark}"`).test(app), source);
  }
  // The first lesson sends one request, so its pages are the two references that define such a request.
  assert.deepEqual(curriculum.introduction.reading.map((item) => item.source), ["OpenAI API", "Claude API"]);
  assert.equal(curriculum.introduction.readingTitle, "From model providers");
  for (const lesson of [curriculum.introduction, ...curriculum.lessons]) {
    const reading = lesson.reading;
    assert.ok(reading.length >= 1 && reading.length <= 3, lesson.id);
    assert.equal(new Set(reading.map((item) => item.href)).size, reading.length, lesson.id);
    for (const { source, title, note, href } of reading) {
      // The title names the source, then says in a few words what is worth reading there; the note is the page's title.
      assert.ok(source in marks && title.startsWith(`${source}: `) && note, `${lesson.id}: ${title}`);
      const words = title.slice(source.length + 2).split(" ").length;
      assert.ok(words >= 2 && words <= 6, `${lesson.id}: ${title}`);
      const url = new URL(href);
      assert.equal(url.protocol, "https:", href);
      // A file in a repository changes, so its link names the commit that was read.
      if (url.hostname === "github.com") assert.ok(/^\/[^/]+\/[^/]+\/blob\/[0-9a-f]{40}\//.test(url.pathname), href);
      else assert.ok(hosts.includes(url.hostname), href);
    }
    // The lesson's example is a file of this repository, named by the command that runs it.
    assert.ok(/examples\.\d\d_\w+/.test(lesson.example), lesson.id);
  }
});

test("no lesson ends with a review or an ungraded note", () => {
  // Every lesson ends with the button that marks it complete.
  assert.ok(curriculum.lessons.every((lesson) => !lesson.debug && !lesson.recall));
});

test("a cards review marks nothing until Check, then says why a card is misplaced", () => {
  // No lesson has a review at present, so the form is exercised on a review of its own.
  const who = { type: "cards", mode: "group", prompt: "Who does each step?",
    groups: [{ id: "model", label: "The model" }, { id: "program", label: "Your program" }],
    cards: [{ id: "describe", text: "Describes the tool", answer: "program", why: "The program writes the request." },
      { id: "call", text: "Writes the call", answer: "model", why: "The model writes the call." },
      { id: "run", text: "Runs the function", answer: "program", why: "The model cannot run anything." },
      { id: "return", text: "Sends the result back", answer: "program", why: "The program writes the next request." }] };
  const sorted = { debug: who };
  const sorting = cardsStart(who);
  assert.equal(cardsResult(who, sorting).ready, false);
  for (const card of who.cards) sorting.place[card.id] = "model";
  assert.deepEqual(cardsResult(who, sorting).wrong, ["describe", "run", "return"]);
  assert.ok(!debugView(sorted, [], true, undefined, sorting).includes("request-feedback"));
  sorting.checked = true;
  const marked = debugView(sorted, [], true, undefined, sorting);
  assert.ok(marked.includes(who.cards.find((card) => card.id === "run").why) && marked.includes('data-action="cards-check"'));
  for (const card of who.cards) sorting.place[card.id] = card.answer;
  assert.ok(cardsComplete(who, sorting));
  assert.ok(!debugView(sorted, [], true, undefined, sorting).includes('data-action="cards-check"'));
});

test("request assembly checks roles and preserves instructions and history on the next turn", () => {
  // No lesson assembles a request at present, so the form is exercised on a review of its own.
  const check = { type: "assemble", prompt: "Build a request for a customer support assistant.",
    parts: [{ id: "identity", text: "You are a customer support assistant.", role: "system" },
      { id: "style", text: "Reply in concise Chinese.", role: "system" },
      { id: "question", text: "How do I reset my password?", role: "user" }],
    followup: { prompt: "The user now asks: **How do I change my email address?** What should the app do?",
      question: "How do I change my email address?", reply: "Use the reset link on the sign-in page.", answer: "append",
      options: [{ id: "append", text: "Keep the system prompt and add the new user message.", why: "Add it after the earlier exchange." },
        { id: "system", text: "Replace the system prompt with the new question.", why: "The question is a new task." },
        { id: "history", text: "Replace the earlier password question.", why: "Keep the earlier exchange." }] } };
  const lesson = { debug: check };
  assert.equal(assembleRequest(check, {}).ready, false);
  for (let mask = 0; mask < 8; mask++) {
    const roles = Object.fromEntries(check.parts.map((part, i) => [part.id, mask & (1 << i) ? "user" : "system"]));
    const result = assembleRequest(check, roles);
    assert.equal(result.ready, true);
    assert.equal(result.correct, roles.identity === "system" && roles.style === "system" && roles.question === "user");
    for (const part of check.parts) assert.ok(result.messages.some((m) => m.role === roles[part.id] && m.content.includes(part.text)));
    assert.equal(assemblyComplete(check, { roles, submitted: false, next: check.followup.answer }), false);
    assert.equal(assemblyComplete(check, { roles, submitted: true, next: check.followup.answer }), result.correct);
  }
  const roles = { identity: "system", style: "system", question: "user" };
  const first = assembleRequest(check, roles).messages;
  const next = assembleRequest(check, roles, true).messages;
  assert.deepEqual(next.slice(0, 2), first);
  assert.deepEqual(next.slice(2), [{ role: "assistant", content: check.followup.reply },
    { role: "user", content: check.followup.question }]);
  assert.equal(first[0].content, "You are a customer support assistant.\nReply in concise Chinese.");
  assert.equal(assemblyComplete(check, { roles, submitted: true, next: "system" }), false);
  const html = debugView(lesson, [], true, { roles, submitted: true, next: check.followup.answer });
  assert.ok(html.includes("How do I change my email address?"));
  assert.ok(!html.includes("20 messages"));
});

test("a locked prediction is checked only under a condition it predicted", () => {
  const sessions = curriculum.lessons.find((l) => l.id === "sessions");
  let prediction = emptyPrediction(sessions);
  for (const [column, row, value] of [
    ["none", "second", "no"], ["none", "third", "no"],
    ["memory", "second", "yes"], ["memory", "third", "yes"],
    ["file", "second", "yes"], ["file", "third", "yes"],
  ]) prediction = edit(sessions, prediction, { edit: "mark", column, row, value });
  assert.ok(ready(sessions, prediction));
  const run = (settings, locked = true) =>
    compare(sessions, { prediction, locked, confidence: "sure", settings, result: simulate("sessions", settings) });
  assert.equal(run({ session: "memory" }, false), null);
  const memory = run({ session: "memory" });
  assert.equal(memory.verdict.right, false);
  assert.match(memory.verdict.text, /save/);
  assert.match(memory.confidence, /certain/);
  assert.equal(run({ session: "file" }).verdict.right, true);
  assert.equal(run({ session: "unpredicted" }).rows.length, 0);

  const loop = curriculum.lessons.find((l) => l.id === "loop");
  let turns = emptyPrediction(loop);
  turns = edit(loop, turns, { edit: "add-turn" });
  turns = edit(loop, turns, { edit: "reply", turn: "1", value: "final" });
  assert.ok(ready(loop, turns));
  const stepped = (maxTurns, cursor) => {
    const result = simulate("loop", { maxTurns });
    return compare(loop, { prediction: turns, locked: true, settings: { maxTurns }, result, cursor: cursor ?? 99 });
  };
  assert.equal(stepped(3, 2).rows[1].state, "pending");
  assert.match(stepped(3).verdict.text, /add\(5,9\)/);
  assert.equal(stepped(2).verdict.right, null);
});

test("the loop picture reveals only observed calls and complete history batches", () => {
  const result = simulate("loop", { maxTurns: 2 });
  const options = { mode: "live", settings: { maxTurns: 2 }, result };
  const proposed = sceneModel("loop", { ...options, cursor: 2 });
  assert.deepEqual(proposed.nodes.find((n) => n.id === "tools").items, ["No tool results yet"]);
  const beforeExecution = renderScene("loop", { ...options, cursor: 2 });
  assert.ok(!beforeExecution.includes("tool results · 5, 9"));
  assert.ok(!beforeExecution.includes("tool result · 14"));
  assert.ok(!beforeExecution.includes("final content · 14"));
  const finished = simulate("loop", { maxTurns: 3 });
  const complete = renderScene("loop", { mode: "live", settings: { maxTurns: 3 }, result: finished, cursor: 99 });
  assert.ok(complete.includes("tool result · 14") && complete.includes("final content · 14"));
  const recorded = sceneModel("loop", { ...options, cursor: 5 });
  assert.deepEqual(recorded.nodes.find((n) => n.id === "tools").items, ["add(2, 3) → 5", "add(4, 5) → 9"]);
  assert.equal(recorded.nodes.find((n) => n.id === "history").items[0], "Complete batches: 1");
  const stopped = sceneModel("loop", { ...options, cursor: result.events.length });
  assert.equal(stopped.nodes.find((n) => n.id === "tools").state, "blocked");
  assert.equal(stopped.nodes.find((n) => n.id === "answer").state, "blocked");
  assert.equal(stopped.edges.find((e) => e.to === "answer").active, false);
  assert.ok(!renderScene("loop", { ...options, cursor: result.events.length }).includes("animateMotion"));
});

test("the dependency picture starts the comparison only after both inputs arrive", () => {
  const result = simulate("subagents", { workers: 2 });
  const options = { mode: "live", settings: { workers: 2 }, result };
  const atTwo = sceneModel("subagents", { ...options, time: 2 });
  assert.equal(atTwo.nodes.find((n) => n.id === "a").state, "complete");
  assert.equal(atTwo.nodes.find((n) => n.id === "b").state, "active");
  assert.equal(atTwo.nodes.find((n) => n.id === "join").state, "idle");
  assert.equal(sceneModel("subagents", { ...options, time: 3 }).nodes.find((n) => n.id === "join").state, "active");
  assert.equal(sceneModel("subagents", { ...options, time: 5 }).nodes.find((n) => n.id === "join").state, "complete");
});

test("visual abstractions retain the archive, capability restriction, and saved facts", () => {
  const compact = sceneModel("compaction", { mode: "story", frame: 2 });
  assert.equal(compact.nodes.find((n) => n.id === "archive").items[0], "History: 14,000 units");
  assert.equal(compact.nodes.find((n) => n.id === "window").state, "blocked");
  assert.deepEqual(
    compact.nodes.find((n) => n.id === "window").meter.segments.map((s) => s.value),
    [3000, 2000, 16000],
  );
  const settings = { refresh: true, scope: "narrow", defer: true, found: true };
  const narrowed = sceneModel("mcp", { mode: "live", settings, result: simulate("mcp", settings) });
  assert.deepEqual(narrowed.nodes.find((n) => n.id === "request").items, ["echo", "find_tools"]);
  const without = sceneModel("memory", { mode: "story", frame: 1 });
  assert.equal(without.edges.find((e) => e.from === "store").active, false);
  assert.equal(without.result.facts.length, 0);
  const withMemory = sceneModel("memory", { mode: "story", frame: 2 });
  assert.equal(withMemory.edges.find((e) => e.from === "store").active, true);
  assert.equal(withMemory.result.facts.length, 1);
  const memory = remember(newMemory(), "default", '<img src=x onerror="alert(1)">');
  const markup = renderScene("memory", { mode: "live", memory, result: simulate("memory", {}, memory) });
  assert.ok(!markup.includes("<img"));
  assert.ok(markup.includes("&lt;img"));
});

test("schema context depends on loading policy rather than tool transport", () => {
  const settings = { refresh: true, count: 100 };
  const eager = simulate("mcp", settings);
  const cold = simulate("mcp", { ...settings, defer: true });
  const found = simulate("mcp", { ...settings, defer: true, found: true });
  assert.equal(eager.data.loaded, 100);
  assert.equal(cold.data.loaded, 2);
  assert.equal(found.data.loaded, 3);
  assert.equal(cold.lists[1].items.includes("weather"), false);
  assert.equal(found.lists[1].items.includes("weather"), true);
  assert.deepEqual(simulate("mcp", { ...settings, source: "local" }).data, eager.data);
  const denied = simulate("mcp", { ...settings, defer: true, found: true, scope: "narrow" });
  const stale = simulate("mcp", { defer: true, found: true });
  assert.equal(denied.lists[1].items.includes("weather"), false);
  assert.equal(stale.lists[1].items.includes("weather"), false);
  const coldFrame = sceneModel("mcp", { mode: "story", frame: 1, settings: { found: true, scope: "narrow" } });
  assert.deepEqual(coldFrame.result.lists[1].items, ["echo", "find_tools"]);
});

test("every question has a connected picture and a three-state mechanism explanation", () => {
  for (const lesson of experiments) {
    const story = stories[lesson.id];
    assert.equal(story.frames.length, 3, lesson.id);
    for (const mode of ["question", "story", "live"]) {
      for (const frame of [0, 1, 2]) {
        const picture = sceneModel(lesson.id, { mode, frame });
        const ids = new Set(picture.nodes.map((n) => n.id));
        for (const e of picture.edges) assert.ok(ids.has(e.from) && ids.has(e.to), lesson.id);
        if (mode === "question") assert.equal(picture.observed, false);
        const markup = renderScene(lesson.id, { mode, frame });
        assert.ok(!/NaN|undefined/.test(markup), lesson.id);
        assert.ok(markup.includes('class="engineering-art"'), lesson.id);
        assert.ok(markup.includes('data-action="diagram-expand"'), lesson.id);
        assert.ok(markup.includes('data-action="diagram-download"'), lesson.id);
      }
    }
  }
});

function figureStates() {
  const states = [["runtime", { id: "runtime", lessons: curriculum.lessons }, {}]];
  for (const lesson of experiments)
    for (const mode of ["question", "live", "story"])
      for (const frame of [0, 1, 2]) {
        const options = { mode, frame, cursor: 99, ...(mode === "live" ? { result: simulate(lesson.id) } : {}) };
        states.push([`${lesson.id}/${mode}/${frame}`, sceneModel(lesson.id, options), options]);
      }
  const memory = remember(
    remember(newMemory(), "default", "I prefer short answers in plain English, without bullet lists or headings."),
    "default",
    "Timezone: Europe/Berlin",
  );
  const extremes = [
    ["loop", { maxTurns: 1 }],
    ["loop", { maxTurns: 2 }],
    ["compaction", { history: 26000, output: 16000, compact: false }],
    ["compaction", { history: 3000, output: 1000, compact: true }],
    ["eval", { passed: 6, failed: 6, errors: 3, k: 3 }],
    ["eval", { passed: 0, failed: 0, errors: 0, k: 1 }],
    ["sessions", { session: "none" }],
    ["sessions", { session: "memory" }],
    ["resume", { backend: "json", save: false }],
    ["resume", { backend: "json", save: true }],
    ["subagents", { workers: 1 }],
    ["subagents", { workers: 4 }],
    ["tools", { execute: true, arguments: "invalid" }],
    ["safety", { approval: true, target: "inside" }],
    ["mcp", { refresh: true, scope: "narrow" }],
    ["hooks", { guard: false }],
    ["output", { populationType: "string" }],
    ["retrieval", { search: false }],
    ["memory", { memory: false }],
    ["revisions", { state: "expired" }],
    ["revisions", { state: "forgotten" }],
    ["async", { htmlTime: 14, summarizeDecode: 10, fetchTime: 12, prefill: 2, turnOverhead: 3, turnBatch: 3 }],
  ];
  for (const [id, settings] of extremes) {
    const options = { mode: "live", settings, memory, cursor: 99, result: simulate(id, settings, memory) };
    states.push([`${id} ${JSON.stringify(settings)}`, sceneModel(id, options), options]);
  }
  return states;
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const contains = (outer, a) =>
  a.x >= outer.x && a.y >= outer.y && a.x + a.w <= outer.x + outer.w && a.y + a.h <= outer.y + outer.h;

test("figures keep text inside components and labels clear of them", () => {
  for (const [name, model, options] of figureStates()) {
    const { layout, height, top, width = 1200, pad = 0 } = engineeringSpec(model, options);
    const bottom = Math.max(height, ...layout.notes.map((n) => n.y + n.h));
    // A figure with `pad` is drawn that much wider on each side.
    const canvas = { x: -pad, y: top, w: width + 2 * pad, h: bottom - top };
    for (const box of layout.boxes) {
      assert.ok(box.need <= box.h, `${name}: ${box.id} needs ${box.need}px of height, has ${box.h}`);
      assert.ok(box.width <= box.w, `${name}: ${box.id} needs ${Math.ceil(box.width)}px of width, has ${box.w}`);
      assert.ok(contains(canvas, box), `${name}: ${box.id} leaves the canvas`);
      for (const other of layout.boxes)
        assert.ok(other === box || !overlaps(box, other), `${name}: ${box.id}/${other.id}`);
      for (const group of layout.groups)
        assert.ok(box.edge === group.label || contains(group, box) || !overlaps(group, box),
          `${name}: ${box.id} straddles ${group.label}`);
      for (const label of layout.labels)
        assert.ok(label.owner === box.id || !overlaps(box, label), `${name}: "${label.text}" covers ${box.id}`);
      for (const note of layout.notes) assert.ok(!overlaps(box, note), `${name}: ${box.id} covers a callout`);
    }
    layout.labels.forEach((a, i) =>
      layout.labels.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${name}: "${a.text}" / "${b.text}"`)),
    );
    for (const item of [...layout.labels, ...layout.groups, ...layout.notes])
      assert.ok(contains(canvas, item), `${name}: "${item.text || item.label || "callout"}" leaves the canvas`);
  }
});

test("the runtime map links every question and exported figures carry their own legend", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const map = renderRuntimeMap(pages);
  // A later part of a unit may be reached through the unit's one tab, which opens its first part.
  for (const lesson of pages)
    assert.ok([lesson.id, lesson.parent].some((id) => id && map.includes(`href="#/lesson/${id}/0"`)), lesson.id);
  const figure = renderEngineering(sceneModel("tools", { mode: "question" }), { mode: "question" });
  assert.ok(figure.includes("check or policy gate") && figure.includes("Legend:"));
  assert.equal(new Set(figure.match(/id="[^"]+"/g)).size, figure.match(/id="[^"]+"/g).length);
});

test("the hooks figure sets three places side by side, and shows what the hook does at each without code", () => {
  assert.deepEqual(curriculum.lessons.map((lesson) => lesson.id).filter(hasFlow),
    ["output", "sessions", "compaction", "branches", "retrieval", "memory", "hooks", "skills", "mcp", "safety",
     "capabilities", "sandbox", "discovery", "coordination", "durable", "approvals", "workspace", "testloop", "commands",
     "checkpoints", "trajectory", "budget", "tracing"]);
  // A lesson with no experiment behind it has a figure to open with.
  assert.deepEqual(curriculum.lessons.filter((lesson) => !lesson.predict).map((lesson) => lesson.id),
    ["branches", "sandbox", "discovery", "workspace", "testloop", "commands", "checkpoints", "budget", "tracing"]);
  assert.ok(curriculum.lessons.every((lesson) => lesson.predict || hasFlow(lesson.id)));
  const figure = flowMarkup("hooks");
  // Parts are named; nothing in the figure is a function call or a sentence, and there is no setting to choose.
  for (const name of ["Loop", "Model Client", "Tools", "Hooks"]) assert.ok(figure.includes(`>${name}<`), name);
  // The sentences beside the title are laid in the figure too, unseen; what is drawn carries no code.
  const drawn = figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "");
  assert.ok(!/before_|after_|hook\.|\(\)/.test(drawn) && !figure.includes("player-setting"));
  // The three places are not steps of one run, so they are tabs and not marks on a timeline: each has its name
  // and what this hook does there, and plays on its own. No place carries a number.
  const stages = flowStages("hooks");
  assert.deepEqual(stages.map((stage) => [stage.name, stage.does]), [
    ["Before a request", "Add to the request"], ["Before a tool call", "Let a call pass, or block it"],
    ["After a tool call", "Change the result"],
  ]);
  for (const stage of stages) assert.ok(figure.includes(`<strong>${stage.name}</strong><small>${stage.does}</small>`));
  assert.ok(figure.includes("flow-places") && !figure.includes("flow-timeline") && !figure.includes('type="range"'));
  assert.ok(!figure.includes("flow-gate") && !figure.includes('flow-n"'));
  // A line's name stands on the line, and no line is drawn across the hooks. The hooks hang on the loop: close
  // beside it without touching it, and far from the parts the lines lead to. The fourth line runs clear of them.
  const box = (part) => figure.match(new RegExp(`data-part="${part}"\\s+style="left:(\\d+)px;top:\\d+px;width:(\\d+)px`)).slice(1).map(Number);
  const [near, far] = [box("hooks")[0] - box("loop")[0] - box("loop")[1], box("model")[0] - box("hooks")[0] - box("hooks")[1]];
  assert.ok(near >= 24 && near <= 40 && far > 6 * near, "the hooks stand close to the loop, not against it");
  assert.deepEqual([...new Set(["loop", "hooks", "model", "tools"].map((part) => box(part)[1]))], [230], "one width");
  assert.deepEqual([...figure.matchAll(/class="flow-wire-name"[^>]*>([^<]+)</g)].map((match) => match[1]),
    ["response", "request", "tool call", "result"]);
  assert.ok(!figure.includes("flow-lane"));
  const pieces = (edge) => [...figure.matchAll(new RegExp(`data-edge="${edge}"\\s+d="M(\\d+) \\d+H(\\d+)"`, "g"))]
    .map((match) => [Number(match[1]), Number(match[2])]);
  assert.deepEqual(pieces("request"), [[250, 282], [512, 790]]);
  assert.deepEqual(pieces("result"), [[282, 250], [790, 512]]);
  // A name stands on the long piece of its line, past the hooks, never squeezed into the gap before them.
  assert.ok([...figure.matchAll(/class="flow-wire-name"[^>]*\s+style="left:(\d+)px/g)].map((match) => Number(match[1]))
    .every((left) => left === 258 || left === 520));
  assert.deepEqual(pieces("response"), [[790, 250]]);
  // What the loop has is drawn inside the loop: the reply whose calls it sends is not still on its way.
  for (const stage of [1, 2]) assert.deepEqual(flowState("hooks", stage, 0).things.reply, { at: [135, 80], show: true, is: "", set: {} });
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("hooks", stage, frame));
  const acts = (stage) => frames(stage).filter((state) => state.gate).map((state) => state.caption);
  assert.deepEqual(acts(0), ["The hook adds a line about the user.", "The hook adds the line again."]);
  assert.deepEqual(acts(1), ["The hook lets the read pass.", "The hook blocks the write."]);
  assert.deepEqual(acts(2), ["The hook masks the secret."]);
  // Every part of the runtime carries its mark and the colour of its class on the home map.
  for (const [part, family] of [["loop", "runs"], ["model", "reach"], ["tools", "reach"]])
    assert.ok(new RegExp(`class="flow-part[^"]* c-${family}" data-part="${part}"`).test(figure), part);
  assert.ok(/class="flow-part is-focus c-yours"/.test(figure) && figure.match(/class="part-mark"/g).length === 4);
  // A place is on one line, which is marked for as long as the place is shown; the hook acts only as itself.
  assert.deepEqual(stages.map((_, n) => [...new Set(frames(n).flatMap((state) => state.active))]),
    [["request"], ["call"], ["result"]]);
  for (const n of stages.keys())
    assert.deepEqual([...new Set(frames(n).map((state) => state.gate).filter(Boolean))], ["hooks"]);

  // Before a request: the line is added at the gate, and a later request leaves the loop without it and gets it again.
  const requests = frames(0).map((state) => [state.gate, state.things.request.is]);
  assert.deepEqual(requests.filter(([gate]) => gate), [["hooks", "has-line"], ["hooks", "is-second has-line"]]);
  assert.ok(requests.some(([, is]) => is === "is-second"), "the second request starts without the line");
  // Before a tool call: the refused call never passes the gate and goes straight back to the loop as its result;
  // the other call reaches the tools.
  const calls = frames(1);
  const refused = calls.filter((state) => state.things.write.show).map((state) => state.things.write);
  assert.ok(refused.every((write) => write.at[0] <= 397 && write.at[1] === refused[0].at[1]), "back along its own lane");
  assert.equal(refused.at(-1).is, "is-stopped");
  assert.ok(calls.some((state) => state.things.read.at[0] > 397));
  // After a tool call: the result passes the gate and is masked there, before it reaches the loop.
  const results = frames(2).map((state) => [state.gate, state.things.result.is]);
  assert.deepEqual(results.filter(([gate]) => gate), [["hooks", "is-masked"]]);
  assert.equal(frames(2).at(-1).things.result.is, "is-masked");
  // The figure keeps no log: a hook need not record anything.
  assert.ok(!figure.includes("flow-log"));
});

// Approval, Permissions and Sandbox are three lessons with one picture that grows: each adds its control to the
// picture of the lesson before, and what two of them share stands at the same place in both.
const controlBoxes = (id) => {
  const figure = flowMarkup(id).replace(/\s+/g, " ");
  return (part) => figure.match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`))?.slice(1).map(Number);
};
const within = ([x, y, w, h], [X, Y, W, H]) => x >= X && y >= Y && x + w <= X + W && y + h <= Y + H;
const controlFrames = (id) => flowStages(id).map((stage, s) => [...Array(stage.frames).keys()].map((frame) => flowState(id, s, frame)));

test("the three control figures are one picture that grows by a control a lesson", () => {
  const has = (id, name) => flowMarkup(id).includes(`>${name}<`);
  const controls = ["Approval", "Permissions", "Sandbox"];
  assert.deepEqual(["safety", "capabilities", "sandbox"].map((id) => controls.filter((name) => has(id, name))),
    [["Approval"], ["Approval", "Permissions"], ["Approval", "Permissions", "Sandbox"]]);
  assert.deepEqual(["safety", "capabilities", "sandbox"].map((id) => ["User", "Application"].filter((name) => has(id, name))),
    [["User"], ["User", "Application"], ["User", "Application"]]);
  for (const id of ["safety", "capabilities", "sandbox"]) {
    const figure = flowMarkup(id);
    for (const name of ["Loop", "Tools", "project/", "~/.ssh/"]) assert.ok(has(id, name), `${id}: ${name}`);
    // No code name, no setting, no numbered control, no page of the web and nothing that says "you".
    assert.ok(!/run_command|needs_approval|principal|rule\(|\(\)|Web Page/.test(figure) && !figure.includes("player-setting"), id);
    assert.ok(!figure.includes("flow-gate") && figure.includes("flow-timeline"), id);
    assert.deepEqual([...figure.matchAll(/class="flow-wire-name"[^>]*>([^<]+)</g)].map((match) => match[1]),
      ["tool call", "result", "write", "write"], id);
    assert.ok(controlFrames(id).flat().every((state) => state.caption.length <= 72 && !/\byou\b|approver/i.test(state.caption)), id);
  }
  // What two lessons share stands at one place: the gate, the user above it, the Loop, the tool and the files.
  const [first, second, third] = ["safety", "capabilities", "sandbox"].map(controlBoxes);
  for (const part of ["approval", "user", "loop", "process", "project", "home"]) {
    assert.deepEqual(first(part), second(part), part);
    assert.deepEqual(second(part), third(part), part);
  }
  for (const part of ["permissions", "app", "tools"]) assert.deepEqual(second(part), third(part), part);
  // Both gates are inside Tools, where a call arrives, Permissions in front of Approval; whoever decides at a
  // gate stands outside the runtime, above it. The sandbox is around neither Tools nor the Loop.
  const [tools, approval, permissions, user, app, sandbox, loop, process] =
    ["tools", "approval", "permissions", "user", "app", "sandbox", "loop", "process"].map(third);
  assert.ok(within(approval, tools) && within(permissions, tools) && permissions[0] + permissions[2] <= approval[0]);
  assert.equal(permissions[0] - tools[0], 14, "the first gate is at the entrance of Tools");
  assert.ok(within(first("approval"), first("tools")) && first("approval")[0] - first("tools")[0] === 14);
  for (const [who, gate] of [[user, approval], [app, permissions]]) {
    assert.ok(who[1] + who[3] < tools[1] && !within(who, tools));
    assert.equal(who[0] + who[2] / 2, gate[0] + gate[2] / 2, "who decides stands over the gate");
  }
  assert.ok(sandbox[0] >= tools[0] + tools[2] && !within(tools, sandbox) && !within(loop, sandbox));
  // The command runs in a place of its own in every lesson, between Tools and the folders, so nothing points
  // at an empty space; the sandbox, where there is one, is drawn around that place.
  for (const boxes of [first, second, third]) assert.ok(boxes("process")[0] >= boxes("tools")[0] + boxes("tools")[2]);
  assert.ok(within(process, sandbox) && process[0] - sandbox[0] === 10);
  assert.ok(!first("sandbox") && !second("sandbox"));
  // The place a command runs in says so while nothing runs there, and stops saying it when a command starts.
  for (const id of ["safety", "capabilities", "sandbox"])
    for (const state of controlFrames(id).flat())
      assert.notEqual(state.things.idle.show, state.things.script.show && state.things.script.at[0] > 734, `${id}: ${state.caption}`);
  // A folder shows a file it already holds, so it reads as a folder before anything is written to it.
  for (const id of ["safety", "capabilities", "sandbox"])
    for (const name of ["setup.sh", "id_ed25519"]) assert.ok(flowMarkup(id).includes(`flow-pill is-there">${name}<`), `${id}: ${name}`);
  // The lines a write travels, and their names, are not there until the command writes.
  for (const id of ["safety", "capabilities", "sandbox"]) {
    const states = controlFrames(id).flat();
    assert.ok(states[0].hide.includes("writes"), id);
    for (const state of states) assert.equal(state.hide.includes("writes"), !state.things.inside.show, `${id}: ${state.caption}`);
  }
  // One grid: the main row shares a bottom, Tools and the command's place a top, and the two gates are one size.
  assert.deepEqual([loop, tools, process].map(([, y, , h]) => y + h), [284, 284, 284]);
  assert.equal(tools[1], process[1]);
  assert.deepEqual(approval.slice(1), permissions.slice(1));
});

test("the approval figure refuses one command, lets one through, and shows what the user could not see", () => {
  assert.deepEqual(flowStages("safety").map((stage) => stage.name), ["Refuse", "Allow"]);
  const box = controlBoxes("safety"), [refuse, allow] = controlFrames("safety");
  const gate = box("approval");
  // The command whose text shows the harm is refused inside the gate, never starts, and the model is told.
  assert.deepEqual(refuse.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-no", "is-no"]);
  assert.ok(refuse.filter((state) => state.things.plain.show).every((state) => state.things.plain.at[0] < gate[0] + gate[2]));
  assert.ok(refuse.some((state) => state.things.rejected.show) && refuse.some((state) => /pass without a question/.test(state.caption)));
  // The one whose text hides it is let through and starts, with no sandbox in this lesson's picture: both its
  // writes land, the one outside the project too.
  assert.deepEqual(allow.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  const end = allow.at(-1).things;
  assert.ok(end.script.at[0] > box("tools")[0] + box("tools")[2]);
  assert.deepEqual([end.inside.is, end.outside.is], ["is-landed", "is-breach"]);
  assert.ok(end.outside.at[0] > box("home")[0], "nothing stopped the write outside the project");
});

test("the permissions figure refuses a call outside the rule before anyone is asked, and passes one inside it on", () => {
  assert.deepEqual(flowStages("capabilities").map((stage) => stage.name), ["Set permissions", "Refuse", "Pass"]);
  const box = controlBoxes("capabilities"), [set, refuse, pass] = controlFrames("capabilities");
  const [first, second] = [box("permissions"), box("approval")];
  // The rule comes from the application, stands beside it, and is there for the rest of the run.
  assert.deepEqual(set.map((state) => state.things.rule.show), [false, true, true]);
  assert.ok([...refuse, ...pass].every((state) => state.things.rule.show));
  assert.ok(set.at(-1).things.rule.at[1] < box("tools")[1]);
  // A call outside the rule stops in the first gate. Nobody is asked, and the model is told.
  assert.ok(refuse.filter((state) => state.things.other.show).every((state) => state.things.other.at[0] < first[0] + first[2]));
  assert.ok(refuse.some((state) => state.things.other.is === "is-stopped") && refuse.some((state) => state.things.refused.show));
  assert.ok(refuse.every((state) => !state.things.say.show));
  // A call inside it passes the first gate and is still put to the user at the second.
  const through = pass.filter((state) => state.things.script.show).map((state) => state.things.script.at[0]);
  assert.ok(through.some((x) => x > first[0] && x < first[0] + first[2]) && through.some((x) => x > second[0] && x < second[0] + second[2]));
  assert.deepEqual(pass.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  // What the command then writes no rule has seen either: with no sandbox yet, both writes land.
  assert.deepEqual([pass.at(-1).things.inside.is, pass.at(-1).things.outside.is], ["is-landed", "is-breach"]);
});

test("the sandbox figure passes a command through both gates and stops its write outside the project", () => {
  assert.deepEqual(flowStages("sandbox").map((stage) => stage.name), ["Start the command", "Limit its writes"]);
  const box = controlBoxes("sandbox"), [start, stay] = controlFrames("sandbox");
  const sandbox = box("sandbox");
  // The same command as the lesson before, through the same two gates, and then into the sandbox.
  assert.deepEqual(start.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  assert.ok(start.at(-1).things.script.at[0] > sandbox[0] && start.at(-1).things.script.at[0] < sandbox[0] + sandbox[2]);
  // The write inside the project lands; the one outside stops within the sandbox, and the model is told.
  assert.ok(stay.every((state) => state.things.script.show && !state.things.say.show));
  const reached = stay.at(-1).things;
  assert.deepEqual([reached.inside.is, reached.inside.at[0] > box("project")[0]], ["is-landed", true]);
  assert.deepEqual([reached.outside.is, reached.outside.at[0] < sandbox[0] + sandbox[2]], ["is-stopped", true]);
  assert.ok(stay.some((state) => state.things.failed.show));
});

test("the MCP figure moves a server's tools into the registry, and every exchange through the client", () => {
  const figure = flowMarkup("mcp");
  for (const name of ["Loop", "Tools", "MCP Client", "MCP Server"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/servers\.|update\(|mcp__|\(\)/.test(figure) && !figure.includes("player-setting"));
  const stages = flowStages("mcp");
  // Listing and calling happen at different times, so each is a page that plays on its own, as a hook's places
  // do, and not two marks on one timeline.
  assert.deepEqual(stages.map((stage) => [stage.name, stage.does]),
    [["Discover", "List a server’s tools into Tools"], ["Call", "Pass a call on to the server"]]);
  for (const stage of stages) assert.ok(figure.includes(`<strong>${stage.name}</strong><small>${stage.does}</small>`));
  assert.ok(figure.includes("flow-places") && !figure.includes("flow-timeline") && !figure.includes('type="range"'));
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("mcp", stage, frame));
  const xs = (states, thing) => states.filter((state) => state.things[thing].show).map((state) => state.things[thing].at[0]);
  // Discover: the client asks first; then each tool goes from the server to the client and on into the registry.
  assert.deepEqual(xs(frames(0), "echo"), [891, 595, 336]);
  assert.ok(frames(0).findIndex((state) => state.things.list.show) < frames(0).findIndex((state) => state.things.echo.show));
  // Call: the call leaves the loop, passes the tools and the client, and its result comes back the same way.
  assert.deepEqual(xs(frames(1), "call"), [221, 595, 748]);
  assert.deepEqual(xs(frames(1), "result"), [748, 595, 221]);
  // What a server changes later is a sentence after the figure, not a third stage.
  assert.ok(!figure.includes("weather") && !figure.includes("list changed"));
});

test("the sessions film shows message origins, Context updates and later Session copies in order", () => {
  const figure = flowMarkup("sessions");
  for (const name of ["Context", "Session", "Loop", "Model Client", "Tools", "Report"])
    assert.ok(figure.includes(`>${name}`), name);
  // Its parts carry the home map's marks and class colours, as every other figure's do.
  for (const [part, family] of [["loop", "runs"], ["model", "reach"], ["tools", "reach"], ["history", "data"], ["store", "data"]])
    assert.ok(new RegExp(`class="flow-part[^"]* c-${family}" data-part="${part}"`).test(figure), part);
  assert.ok(!figure.includes("Agent Loop") && !figure.includes("Harness"));
  assert.ok(!/SQLite|Run\.messages|add_items|get_items|sessions\.db|orders\.txt|#41|1 write/.test(figure));
  assert.ok(figure.includes('data-layout="overview"') && figure.includes('aria-label="Playback position"'));
  assert.ok(figure.includes("data-flow-caption") && figure.includes("Save a Report, Close the App, Open It Again"));
  assert.ok(!figure.includes("Scripted run") && !figure.includes('data-tw="next"'));
  const stages = flowStages("sessions");
  assert.deepEqual(stages.map(stage => stage.name), ["Save results", "App closes", "Resume"]);
  const frames = stage => [...Array(stages[stage].frames).keys()].map(frame => flowState("sessions", stage, frame));
  const architecture = ["app", "loop", "history", "model", "tools", "store", "output"];
  const detail = ["detailMemory", "detailStore", "user", "call", "result", "answer", "keptCall", "keptResult", "keptAnswer"];
  for (const state of [0, 1, 2].flatMap(frames)) {
    assert.ok(state.caption.length > 0 && state.caption.length < 70);
    assert.ok(state.active.some(id => architecture.includes(id)), "the harness identifies the working component");
    assert.ok(state.active.some(id => detail.includes(id)), "the detail identifies its message or destination");
  }
  const inContext = thing => thing.show && thing.at[1] > 78 && thing.at[1] < 260;
  const inSession = thing => thing.show && thing.at[1] > 310;
  const first = frames(0);
  assert.equal(first.find(state => state.things.call.show).things.call.at[1], 22, "the call originates at Model");
  assert.equal(first.find(state => state.things.result.show).things.result.at[1], 58, "the result originates at Tools");
  const written = first.findIndex(state => state.things.effect.show);
  const added = first.findIndex(state => inContext(state.things.call) && inContext(state.things.result));
  const copied = first.findIndex(state => state.things.keptCall.show);
  const stored = first.findIndex(state => inSession(state.things.keptResult));
  assert.ok(written < added && added < copied && copied < stored,
    "tool effect, completed Context exchange, copy from Context and Session commit are separate steps");
  assert.deepEqual(first[copied].things.keptCall.at, first[copied].things.call.at);
  assert.deepEqual(first[copied].things.keptResult.at, first[copied].things.result.at);
  assert.equal(first[added].things.call.is, "is-new");
  assert.equal(first[stored].things.keptResult.is, "is-new");
  for (const state of first) {
    assert.equal(inContext(state.things.call), inContext(state.things.result), "Context receives the complete exchange");
    assert.equal(inSession(state.things.keptCall), inSession(state.things.keptResult), "Session receives the complete exchange");
  }
  const stopped = frames(1).at(-1);
  for (const key of ["user", "call", "result"]) assert.equal(stopped.things[key].show, false);
  for (const key of ["effect", "keptUser", "keptCall", "keptResult"]) assert.ok(stopped.things[key].show);
  assert.ok(stopped.off.includes("loop") && stopped.off.includes("detailMemory"));
  const resumed = frames(2);
  const loaded = resumed.findIndex(state => inContext(state.things.result));
  const requested = resumed.findIndex(state => state.active.includes("request"));
  const replied = resumed.findIndex(state => state.things.answer.show);
  const answerAdded = resumed.findIndex(state => inContext(state.things.answer));
  const answerCopied = resumed.findIndex(state => state.things.keptAnswer.show);
  const answerStored = resumed.findIndex(state => inSession(state.things.keptAnswer));
  assert.ok(loaded < requested && requested < replied && replied < answerAdded);
  assert.ok(answerAdded < answerCopied && answerCopied < answerStored);
  assert.equal(resumed[replied].things.answer.at[1], 22, "the final response also originates at Model");
  assert.deepEqual(resumed[answerCopied].things.keptAnswer.at, resumed[answerCopied].things.answer.at);
  for (const state of resumed) {
    assert.ok(!state.active.includes("execute") && !state.active.includes("write"));
    assert.deepEqual(state.things.effect, stopped.things.effect, "resuming leaves the saved report unchanged");
    assert.deepEqual(state.things.keptResult.at, stopped.things.keptResult.at, "loading retains the recorded message");
  }
});

test("the branches figure forks a second session at an earlier message and rewinds without deleting", () => {
  const figure = flowMarkup("branches");
  assert.ok(figure.includes(">Storage<") && !/BranchJournal|fork\(|\(\)/.test(figure));
  const stages = flowStages("branches");
  assert.deepEqual(stages.map((stage) => stage.name), ["Fork", "Rewind"]);
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("branches", stage, frame));
  const fork = frames(0);
  // The second session starts at the first exchange's last message, then holds two messages of its own.
  assert.deepEqual(fork[1].things.second.at[0], fork[0].things.a1.at[0]);
  assert.ok(fork[1].hide.includes("fork") && !fork.at(-1).hide.includes("fork"));
  assert.ok(fork.at(-1).things.u3.show && fork.at(-1).things.a3.show);
  // The first session is as it was: the same four messages, and its id on the last of them.
  for (const key of ["u1", "a1", "u2", "a2", "first"]) assert.deepEqual(fork.at(-1).things[key], fork[0].things[key], key);
  // A rewind moves the first session's id back to an earlier message. The messages after it are still there.
  const rewind = frames(1);
  assert.equal(rewind.at(-1).things.first.at[0], rewind[0].things.a1.at[0]);
  assert.ok(rewind.at(-1).things.u2.show && rewind.at(-1).things.a2.show);
  assert.deepEqual([rewind.at(-1).things.u2.is, rewind.at(-1).things.a2.is], ["is-faint", "is-faint"]);
  assert.deepEqual(rewind.at(-1).things.second, rewind[0].things.second);
});

test("sessions is one lesson before compaction and branches, retaining completion from either former part", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const lesson = id => pages.find(item => item.id === id);
  assert.equal(lesson("resume"), undefined);
  assert.deepEqual(["sessions", "compaction", "branches"].map(id => lessonNumber(pages, lesson(id))), ["07", "08", "09"]);
  assert.deepEqual(unitPages(pages, lesson("sessions")), []);
  const progress = migrateProgress({ ids: 2, completed: ["sessions", "resume"], last: "resume",
    notes: { sessions: "storage note", resume: "resume note" }, firstTry: { resume: true, sessions: false } });
  assert.deepEqual(progress.completed, ["sessions"]);
  assert.equal(progress.last, "sessions");
  assert.equal(progress.notes.sessions, "storage note\n\nresume note");
  assert.deepEqual(progress.firstTry, { sessions: true });
  assert.equal(migrateProgress(progress), progress);
});

test("the compaction figure shrinks what is sent and keeps what is stored, to one scale", () => {
  const figure = flowMarkup("compaction");
  for (const name of ["Session", "Request", "not compacted", "compacted", "for a summary", "compaction starts", "window", "summary"])
    assert.ok(figure.includes(name), name);
  assert.ok(!/compact_at|summarize|model_view|16,000|0\.8|\(\)/.test(figure));
  const stages = flowStages("compaction");
  assert.deepEqual(stages.map((stage) => stage.name), ["Request grows", "Compact", "Keep going"]);
  const run = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) =>
    ({ stage: stage.name, ...flowState("compaction", s, frame) })));
  const width = (bar) => Object.values(bar.set).reduce((sum, value) => sum + value, 0);
  // The figure's own scale: 34 pixels to a thousand units, so the window ends at 680 and compaction starts at 544.
  const [compactAt, window] = [544, 680];
  // Both requests carry two parts of their own and then every message the session holds, until one reaches the mark.
  const grows = run.filter((state) => state.stage === "Request grows").map((state) => state.things);
  const own = width(grows[0].sent) - width(grows[0].stored);
  assert.ok(own > 0 && grows.every((things) => width(things.sent) === width(things.stored) + own));
  assert.ok(grows.every((things) => width(things.plain) === width(things.sent) && width(things.ask) === 0));
  assert.ok(width(grows.at(-1).sent) >= compactAt && width(grows.at(-1).sent) < window);
  assert.equal(grows.at(-1).sent.is, "is-reached");
  // The summary is asked for in a request of its own: an instruction and the oldest turn, which fits the window.
  const compact = run.filter((state) => state.stage === "Compact").map((state) => state.things);
  assert.ok(width(compact[0].ask) > 0 && compact[0].sent.is === "is-reached is-old");
  assert.ok(compact.every((things) => width(things.ask) < window));
  assert.ok(compact[0].ask.set.out === 0 && compact.at(-1).ask.set.out > 0, "the summary comes back in that request");
  // It takes the first turn's place in the request; the session still holds that turn.
  const after = compact.at(-1);
  assert.deepEqual(["u1", "c1", "q3", "r1"].map((name) => after.sent.set[name]), [0, 0, 0, 0]);
  assert.ok(after.sent.set.sum > 0 && ["u1", "c1", "q3", "r1"].every((name) => after.stored.set[name] > 0));
  // The same next turn then arrives in both: left alone the request passes the window, compacted it fits.
  const end = run.at(-1).things;
  assert.ok(width(end.plain) > window && end.plain.is === "is-over");
  assert.ok(width(end.sent) < window && end.sent.is === "");
  assert.equal(width(end.stored) + own, width(end.plain));
  assert.equal(width(end.ask), 0);
});

test("the output figure shows constrained decoding first, then the answer as a tool call the runtime checks", () => {
  const figure = flowMarkup("output");
  for (const name of ["Tools", "Loop", "Constrained decoding", "Model"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/parse_output|run\.output|response_format|\(\)/.test(figure));
  const stages = flowStages("output");
  assert.deepEqual(stages.map((stage) => stage.name), ["Constrained decoding", "Answer via tool call"]);
  // Each stage does without the other's part.
  assert.deepEqual(stages.map((stage) => [stage.gate, stage.off]), [["g1", ["tools"]], ["g2", ["decoding"]]]);
  // A tab says what happens in general words, never with the values of the example.
  assert.ok(stages.every((stage) => !/68|population|prose|\?/.test(`${stage.name} ${stage.does}`)));
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("output", stage, frame));
  // Constrained decoding: the schema reaches the provider with the request; of two tokens the model could write
  // next, the one that does not fit is stopped before anything is written, and the answer that comes out fits.
  const decoding = frames(0);
  assert.ok(decoding.findIndex((state) => state.things.schema.show) > decoding.findIndex((state) => state.things.ask.show));
  const stopped = decoding.find((state) => state.things.quote.is === "is-stopped");
  assert.ok(stopped.gate === "g1" && stopped.things.quote.at[0] > 660 && stopped.things.text.is === "");
  assert.equal(decoding.at(-1).things.text.is, "is-full is-landed");
  assert.ok(decoding.every((state) => !state.things.added.show && !state.things.call1.show && !state.things.error.show));
  // The tool call: the runtime adds a tool, the first call is stopped at it and an error goes back to the model,
  // and the second call is taken.
  const called = frames(1);
  assert.ok(called[1].things.added.show);
  const refused = called.findIndex((state) => state.things.call1.is === "is-stopped");
  const told = called.findIndex((state) => state.things.error.show);
  assert.ok(refused > 0 && told > refused && called[refused].gate === "g2");
  assert.ok(called.some((state) => !state.things.error.show && state.things.error.at[0] > 810));
  assert.equal(called.at(-1).things.call2.is, "is-landed");
  assert.ok(called.every((state) => !state.things.schema.show && !state.things.quote.show));
});

test("every part of the runtime has a mark before its name on the home map, and no outside system has one", () => {
  const map = renderRuntimeMap([curriculum.introduction, ...curriculum.lessons]);
  const parts = [...map.matchAll(/data-component="([a-z]+)">(.*?)<\/g>/gs)].map(([, id, body]) => [id, body.includes('class="part-mark"')]);
  const marked = parts.filter(([, has]) => has).map(([id]) => id).sort();
  assert.deepEqual(marked, Object.keys(MARKS).sort());
  assert.deepEqual(parts.filter(([, has]) => !has).map(([id]) => id).sort(), ["provider", "servers", "world"]);
  // The drawings are another project's, so its licence travels with them.
  assert.ok(existsSync(new URL("../book/learn/lucide-LICENSE.txt", import.meta.url)));
  assert.ok(Object.values(MARKS).every((drawing) => !/<script|href|style=/.test(drawing)));
});

test("the runtime map assigns message history to Session independently of lesson order", () => {
  for (const lessons of [curriculum.lessons, [...curriculum.lessons].reverse()]) {
    const { nodes } = engineeringSpec({ id: "runtime", lessons });
    const part = (id) => nodes.find((node) => node.includes(`data-component="${id}"`));
    const n = lessonNumber(lessons, lessons.find((lesson) => lesson.id === "messages")).replace(/-[a-z]$/, "");
    assert.ok(part("session").includes(`class="e-badge" href="#/lesson/messages/0" aria-label="Lesson ${n}:`));
    assert.ok(!part("context").includes("#/lesson/messages/0"));
    assert.ok(part("context").includes('class="e-badge" href="#/lesson/compaction/0"'));
    assert.ok(part("hooks").includes('class="e-badge" href="#/lesson/hooks/0"'));
  }
});

test("durable recovery distinguishes intent, attempts, external effects and saved results", () => {
  assert.equal(durableRecovery({ crashAt: 1 }).retry, true);
  assert.equal(durableRecovery({ crashAt: 2 }).after.effects, 0);
  assert.equal(durableRecovery({ crashAt: 3 }).after.result, "Interrupted");
  assert.equal(durableRecovery({ crashAt: 3 }).after.effects, 1);
  const safe = durableRecovery({ crashAt: 3, replay: "safe" });
  assert.equal(safe.after.attempts, 2);
  assert.equal(safe.after.effects, 1);
  assert.equal(durableRecovery({ crashAt: 3, replay: "safe", backendKey: false }).after.effects, 2);
  for (const crashAt of [4, 5])
    for (const replay of ["safe", "unsafe"]) {
      const recovered = durableRecovery({ crashAt, replay, backendKey: false });
      assert.equal(recovered.retry, false);
      assert.equal(recovered.after.attempts, 1);
      assert.equal(recovered.after.effects, 1);
    }
  assert.equal(durableRecovery({ crashAt: 3, journal: false, backendKey: false }).after.effects, 2);
});

test("advanced mechanisms preserve permission, verification, version and outcome boundaries", () => {
  assert.equal(simulate("skills", { discovered: true, permitted: false, body: true }).data.active, false);
  assert.equal(simulate("planning", { revision: true, revisionBudget: 0 }).data.verified, false);
  assert.deepEqual(simulate("retrieval", { search: true }).payload.passages, ["handbook.md:3-4", "handbook.md:6"]);
  assert.equal(simulate("retrieval", { search: false }).payload.answer, null);
  assert.equal(simulate("program", { members: 8, callBudget: 2 }).data.complete, false);
  assert.equal(simulate("approvals", { decision: "approved", changed: true }).data.execute, false);
  assert.equal(simulate("coordination", { stale: true, merge: false }).data.content, "A");
  assert.equal(simulate("capabilities", { principal: "viewer", target: "drafts" }).data.effect, false);
  assert.equal(simulate("trajectory", { claimed: true, backendSaved: false, observe: true }).data.passed, false);
  assert.equal(simulate("trajectory", { reported: 1500, budget: 1000 }).data.next, false);
});

test("advanced range defaults are representable by native controls", () => {
  for (const [id, controls] of Object.entries(expandedControls))
    for (const control of controls) {
      if (control.type !== "range") continue;
      const value = expandedDefaults[id][control.key];
      assert.ok(value >= control.min && value <= control.max, `${id}/${control.key}`);
      assert.equal(
        (value - control.min) / control.step,
        Math.round((value - control.min) / control.step),
        `${id}/${control.key}`,
      );
    }
});

test("a walkthrough keeps one box for all its states", () => {
  for (const id of Object.keys(stories)) {
    const frames = stories[id].frames.map((_, frame) => renderScene(id, { mode: "story", frame }));
    const heights = frames.map((html) => html.match(/viewBox="0 -?\d+ \d+ (\d+(?:\.\d+)?)"/)[1]);
    assert.equal(new Set(heights).size, 1, `${id} figure heights: ${heights}`);
    frames.forEach((html, frame) => {
      const captions = html.match(/<div class="scene-caption text-stack"[^>]*>(.*?)<\/div>/s)[1];
      assert.equal((captions.match(/<p /g) || []).length, frames.length, `${id} keeps every caption in the box`);
      assert.equal((captions.match(/class=""/g) || []).length, 1, `${id} state ${frame} shows one caption`);
    });
  }
});

test("component details share one box and show only the selected part", () => {
  const html = renderScene("messages", { mode: "story", frame: 0 });
  const box = html.match(/<div class="scene-inspection text-stack">(.*?)<\/div>/s)[1];
  assert.equal((box.match(/class=""/g) || []).length, 1);
  assert.ok((box.match(/class="is-off"/g) || []).length >= 1);
});

test("the loop film asks again until a reply has no tool calls, however many requests that takes", () => {
  const run = (task) => filmEvents("loop", { task }).events;
  for (const [task, requests, calls, stored] of [
    ["hello", 1, 0, 2],
    ["files", 2, 2, 5],
    ["copy", 3, 2, 6],
  ]) {
    const events = run(task);
    assert.equal(events.at(-1).counter.value, String(requests), task);
    assert.equal(events.filter((e) => e.actor === "tool").length, calls, task);
    assert.equal(events.at(-1).bars.history.length, stored, task);
    // The loop checks every reply: it executes the tools one asks for, and returns the first one without tool calls.
    assert.equal(events.filter((e) => e.label.startsWith("execute the tool")).length, requests - 1, task);
    assert.deepEqual(events.slice(-3).map((e) => e.label.split(" · ")[0].split(' "')[0]), ["content:", "no tool calls → this reply is the answer", "return"], task);
    // The app's own steps are drawn as the grey rows the earlier lessons use.
    for (const e of events.filter((e) => e.actor === "loop")) assert.ok(e.aside, e.label);
  }
  // A reply may carry text beside its calls; the loop reads only the calls.
  const spoken = run("copy").findIndex((e) => e.label === 'content: "OK."\ntool_calls: read_file("notes.txt")');
  assert.equal(run("copy")[spoken + 1].label, "execute the tool");
  // One reply may ask for two calls; a call that needs an earlier result waits for the next request.
  const labels = (task) => run(task).map((e) => e.label);
  assert.ok(labels("files").some((label) => label.includes('read_file("a.txt"), read_file("b.txt")')));
  const copy = labels("copy");
  assert.ok(copy.indexOf('read_file("notes.txt") → "hi Ada"') < copy.indexOf("request #2 → model · 3 messages"));
  assert.ok(copy.indexOf("request #2 → model · 3 messages") < copy.indexOf('tool_calls: write_file("copy.txt", "hi Ada")'));
  // A reply and its results enter history as one batch: a request never carries a part of one.
  for (const task of ["files", "copy"]) {
    const events = run(task);
    for (const [i, e] of events.entries()) {
      if (e.label.startsWith("request #")) assert.ok(events[i - 1].bars.history.every((m) => !m.pending), `${task}: ${e.label}`);
    }
    for (const [i, e] of events.entries()) {
      if (!e.label.startsWith("messages.extend")) continue;
      assert.ok(events[i - 1].bars.history.some((m) => m.pending), `${task}: the batch waits until it is whole`);
      assert.ok(e.bars.history.every((m) => !m.pending), `${task}: ${e.label}`);
    }
  }
});

test("the compaction film shrinks the request and never the stored session", () => {
  const sum = (list) => list.reduce((total, s) => total + s.size, 0);
  const on = filmEvents("compaction", { compact: true });
  let stored = 0;
  for (const event of on.events) {
    assert.ok(sum(event.bars.stored) >= stored, event.label);
    stored = sum(event.bars.stored);
  }
  const at = on.events.findIndex((e) => e.label === "check 16,160 ≥ 16,000");
  assert.ok(at > 0);
  assert.ok(on.events.slice(at).some((e) => e.label.startsWith("add_items([{\"role\": \"compaction\"")));
  // Whatever is sent fits: a passing check is below the threshold, and every send is within the window.
  for (const event of on.events.filter((e) => e.label.startsWith("check") && e.label.includes("<"))) {
    assert.ok(sum(event.bars.request) < 16000, event.label);
  }
  for (const event of on.events.filter((e) => e.label.startsWith("send"))) assert.ok(sum(event.bars.request) <= 20000);
  // After compaction the request is well below the threshold again, not at it.
  assert.equal(sum(on.events.at(-1).bars.request), 8080);
  // The request holds what is sent and nothing else: the room for a reply is the window above the threshold.
  assert.ok(on.events.every((e) => e.bars.request.every((s) => s.actor !== "reserve")));
  const off = filmEvents("compaction", { compact: false });
  assert.equal(off.threshold, null);
  assert.ok(off.events.at(-1).label.includes("ContextLimitExceeded"));
  assert.ok(sum(off.events.at(-1).bars.request) > 20000);
  assert.equal(off.events.at(-1).counter.over, true);
  assert.ok(!off.events.some((e) => e.label.startsWith("add_items([{\"role\": \"compaction\"")));
});

test("a lesson's facts keep the room their completion needs, and the bar gives way at the stage's name", () => {
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  // Completion is drawn unseen from the start, never left out, so finishing a lesson moves nothing beside it.
  assert.match(app, /class="lesson-done \$\{done \? "" : "is-later"\}"/);
  assert.doesNotMatch(app, /lesson-done"\)\.hidden/);
  assert.match(app, /for \(const done of document\.querySelectorAll\("\.lesson-done"\)\) done\.classList\.remove\("is-later"\)/);
  // The bar and the heading both draw the facts; where the bar is too narrow, the heading shows them.
  assert.match(app, /crumbs\(lesson\) \+ facts\(lesson\)/);
  assert.match(app, /<\/p>\$\{facts\(lesson\)\}<\/div/);
  assert.match(css, /@media \(max-width: 1340px\) \{\s*\.topbar \.lesson-meta \{ display: none; \}\s*\.lesson-title > \.lesson-meta \{ display: flex; \}/);
  // Only the stage's crumb shrinks, so the lesson's number is never cut; the search and theme switch never shrink.
  assert.match(css, /\.lesson-crumbs > \* \{ flex: none; \}\n\.lesson-crumbs > \.lesson-stage \{ flex: 0 1 auto; min-width: 0;/);
  assert.match(css, /\.lesson-stage > span \{[^}]*text-overflow: ellipsis/);
  assert.match(css, /\.top-actions \{\n  flex: none;/);
});
