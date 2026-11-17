// A flow figure: a few parts of the runtime, the lines between them, and the things that travel those lines.
// It plays one run in stages. In each stage a thing moves, is changed or is stopped, so the reader sees what a
// part does to what passes it. The figure names parts and shows payloads; it carries no code and no sentences.
// It takes the film's place in the lessons listed in FLOWS.

const escape = (value) => String(value).replace(/[&<>"']/g,
  (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const arrow = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"' +
  ' aria-hidden="true"><path d="M3 8h10m-4-4 4 4-4 4"/></svg>';

// Small drawn marks, in the stroke the page's other icons use.
const mark = (d) => `<svg class="flow-mark" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor"
  stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const MARK = { stop: mark("M3 3l6 6M9 3l-6 6"), add: mark("M6 2.5v7M2.5 6h7") };

// A message in a request: its role chip, then a bar that stands for its text.
const ROLE_ACTOR = { user: "you", assistant: "model", system: "runtime", tool: "tool" };
const chip = (role) => `<span class="player-chip actor-${ROLE_ACTOR[role]}">${role}</span>`;
const message = (role) => `<span class="flow-row">${chip(role)}<i></i></span>`;

// Places on the stage, in its own units (800 by 370). A lane runs between the loop and one other part. A thing
// waits beside the part it left or is about to enter, so it never covers a part's name: HOME is inside the loop,
// NEAR beside it, GATE where the lesson's part stands, AHEAD beside the far part and AWAY inside it.
const HOME = 90, NEAR = 252, GATE = 400, AHEAD = 556, AWAY = 710;
const LANE = { response: 64, request: 130, call: 262, result: 314 };
const hidden = (...at) => ({ at, show: false });

// One run past the three places the loop calls a hook. What each hook does here is what such a hook is commonly
// for: adding what the application knows to the request, refusing a call, and cleaning a result. One stage per place.
const hooks = {
  title: "Three places a hook runs",
  size: [800, 370],
  parts: [
    { id: "loop", label: "Loop", box: [20, 24, 140, 322], ports: true },
    { id: "model", label: "Model client", box: [640, 24, 140, 132] },
    { id: "tools", label: "Tools", box: [640, 232, 140, 114] },
  ],
  // The lesson's part stands across three of the four lanes, with one gate where each crosses it.
  focus: { label: "Hooks", box: [356, 100, 88, 246], labelAt: 204 },
  gates: [
    { id: "g1", n: 1, at: [GATE, LANE.request] },
    { id: "g2", n: 2, at: [GATE, LANE.call] },
    { id: "g3", n: 3, at: [GATE, LANE.result] },
  ],
  lanes: [
    { label: "response", y: LANE.response, back: true },
    { label: "request", y: LANE.request },
    { label: "tool call", y: LANE.call },
    { label: "result", y: LANE.result, back: true },
  ],
  things: {
    // The request, as the loop builds it. `.has-line` opens the line the hook adds; `.is-second` shows the
    // messages a later request carries.
    request: `<div class="flow-card">${message("system")}<span class="flow-added"><span class="flow-row">${MARK.add}Prefers short answers.</span></span>
      ${message("user")}<span class="flow-row flow-later">${chip("assistant")}${chip("tool")}${chip("tool")}</span></div>`,
    // The model's reply: one message that carries two tool calls.
    reply: `<div class="flow-card">${message("assistant")}<span class="flow-row"><span class="flow-pill">write config.env</span></span>
      <span class="flow-row"><span class="flow-pill">read config.env</span></span></div>`,
    // A tool call. The one the hook stops never passes the gate: it goes back to the loop as its own result.
    write: `<span class="flow-pill">${MARK.stop}write config.env</span>`,
    read: `<span class="flow-pill">read config.env</span>`,
    // A result. `.is-masked` hides the secret in it.
    result: `<span class="flow-pill is-result">API_KEY=<span class="flow-secret">sk-4f2a91</span><span class="flow-masked">••••••</span></span>`,
  },
  // A stage is one place. `does` says, in a few words, what this hook does there; `gate` is its gate. Each frame
  // says where the things it mentions now are and how they look; the rest stay as they were. A frame with `gate`
  // is the moment the hook acts.
  stages: [
    {
      name: "Before a request",
      does: "adds a saved fact",
      gate: "g1",
      frames: [
        { request: { ...hidden(HOME, LANE.request), is: "" }, reply: hidden(AWAY, LANE.response), write: hidden(HOME, LANE.call),
          read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { request: { is: "has-line" }, gate: "g1" },
        { request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
        // The next request is built again from what is stored: the line is not in it until the hook adds it again.
        { request: { ...hidden(HOME, LANE.request), is: "is-second" } },
        { request: { at: [NEAR, LANE.request], show: true } },
        { request: { at: [GATE, LANE.request] } },
        { request: { is: "is-second has-line" }, gate: "g1" },
        { request: { at: [AHEAD, LANE.request] } },
        { request: hidden(AWAY, LANE.request) },
      ],
    },
    {
      name: "Before a tool call",
      does: "refuses a write to config.env",
      gate: "g2",
      frames: [
        { request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true },
          write: { ...hidden(HOME, LANE.call), is: "" }, read: hidden(HOME, LANE.call), result: hidden(AWAY, LANE.result) },
        { write: { at: [NEAR, LANE.call], show: true } },
        { write: { at: [GATE, LANE.call] } },
        { write: { is: "is-stopped" }, gate: "g2" },
        // The refusal is the call's result: it goes straight back to the loop.
        { write: { at: [NEAR, LANE.call] } },
        { write: hidden(HOME, LANE.call) },
        { read: { at: [NEAR, LANE.call], show: true } },
        { read: { at: [GATE, LANE.call] }, gate: "g2" },
        { read: { at: [AHEAD, LANE.call] } },
        { read: hidden(AWAY, LANE.call) },
      ],
    },
    {
      name: "After a tool call",
      does: "masks a secret in the result",
      gate: "g3",
      frames: [
        { request: hidden(HOME, LANE.request), reply: { at: [NEAR, LANE.response], show: true }, write: hidden(HOME, LANE.call),
          read: hidden(AWAY, LANE.call), result: { ...hidden(AWAY, LANE.result), is: "" } },
        { result: { at: [AHEAD, LANE.result], show: true } },
        { result: { at: [GATE, LANE.result] } },
        { result: { is: "is-masked" }, gate: "g3" },
        { result: { at: [NEAR, LANE.result] } },
        { result: hidden(HOME, LANE.result) },
      ],
    },
  ],
};

const FLOWS = { hooks };

export const hasFlow = (id) => id in FLOWS;

// How every thing stands after frame `to` of stage `stage`: the frames before it, applied in order.
export function flowState(id, stage, to) {
  const scene = FLOWS[id];
  const state = { gate: "", things: Object.fromEntries(Object.keys(scene.things).map((key) => [key, { at: [0, 0], show: false, is: "" }])) };
  scene.stages.forEach((part, s) => {
    part.frames.forEach((frame, f) => {
      if (s > stage || (s === stage && f > to)) return;
      state.gate = frame.gate || "";
      for (const [key, change] of Object.entries(frame)) if (key !== "gate") Object.assign(state.things[key], change);
    });
  });
  return state;
}

export const flowStages = (id) =>
  FLOWS[id].stages.map(({ name, does, gate, frames }) => ({ name, does, gate, frames: frames.length }));

const saved = {};

export function flowMarkup(id) {
  const scene = FLOWS[id];
  const [width, height] = scene.size;
  const at = saved[id] || 0;
  const [left, right] = [scene.parts[0].box[0] + scene.parts[0].box[2], scene.parts[1].box[0]];
  const lines = scene.lanes.map(({ y, back }) =>
    `<path d="M${back ? right : left} ${y}H${back ? left : right}" marker-end="url(#flow-head-${id})"/>`).join("");
  return `<section class="walkthrough flow" aria-label="${escape(scene.title)}" tabindex="-1">
    <header class="tw-head"><h2>${escape(scene.title)}</h2><span>Scripted run</span></header>
    <nav class="tw-stages flow-places" style="--tw-count:${scene.stages.length}" aria-label="Where the hook runs">${
      // A tab is a place: the number on its gate in the figure, the place's name, and what this hook does there.
      scene.stages.map((stage, index) => {
        const gate = scene.gates.find((item) => item.id === stage.gate);
        return `<button type="button" data-tw-stage="${index}" aria-current="${index === at ? "step" : "false"}">
          <b class="flow-n">${gate.n}</b><strong>${escape(stage.name)}</strong><small>${escape(stage.does)}</small></button>`;
      }).join("")}</nav>
    <div class="flow-viewport"><div class="flow-stage" style="width:${width}px;height:${height}px">
      ${scene.parts.map(({ id: part, label, box: [x, y, w, h], ports }) =>
        `<div class="flow-part" data-part="${part}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${escape(label)}${
          // The loop names its four lines where they leave it, so a passing thing never covers a name.
          ports ? scene.lanes.map(({ label: lane, y: at }) =>
            `<span class="flow-lane" style="top:${at - y}px">${escape(lane)}</span>`).join("") : ""}</div>`).join("")}
      <div class="flow-part is-focus" style="left:${scene.focus.box[0]}px;top:${scene.focus.box[1]}px;width:${
        scene.focus.box[2]}px;height:${scene.focus.box[3]}px"><span style="top:${scene.focus.labelAt - scene.focus.box[1]}px">${
        escape(scene.focus.label)}</span></div>
      <svg class="flow-lines" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        <defs><marker id="flow-head-${id}" viewBox="0 0 10 10" markerWidth="8" markerHeight="8" refX="9.5" refY="5"
          orient="auto" markerUnits="userSpaceOnUse"><path d="M0 1L10 5L0 9Z"/></marker></defs>
        ${lines}</svg>
      ${scene.gates.map(({ id: gate, n, at: [x, y] }) =>
        `<span class="flow-gate flow-n" data-gate="${gate}" style="left:${x}px;top:${y}px">${n}</span>`).join("")}
      ${Object.entries(scene.things).map(([key, body]) => `<div class="flow-thing" data-thing="${key}">${body}</div>`).join("")}
    </div></div>
    <footer class="tw-controls"><button type="button" class="button" data-tw="back">Previous</button>
      <button type="button" class="button" data-tw="play">Play</button><span data-tw-count></span>
      <button type="button" class="button primary" data-tw="next">Next ${arrow}</button></footer>
  </section>`;
}

const STEP = 900; // milliseconds a frame is held before the next one starts

export function mountFlow(root, id) {
  const el = root.querySelector(".flow");
  if (!el) return;
  const stages = flowStages(id);
  const last = stages.length - 1;
  let stage = saved[id] || 0, frame = 0, timer = 0, through = false;

  // A column a little narrower than the stage shrinks it; a much narrower one scrolls it sideways instead.
  function fit() {
    const room = el.querySelector(".flow-viewport").clientWidth - 40;
    el.querySelector(".flow-stage").style.zoom = Math.max(0.8, Math.min(1, room / FLOWS[id].size[0]));
  }

  // `moving` lets the things travel to their new places; without it they are set there at once.
  function paint(moving) {
    const state = flowState(id, stage, frame);
    el.querySelector(".flow-stage").classList.toggle("is-moving", moving);
    for (const [key, { at: [x, y], show, is }] of Object.entries(state.things)) {
      const thing = el.querySelector(`[data-thing="${key}"]`);
      thing.style.setProperty("--x", `${x}px`);
      thing.style.setProperty("--y", `${y}px`);
      thing.className = `flow-thing ${is}${show ? " is-shown" : ""}`;
    }
    el.querySelectorAll("[data-gate]").forEach((gate) => {
      gate.classList.toggle("is-own", gate.dataset.gate === stages[stage].gate);
      gate.classList.toggle("is-active", gate.dataset.gate === state.gate);
    });
    el.querySelectorAll("[data-tw-stage]").forEach((button, index) => {
      button.setAttribute("aria-current", index === stage ? "step" : "false");
    });
    el.querySelector('[data-tw="back"]').disabled = stage === 0;
    el.querySelector("[data-tw-count]").textContent = `${stage + 1} / ${last + 1}`;
    el.querySelector('[data-tw="next"]').innerHTML = stage === last ? `Start again ${arrow}` : `Next ${arrow}`;
    el.querySelector('[data-tw="play"]').textContent = through ? "Pause" : stage === last ? "Replay" : "Play";
  }

  function stop() { clearTimeout(timer); through = false; }
  // A stage always plays itself to its end; `through` carries on into the stages after it.
  function tick() {
    if (!el.isConnected) return stop();
    if (frame < stages[stage].frames - 1) frame += 1;
    else if (through && stage < last) { stage += 1; frame = 0; }
    else { stop(); paint(true); return; }
    saved[id] = stage;
    paint(true);
    timer = setTimeout(tick, STEP);
  }
  function enter(to, keepGoing = false) {
    clearTimeout(timer);
    stage = to; frame = 0; through = keepGoing;
    saved[id] = stage;
    fit();
    paint(false);
    timer = setTimeout(tick, 450);
  }
  el.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !el.contains(button)) return;
    if (button.dataset.tw === "play") return through ? (stop(), paint(false)) : enter(stage === last ? 0 : stage, true);
    if (button.hasAttribute("data-tw-stage")) enter(Number(button.dataset.twStage));
    else if (button.dataset.tw === "next") enter(stage === last ? 0 : stage + 1);
    else if (button.dataset.tw === "back") enter(Math.max(0, stage - 1));
  });
  el.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    enter(Math.max(0, Math.min(last, stage + (event.key === "ArrowRight" ? 1 : -1))));
  });
  // The page opens on the stage as it starts, and plays when the reader asks.
  fit();
  paint(false);
  return stop;
}
