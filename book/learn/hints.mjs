// A workbench's help buttons (`.rq-hint`: a button and its `.rq-tooltip` explanation). Each opens on hover, keyboard
// focus or a tap, under the button where the window has room and over it where it has not; leaving it, Escape, a
// scroll, a resize or a press elsewhere in the workbench closes it. While its button has focus, the pointer leaving
// does not close it, and a scroll moves it with its button. One is open at a time.

/** Wires the help buttons under `root`. Returns `close`, which closes any that is open, and `release`. */
export function mountHints(root) {
  const hints = [...root.querySelectorAll(".rq-hint")];
  if (!hints.length) return { close() {}, release() {} };
  const lifetime = new AbortController();
  const signal = lifetime.signal;
  function close(except) {
    for (const hint of hints) if (hint !== except) hint.removeAttribute("data-open");
  }
  function show(hint) {
    close(hint);
    const tip = hint.querySelector(".rq-tooltip"), box = hint.getBoundingClientRect();
    hint.dataset.open = "";
    const width = tip.offsetWidth, height = tip.offsetHeight;
    tip.style.left = `${Math.max(12, Math.min(box.left, innerWidth - width - 12))}px`;
    tip.style.top = `${box.bottom + height + 8 < innerHeight ? box.bottom + 6 : box.top - height - 6}px`;
  }
  for (const hint of hints) {
    const trigger = hint.querySelector("button");
    hint.addEventListener("mouseenter", () => show(hint), { signal });
    // A tap focuses the button, and some browsers then send the pointer away: what focus opened stays until blur.
    hint.addEventListener("mouseleave", () => {
      if (!hint.contains(document.activeElement)) hint.removeAttribute("data-open");
    }, { signal });
    trigger.addEventListener("focus", () => show(hint), { signal });
    trigger.addEventListener("blur", () => hint.removeAttribute("data-open"), { signal });
    trigger.addEventListener("click", () => show(hint), { signal });
    trigger.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    }, { signal });
  }
  // The browser scrolls a button the keyboard reaches into view, so an explanation its focus opened moves with it.
  window.addEventListener("scroll", () => {
    const open = hints.find((hint) => hint.hasAttribute("data-open"));
    if (open?.contains(document.activeElement)) show(open);
    else close();
  }, { capture: true, signal });
  window.addEventListener("resize", () => close(), { signal });
  root.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".rq-hint")) close();
  }, { signal });
  return { close: () => close(), release: () => lifetime.abort() };
}
