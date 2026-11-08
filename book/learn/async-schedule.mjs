// A discrete-event teaching model, not a latency benchmark or a provider emulator.
export const asyncDefaults = {
  htmlTime: 6,
  summarizeDecode: 6,
  fetchTime: 6,
  prefill: 1,
  turnOverhead: 0.5,
  turnBatch: 2,
  order: "save-first",
  focus: "turn",
};

export function asyncTasks(settings = {}) {
  const p = { ...asyncDefaults, ...settings };
  return [
    { id: "html", label: "Read HTML", decode: 2, execute: +p.htmlTime, needs: [], color: "#91c3f6" },
    { id: "xls", label: "Read XLS", decode: 2, execute: 4, needs: [], color: "#e0b67b" },
    { id: "style", label: "Read style", decode: 2, execute: 3, needs: [], color: "#abca8c" },
    { id: "pdf", label: "Summarize / save", decode: +p.summarizeDecode, execute: 4, needs: ["html"], color: "#c6b1f0" },
    { id: "contacts", label: "Fetch contacts", decode: 2, execute: +p.fetchTime, needs: ["xls"], color: "#f2a6ab" },
    { id: "send", label: "Send", decode: 2, execute: 1, needs: ["pdf", "style", "contacts"], color: "#78d1c0" },
  ];
}

const union = (intervals) => {
  const merged = [];
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (merged.length && start <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], end);
    else merged.push([start, end]);
  }
  return merged;
};

function parameters(settings) {
  const p = { ...asyncDefaults, ...settings };
  if (
    ![p.htmlTime, p.summarizeDecode, p.fetchTime, p.prefill, p.turnOverhead].every(
      (value) => Number.isFinite(+value) && +value >= 0,
    ) ||
    !Number.isInteger(+p.turnBatch) ||
    +p.turnBatch < 1
  )
    throw new Error("Timing must be finite and nonnegative; turnBatch must be positive.");
  return p;
}

function schedule(mode, p) {
  const tasks = asyncTasks(p);
  const order =
    p.order === "fetch-first"
      ? ["html", "xls", "style", "contacts", "pdf", "send"]
      : ["html", "xls", "style", "pdf", "contacts", "send"];
  const submitted = new Set(),
    visible = new Set();
  const llm = [],
    executor = [],
    deliveries = [],
    barriers = [];
  let time = 0,
    requests = 0;

  function inference(kind, duration, task = null) {
    if (duration > 0) llm.push({ kind, task, start: time, end: time + duration });
    time += duration;
  }
  function receive() {
    // Snapshot once at a safe boundary. Arrivals during this prefill wait for the next boundary.
    const ready = executor
      .filter((e) => e.end <= time && !visible.has(e.task))
      .sort((a, b) => a.end - b.end || order.indexOf(a.task) - order.indexOf(b.task));
    for (const result of ready) {
      const start = time;
      inference("prefill", +p.prefill, result.task);
      visible.add(result.task);
      deliveries.push({ task: result.task, completed: result.end, start, end: time });
    }
  }
  function dispatch(task, start) {
    submitted.add(task.id);
    executor.push({ task: task.id, start, end: start + task.execute });
  }
  while (visible.size < tasks.length) {
    receive();
    if (visible.size === tasks.length) break;
    const ready = tasks
      .filter((task) => !submitted.has(task.id) && task.needs.every((id) => visible.has(id)))
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    if (!ready.length) {
      const outstanding = executor.filter((e) => !visible.has(e.task));
      time = Math.max(time, Math.min(...outstanding.map((e) => e.end)));
      continue;
    }
    const count = mode === "parallel" ? ready.length : mode === "turn" ? +p.turnBatch : 1;
    const batch = ready.slice(0, count);
    if (mode !== "token" || requests === 0) inference("request", +p.turnOverhead);
    requests += mode === "token" && requests ? 0 : 1;
    for (const task of batch) {
      inference("decode", task.decode, task.id);
      if (mode === "token") dispatch(task, time);
    }
    if (mode !== "token") for (const task of batch) dispatch(task, time);
    if (mode === "sync" || mode === "parallel") {
      const end = Math.max(...executor.filter((e) => batch.some((task) => task.id === e.task)).map((e) => e.end));
      barriers.push({ start: time, end, tasks: batch.map((task) => task.id) });
      time = end;
    }
  }
  const lanes = [];
  for (const event of [...executor].sort((a, b) => a.start - b.start)) {
    let lane = lanes.findIndex((end) => end <= event.start);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = event.end;
    event.lane = lane;
  }
  const decode = llm.filter((e) => e.kind === "decode");
  const active = union(executor.map((e) => [e.start, e.end]));
  let hidden = 0;
  for (const [start, end] of active)
    for (const e of decode) {
      hidden += Math.max(0, Math.min(end, e.end) - Math.max(start, e.start));
    }
  return {
    mode,
    tasks,
    llm,
    executor,
    deliveries,
    barriers,
    total: time,
    requests,
    idle: time - llm.reduce((sum, e) => sum + e.end - e.start, 0),
    hidden,
    lanes: lanes.length,
    executorActive: active.map(([start, end]) => ({ start, end })),
  };
}

export function compareAsync(settings = {}) {
  const p = parameters(settings);
  return ["sync", "parallel", "token", "turn"].map((mode) => schedule(mode, p));
}

export function asyncSchedule(mode, settings = {}) {
  if (!["sync", "parallel", "token", "turn"].includes(mode)) throw new Error(`Unknown execution mode: ${mode}`);
  return schedule(mode, parameters(settings));
}
