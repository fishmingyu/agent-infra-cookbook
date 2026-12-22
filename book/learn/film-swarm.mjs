import { child, plural, recorder } from "./film-kit.mjs";

const SWARM_CODE = [
  "def run(self, agent, task, items):  # run_swarm",
  "    self._check(agent, task, items)",
  "    while waiting and running() < max_running:",
  '        spawn(agent, task.replace("{item}", item))',
  "    # ...until every child it started stopped",
  "    for index, id in started.items():",
  "        results[index] = _result(wait(id))",
  '    return "\\n".join(_row(n, item, result) ...)',
];

// examples/51_agent_swarm.py: six July categories, in item order. A clerk takes `time` units; the hardware receipts
// are unreadable scans, so that clerk runs out of turns and fails.
export const ITEMS = [
  { item: "travel", time: 3, answer: "898.20 EUR" },
  { item: "meals", time: 2, answer: "171.60 EUR" },
  { item: "software", time: 5, answer: "178.00 EUR" },
  { item: "hardware", time: 2, error: "MaxTurnsExceeded" },
  { item: "training", time: 4, answer: "450.00 EUR" },
  { item: "office", time: 2, answer: "103.45 EUR" },
];
export const ANSWER = 2; // the parent reads the table and answers
export const REQUESTS = 2; // every clerk makes two requests; the hardware clerk ran out of turns at its second

// The schedule run_swarm keeps with `maxRunning` slots, which this film, the lesson's diagram and its knob
// (swarm-slots.mjs) all draw. Items start in item order while a slot is free, and the next item waiting takes the slot
// of the clerk that stops first; on a tie, the lower slot. Each lane is an item's slot, start and end; `table` is when
// the last clerk stops and the table is complete, `answer` when the parent has read it.
export function swarmSchedule(maxRunning) {
  const free = Array.from({ length: maxRunning }, (_, slot) => ({ slot, at: 0 }));
  const lanes = ITEMS.map(({ item, time, answer, error }, index) => {
    free.sort((a, b) => a.at - b.at || a.slot - b.slot);
    const { slot, at } = free.shift();
    free.push({ slot, at: at + time });
    return { item, index, slot, start: at, end: at + time, answer, error };
  });
  const table = Math.max(...lanes.map((lane) => lane.end));
  return {
    lanes, table, answer: table + ANSWER, requests: ITEMS.length * REQUESTS,
    waiting: lanes.filter((lane) => lane.start > 0).length,
    atOnce: Math.min(maxRunning, ITEMS.length),
  };
}

function swarmFilm({ maxRunning = 3 } = {}) {
  const plan = swarmSchedule(maxRunning);
  let t = 0;
  let requests = 0;
  const waiting = ITEMS.map((_, index) => index);
  const running = new Map(); // item index -> the time it ends
  const done = new Set();
  const slots = [];
  const table = ITEMS.map(({ item }) => null);
  const f = recorder(() => ({
    value: `t = ${t}`,
    label: "illustrative time units",
    detail: `${running.size} of ${maxRunning} running · ${plural(done.size, "row")} done`,
  }));
  f.bars.table = [];
  f.bars.slots = slots;
  // The table keeps a place for every item, in item order, whatever order the clerks finish in.
  const drawTable = () => {
    f.bars.table.splice(0, f.bars.table.length, ...ITEMS.map(({ item, error }, index) => !table[index]
      ? f.segment("reserve", item, 1)
      : f.segment(error ? "error" : "tool", `${item} · ${table[index]}`, 1)));
  };
  // Each slot is a clerk at work, hatched until it stops, or a free slot.
  const drawSlots = () => {
    const busy = [...running.keys()].map((index) => f.segment("tool", ITEMS[index].item, 1, { pending: true }));
    slots.splice(0, slots.length, ...busy, ...Array.from({ length: maxRunning - busy.length }, () => f.segment("reserve", "free", 1)));
  };
  const start = (note) => {
    while (waiting.length && running.size < maxRunning) {
      const index = waiting.shift();
      running.set(index, plan.lanes[index].end);
      drawSlots();
      f.event("runtime", `${running.size - 1} running < ${maxRunning} → start ${ITEMS[index].item}`, note(index), {
        ...child("running"),
        tag: "spawn",
        line: 3,
      });
    }
  };
  const finish = (index) => {
    t = running.get(index);
    // The items before this one whose clerks are still at work, in item order: their rows stay reserved above its row.
    const ahead = [...running.keys()].filter((other) => other < index).map((other) => ITEMS[other].item);
    running.delete(index);
    done.add(index);
    const { item, answer, error } = ITEMS[index];
    table[index] = error ? "error" : answer;
    drawSlots();
    drawTable();
    if (error) {
      f.event("error", `${item}: ${error}, 2 turns`, "Its receipts are unreadable scans. The clerk read them twice and ran out of turns: an error, not a crash.", {
        ...child("error"),
        tag: "clerk",
      });
    } else {
      const name = `${item[0].toUpperCase()}${item.slice(1)}`;
      f.event("tool", `${item} completed at t=${t} · ${answer}`, !ahead.length
        ? `Its answer takes row ${index + 1}, its item’s place in the table.`
        : ahead.length === 1
          ? `${name} finished before ${ahead[0]}. Its answer takes row ${index + 1}, and ${ahead[0]}’s row above it stays reserved.`
          : `${name} finished before ${ahead.slice(0, -1).join(", ")} and ${ahead.at(-1)}. Its answer takes row ${
            index + 1}, and their rows above it stay reserved.`, { ...child("completed"), tag: "clerk" });
    }
  };

  f.phase("You ask", "Six categories, one job each, and no job needs another’s answer.");
  f.event("you", "Total our July expenses by category.", "One question over six independent categories of receipts.", { seen: true });
  requests += 1;
  f.event("loop", "request #1 → parent · run_swarm offered", "The parent model writes the task once and lists the items.");
  f.event("model", 'tool_calls · run_swarm("clerk", task, 6 items)', "One call. The task holds {item} once, where each category goes.", {
    tag: "parent",
    line: 0,
  });
  f.event("runtime", "{item} once · 6 distinct items · checked", "The model’s arguments are checked before any clerk starts; a mistake here starts none.", {
    tag: "check",
    line: 1,
  });

  drawTable();
  drawSlots();
  f.phase("Fill the slots", `At most ${plural(maxRunning, "clerk")} at once, counting any child the parent started itself.`);
  start((index) => index === 0
    ? "Each clerk is a child with an empty Session. Its task is the template with travel in it."
    : waiting.length || running.size === maxRunning ? "Another slot, another item, in item order." : "The last free slot.");

  f.phase("A slot frees", maxRunning >= ITEMS.length
    ? "Every item had a slot from the start, so elapsed time is the slowest clerk’s."
    : "A stopped clerk frees its slot, and the next waiting item takes it.");
  while (running.size) {
    const [index] = [...running.entries()].sort(([a, x], [b, y]) => x - y || a - b)[0];
    finish(index);
    start(() => ITEMS[index].error
      ? "The failed clerk’s slot is free like any other. The swarm goes on."
      : "The freed slot goes to the next item that waits.");
  }

  f.phase("One table", `The table is complete when the longest lane ends, t=${plan.table}; the parent answers at t=${
    plan.answer}. The clerks make ${plan.requests} requests however many run at once.`);
  f.event("runtime", `wait(id) × 6 · ${plural(ITEMS.length, "row")} in item order`, "Each child is collected here, so no notice will report it again before the next request.", {
    tag: "swarm",
    line: 5,
  });
  f.event("tool", "[4] hardware: error: MaxTurnsExceeded", "A failed clerk is one row of the result. The call itself succeeds.", { line: 6 });
  f.event("session", "commit · assistant + 1 result", "The table is one tool result in the parent’s history, six short rows.", { size: "+2 msgs" });
  requests += 1;
  f.event("loop", `request #${requests} → parent · 4 messages`, "The parent reads the table, not the receipts.");
  f.event("model", `reading the table · t=${t} → ${plan.answer}`, "Reading the table is the parent’s own work. No number of slots shortens it.", {
    tag: "parent",
  });
  t = plan.answer;
  f.event("model", "5 categories total 1801.25 EUR; the hardware clerk failed.", `The answer at t=${t}: ${requests} parent requests and ${plan.requests} clerk requests.`, {
    tag: "parent",
    seen: true,
  });
  return { id: "swarm", code: SWARM_CODE, phases: f.phases };
}

export const film = {
  title: "Six Categories, One Table",
  source: "agent/ext/agents/swarm.py",
  bars: [
    { key: "table", label: "table · one row per item", capacity: 6, unit: "row" },
    { key: "slots", label: "slots · clerks at work", capacity: 6, unit: "slot" },
  ],
  controls: [{ key: "maxRunning", label: "max_running", options: [1, 3, 6].map((n) => ({ value: n, label: String(n) })) }],
  defaults: { maxRunning: 3 },
  build: swarmFilm,
};
