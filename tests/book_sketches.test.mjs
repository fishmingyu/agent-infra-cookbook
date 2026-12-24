// The Orchestration lessons are written as sections with a still picture each (book/learn/sketches.mjs). What the
// pictures draw is checked here against the examples they are taken from: the six turns of
// examples/76_drive_harness.py, the three tasks of examples/77_isolate_workers.py in two slots, the question, the
// answer and the two runs of examples/79_call_orchestrator.py, the three candidates of examples/78_merge_queue.py and
// the six turns of examples/81_switch_harnesses.py, in the order tests/test_examples.py pins their output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { leadIn, leadSections } from "../book/learn/lead-ins.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import {
  ASKED, ASK_RUN, CANDIDATES, CAP_RUN, COUNTED, ENDINGS, HELD, QUEUE_RUN, ROWS, STATIONS, SWITCH,
  SWITCH_COLD, SWITCH_SESSIONS, TASKS, TRIES, TURNS, running, seen, sketchIds, sketchMarkup, totalOf,
} from "../book/learn/sketches.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((entry) => entry.id === id);
const pinned = read("tests/test_examples.py");
// The lines a test pins as an example's output, without their quotes.
const printed = (test) => pinned.slice(pinned.indexOf(`def ${test}`)).split("\n\n\n")[0].split("\n")
  .map((line) => line.trim().replace(/^\[?['"]|['"],?\]?$/g, "").trim());
// A schedule's rows as the steps an example prints: a task's first turn starts it and a later one wakes it; a turn
// ends committed, sent back or with a question. Steps at one time are read ends first, then by row.
const steps = (rows) => rows.flatMap(([task, segments], row) => {
  const runs = segments.filter(([, , kind]) => kind === "run");
  return runs.flatMap(([from, to, , , sign], at) => [[from, 1, row, `${at ? "wake" : "start"} ${task}`],
    [to, 0, row, `${sign} ${task}`]]);
}).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map((step) => step[3]);

const LESSONS = ["harness", "workers", "integrate", "ask", "switch"];
// A lesson's sections drawn as sketches: its resources, then those at its end, after its idea to keep (lead-ins.mjs).
const ended = (id) => leadSections(id).filter((section) => section.sketch)
  .map(({ sketch, ...section }) => ({ kind: "sketch", figure: sketch, ...section }));
const sketched = (id) => [...lesson(id).resources, ...ended(id)];

test("the five lessons are sections with a picture each, and every picture is used once", () => {
  const blocks = LESSONS.flatMap(sketched);
  assert.ok(blocks.every((block) => block.kind === "sketch"));
  assert.deepEqual(blocks.map((block) => block.figure), sketchIds());
  // Harness as a Worker builds one of four ways to drive a harness: the four stand at its end, after its idea, beside
  // the lesson's own, and each lead-in sketch reads its own width as a resource's does.
  assert.deepEqual(LESSONS.flatMap((id) => ended(id).map((block) => [id, block.figure])), [["harness", "drive-ways"]]);
  assert.match(leadIn("harness", "end"), /^<div class="lead-in is-end"><div class="lead-section"><section class="resource-sketch">/);
  for (const id of LESSONS) {
    const markup = lessonResourcesMarkup(lesson(id));
    assert.doesNotMatch(markup, /\*\*|undefined|<table|<dl>/, id);
    assert.equal(markup.match(/class="resource-sketch[" ]/g).length, lesson(id).resources.length);
  }
  for (const id of LESSONS) assert.ok(lesson(id).resources[0].title, id);
  for (const block of blocks) {
    // A sentence that leads to the picture, and the picture with words for it. A section with no heading goes on from
    // the one before it; the line beside a heading is left out when all it could say is what the sentence says.
    assert.ok(block.text, `${block.figure}: text`);
    assert.match(sketchMarkup(block), /<div class="sk" data-sketch="[a-z-]+" role="img" aria-label="[^"]{60,}">/);
    if (!block.title) assert.match(sketchMarkup(block), /class="resource-sketch is-continued"/);
  }
});

test("a turn's five endings are the driver's statuses, and the turns' pictures are the Codex adapter's", () => {
  const driver = read("agent/ext/orchestration/harness.py");
  assert.deepEqual(ENDINGS, ["completed", "failed", "interrupted", "exited", "unknown"]);
  for (const status of ENDINGS) assert.ok(driver.includes(`"${status}"`), status);
  // The commands of the turn's picture are the Codex adapter's, and its events are named as the driver names them.
  const argv = '[self.command, "exec", *self.args, *(["resume", resume] if resume else []), "--json", "-"]';
  assert.ok(driver.includes(argv));
  const section = lesson("harness").resources[1];
  const turn = sketchMarkup(section);
  // The command is the adapter's, a word to a box, so on a narrow page it wraps only between its words.
  const command = turn.match(/<code>((?:<span class="cmd-word">[^<]+<\/span> ?)+)<\/code>/)?.[1] ?? "";
  assert.equal(command.replace(/<[^>]+>/g, ""), "codex exec -s workspace-write --json -");
  assert.equal(command.match(/class="cmd-word"/g)?.length, 6);
  // The id the first event carries is named the session id, as harness.py names what `thread.started` carries.
  assert.match(turn, /<small>thread\.started<\/small><span>the session id <mark>01a24f61-528d…<\/mark><\/span>/);
  assert.match(readFileSync(new URL("../agent/ext/orchestration/harness.py", import.meta.url), "utf8"),
    /`thread\.started` carries the session id/);
  // The next turn resumes the session by the id the first one reported, in the note under the picture.
  assert.ok(section.note.includes("`codex exec -s workspace-write resume 01a24f61-528d… --json -`"));
  assert.ok(TURNS[1].command.includes("codex exec -s workspace-write resume <mark>01a24f61-528d…</mark> --json -"));
  // The events are named as Codex names them: the types the adapter reads, and the items the example prints.
  const example = read("examples/76_drive_harness.py");
  for (const kind of ["thread.started", "agent_message", "turn.completed"]) {
    assert.ok(driver.includes(`"${kind}"`) && turn.includes(`<small>${kind}</small>`), kind);
  }
  for (const kind of ["command_execution", "file_change"]) {
    assert.ok(example.includes(`"${kind}"`) && turn.includes(`<small>${kind}</small>`), kind);
  }
  // The two turns are the example's first two: their prompts, and what the harness said and ran in them.
  // The lesson also lists the example whose worker is this book's own agent.
  assert.deepEqual(lesson("harness").moreExamples.map((more) => more.example), ["uv run python -m examples.82_own_agent_worker"]);
  const lines = printed("test_drive_harness_example");
  for (const { prompt, events = [] } of TURNS) {
    assert.ok(lines.some((line) => line.endsWith(prompt)), prompt);
    for (const [kind, carried] of events.filter(([kind]) => kind === "agent_message" || kind === "command_execution")) {
      // A message cut short with "…" is checked up to the cut.
      const said = carried.replace(/^“|”$|<\/?code>/g, "").split(" … ")[0];
      assert.ok(example.includes(said), `${kind}: ${said}`);
    }
  }
  assert.doesNotMatch(turn, /sk-carry|Log/);
});

test("the branches and the two slots are the example's three tasks, started and ended in the order it prints", () => {
  const example = read("examples/77_isolate_workers.py");
  const lines = printed("test_isolate_workers_example");
  for (const task of TASKS) assert.ok(lines.includes(`task ${task.name}: writes ${task.writes.join(", ")}`), task.name);
  assert.match(example, /^CAP = 2\b/m);
  assert.deepEqual(CAP_RUN.map(([task]) => task), TASKS.map((task) => task.name));
  const said = lines.flatMap((line) => {
    const [, verb, task] = line.match(/^(start|done|back to) (\S+?):? /) ?? [];
    return verb ? [`${verb === "back to" ? "back" : verb} ${task}`] : [];
  });
  // A turn sent back goes on at once, and the example prints no line of its own for that.
  assert.deepEqual(steps(CAP_RUN).filter((step) => !step.startsWith("wake")), said);
  // Never more harnesses than slots.
  assert.deepEqual(running(CAP_RUN, 10), [[1, 9, 2], [9, 11, 1]]);
  // What the check's picture lists is what the example's worker changed.
  assert.ok(lines.includes("back to meals-total: it changed FORMAT.md, outside what its task may write"));
  assert.ok(lines.includes("done meals-total in 2 turns: meals/total.py, tests/test_meals.py committed on its branch"));
  assert.ok(lines.includes("in Kim's own checkout, on main: FORMAT.md, report.py"));
});

test("the question, the answer and the one slot are the example's, parked and woken in the order it prints", () => {
  const example = read("examples/79_call_orchestrator.py");
  const lines = printed("test_call_orchestrator_example");
  // The note on asking another worker has an example of its own, listed with the lesson's.
  assert.deepEqual(lesson("ask").moreExamples.map((more) => more.example), ["uv run python -m examples.80_ask_a_worker"]);
  assert.ok(read("examples/80_ask_a_worker.py").length > 0);
  for (const said of [ASKED.question, ASKED.answer]) assert.ok(example.includes(`"${ASKED.worker}": "${said}"`), said);
  assert.ok(lines.includes(`${ASKED.worker} asked ${ASKED.to} and ended its turn (${ASKED.id}): ${ASKED.question}`));
  assert.ok(example.includes("cap=1"));
  const said = lines.flatMap((line) => {
    const [, verb, task] = line.match(/^(start|wake|done) (\S+)/) ?? [];
    if (verb) return [`${verb} ${task}`];
    const asked = line.match(/^(\S+) asked kim and ended its turn/);
    return asked ? [`asked ${asked[1]}`] : [];
  });
  assert.equal(said.length, 10);
  assert.deepEqual(steps(ASK_RUN), said);
  // One harness at a time, and none while Kim answers; a parked task stands between its two turns.
  assert.deepEqual(running(ASK_RUN, 15), [[1, 10, 1], [10, 12, 0], [12, 16, 1]]);
  for (const [task, segments] of ASK_RUN.slice(0, 2)) {
    const kinds = segments.map(([, , kind]) => kind).filter((kind) => kind !== "wait");
    assert.deepEqual(kinds, ["run", "parked", "run"], task);
  }
});

test("the rows, the three candidates and each one's tries are the example's, at the stations it prints", () => {
  const example = read("examples/78_merge_queue.py");
  const lines = printed("test_merge_queue_example");
  for (const row of ROWS) {
    assert.ok(example.includes(`{"kind": "${row.kind}", "amount": ${row.amount}, "note": "${row.note}"}`), row.note);
  }
  assert.equal(example.match(/\{"kind": /g).length, ROWS.length);
  assert.ok(lines.includes(`run_tasks returns: ${CANDIDATES.map((name) => `${name} done`).join(", ")}`));
  assert.ok(lines.includes(`check.py on each branch alone: ${CANDIDATES.map((name) => `${name} passes`).join(", ")}`));
  // Each total as its worker first wrote it: travel-total skips the refund and meals-total counts the hotel breakfast
  // too, so the three merged count more than the rows hold.
  assert.deepEqual(CANDIDATES.map(totalOf), [420, 630, 110]);
  assert.deepEqual([COUNTED, HELD], [1160, 1070]);
  assert.deepEqual(ROWS.filter((row) => row.counted.length > 1).map((row) => row.note), ["hotel breakfast"]);
  assert.deepEqual(ROWS.filter((row) => !row.counted.length).map((row) => row.note), ["refund for the seat upgrade"]);
  assert.ok(example.includes("'breakfast' in row['note']"));
  assert.ok(example.includes(`total("travel", "row['kind'] == 'travel' and row['amount'] > 0")`));
  // The stations a candidate reached in each try, read from the lines the example prints as the queue moves.
  const tries = Object.fromEntries(CANDIDATES.map((name) => [name, []]));
  for (const line of lines) {
    const [, verb, name, , from] = line.match(/^(review|check|back to|merged) ([a-z-]+)(,.* from the (\w+):)?/) ?? [];
    if (!verb || !tries[name]) continue;
    const now = tries[name].at(-1);
    if (verb === "review") tries[name].push([["review", null]]);
    else if (verb === "check") now.splice(0, 1, ["review", true], ["merge", true], ["check", null]);
    else if (verb === "merged") now.at(-1)[1] = true;
    else {
      assert.equal(now.at(-1)[0], from, line);
      now.at(-1)[1] = false;
    }
  }
  assert.deepEqual(QUEUE_RUN, Object.entries(tries));
  assert.deepEqual(STATIONS, ["review", "merge", "check"]);
  assert.match(example, new RegExp(`^TRIES = ${TRIES}\\b`, "m"));
  assert.ok(QUEUE_RUN.every(([, tried]) => tried.length <= TRIES));
  // What the text says went back: the reviewer's answer for the first branch, the check's output for the last.
  const told = lesson("integrate").resources.flatMap((block) => [block.text, block.after].flat()).join(" ");
  assert.ok(lines.join(" ").includes(`back to travel-total, try 2 of ${TRIES}, from the review: reject: travel_total() skips the refund`));
  assert.ok(told.includes("It rejects travel-total, whose total skips the refund"));
  assert.ok(lines.some((line) => line.startsWith(`back to meals-total, try 2 of ${TRIES}, from the check:`)));
  assert.ok(told.includes("meals-total fails here") && told.includes("up to **two tries**"));
  // The queue's own branch takes the three in the queue's order, and Kim's checkout moves only when she says so.
  const merges = CANDIDATES.map((name) => `Merge branch '${name}' into queue`).join("; ");
  assert.ok(lines.join(" ").replaceAll('"', "").includes(`on the branch queue: ${merges}`));
  assert.ok(lines.includes("after git merge --ff-only queue in her checkout, check.py passes"));
  assert.match(sketchMarkup(lesson("integrate").resources[1]), /<code>git merge --ff-only queue<\/code>/);
});

test("the six turns, what each prompt carried and each harness's cursor are the example's", () => {
  const example = read("examples/81_switch_harnesses.py");
  const lines = printed("test_switch_harnesses_example");
  const listed = (numbers) => `${numbers.length > 1 ? "turns" : "turn"} ${numbers.join(", ")}`;
  SWITCH.forEach((turn, at) => {
    assert.ok(example.includes(`("${turn.to}", "${turn.question}")`), turn.question);
    assert.ok(example.includes(`"${turn.answer}"`), turn.answer);
    const session = `${seen(turn.to, at) ? "resumes" : "starts"} ${SWITCH_SESSIONS[turn.to]}`;
    const carries = turn.carried.length
      ? `${listed(turn.carried)}${turn.cut.length ? `, not ${listed(turn.cut)}` : ""}, then the question` : "the question alone";
    assert.ok(lines.includes(`turn ${at + 1}, ${turn.to} ${session}: the prompt is ${carries}, ${turn.size} characters`), `turn ${at + 1}`);
    // A prompt carries only turns after the harness's cursor, and with the ones left out, all of them.
    const missed = SWITCH.map((_, number) => number + 1).filter((number) => number > seen(turn.to, at) && number <= at);
    assert.deepEqual([...turn.cut, ...turn.carried], missed, `turn ${at + 1}`);
  });
  assert.equal(example.match(/^    \("(claude|codex)", /gm).length, SWITCH.length);
  assert.ok(lines.includes(`the last turn each has seen: claude ${seen("claude", SWITCH.length)}, codex ${seen("codex", SWITCH.length)}`));
  assert.ok(lines.includes(`with no session to resume, turn 6 would be ${SWITCH_COLD} characters`));
  assert.match(example, /^LIMIT = 400\b/m);
  // The limit holds the earlier turns alone: turn 5 carries three of them under it, and the line that introduces
  // them and the question on top, 471 characters in all. The oldest, turn 1, is the one left out.
  assert.match(lesson("switch").resources[1].text,
    new RegExp(String.raw`whole turns from the newest back, within the example’s \*\*400 characters\*\*, not counting `
      + "the line that introduces them or the question\\.$"));
  assert.ok(SWITCH[4].size > 400 && SWITCH[4].carried.length === 3);
  assert.deepEqual(SWITCH[4].cut, [1]);
  // The three prompts drawn are turns 2, 5 and 6, with the words the runtime puts around the turns it carries.
  const runtime = read("agent/ext/orchestration/conversation.py");
  const cases = sketchMarkup(lesson("switch").resources[2]);
  assert.ok(runtime.includes('CARRIED = "Turns of this conversation that you have not seen{cut}:"'));
  assert.ok(runtime.includes('CUT = " ({count} earlier left out)"') && runtime.includes('NOW = "Your turn: {question}"'));
  assert.ok(cases.includes("Turns of this conversation that you have not seen (1 earlier left out):"));
  assert.ok(cases.includes("Turns of this conversation that you have not seen:"));
  for (const turn of [5, 6]) assert.ok(cases.includes(`Your turn: ${SWITCH[turn - 1].question}`), `turn ${turn}`);
  for (const turn of [2, 5, 6]) assert.ok(cases.includes(`turn ${turn} · ${SWITCH[turn - 1].size} characters`), `turn ${turn}`);
});

// The rules inside each `@container sketch (...)` block of sketches.css, with the width it applies under.
const narrowBlocks = (css) => [...css.matchAll(/@container sketch \(max-width: (\d+)px\) \{/g)].map((found) => {
  let depth = 1, at = found.index + found[0].length;
  while (depth) depth += { "{": 1, "}": -1 }[css[at++]] ?? 0;
  return { under: Number(found[1]), rules: css.slice(found.index + found[0].length, at - 1) };
});

test("in a section too narrow for a sketch's columns they stand one under another, or its grid scrolls", () => {
  const css = read("book/learn/sketches.css");
  // The section is the container a sketch's layout reads, so a sketch fits its column, not the window.
  assert.match(css, /^\.resource-sketch \{ container: sketch \/ inline-size; \}$/m);
  const blocks = narrowBlocks(css);
  assert.ok(blocks.length >= 12);
  // Its words keep their size: a narrow layout moves things and never sets a font smaller.
  for (const { rules } of blocks) assert.doesNotMatch(rules, /font(-size)?:|zoom|scale\(/);
  const sections = LESSONS.flatMap(sketched);
  for (const block of sections) {
    const markup = sketchMarkup(block);
    const root = markup.match(/role="img" aria-label="[^"]*"><div class="([a-z-]+)/)[1];
    const scroller = markup.match(/<div class="sk-scroll" data-scroll-name="([^"]+)"><div class="sk" data-sketch/);
    if (scroller) {
      // A grid of time or of values that cannot stand in one column scrolls, a stop named for what it holds; its key
      // or note stands under it outside the box that scrolls, and keeps the page's width.
      assert.ok(scroller[1].length > 20, block.figure);
      const under = /<\/div><\/div>\s*(<div class="sk sk-under" aria-hidden="true">[\s\S]+<\/div>)?\s*(<p|<\/section>)/;
      assert.match(markup, under, block.figure);
      continue;
    }
    // Every other sketch has a narrow layout for its own grid, or for the rows of it.
    const names = new RegExp(`\\.${root}s?\\b|\\.${root.replace(/s$/, "")}\\b`);
    const named = blocks.filter(({ rules }) => names.test(rules));
    assert.ok(named.length, `${block.figure}: no narrow layout for .${root}`);
  }
  // The grids that scroll are watched for the edge they hold more past, and the lesson mounts them.
  const source = read("book/learn/sketches.mjs");
  assert.match(source, new RegExp(String.raw`\[\.\.\.root\.querySelectorAll\("\.sk-scroll"\)\]\.map\(\(box\) =>\n\s+` +
    String.raw`watchEdges\(box, "x", \{ fade: box\.querySelector\("\.sk-schedule"\) \? "right" : "x" \}\)\)`));
  assert.match(read("book/learn/lesson-resources.mjs"), /const sketches = mountSketches\(primary\);/);
  assert.match(css,
    /^\.sk-scroll \{ margin-inline: -10px; padding-inline: 10px; overflow-x: auto; overflow-y: hidden; \}$/m);
  // A schedule's names stand over their rows and stay at the left edge while the time scrolls under the right fade.
  const sticky = /\.sk-places \.sk-row > :first-child \{ grid-area: 1 \/ 1 \/ auto \/ -1; [^}]*position: sticky; left: 0;/;
  assert.match(blocks.find(({ rules }) => rules.includes(".sk-places .sk-row")).rules, sticky);
});

test("in Split and Merge, Ask and Wake and Cross-Harness Conversation one sentence leads to each picture", () => {
  // What a picture does not show waits until after the last one, so no paragraph stands between two pictures.
  for (const id of ["workers", "integrate", "ask", "switch"]) {
    const sketches = lesson(id).resources.filter((block) => block.kind === "sketch");
    sketches.forEach((block, at) => {
      const text = [block.text].flat();
      assert.equal(text.length, 1, `${id} ${at}`);
      const sentences = text[0].replace(/\*\*|`/g, "").split(/(?<=[.?!])\s+(?=[A-Z])/);
      assert.equal(sentences.length, 1, `${id} ${at}: ${text[0]}`);
      if (at < sketches.length - 1) assert.ok(!block.after && !block.note, `${id} ${at}`);
    });
  }
});
