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

test("a chip names you and the model by the role of their messages, and the loop as the app", () => {
  assert.deepEqual([ACTORS.you, ACTORS.model, ACTORS.tool, ACTORS.loop], ["user", "assistant", "tool", "app"]);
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
  assert.deepEqual([films.messages.source, films.messages.lines], ["examples/66_message_history.py", [32, 42]]);
  const loop = events("loop");
  assert.equal(loop.code[0], "for turn in range(max_turns):");
  assert.match(loop.phases.at(-1).takeaway, /3 requests: max_turns only caps the count, and the replies decide it\./);
  assert.match(events("loop", { task: "hello" }).phases.at(-1).takeaway, /1 request: max_turns only caps the count/);
  const card = curriculum.lessons.find((lesson) => lesson.id === "loop").codeSteps["Request 3 · the answer"];
  assert.equal(card[0], "for turn in range(1, self.max_turns + 1):");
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
      assert.ok(run.code.length >= 3 && run.code.length <= 8, `${where}: code has 3 to 8 lines`);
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
