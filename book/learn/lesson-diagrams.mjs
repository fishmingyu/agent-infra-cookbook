import { lessonDiagrams } from "./lesson-diagram-content.mjs";
import { mountDiagramMotion } from "./lesson-diagram-motion.mjs";
import { lessonDiagramScene } from "./lesson-diagram-scenes.mjs";
import { emphasis } from "./text.mjs";
import { announceStage, mountTimelineGuides, timecode, timelineFrame, timelineMarkup, timelinePlan, timelinePosition, timelineSeek }
  from "./timeline.mjs";

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const positions = new Map();
const planFor = diagram => timelinePlan(diagram.stages.map(stage => ({
  name: stage.name, frames: stage.frames.length,
})), { frameMs: diagram.frameMs ?? 1850 });

export function lessonDiagramState(id, position) {
  const diagram = lessonDiagrams[id];
  const frames = diagram.stages.flatMap(stage => stage.frames);
  const index = Math.max(0, Math.min(frames.length - 1, position));
  const cells = Object.fromEntries(diagram.cells.map(cell => [cell.id, { status: "", tone: "idle", detail: cell.detail }]));
  for (const frame of frames.slice(0, index + 1)) {
    for (const [key, update] of Object.entries(frame.changes)) {
      Object.assign(cells[key], update, { detail: update.detail ?? cells[key].detail });
    }
    if (frame.time !== undefined) {
      for (const { id: key, column, span } of diagram.cells) {
        const cell = cells[key];
        if (cell.tone === "idle") continue;
        // A second schedule starts its own clock. Keep the finished first schedule for comparison.
        cell.elapsed = Math.max(cell.elapsed ?? 0, Math.min(1, (frame.time - column) / span));
      }
    }
  }
  const { caption, during, links, changes, time, transfers, sequence, hold } = frames[index];
  return { position: index, caption, during, links, time, transfers, sequence, hold, cells, changed: Object.keys(changes) };
}

export function lessonDiagramMarkup(id) {
  const diagram = lessonDiagrams[id];
  const position = positions.get(id) ?? 0;
  const plan = planFor(diagram);
  const current = lessonDiagramState(id, position);
  const { stage } = timelineFrame(plan, position);
  // A diagram with a `subtitle` stands under a heading of its own, outside the card; the card holds the figure alone.
  const title = `<h2 id="lesson-diagram-title">${escape(diagram.title)}</h2>`;
  // The line that says what is happening, read out as it changes, over every line the figure says, laid unseen in
  // one cell so the foot is as tall as the longest and keeps its height from step to step.
  const said = [...new Set(diagram.stages.flatMap(({ frames }) => frames.flatMap(({ caption, during }) =>
    during ? [caption, during] : [caption])))];
  const now = `<div class="flow-said-now"><p aria-live="polite">${emphasis(current.caption)}</p>${
    said.map(text => `<p aria-hidden="true">${emphasis(text)}</p>`).join("")}</div>`;
  const figure = `<section class="walkthrough lesson-diagram${diagram.subtitle ? " has-outside-title" : ""}" data-lesson-diagram="${id}"
    aria-labelledby="lesson-diagram-title" tabindex="0">
    ${diagram.subtitle ? "" : `<header class="tw-head is-ruled">${title}</header>`}
    <div class="lesson-diagram-scroll">${lessonDiagramScene(id, diagram, current, stage)}</div>
    <div class="flow-foot${diagram.footRule ? " is-ruled" : ""}"><div class="flow-step-said">${now}</div></div>
    ${timelineMarkup(plan, stage)}
  </section>`;
  return diagram.subtitle ? `<div class="figure-block"><div class="lead-heading figure-heading">${title}<p>${
    escape(diagram.subtitle)}</p></div>${figure}</div>` : figure;
}

export function mountLessonDiagram(root, id) {
  const el = root.querySelector("[data-lesson-diagram]");
  const canvas = el.querySelector(".diagram-scene");
  const diagram = lessonDiagrams[id];
  const plan = planFor(diagram);
  const cellNodes = new Map([...el.querySelectorAll("[data-cell]")].map(node => [node.dataset.cell, node]));
  const stageNodes = [...el.querySelectorAll("[data-tw-stage]")];
  const marks = [...el.querySelectorAll("[data-time-mark], [data-time-guide]")];
  const caption = el.querySelector(".flow-said-now > p[aria-live]");
  const input = el.querySelector("input[type=range]");
  const play = el.querySelector('[data-tw="play"]');
  const previous = el.querySelector('[data-tw="frame-back"]');
  const next = el.querySelector('[data-tw="frame-next"]');
  const linkNodes = [...el.querySelectorAll("[data-link]")];
  const playhead = el.querySelector(".diagram-time-cursor");
  const ticks = [...el.querySelectorAll("[data-diagram-tick]")];
  const motion = mountDiagramMotion(canvas, cellNodes, settleReducedMotion);
  // The frame stays readable after the movement and while the caption is read.
  const holdFor = text => Math.max(plan.frameMs, 350 + text.split(/\s+/).length * 230);
  let position = positions.get(id) ?? 0;
  let timer = null;
  let dueAt = 0;
  let current = lessonDiagramState(id, position);
  let remaining = holdFor(current.caption);
  let finished = position === plan.end;
  let awaitingEvidence = false;

  function showCaption(text) {
    caption.innerHTML = emphasis(text);
    caption.dataset.position = position;
  }

  function markTime(time) {
    for (const [index, tick] of ticks.entries()) {
      tick.classList.toggle("is-current", index === time);
      tick.setAttribute("aria-current", index === time ? "time" : "false");
    }
  }

  function paint() {
    const { stage, frame } = timelineFrame(plan, position);
    const { cells, links, time } = current;
    canvas.dataset.frame = position;
    canvas.dataset.stage = stage;
    announceStage(el, plan.stages[stage].name);
    for (const [key, cell] of cellNodes) {
      const { status, tone, detail, elapsed, coverage } = cells[key];
      cell.dataset.tone = tone;
      if (cell.hasAttribute("data-reveal")) cell.setAttribute("aria-hidden", String(tone === "idle"));
      if (playhead) cell.style.setProperty("--elapsed", elapsed ?? 0);
      if (coverage !== undefined) cell.style.setProperty("--coverage", coverage);
      else if (cell.style.getPropertyValue("--coverage")) cell.style.removeProperty("--coverage");
      const label = cell.querySelector(".diagram-status > span");
      const description = cell.querySelector(".diagram-detail");
      if (label.textContent !== status) label.textContent = status;
      if (description.textContent !== detail) description.textContent = detail;
    }
    linkNodes.forEach((node, index) => {
      const active = links.includes(index);
      // In a figure that grows, a line stands only once both its ends do, and one to a refused end is a failure's.
      const [, to] = diagram.links[index];
      if (diagram.grows) {
        node.classList.toggle("is-unseen", cells[to].tone === "idle");
        node.classList.toggle("is-refused", cells[to].tone === "bad");
      }
      node.classList.toggle("is-current", active);
      node.setAttribute("marker-end", `url(#lesson-diagram-${id}-${active ? "active" : "rest"})`);
    });
    if (playhead) {
      playhead.style.setProperty("--time", (time / diagram.columns * 100) + "%");
      markTime(time);
    }
    stageNodes.forEach((node, index) => node.setAttribute("aria-current", index === stage ? "step" : "false"));
    for (const node of marks) node.classList.toggle("is-current", Number(node.dataset.timeMark ?? node.dataset.timeGuide) === stage);
    input.value = timelinePosition(plan, position);
    input.style.setProperty("--fill", `${input.value / input.max * 100}%`);
    input.setAttribute("aria-valuetext", `${plan.stages[stage].name}, frame ${frame + 1} of ${plan.stages[stage].frames}`);
    timecode(el, position, plan.end);
    previous.disabled = position === 0;
    next.disabled = position === plan.end;
    paintPlay();
  }

  function paintPlay() {
    play.textContent = timer !== null ? "Pause" : finished ? "Replay" : "Play";
    el.dataset.playing = String(timer !== null);
  }

  function seek(to, animate = false) {
    motion.clear();
    const before = current;
    position = Math.max(0, Math.min(plan.end, to));
    positions.set(id, position);
    current = lessonDiagramState(id, position);
    canvas.dataset.settled = String(!animate);
    paint();
    const evidenceAt = animate ? motion.enter(before, current, diagram) : 0;
    awaitingEvidence = evidenceAt > 0;
    canvas.dataset.settled = String(!awaitingEvidence);
    if (awaitingEvidence && before.time !== current.time) markTime(null);
    if (!awaitingEvidence) showCaption(current.caption);
    else if (current.during) showCaption(current.during);
    const cueWords = awaitingEvidence && current.during ? current.during.split(/\s+/).length : 0;
    return Math.max(evidenceAt, cueWords * 220);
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
    timer = null;
    if (awaitingEvidence) {
      awaitingEvidence = false;
      canvas.dataset.settled = "true";
      markTime(current.time);
      showCaption(current.caption);
      schedule(holdFor(current.caption));
      return;
    }
    if (position === plan.end) {
      finished = true;
      paintPlay();
      return;
    }
    const evidenceAt = seek(position + 1, true);
    schedule(evidenceAt || holdFor(current.caption));
  }

  function schedule(delay) {
    remaining = delay;
    dueAt = performance.now() + delay;
    timer = setTimeout(tick, delay);
    paintPlay();
  }

  function settleReducedMotion() {
    if (!awaitingEvidence) return;
    awaitingEvidence = false;
    canvas.dataset.settled = "true";
    markTime(current.time);
    showCaption(current.caption);
    remaining = holdFor(current.caption);
    if (timer !== null) {
      clearTimeout(timer);
      schedule(remaining);
    }
  }

  function togglePlayback() {
    if (timer !== null) return pause();
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      const inset = parseFloat(getComputedStyle(el).scrollMarginTop);
      const bounds = el.getBoundingClientRect();
      if (bounds.top < inset || bounds.bottom > innerHeight) {
        window.scrollBy({ top: bounds.top - inset, behavior: "instant" });
      }
    });
    if (finished) {
      finished = false;
      seek(0);
      remaining = holdFor(current.caption);
    }
    motion.resume();
    schedule(remaining);
  }

  function manualSeek(to) {
    clearTimeout(timer);
    timer = null;
    finished = to >= plan.end;
    seek(to);
    remaining = holdFor(current.caption);
  }

  el.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button === play) togglePlayback();
    else if (button === previous) manualSeek(position - 1);
    else if (button === next) manualSeek(position + 1);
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
    pause();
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
