// All effects use the diagram player's clock. Each destination also has a settled CSS state for seeking.
export function enterEvidenceMotion(scene, before, after, animate, arrivals) {
  if (after.cells["tool-a"]) {
    const tool = after.cells["tool-a"];
    if (tool.tone !== "active" || before.cells["tool-a"].tone === "active") return 0;
    const arm = scene.querySelector(".approval-tool .gate-arm");
    // The saved decision crosses the journal-to-tool gap before this call is released.
    const delay = arrivals.get("tool-a") ?? 0;
    animate(arm, [{ transform: "rotate(0)" }, { transform: "rotate(-60deg)" }], 360, { delay });
    return delay + 360;
  }
  if (!after.cells.verdict) return 0;
  if (after.cells.world.tone === "bad" && before.cells.world.tone !== "bad") {
    const folder = scene.querySelector(".outcome-folder");
    animate(folder.querySelector(".folder-cover"), [
      { transform: "skewX(0) scaleY(1)" }, { transform: "skewX(-13deg) scaleY(.48)" },
    ], 460);
    animate(folder.querySelector(".diagram-detail"), [{ opacity: 0 }, { opacity: 1 }], 160, { delay: 280 });
    return 460;
  }
  if (after.cells.verdict.tone === "bad" && before.cells.verdict.tone !== "bad") {
    for (const path of scene.querySelectorAll(".outcome-join path")) {
      const start = path.classList.contains("answer-branch")
        ? "inset(-3px 100% -3px -3px) fill-box"
        : "inset(-3px -3px -3px 100%) fill-box";
      animate(path, [
        { clipPath: start }, { clipPath: "inset(-3px) fill-box" },
      ], 460);
    }
    animate(scene.querySelector(".outcome-verdict"), [{ opacity: 0 }, { opacity: 1 }], 160, { delay: 460 });
    return 620;
  }
  return 0;
}
