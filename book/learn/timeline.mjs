// Shared timeline for authored lesson frames. A lesson chooses its own reading pace.
const escape = value => String(value).replace(/[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function timelinePlan(stages, { frameMs = 900 } = {}) {
  const offsets = stages.map((_, index) => stages.slice(0, index).reduce((sum, stage) => sum + stage.frames, 0));
  return { stages, offsets, end: offsets.at(-1) + stages.at(-1).frames - 1, frameMs };
}

export function timelineFrame(plan, position) {
  const index = Math.max(0, Math.min(plan.end, position));
  const stage = plan.offsets.findLastIndex(offset => offset <= index);
  return { stage, frame: index - plan.offsets[stage] };
}

// Each stage occupies the same track length, regardless of how many frames it contains.
export function timelinePosition(plan, position) {
  if (plan.end === 0) return 0;
  if (position >= plan.end) return plan.stages.length * 100;
  const { stage, frame } = timelineFrame(plan, position);
  const intervals = plan.stages[stage].frames - (stage === plan.stages.length - 1 ? 1 : 0);
  return (stage + frame / Math.max(1, intervals)) * 100;
}

export function timelineSeek(plan, value) {
  const total = plan.stages.length;
  if (value >= total * 100) return plan.end;
  const progress = Math.max(0, value) / 100;
  const stage = Math.floor(progress);
  const frames = plan.stages[stage].frames;
  const intervals = frames - (stage === total - 1 ? 1 : 0);
  return plan.offsets[stage] + Math.min(frames - 1, Math.round((progress - stage) * intervals));
}

const stepIcon = next => `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="${next ? "M12 3v10M4 4l4 4-4 4" : "M4 3v10M12 4 8 8l4 4"}"/></svg>`;

// The frame the figure stands on, and the last, as a clock reads: two digits each, so the readout keeps its width.
const frameCount = (at, end) => `${String(at + 1).padStart(2, "0")}<span>/${String(end + 1).padStart(2, "0")}</span>`;
export function timecode(root, at, end) {
  const output = root.querySelector("[data-timecode]");
  if (output) output.innerHTML = frameCount(at, end);
}

export function timelineMarkup(plan, currentStage = 0) {
  return `<footer class="tw-controls flow-timeline">
    <div class="flow-transport">
      <button type="button" class="button secondary" data-tw="frame-back" aria-label="Previous frame"
        title="Previous frame">${stepIcon(false)}</button>
      <button type="button" class="button primary" data-tw="play">Play</button>
      <button type="button" class="button secondary" data-tw="frame-next" aria-label="Next frame"
        title="Next frame">${stepIcon(true)}</button>
      <output class="flow-timecode" data-timecode aria-hidden="true">${frameCount(0, plan.end ?? 0)}</output>
    </div>
    <div class="flow-scrubber">
      <svg class="flow-timeline-guides" aria-hidden="true">${plan.stages.map((_, index) =>
        `<path data-time-guide="${index}"/>`).join("")}</svg>
      <div class="flow-track"><input type="range" min="0" max="${plan.stages.length * 100}" value="0" step="any"
        aria-label="Playback position"/>
        <div class="flow-marker-rail" aria-hidden="true">${plan.stages.map((_, index) =>
          `<span class="flow-time-mark" data-time-mark="${index}" style="--at:${index / plan.stages.length * 100}%"></span>`).join("")}</div>
      </div>
      <div class="flow-checkpoints" style="--tw-count:${plan.stages.length}">${plan.stages.map((stage, index) =>
        `<button type="button" data-tw-stage="${index}" aria-current="${index === currentStage ? "step" : "false"}"
          style="--point:${index / plan.stages.length}"><b>${index + 1}</b><strong>${escape(stage.name)}</strong>
        </button>`).join("")}<p class="flow-stage-now" aria-hidden="true">${escape(plan.stages[currentStage]?.name ?? "")}</p></div>
    </div>
  </footer>`;
}

// Stage labels sit directly below their marks; guides connect the dot to its numbered label.
export function mountTimelineGuides(root) {
  const panel = root.querySelector(".flow-scrubber");
  const svg = panel.querySelector(".flow-timeline-guides");
  const marks = [...panel.querySelectorAll("[data-time-mark]")];
  const numbers = [...panel.querySelectorAll("[data-tw-stage] > b")];
  const track = panel.querySelector(".flow-checkpoints");
  const stages = [...track.querySelectorAll("[data-tw-stage]")];
  const now = track.querySelector(".flow-stage-now");
  // A stage's number and name stand on one line while every name ends before the next number; where one would not,
  // every name stands under its number, in two lines at most. Where a name would still be cut, or a word of it be
  // wider than its button, the numbers stand alone and the current stage's name stands whole under them: a name is
  // shown whole or not at all. Each button keeps its name for a screen reader, and on hover once it is not shown.
  function fit() {
    track.classList.remove("is-stacked", "is-numbered");
    const crowded = stages.some((stage, index) => index > 0 &&
      stages[index - 1].getBoundingClientRect().right + 4 > stage.getBoundingClientRect().left);
    track.classList.toggle("is-stacked", crowded);
    // A name is cut when it wraps, runs past its button, is wider than the button's room, or runs into the next
    // name: a word wider than its button widens the name with it, and five stages on a phone leave a long word no room.
    const names = stages.map((stage) => stage.querySelector("strong"));
    const cut = crowded && (stages.some((stage, index) => {
      const name = names[index];
      const style = getComputedStyle(stage);
      const room = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return name.scrollHeight > name.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1
        || name.offsetWidth > room + 1;
    }) || names.some((name, index) => index > 0 && names[index - 1].getBoundingClientRect().right + 2 >
      name.getBoundingClientRect().left));
    track.classList.toggle("is-numbered", cut);
    for (const stage of stages) {
      if (cut) stage.title = stage.querySelector("strong").textContent;
      else stage.removeAttribute("title");
    }
  }
  function name() {
    const current = stages.find((stage) => stage.getAttribute("aria-current") === "step");
    now.textContent = current ? current.querySelector("strong").textContent : "";
  }
  function draw() {
    fit();
    const bounds = panel.getBoundingClientRect();
    svg.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);
    marks.forEach((mark, index) => {
      const from = mark.getBoundingClientRect(), to = numbers[index].getBoundingClientRect();
      const x1 = from.left + from.width / 2 - bounds.left, y1 = from.bottom - bounds.top;
      const x2 = to.left + to.width / 2 - bounds.left, y2 = to.top - bounds.top;
      svg.querySelector(`[data-time-guide="${index}"]`).setAttribute("d",
        `M${x1} ${y1}L${x2} ${y2}`);
    });
  }
  draw();
  name();
  const resize = new ResizeObserver(draw);
  resize.observe(panel);
  const watch = new MutationObserver(name);
  for (const stage of stages) watch.observe(stage, { attributes: true, attributeFilter: ["aria-current"] });
  return () => {
    resize.disconnect();
    watch.disconnect();
  };
}

// A figure says which of its stages it shows, by name, so that the code card under it can mark the lines that stage
// runs. It says so again only when the stage changes; `data-figure-stage` keeps the latest for a card mounted later.
export function announceStage(el, name) {
  if (!name || el.dataset.figureStage === name) return;
  el.dataset.figureStage = name;
  el.dispatchEvent(new CustomEvent("figure-stage", { bubbles: true, detail: { name } }));
}
