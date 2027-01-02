// Harness as a Worker's Run trace is examples/76_drive_harness.py: one session, six prompts, each in a process of its
// own. The film's prompts, messages, commands and ends are checked here against the example's script and against the
// lines tests/test_examples.py pins as its output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { HARNESS } from "../book/learn/film-harness.mjs";
import { events } from "../book/learn/films.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const example = read("examples/76_drive_harness.py");
const pinned = read("tests/test_examples.py");

test("the film's prompts, messages and commands are the example's", () => {
  for (const turn of HARNESS.turns) {
    assert.ok(example.includes(`"${turn.prompt}"`), turn.prompt);
    for (const text of turn.says ?? []) assert.ok(example.includes(`says("${text}")`), text);
    if (turn.tool) assert.ok(example.includes(`runs("${turn.tool}")`), turn.tool);
  }
  assert.ok(pinned.includes(`'  session: ${HARNESS.session}'`));
});

test("each prompt ends in the film as the example prints it, and the log ends with the same six", () => {
  const run = events("harness");
  const labels = run.events.map((event) => event.label);
  // Every prompt is in the film, in the example's order.
  const at = HARNESS.turns.map((turn) => labels.indexOf(turn.prompt));
  assert.ok(at.every((index) => index >= 0) && at.every((index, i) => !i || index > at[i - 1]), labels.join("\n"));
  // The log's last entry after each turn's rows is that turn's status; the fifth is unknown until recover() closes it.
  const last = (from, to) => run.events.slice(from, to).at(-1).bars.log.map((segment) => segment.label);
  HARNESS.turns.forEach((turn, i) => {
    const log = last(at[i], at[i + 1] ?? labels.length);
    assert.equal(log.length, i + 1);
    assert.equal(log.at(-1), turn.closed ?? turn.status, turn.prompt);
  });
  const unknown = run.events.find((event) => event.label === "restart · the log shows unknown");
  assert.equal(unknown.bars.log.at(-1).label, "unknown");
  // The refusal and the two looks at the log are said in the page's words, never by a call the page does not
  // introduce: the next prompt refused, the log still unknown, then the end logged once the old process is gone.
  const [refused, still, closed] = ["the next prompt is refused", "the log still says unknown",
    "the end is logged: exited"].map((label) => labels.indexOf(label));
  assert.ok(refused > 0 && refused < still && still < closed, labels.join("\n"));
  assert.ok(labels.every((label) => !/\b(send|recover)\(\)/.test(label)), labels.join("\n"));
  // It has the page's two parties, your program and the harness.
  for (const { label, note } of run.events)
    assert.doesNotMatch(`${label} ${note}`, /orchestrator|\bhost\b|\bworker\b/i);
  const end = run.events.at(-1).bars.log.map((segment) => segment.label).join(", ");
  assert.ok(pinned.includes(`'turns in the log: ${end}'`), end);
  // Six processes, one for each prompt.
  assert.match(run.events.at(-1).counter.detail, /^6 processes started · none runs$/);
});
