import { enterEvidenceMotion } from "./lesson-evidence-motion.mjs";
import { enterWorkMotion } from "./lesson-work-motion.mjs";

const ARRIVE = "cubic-bezier(0.16, 1, 0.3, 1)";
const TRAVEL = "cubic-bezier(0.32, 0, 0.22, 1)";
const MS_PER_CLOCK_UNIT = 300;

// The settled frame owns the content. These effects expose the changes between two successive
// frames and can stop at the same moment as playback, even in the middle of a transfer.
export function mountDiagramMotion(scene, cells, settleReducedMotion) {
  const overlay = scene.querySelector(".diagram-motions");
  const cursor = scene.querySelector(".diagram-time-cursor");
  const order = scene.querySelector(".recovery-effect-line > i");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const running = new Set();

  function animate(node, keyframes, duration, { delay = 0, easing = ARRIVE, finish = () => {} } = {}) {
    const effect = node.animate(keyframes, { duration, delay, fill: "both", easing });
    running.add(effect);
    const clean = () => { running.delete(effect); finish(); };
    effect.finished.then(() => { effect.cancel(); clean(); }, clean);
  }

  function clear() {
    for (const effect of running) effect.cancel();
    running.clear();
    overlay.replaceChildren();
  }

  function transfer({ from, to, fromAnchor, toAnchor, text, tone, via }, delay, state) {
    const bounds = scene.getBoundingClientRect();
    const anchor = (cellId, part) => {
      const child = part && cells.get(cellId).querySelector(`[data-anchor="${CSS.escape(part)}"]`);
      if (child) return child.getBoundingClientRect();
      const key = cells.has(part) ? part : cellId;
      const box = cells.get(key).getBoundingClientRect();
      const { elapsed } = state.cells[key];
      if (elapsed === undefined) return box;
      return new DOMRect(box.left, box.top, Math.max(2, box.width * elapsed), box.height);
    };
    const a = anchor(from, fromAnchor), b = anchor(to, toAnchor);
    let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
    if (a.right < b.left) {
      startX = a.right - Math.min(12, a.width / 2);
      endX = b.left + Math.min(12, b.width / 2);
    } else if (b.right < a.left) {
      startX = a.left + Math.min(12, a.width / 2);
      endX = b.right - Math.min(12, b.width / 2);
    }
    const x = startX - bounds.left, y = a.top + a.height / 2 - bounds.top;
    const dx = endX - startX, dy = b.top + b.height / 2 - bounds.top - y;
    const token = document.createElement("span");
    token.className = `diagram-transfer${tone === "active" ? "" : " is-negative"}`;
    token.textContent = text;
    token.style.left = x + "px";
    token.style.top = y + "px";
    overlay.append(token);

    const travel = (fraction, opacity, height = dy * fraction) => ({
      transform: `translate(-50%, -50%) translate(${dx * fraction}px, ${height}px)`, opacity,
    });
    const returning = tone === "refused";
    const duration = returning ? 940 : 560;
    const gap = (a.top + b.bottom) / 2 - bounds.top - y;
    const keyframes = via === "row-gap" ? [
      { ...travel(0, 0), offset: 0 },
      { ...travel(0.08, 1, gap), offset: 0.23 },
      { ...travel(0.92, 1, gap), offset: 0.76 },
      { ...travel(1, 0), offset: 1 },
    ] : returning ? [
      { ...travel(0, 0), offset: 0 },
      { ...travel(0.05, 1), offset: 0.1 },
      { ...travel(1, 1), offset: 0.48 },
      { ...travel(1, 1), offset: 0.62 },
      { ...travel(0, 1), offset: 0.92 },
      { ...travel(0, 0), offset: 1 },
    ] : [
      { ...travel(0, 0), offset: 0 },
      { ...travel(0.05, 1), offset: 0.14 },
      { ...travel(0.98, 1), offset: 0.83 },
      { ...travel(1, 0), offset: 1 },
    ];
    animate(token, keyframes, duration, { delay, easing: TRAVEL, finish: () => token.remove() });
    return delay + duration - 80;
  }

  function showStatus(node, before, delay) {
    const status = node.querySelector(".diagram-status > span");
    if (delay && before.status) {
      const previous = document.createElement("span");
      previous.className = "diagram-previous-status";
      previous.dataset.tone = before.tone;
      previous.setAttribute("aria-hidden", "true");
      previous.textContent = before.status;
      status.after(previous);
      animate(previous, [{ opacity: 1 }, { opacity: 0 }], 100, { delay, finish: () => previous.remove() });
    }
    animate(status, [{ opacity: delay ? 0 : 0.3 }, { opacity: 1 }], 210, { delay: delay ? delay + 70 : 0 });
  }

  function enter(before, after, diagram) {
    if (reduced.matches) return 0;
    const clockDelay = cursor && after.time > before.time ? (after.time - before.time) * MS_PER_CLOCK_UNIT : 0;
    let evidenceAt = clockDelay;
    if (cursor && before.time !== after.time) {
      // Replaying the parallel run starts a new example clock at zero.
      if (after.time < before.time) animate(cursor, [{ opacity: 0 }, { opacity: 1 }], 180);
      else {
        const delta = (before.time - after.time) * cursor.parentElement.clientWidth / diagram.columns;
        animate(cursor, [{ transform: `translateX(${delta}px)` }, { transform: "translateX(0)" }],
          clockDelay, { easing: "linear" });
        const msPerUnit = clockDelay / (after.time - before.time);
        for (const { id, column, span } of diagram.cells) {
          const from = before.cells[id].elapsed ?? 0, to = after.cells[id].elapsed ?? 0;
          if (to <= from) continue;
          const elapsed = cells.get(id).querySelector(".schedule-elapsed");
          const delay = Math.max(0, column - before.time) * msPerUnit;
          animate(elapsed, [{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }],
            (to - from) * span * msPerUnit, { delay, easing: "linear" });
        }
      }
    }

    const arrivals = new Map();
    for (const move of after.transfers) {
      const landed = transfer(move, clockDelay, after);
      for (const key of [move.from, move.to, ...(move.also ?? [])]) arrivals.set(key, landed);
      evidenceAt = Math.max(evidenceAt, landed + 280);
    }
    const coverageMoves = after.changed.some(key =>
      after.cells[key].coverage !== undefined && after.cells[key].coverage !== before.cells[key].coverage);
    for (const key of after.changed) {
      const node = cells.get(key);
      const former = before.cells[key], next = after.cells[key];
      const delay = arrivals.get(key) ?? (coverageMoves ? 480 : clockDelay);
      if (next.coverage !== undefined && former.coverage !== next.coverage) {
        animate(node.querySelector(".plan-coverage-fill"), [
          { transform: `scaleX(${former.coverage ?? 0})` }, { transform: `scaleX(${next.coverage})` },
        ], 480, { easing: "linear" });
        evidenceAt = Math.max(evidenceAt, 760);
      }
      if (node.hasAttribute("data-reveal") && former.tone === "idle") {
        const origin = after.transfers.some(move => move.from === key);
        animate(node, [{ opacity: 0 }, { opacity: 1 }], 160, { delay: origin ? clockDelay : delay });
      }
      if (former.status !== next.status) showStatus(node, former, delay);
      if (node.classList.contains("outcome-verdict") && delay) {
        animate(node, [{ backgroundColor: "var(--sunken)" }, { backgroundColor: "var(--status-fill)" }],
          180, { delay });
      }
      if (former.detail !== next.detail) {
        animate(node.querySelector(".diagram-detail"), [{ opacity: delay ? 0 : 0.3 }, { opacity: 1 }], 210, { delay });
      }
    }

    if (order && before.retained !== after.retained) {
      animate(order, [{ transform: `scaleX(${before.retained})` }, { transform: `scaleX(${after.retained})` }], 410);
    }
    return Math.max(evidenceAt, enterWorkMotion(scene, before, after, animate) || 0,
      enterEvidenceMotion(scene, before, after, animate, arrivals) || 0);
  }

  function reduceMotion() {
    if (!reduced.matches) return;
    clear();
    settleReducedMotion();
  }
  reduced.addEventListener("change", reduceMotion);
  return {
    enter, clear,
    pause() {
      for (const effect of running) {
        const instant = effect.currentTime;
        effect.pause();
        if (instant !== null) effect.currentTime = instant;
      }
    },
    resume: () => { for (const effect of running) effect.play(); },
    dispose() {
      clear();
      reduced.removeEventListener("change", reduceMotion);
    },
  };
}
