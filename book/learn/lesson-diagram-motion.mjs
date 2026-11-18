const ARRIVE = "cubic-bezier(0.16, 1, 0.3, 1)";
const TRAVEL = "cubic-bezier(0.32, 0, 0.22, 1)";

// The settled frame owns the content. These effects expose the changes between two successive
// frames and can stop at the same moment as playback, even in the middle of a transfer.
export function mountDiagramMotion(scene, cells) {
  const overlay = scene.querySelector(".diagram-motions");
  const cursor = scene.querySelector(".diagram-time-cursor");
  const score = scene.querySelector("[data-score-meter]");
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

  function transfer({ from, to, text, tone }) {
    const bounds = scene.getBoundingClientRect();
    const a = cells.get(from).getBoundingClientRect(), b = cells.get(to).getBoundingClientRect();
    let startX = a.left + a.width / 2, endX = b.left + b.width / 2;
    if (a.right < b.left) {
      startX = a.right - 12;
      endX = b.left + 12;
    } else if (b.right < a.left) {
      startX = a.left + 12;
      endX = b.right - 12;
    }
    const x = startX - bounds.left, y = a.top + a.height / 2 - bounds.top;
    const dx = endX - startX, dy = b.top + b.height / 2 - bounds.top - y;
    const token = document.createElement("span");
    token.className = `diagram-transfer${tone === "active" ? "" : " is-negative"}`;
    token.textContent = text;
    token.style.left = x + "px";
    token.style.top = y + "px";
    overlay.append(token);

    const travel = (fraction, opacity) => ({
      transform: `translate(-50%, -50%) translate(${dx * fraction}px, ${dy * fraction}px)`, opacity,
    });
    const returning = tone === "refused";
    const duration = returning ? 710 : 560;
    const middle = returning ? travel(0.77, 1) : travel(0.98, 1);
    animate(token, [
      { ...travel(0, 0), offset: 0 },
      { ...travel(0.05, 1), offset: 0.14 },
      { ...middle, offset: returning ? 0.58 : 0.83 },
      { ...travel(returning ? 0 : 1, 0), offset: 1 },
    ], duration, { easing: TRAVEL, finish: () => token.remove() });
    return { recipient: returning ? from : to, delay: duration - 100 };
  }

  function enter(before, after, { columns }) {
    if (reduced.matches) return;
    if (cursor && before.time !== after.time) {
      // Replaying the parallel run starts a new example clock at zero.
      if (after.time < before.time) animate(cursor, [{ opacity: 0 }, { opacity: 1 }], 180);
      else {
        const delta = (before.time - after.time) * cursor.parentElement.clientWidth / columns;
        animate(cursor, [{ transform: `translateX(${delta}px)` }, { transform: "translateX(0)" }], 460, { easing: TRAVEL });
      }
    }

    const receipt = after.transfer ? transfer(after.transfer) : null;
    for (const key of after.changed) {
      const node = cells.get(key);
      const former = before.cells[key], next = after.cells[key];
      if (node.classList.contains("schedule-bar") && former.tone === "idle") {
        animate(node, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], 420);
        continue;
      }
      const delay = receipt?.recipient === key ? receipt.delay : 0;
      if (former.status !== next.status) {
        animate(node.querySelector(".diagram-status"), [{ opacity: delay ? 0 : 0.3 }, { opacity: 1 }], 210, { delay });
      }
      if (former.detail !== next.detail) {
        animate(node.querySelector(".diagram-detail"), [{ opacity: delay ? 0 : 0.3 }, { opacity: 1 }], 210, { delay });
      }
    }

    if (score && !before.cells.scored.status && after.cells.scored.status) {
      animate(score, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], 440);
    }
    if (order && before.cells.order.tone !== "ok" && after.cells.order.tone === "ok") {
      animate(order, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], 590);
    }
  }

  reduced.addEventListener("change", clear);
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
    get active() { return running.size > 0; },
    dispose() {
      clear();
      reduced.removeEventListener("change", clear);
    },
  };
}
