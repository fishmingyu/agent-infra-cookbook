// What the AI elements page does: it puts in the icons its elements point at, and on a click it switches the theme,
// answers an approval, restores a checkpoint, and opens the context meter or a citation. It also colours the page's
// JSON by the book's one rule for code. Everything else on the page opens with <details> and needs no script.
import { sprite } from "./elements.mjs";
import { highlightJSON } from "./highlight.mjs";

// The page's icons, drawn once in elements.mjs, as the sprite its <use> elements point at.
document.body.insertAdjacentHTML("afterbegin", sprite());

const THEME = "agent-lab-theme-v1"; // the book's own key, so the page opens in the theme the book was left in
const root = document.documentElement;
const themeButton = document.querySelector("[data-theme-toggle]");

function labelTheme() {
  themeButton.setAttribute("aria-label", `Switch to ${root.dataset.theme === "dark" ? "light" : "dark"} theme`);
}
themeButton.addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME, JSON.stringify(root.dataset.theme));
  } catch {}
  labelTheme();
});
labelTheme();

for (const box of document.querySelectorAll('[data-code="json"]')) box.innerHTML = highlightJSON(box.textContent);

document.addEventListener("click", (event) => {
  // An answer sets the state of the element it is in. Every state's variant stands in one cell, so the element
  // keeps its size; the button pressed is hidden now, so focus moves to the one the new state offers.
  const answer = event.target.closest("[data-answer]");
  if (answer) {
    const element = answer.closest("[data-state]");
    element.dataset.state = answer.dataset.answer;
    element.querySelector(`[data-when~="${answer.dataset.answer}"] button`)?.focus();
    return;
  }
  // A disclosure that is not a <details>: the context meter's pill, or a citation in a sentence.
  const toggle = event.target.closest("[aria-controls][aria-expanded]");
  if (toggle) {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    document.getElementById(toggle.getAttribute("aria-controls")).hidden = !open;
  }
});
