// A box that holds more than it shows scrolls inside its card, and says on which side there is more of it
// (`data-more`), so the stylesheet fades that edge (styles.css, `[data-fade]`): a line or a row it has scrolled past
// is never cut through its letters at the edge, and the fade says there is more that way. Every scroller in the book
// says so through `moreOf`: a figure's stage, a film's log, panel and code, the Code and Run card, the workbenches'
// panes, the time axis and the home map.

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

/** Sets `box`'s `data-more` from where it stands now, on its `axis`. */
export function markEdges(box, axis = "y") {
  const more = axis === "y" ? moreOf({ start: box.scrollTop, size: box.clientHeight, whole: box.scrollHeight }, "y")
    : moreOf({ start: box.scrollLeft, size: box.clientWidth, whole: box.scrollWidth }, "x");
  if (box.dataset.more !== more) box.dataset.more = more;
}

/** Keeps `box`'s `data-more` true as it scrolls, as it or what it holds changes size, and as what it holds changes,
 *  and marks it `data-fade` with the edges the stylesheet fades: both of its `axis`, or `right` alone where its left
 *  edge holds names pinned over what scrolls under them. Returns a function that stops watching. */
export function watchEdges(box, axis = "y", { fade = axis } = {}) {
  if (!box) return () => {};
  box.dataset.fade = fade;
  const mark = () => markEdges(box, axis);
  const sizes = new ResizeObserver(mark);
  sizes.observe(box);
  const content = new MutationObserver(mark);
  content.observe(box, { childList: true, subtree: true, characterData: true, attributeFilter: ["hidden", "open"] });
  box.addEventListener("scroll", mark, { passive: true });
  mark();
  return () => {
    sizes.disconnect();
    content.disconnect();
    box.removeEventListener("scroll", mark);
  };
}
