// Every film obeys the limits that keep the player one fixed box: dense, readable and true to its code.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { ACTORS, events, films } from "../book/learn/films.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url)));
const root = new URL("../", import.meta.url);

// Every combination of a film's settings.
function settingsOf(spec) {
  return spec.controls.reduce(
    (all, control) => all.flatMap((settings) => control.options.map((o) => ({ ...settings, [control.key]: o.value }))),
    [{}],
  );
}

test("a chip names you and the model by the role of their messages, and the app and the loop as themselves", () => {
  assert.deepEqual([ACTORS.you, ACTORS.model, ACTORS.tool, ACTORS.app, ACTORS.loop],
    ["user", "assistant", "tool", "app", "loop"]);
});

// The loop's chip names the runtime's Loop and the app's names the reader's own code: a row is the one or the other,
// so the films whose rows are the runtime's requests never say app, and the films that play an example's own code do.
test("a row of the app's own code says app, and a model request the loop sends says loop", () => {
  const said = (id, start) => events(id).events.filter((e) => e.label.startsWith(start))
    .map((e) => e.tag || ACTORS[e.actor]);
  for (const [id, start] of [["retries", "request #"], ["caching", "request "], ["loop", "request #"]])
    assert.ok(said(id, start).length && said(id, start).every((chip) => chip === "loop"), id);
  const app = [["messages", "chat("], ["messages", "messages.append"], ["system", "chat("], ["indexes", "cut "]];
  for (const [id, start] of app)
    assert.ok(said(id, start).length && said(id, start).every((chip) => chip === "app"), `${id}: ${start}`);
  // The contexts are asked for by the runtime's contextualize, not by the loop or the example's own lines.
  assert.deepEqual(said("indexes", "12 requests"), ["runtime"]);
});

test("a film's code box names the file and the lines that hold its code, says the code is an outline, or says what it holds", async () => {
  const { sourceLink } = await import("../book/learn/player.mjs");
  // The file, then what of it the code is, kept whole with the link's mark.
  const named = (spec, kind) => new RegExp(`<span>${spec.source.replace(/\./g, "\\.")},</span><span class="player-code-kind">${kind} <svg`);
  for (const [id, spec] of Object.entries(films)) {
    const link = sourceLink(spec);
    if (!spec.lines) {
      // A box that holds something other than code says what (`shows`), as the System film's request does.
      assert.match(link, named(spec, spec.shows ?? "in outline"), id);
      assert.match(link, new RegExp(`href="[^"#]*${spec.source.replace(/\./g, "\\.")}"`), id);
      continue;
    }
    // The file's own lines, in order, within the lines the link names; a line left out is one the film does not need.
    const [from, to] = spec.lines;
    const held = readFileSync(new URL(spec.source, root), "utf8").split("\n").slice(from - 1, to).map((line) => line.trim());
    let at = -1;
    for (const line of events(id).code) {
      at = held.indexOf(line.trim(), at + 1);
      assert.ok(at >= 0, `${id}: ${line} stands in ${spec.source}:${from}–${to}`);
    }
    assert.match(link, new RegExp(`${spec.source.replace(/\./g, "\\.")}#L${from}-L${to}"`), id);
    assert.match(link, named(spec, `lines ${from}–${to}`), id);
  }
  // Message History shows example 66's own lines; the Agent Loop's outline counts its turns as Loop.run does, and its
  // last key point says the cap the code card marks.
  assert.deepEqual([films.messages.source, films.messages.lines], ["examples/66_message_history.py", [32, 46]]);
  const loop = events("loop");
  assert.equal(loop.code[0], "for turn in range(max_turns):");
  // It says in a clause what max_turns is, since the film plays before the section that tells it.
  assert.match(loop.phases.at(-1).takeaway, /The run took 3 requests; max_turns, the most it may send, is only a cap\./);
  assert.match(events("loop", { task: "hello" }).phases.at(-1).takeaway, /The run took 1 request; max_turns/);
  // Each step has a sentence of its own: the last result of a batch makes it whole, and request #2 counts what it
  // carries, the one earlier reply and its two results.
  const note = (label) => loop.events.find((event) => event.label.startsWith(label)).note;
  assert.match(note("add(2, 3)"), /The result waits with the reply until the whole batch/);
  assert.match(note("add(4, 5)"), /With this result the batch is whole: the reply and both results\.$/);
  assert.match(note("add(5, 9)"), /Its one result completes the batch/);
  assert.match(note("request #2"), /also carries the first reply and its two results\.$/);
  assert.match(note("request #3"), /also carries both earlier replies and their three results\.$/);
  for (const [at, event] of loop.events.entries())
    assert.notEqual(event.note, loop.events[at - 1]?.note, `${event.label}: a note of its own`);
  const card = curriculum.lessons.find((lesson) => lesson.id === "loop").codeSteps["Request 3 · the answer"];
  assert.equal(card[0], "for turn in range(1, self.max_turns + 1):");
});

test("each event of the Message History film lights the line of example 66 that runs it, both turns to their append", () => {
  // The example's line number of each code line, found in order within the lines the film's link names (R9-01).
  const [from, to] = films.messages.lines;
  const source = readFileSync(new URL(films.messages.source, root), "utf8").split("\n").map((line) => line.trim());
  for (const [settings, lines] of [
    [{ history: true }, [32, 34, 35, 38, 39, 42, 43, 46]],
    // Without history the slice that leaves the fact behind runs at 41, before the request it built is answered.
    [{ history: false }, [32, 34, 35, 38, 39, 42, 41, 43, 46]],
  ]) {
    const run = events("messages", settings);
    let at = from - 1;
    const numbers = run.code.map((line) => (at = source.indexOf(line.trim(), at) + 1));
    assert.ok(numbers.every((n) => n >= from && n <= to), `code stands in lines ${from}–${to}`);
    assert.deepEqual(run.events.map((event) => numbers[event.line]), lines, JSON.stringify(settings));
    // The fourth message is appended by the last line the film shows, after the second answer is read.
    assert.match(run.events.at(-1).label, /^messages\.append\(r\["message"\]\) · 4 msgs$/);
    assert.equal(source[to - 1], 'messages.append(r["message"])');
  }
});

for (const [id, spec] of Object.entries(films)) {
  test(`the ${id} film fits the player`, () => {
    assert.ok(curriculum.lessons.some((lesson) => lesson.id === id), `${id} is a lesson`);
    assert.ok(existsSync(new URL(spec.source, root)), `${id}: ${spec.source} exists`);
    assert.ok(spec.title.length <= 40, `${id}: title`);
    // The player shows a film's title alone; a line under it, or an introduction, is never shown, so a film has none.
    assert.ok(!("subtitle" in spec) && !("intro" in spec), `${id}: no unseen text`);
    assert.ok(spec.bars.length >= 1 && spec.bars.length <= 3, `${id}: one to three bars`);
    assert.ok(spec.controls.length <= 2, `${id}: at most two settings`);
    for (const control of spec.controls) {
      assert.ok(control.options.length >= 2 && control.options.length <= 5, `${id}: ${control.key} options`);
      assert.ok(control.options.some((o) => o.value === spec.defaults[control.key]), `${id}: ${control.key} default`);
    }

    const endings = new Set();
    for (const settings of settingsOf(spec)) {
      const run = events(id, settings);
      const where = `${id} ${JSON.stringify(settings)}`;
      // Nine lines fill the code's box from 1024px up; on a phone it scrolls to the line that ran.
      assert.ok(run.code.length >= 3 && run.code.length <= 9, `${where}: code has 3 to 9 lines`);
      for (const line of run.code) assert.ok(line.length <= 52, `${where}: code line fits the panel: ${line}`);
      assert.ok(run.phases.length >= 2, `${where}: at least two phases`);
      for (const phase of run.phases) {
        assert.ok(phase.events.length >= 1, `${where}: ${phase.title} has events`);
        assert.ok(phase.title.length <= 28, `${where}: phase title ${phase.title}`);
        assert.ok(phase.takeaway.length <= 140, `${where}: takeaway fits three lines: ${phase.takeaway}`);
      }
      // The default run is the full story; a setting may end it early.
      const fewest = spec.controls.every((c) => settings[c.key] === spec.defaults[c.key]) ? 8 : 5;
      assert.ok(run.events.length >= fewest && run.events.length <= 30, `${where}: ${fewest} to 30 events, not ${run.events.length}`);
      assert.ok(run.events.some((e) => e.seen), `${where}: something the reader of the real program would see`);
      for (const event of run.events) {
        const what = `${where}: ${event.label}`;
        assert.ok(event.actor in ACTORS, `${what}: actor ${event.actor}`);
        assert.ok(event.label && event.label.length <= 60, `${what}: label length`);
        assert.ok(event.label.split("\n").length <= 2, `${what}: a label has two lines at most`);
        assert.ok(event.note && event.note.length <= 130, `${what}: a note fits two lines`);
        assert.ok(!event.tag || event.tag.length <= 8, `${what}: tag fits its chip`);
        assert.ok(!event.size || event.size.length <= 9, `${what}: size`);
        assert.ok(event.line === null || (event.line >= 0 && event.line < run.code.length), `${what}: code line`);
        assert.ok(event.counter.value && event.counter.value.length <= 16, `${what}: counter value`);
        assert.ok(event.counter.label.length <= 28 && (event.counter.detail || "").length <= 44, `${what}: counter text`);
        for (const bar of spec.bars) {
          const segments = event.bars[bar.key];
          assert.ok(Array.isArray(segments), `${what}: bar ${bar.key}`);
          const sum = segments.reduce((total, s) => total + s.size, 0);
          assert.ok(sum <= (bar.scale || bar.capacity), `${what}: ${bar.key} holds ${sum}, more than it can draw`);
          assert.equal(new Set(segments.map((s) => s.id)).size, segments.length, `${what}: ${bar.key} ids`);
          for (const s of segments) assert.ok(s.actor in ACTORS || s.actor === "reserve", `${what}: part ${s.actor}`);
        }
      }
      endings.add(run.events.map((e) => e.label).join("\n"));
    }
    // A film without a setting has one run.
    assert.ok(endings.size > 1 || !spec.controls.length, `${id}: changing a setting changes the run`);
  });
}

test("the System film's box holds the request example 47 builds, and its link says so", () => {
  assert.equal(films.system.source, "examples/47_system_prompt.py");
  assert.equal(films.system.shows, "the request it builds");
});
