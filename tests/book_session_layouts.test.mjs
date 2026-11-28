import assert from "node:assert/strict";
import test from "node:test";
import { flowMarkup, flowStages, flowState } from "../book/learn/flow.mjs";

function rect(markup, id) {
  const match = markup.match(new RegExp(`data-part="${id}"[\\s\\S]*?style="left:([\\d.]+)px;top:([\\d.]+)px;`
    + 'width:([\\d.]+)px;height:([\\d.]+)px'));
  assert.ok(match, id);
  const [x, y, w, h] = match.slice(1).map(Number);
  return { x, y, w, h };
}
const inside = (item, box) => item.show && item.at[0] > box.x && item.at[0] < box.x + box.w
  && item.at[1] > box.y && item.at[1] < box.y + box.h;

for (const layout of ["overview", "expanded"]) test(`${layout} preserves commit order and an independent Report file`, () => {
  const markup = flowMarkup("sessions", { layout });
  for (const removed of ["overview", "detail"])
    assert.ok(!markup.includes(`data-part="${removed}"`));
  // The app's process holds the parts that run, and neither the Session store nor the file system.
  const app = rect(markup, "app");
  const within = (box) => box.x >= app.x && box.y >= app.y && box.x + box.w <= app.x + app.w && box.y + box.h <= app.y + app.h;
  for (const part of ["model", "loop", "tools", layout === "overview" ? "history" : "detailMemory"]) assert.ok(within(rect(markup, part)), part);
  for (const part of ["output", "detailStore", ...(layout === "overview" ? ["store"] : [])]) assert.ok(!within(rect(markup, part)), part);
  assert.ok(markup.includes(">App<"));
  const closed = flowState("sessions", 1, 0, { layout });
  assert.deepEqual([closed.down, closed.metrics.app], [["app"], ["exited", "bad"]]);
  assert.deepEqual(flowState("sessions", 2, 0, { layout }).down, []);
  assert.ok(markup.includes("File System") && markup.includes("session-document"));
  assert.ok(!markup.includes('class="flow-effect">Saved'));
  const context = rect(markup, "detailMemory"), session = rect(markup, "detailStore");
  const filesystem = rect(markup, "output"), loop = rect(markup, "loop");
  const stages = flowStages("sessions");
  const frames = stage => Array.from({ length: stages[stage].frames }, (_, frame) =>
    flowState("sessions", stage, frame, { layout }));
  const first = frames(0);
  // The Loop saves the exchange to Session; then a copy of each row rises from Session into Context.
  const written = first.findIndex(state => state.things.effect.show);
  const stored = first.findIndex(state => inside(state.things.keptCall, session));
  const copied = first.findIndex((state, at) => at > stored && state.things.call.show);
  const added = first.findIndex(state => inside(state.things.call, context));
  assert.ok(written < stored && stored < copied && copied < added);
  assert.ok(inside(first[written].things.effect, filesystem));
  assert.deepEqual(first[copied].things.call.at, first[copied].things.keptCall.at);
  assert.deepEqual(first[copied].things.result.at, first[copied].things.keptResult.at);
  // The line the save travels leaves the Loop and reaches the Session the layout draws.
  const save = markup.match(/data-edge="save"\s+d="M([\d.]+) ([\d.]+)V([\d.]+)H([\d.]+)"/);
  assert.ok(save && Number(save[1]) === loop.x + loop.w / 2 && Number(save[2]) === loop.y + loop.h);
  assert.ok(first.find(state => state.things.call.show).things.call.at[1] < context.y);
  assert.ok(first.find(state => state.things.result.show).things.result.at[1] < context.y);
  for (const state of [0, 1, 2].flatMap(frames)) for (const item of Object.values(state.things))
    assert.ok(item.at.every(Number.isFinite));
  for (const state of frames(2)) {
    assert.ok(!state.active.includes("execute") && !state.active.includes("write"));
    assert.deepEqual(state.things.effect, frames(1).at(-1).things.effect);
  }
  if (layout === "overview") {
    const smallContext = rect(markup, "history"), smallSession = rect(markup, "store");
    assert.ok(smallContext.y + smallContext.h / 2 > context.y + context.h / 2);
    assert.equal(smallSession.y + smallSession.h / 2, session.y + session.h / 2);
    assert.ok(smallContext.x > loop.x && filesystem.x < loop.x);
  } else {
    assert.ok(!markup.includes('data-part="history"') && !markup.includes('data-part="store"'));
    assert.ok(markup.includes("session-record-cylinder"));
    const read = markup.match(/data-edge="read"\s+d="M([\d.]+) ([\d.]+)H([\d.]+)"/);
    assert.ok(read);
    assert.equal(Number(read[1]), context.x);
    assert.equal(Number(read[3]), loop.x + loop.w);
  }
});

test("the course uses overview A without an explicit preview layout", () => {
  assert.equal(flowMarkup("sessions"), flowMarkup("sessions", { layout: "overview" }));
  assert.deepEqual(flowState("sessions", 2, 9), flowState("sessions", 2, 9, { layout: "overview" }));
});
