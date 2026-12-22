// A box that holds more than it shows scrolls inside its card, and says on which side there is more of it
// (`data-more`), so the stylesheet fades that edge (styles.css, `[data-fade]`): a line or a row it has scrolled past
// is never cut through its letters at the edge, and the fade says there is more that way. Every scroller in the book
// says so through `moreOf`: a figure's stage, a film's log, panel and code, the Code and Run card (on both axes, as its
// code scrolls sideways on a phone), the workbenches' panes, the time axis and the home map.

/** The sides of a box past which it holds more, as `data-more` names them: "above" and "below" on the `y` axis,
 *  "left" and "right" on `x`. `start` is how far it has scrolled, `size` what it shows and `whole` what it holds. */
export function moreOf({ start, size, whole }, axis = "y") {
  const [before, after] = axis === "y" ? ["above", "below"] : ["left", "right"];
  return [start > 1 && before, start + size < whole - 1 && after].filter(Boolean).join(" ");
}

/** A scroll target moved up to the top of the line it falls in (`tops`, each line's top in the box's content), so the
 *  box's upper edge never cuts a line through its letters. A target past `max`, the farthest the box scrolls, is
 *  taken at `max`, so the box stops on a line top it can reach, and any line it cuts is at its foot, under the fade. */
export const snapToLine = (to, tops, max = Infinity) => {
  const at = Math.min(to, max);
  return Math.max(0, ...tops.filter((top) => top <= at + 0.5).map(Math.round));
};

/** Where a box of code stands to show the stretch of its content from `top` to `bottom` (the line that ran, or the
 *  lines a stage marks): null where the stretch shows now, at `at`. An edge past which the box holds more fades over
 *  `fade` (`data-fade`), so a line in that band counts as out of view; at 0 and at `max`, the farthest the box
 *  scrolls, that edge does not fade. The box's upper edge stands on a line's top (`tops`), so it cuts no line through
 *  its letters: of the line tops at which the whole stretch shows, above or below the target, the one nearest a
 *  quarter of the box's `height` above the stretch; else the box's end, where the foot does not fade. A stretch that
 *  fits the box but not between its fades stands in the box's middle, both its ends the same depth into a fade, as
 *  the Agent Loop's tool calls do (R6-05); a taller one shows from its top, just under the upper fade. */
export function showLines({ top, bottom, tops, at, height, max, fade = 0 }) {
  const shows = (to) => top >= to + (to > 1 ? fade : 0) - 0.5
    && bottom <= to + height - (to < max - 1 ? fade : 0) + 0.5;
  if (shows(at)) return null;
  const prefer = top - height / 4;
  const lines = [0, ...tops.map(Math.round)].filter((to) => to <= max && shows(to));
  const fits = lines.length ? lines : [max].filter(shows);
  if (fits.length) return fits.reduce((best, to) => (Math.abs(to - prefer) < Math.abs(best - prefer) ? to : best));
  if (bottom - top <= height) return Math.max(0, Math.min(max, Math.round(top - (height - bottom + top) / 2)));
  return snapToLine(Math.max(0, top - fade), tops, max);
}

/** The top of each line `blocks` set in `box`, in the box's content: a block that wraps gives a top for each of its
 *  lines, the highest of the pieces that stand on it. */
export function lineTops(box, blocks) {
  const origin = box.getBoundingClientRect().top + box.clientTop - box.scrollTop;
  const tops = [];
  for (const block of blocks) {
    const range = document.createRange();
    range.selectNodeContents(block);
    for (const rect of range.getClientRects()) {
      if (rect.height <= 0) continue;
      const top = rect.top - origin, near = tops.findIndex((other) => Math.abs(other - top) < 4);
      if (near < 0) tops.push(top);
      else tops[near] = Math.min(tops[near], top);
    }
  }
  return tops.sort((a, b) => a - b);
}

/** Sets `box`'s `data-more` from where it stands now, on its `axis`: "y", "x", or "xy" for a box that scrolls both
 *  ways, as code does on a phone, whose sides are named on both axes ("below right"). An axis on which the box clips
 *  without scrolling (`overflow` hidden or clip, as Agent Swarm's chart is above a phone) holds nothing a reader can
 *  reach, so it says nothing there: no fade, and no stop for the keyboard. */
export const scrollsOn = (overflow) => overflow === "auto" || overflow === "scroll";
export function markEdges(box, axis = "y") {
  const style = getComputedStyle(box);
  const y = () => (scrollsOn(style.overflowY)
    ? moreOf({ start: box.scrollTop, size: box.clientHeight, whole: box.scrollHeight }, "y") : "");
  const x = () => (scrollsOn(style.overflowX)
    ? moreOf({ start: box.scrollLeft, size: box.clientWidth, whole: box.scrollWidth }, "x") : "");
  const more = axis === "xy" ? [y(), x()].filter(Boolean).join(" ") : axis === "y" ? y() : x();
  if (box.dataset.more !== more) box.dataset.more = more;
  nameScroller(box, more !== "");
}

/** A box that holds more than it shows (`scrolls`) is a stop for the keyboard, whose arrows then scroll it, and a
 *  region named by its `data-scroll-name`, such as a snippet's "DurableSession.claim, code", so a screen reader says
 *  what it is rather than reading all it holds; its ring is the book's (styles.css). A box that shows all it holds is
 *  neither. A box named otherwise, as a workbench's pane is by its tab, says so with an empty `data-scroll-name`: it
 *  keeps its role and name, and is the stop alone, so a pane that scrolls is one stop whatever it holds. A box
 *  without the attribute is left as it is. */
export const scrollerRole = (name, scrolls) => {
  if (!name) return { tabindex: scrolls ? "0" : null };
  return scrolls ? { tabindex: "0", role: "region", "aria-label": name } : { tabindex: null, role: null, "aria-label": null };
};
export function nameScroller(box, scrolls) {
  const name = box.dataset.scrollName;
  if (name === undefined) return;
  for (const [key, value] of Object.entries(scrollerRole(name, scrolls))) {
    if (value === null) box.removeAttribute(key);
    else if (box.getAttribute(key) !== value) box.setAttribute(key, value);
  }
}

/** Calls `measure` once, as `node` is first laid out and before that frame is painted, which a ResizeObserver tells
 *  of: what it reads then costs no layout of its own, so a page drawn anew is laid out once, by the browser, however
 *  many figures measure themselves on it. Returns a function that stops waiting. */
export function laidOut(node, measure) {
  const first = new ResizeObserver(() => {
    first.disconnect();
    measure();
  });
  first.observe(node);
  return () => first.disconnect();
}

/** Keeps `box`'s `data-more` true as it scrolls, as it or what it holds changes size, and as what it holds changes,
 *  and marks it `data-fade` with the edges the stylesheet fades: both of its `axis` (all four for "xy"), or `right`
 *  alone where its left edge holds names pinned over what scrolls under them. It is first marked as its size is first
 *  observed, as it is laid out and before that frame is painted; what changes in it before then waits for that.
 *  Returns a function that stops watching. */
export function watchEdges(box, axis = "y", { fade = axis } = {}) {
  if (!box) return () => {};
  box.dataset.fade = fade;
  let seen = false;
  const mark = () => markEdges(box, axis);
  const sizes = new ResizeObserver(() => {
    seen = true;
    mark();
  });
  sizes.observe(box);
  const content = new MutationObserver(() => { if (seen) mark(); });
  content.observe(box, { childList: true, subtree: true, characterData: true, attributeFilter: ["hidden", "open"] });
  box.addEventListener("scroll", mark, { passive: true });
  return () => {
    sizes.disconnect();
    content.disconnect();
    box.removeEventListener("scroll", mark);
  };
}
