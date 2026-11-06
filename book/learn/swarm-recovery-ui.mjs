import { recoveryFigure, recoveryStages, recoveryState } from "./swarm-recovery.mjs";

const byId = (id) => document.getElementById(id);
let exploring = false;
let guess = null;

function state() {
  return recoveryState({ stage: byId("stage").value, replaySafe: byId("safe").checked,
    verified: byId("verified").checked, oldAlive: byId("alive").checked });
}
function render() {
  const s = state();
  byId("diagram").innerHTML = recoveryFigure(s);
  byId("explanation").textContent = s.explanation;
  byId("step-name").textContent = recoveryStages[s.stage];
  byId("artifact").textContent = `revision ${s.artifactRevision}`;
  byId("dependent").textContent = s.dependentReady ? "ready" : "blocked";
  byId("authority").textContent = s.oldPublishAllowed ? "yes · current, unexpired, verified" : "no";
  byId("stage").disabled = !exploring;
  byId("back").disabled = !exploring || s.stage === 0;
  byId("next").disabled = !exploring || s.stage === 5;
  byId("run").disabled = !document.querySelector('input[name="guess"]:checked');
  byId("feedback").textContent = exploring && guess && s.stage >= 1
    ? guess === "alive" ? "Correct: expiry is an authority boundary. The process needs separate cancellation or cleanup."
      : "The lease is not a process killer. Keep Ada alive and observe the database reject her old claim."
    : "";
}
byId("prediction").addEventListener("change", () => {
  guess = null;
  exploring = false;
  byId("stage").value = 0;
  render();
});
for (const id of ["safe", "verified", "alive", "stage"]) byId(id).addEventListener("input", render);
function start(withPrediction) {
  exploring = true;
  guess = withPrediction ? document.querySelector('input[name="guess"]:checked')?.value : null;
  byId("stage").value = 1;
  render();
}
byId("run").addEventListener("click", () => start(true));
byId("skip").addEventListener("click", () => start(false));
byId("back").addEventListener("click", () => { byId("stage").value = Math.max(0, +byId("stage").value - 1); render(); });
byId("next").addEventListener("click", () => { byId("stage").value = Math.min(5, +byId("stage").value + 1); render(); });
byId("debug").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-line]");
  if (!button) return;
  for (const line of byId("debug").querySelectorAll("button")) line.setAttribute("aria-pressed", String(line === button));
  byId("debug-feedback").textContent = button.dataset.line === "1"
    ? "This is the first invalid transition. Unsafe expiry produces uncertain; host reconciliation must precede retry."
    : button.dataset.line === "0" ? "Admission is valid: ownership is committed before dispatch. Inspect the recovery transition."
      : "The dispatch is a symptom. Find the earlier transition that incorrectly made the task eligible.";
});
byId("download").addEventListener("click", () => {
  const blob = new Blob([recoveryFigure(state())], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = "swarm-claim-recovery.svg"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
render();
