import { lessonDiagrams } from "./lesson-diagram-content.mjs";
import { mountDiagramMotion } from "./lesson-diagram-motion.mjs";
import { lessonDiagramScene } from "./lesson-diagram-scenes.mjs";
import { emphasis } from "./predict.mjs";
import { mountTimelineGuides, timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek } from "./timeline.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const positions = new Map();
const planFor = diagram => timelinePlan(diagram.stages.map(stage => ({
  name: stage.name, frames: stage.frames.length,
})), { frameMs: diagram.frameMs ?? 1850 });

export const hasLessonDiagram = id => Object.hasOwn(lessonDiagrams, id);

export function lessonDiagramState(id, position) {
  const diagram = lessonDiagrams[id];
  const frames = diagram.stages.flatMap(stage => stage.frames);
  const index = Math.max(0, Math.min(frames.length - 1, position));
  const cells = Object.fromEntries(diagram.cells.map(cell => [cell.id, { status: "", tone: "idle", detail: cell.detail }]));
  for (const frame of frames.slice(0, index + 1)) {
    for (const [key, { status, tone, detail }] of Object.entries(frame.changes)) {
      cells[key] = { status, tone, detail: detail ?? cells[key].detail };
    }
  }
  const { caption, links, changes, time, transfer } = frames[index];
  return { caption, links, time, transfer, cells, changed: Object.keys(changes) };
}

export function lessonDiagramMarkup(id) {
  const diagram = lessonDiagrams[id];
  const position = positions.get(id) ?? 0;
  const plan = planFor(diagram);
  const current = lessonDiagramState(id, position);
  const { stage } = timelineFrame(plan, position);
  return `<section class="walkthrough lesson-diagram" data-lesson-diagram="${id}" aria-labelledby="lesson-diagram-title" tabindex="0">
    <header class="tw-head"><h2 id="lesson-diagram-title">${escape(diagram.title)}</h2></header>
    <div class="lesson-diagram-scroll">${lessonDiagramScene(id, diagram, current)}</div>
    <div class="lesson-diagram-caption" aria-live="polite"><p>${emphasis(current.caption)}</p></div>
    ${timelineMarkup(plan, stage)}
  </section>`;
}

export function mountLessonDiagram(root, id) {
  const el = root.querySelector("[data-lesson-diagram]");
  const canvas = el.querySelector(".diagram-scene");
  const diagram = lessonDiagrams[id];
  const plan = planFor(diagram);
  const cellNodes = new Map([...el.querySelectorAll("[data-cell]")].map(node => [node.dataset.cell, node]));
  const stageNodes = [...el.querySelectorAll("[data-tw-stage]")];
  const marks = [...el.querySelectorAll("[data-time-mark], [data-time-guide]")];
  const caption = el.querySelector(".lesson-diagram-caption p");
  const input = el.querySelector("input[type=range]");
  const play = el.querySelector('[data-tw="play"]');
  const previous = el.querySelector('[data-tw="frame-back"]');
  const next = el.querySelector('[data-tw="frame-next"]');
  const linkNodes = [...el.querySelectorAll("[data-link]")];
  const playhead = el.querySelector(".diagram-time-cursor");
  const overlap = el.querySelector(".diagram-overlap");
  const score = el.querySelector("[data-score-meter]");
  const ticks = [...el.querySelectorAll("[data-diagram-tick]")];
  const motion = mountDiagramMotion(canvas, cellNodes);
  let position = positions.get(id) ?? 0;
  let timer = null;
  let dueAt = 0;
  const firstHold = 720;
  let remaining = position === 0 ? firstHold : plan.frameMs;
  let current = lessonDiagramState(id, position);

  function paint() {
    const { stage, frame } = timelineFrame(plan, position);
    const { caption: text, cells, links, time } = current;
    if (caption.dataset.position !== String(position)) {
      caption.innerHTML = emphasis(text);
      caption.dataset.position = position;
    }
    for (const [key, cell] of cellNodes) {
      const { status, tone, detail } = cells[key];
      cell.dataset.tone = tone;
      cell.querySelector(".diagram-status > span").textContent = status;
      cell.querySelector(".diagram-detail").textContent = detail;
    }
    linkNodes.forEach((node, index) => {
      const active = links.includes(index);
      node.classList.toggle("is-current", active);
      node.setAttribute("marker-end", `url(#lesson-diagram-${id}-${active ? "active" : "rest"})`);
    });
    if (playhead) {
      playhead.style.setProperty("--time", (time / diagram.columns * 100) + "%");
      overlap.classList.toggle("is-visible", id === "async" && time >= 5);
      for (const [index, tick] of ticks.entries()) tick.classList.toggle("is-current", index === time);
    }
    if (score) score.hidden = !cells.scored.status;
    stageNodes.forEach((node, index) => node.setAttribute("aria-current", index === stage ? "step" : "false"));
    for (const node of marks) node.classList.toggle("is-current", Number(node.dataset.timeMark ?? node.dataset.timeGuide) === stage);
    input.value = timelinePosition(plan, position);
    input.setAttribute("aria-valuetext", `${plan.stages[stage].name}, frame ${frame + 1} of ${plan.stages[stage].frames}`);
    previous.disabled = position === 0;
    next.disabled = position === plan.end;
    paintPlay();
  }

  function paintPlay() {
    play.textContent = timer !== null ? "Pause" : position === plan.end ? "Replay" : "Play";
  }

  function seek(to, animate = false) {
    motion.clear();
    const before = current;
    position = Math.max(0, Math.min(plan.end, to));
    positions.set(id, position);
    current = lessonDiagramState(id, position);
    paint();
    if (animate) motion.enter(before, current, diagram);
  }

  function pause() {
    if (timer === null) return;
    remaining = Math.max(0, dueAt - performance.now());
    clearTimeout(timer);
    timer = null;
    motion.pause();
    paintPlay();
  }

  function tick() {
    const at = position + 1;
    timer = null;
    if (at < plan.end) schedule(plan.frameMs);
    seek(at, true);
  }

  function schedule(delay) {
    remaining = delay;
    dueAt = performance.now() + delay;
    timer = setTimeout(tick, delay);
  }

  function togglePlayback() {
    if (timer !== null) return pause();
    if (position === plan.end) {
      seek(0);
      remaining = firstHold;
    }
    motion.resume();
    schedule(remaining);
    paintPlay();
  }

  function manualSeek(to, animate = false) {
    clearTimeout(timer);
    timer = null;
    seek(to, animate);
    remaining = position === 0 ? firstHold : plan.frameMs;
  }

  el.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button === play) togglePlayback();
    else if (button === previous) manualSeek(position - 1);
    else if (button === next) manualSeek(position + 1, true);
    else if (button.hasAttribute("data-tw-stage")) manualSeek(plan.offsets[Number(button.dataset.twStage)]);
  });
  input.addEventListener("input", () => manualSeek(timelineSeek(plan, Number(input.value))));
  el.addEventListener("keydown", event => {
    if (event.target !== input && event.target !== el) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") manualSeek(0);
    else if (event.key === "End") manualSeek(plan.end);
    else manualSeek(position + (["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : -1));
  });

  function hide() {
    if (timer !== null) pause();
    else if (motion.active) motion.clear();
  }
  const offscreen = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) hide(); });
  offscreen.observe(el);
  const visibility = () => { if (document.hidden) hide(); };
  document.addEventListener("visibilitychange", visibility);

  let resize;
  if (linkNodes.length) {
    const drawLinks = () => {
      const box = canvas.getBoundingClientRect();
      diagram.links.forEach(([from, to], index) => {
        const a = cellNodes.get(from).getBoundingClientRect(), b = cellNodes.get(to).getBoundingClientRect();
        const forward = b.left > a.right;
        const x1 = (forward ? a.right + 3 : a.left - 3) - box.left, y1 = a.top - box.top + a.height / 2;
        const x2 = (forward ? b.left - 3 : b.right + 3) - box.left;
        const sourceShift = id === "planning" ? (index === 0 ? -16 : 16) : 0;
        const y2 = b.top - box.top + b.height / 2 + sourceShift;
        linkNodes[index].setAttribute("d", `M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${x2}`);
      });
    };
    resize = new ResizeObserver(drawLinks);
    resize.observe(canvas);
    drawLinks();
  }
  const releaseGuides = mountTimelineGuides(el);
  paint();
  return () => {
    clearTimeout(timer);
    motion.dispose();
    offscreen.disconnect();
    resize?.disconnect();
    document.removeEventListener("visibilitychange", visibility);
    releaseGuides();
  };
}
