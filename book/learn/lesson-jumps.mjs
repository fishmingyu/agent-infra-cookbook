// A lesson can have a workbench, a played figure or several smaller figures. Offer only stops it has,
// in reading order. A jump stays inside the page so a paused film and the reader's choices survive it.
const stops = [
  [".rq-workbench", "Workbench"],
  ['[data-swarm="schedule"]', "Gantt chart"],
  [".lesson-primary .walkthrough, .lesson-primary .player, .so-decoding", "Walkthrough"],
  ['[data-swarm="routes"]', "Architectures"],
  [".code-card", "Code"],
  [".keep:not(.is-notes)", "Key idea"],
  [".research-case", "Research case"],
  [".stage-checkpoint", "Checkpoint"],
  [".lesson-more", "Go deeper"],
];

export function mountJumps(main) {
  const heading = main.querySelector(".lesson-heading, .rq-heading");
  if (!heading) return;
  const nav = document.createElement("nav");
  nav.className = "lesson-jumps";
  nav.setAttribute("aria-label", "Jump within this lesson");
  for (const [selector, label] of stops) {
    const found = main.querySelector(selector);
    if (!found) continue;
    const target = found.matches("[data-swarm]") ? found.parentElement : found;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      // During first paint the offscreen blocks may still have estimated heights.
      for (const block of main.querySelectorAll("[data-arriving]")) block.removeAttribute("data-arriving");
      requestAnimationFrame(() => {
        if (!target.isConnected) return;
        if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
        target.classList.add("lesson-stop");
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "start", behavior: "instant" });
      });
    });
    nav.append(button);
  }
  heading.after(nav);
}
