// The code behind a lesson and the command that runs its example, as two tabs of one card under the lesson's figures.
// The build resolves each question's `code` references into `snippets` read from the checkout, so the code shown
// is the code in the repository; the card shows nothing when a question has none.
import { highlightPython } from "./highlight.mjs";
import { onGitHub } from "./learning-path.mjs";
import { plain } from "./text.mjs";

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);
const RUNNER = "agent-lab-runner-v1";
// The two ways the repository's README runs an example: through uv, or with any Python 3.10 from the checkout.
const RUNNERS = [["uv", "uv"], ["python3", "python3"]];

const svg = (path) => `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const COPY = svg("M5 5V3h8v8h-2M3 5h8v8H3z");
const DONE = svg("m3 8 3 3 7-7");
const EXTERNAL = svg("M6 3H3v10h10v-3M9 2h5v5M7 9l7-7");

// The command as the README writes it for uv, and the same module run by python3 from the checkout.
export const command = (example, runner) =>
  runner === "python3" ? example.replace(/^uv run python\b/, "python3") : example;

function readRunner() {
  try {
    return localStorage.getItem(RUNNER) === "python3" ? "python3" : "uv";
  } catch {
    return "uv";
  }
}

const copyButton = (label) =>
  `<button type="button" class="code-copy" data-code-copy aria-label="${escape(label)}">${COPY}<span>Copy</span>
  </button>`;

function snippetMarkup({ file, name, line, text }) {
  const count = text.split("\n").length;
  const numbers = Array.from({ length: count }, (_, index) => line + index).join("\n");
  return `<figure class="code-snippet">
    <figcaption class="code-file">
      <a href="${escape(onGitHub(file))}#L${line}-L${line + count - 1}" rel="noopener">${escape(file)}${EXTERNAL}</a>
      <code>${escape(name)}</code>${copyButton(`Copy ${name}`)}
    </figcaption>
    <pre class="code-block"><span class="code-lines" aria-hidden="true">${numbers}</span><code>${
      highlightPython(text)}</code></pre>
  </figure>`;
}

// Needs a key: the two lessons whose examples call a real model.
const NEEDS_KEY = new Set(["request", "messages"]);

export function codeCardMarkup(lesson, runner = "uv") {
  const snippets = lesson.snippets ?? [];
  if (!snippets.length && !lesson.example) return "";
  const id = escape(lesson.id);
  const tab = (name, label, selected) => `<button type="button" role="tab" id="code-tab-${name}-${id}"
    aria-controls="code-panel-${name}-${id}" aria-selected="${selected}" tabindex="${selected ? 0 : -1}"
    data-code-tab="${name}">${label}</button>`;
  return `<section class="code-card" aria-label="The code behind this lesson">
    <div class="code-tabs" role="tablist" aria-label="Code or run">
      ${snippets.length ? tab("code", "Code", true) : ""}${lesson.example ? tab("run", "Run", !snippets.length) : ""}
    </div>
    <div class="code-panels">
      ${snippets.length ? `<div class="code-panel" role="tabpanel" id="code-panel-code-${id}"
        aria-labelledby="code-tab-code-${id}" data-code-panel="code">${
        snippets.map(snippetMarkup).join("")}</div>` : ""}
      ${lesson.example ? `<div class="code-panel" role="tabpanel" id="code-panel-run-${id}"
        aria-labelledby="code-tab-run-${id}" data-code-panel="run" ${snippets.length ? 'aria-hidden="true" inert' : ""}>
        ${lesson.exampleAbout ? `<p class="code-about">${escape(lesson.exampleAbout)}</p>` : ""}
        <div class="code-runners" role="radiogroup" aria-label="Run with">${RUNNERS.map(([value, label]) =>
          `<button type="button" role="radio" aria-checked="${value === runner}" data-code-runner="${value}">${
            label}</button>`).join("")}</div>
        <div class="code-command"><code data-code-command="${escape(lesson.example)}">${
          escape(command(lesson.example, runner))}</code>${copyButton("Copy the command")}</div>
        <p class="code-note">${NEEDS_KEY.has(lesson.id)
          ? "Calls a real model: set an API key first, as the README says."
          : "Runs offline from the repository's root: a scripted model answers, so no API key is needed."}</p>
      </div>` : ""}
    </div>
  </section>`;
}

// Tabs switch in place: both panels share one cell, so the card keeps the taller one's height and nothing under it
// moves. Copy writes the code or the command to the clipboard, and selects it where the clipboard is refused.
export function mountCodeCard(root) {
  const card = root.querySelector(".code-card");
  if (!card) return;
  const runner = readRunner();
  const select = (name) => {
    for (const tab of card.querySelectorAll("[data-code-tab]")) {
      const on = tab.dataset.codeTab === name;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    for (const panel of card.querySelectorAll("[data-code-panel]")) {
      const on = panel.dataset.codePanel === name;
      panel.toggleAttribute("inert", !on);
      if (on) panel.removeAttribute("aria-hidden");
      else panel.setAttribute("aria-hidden", "true");
    }
  };
  const run = (value) => {
    for (const button of card.querySelectorAll("[data-code-runner]"))
      button.setAttribute("aria-checked", String(button.dataset.codeRunner === value));
    const line = card.querySelector("[data-code-command]");
    if (line) line.textContent = command(line.dataset.codeCommand, value);
    try {
      localStorage.setItem(RUNNER, value);
    } catch {
      // The choice is a convenience; without storage it lasts as long as the page.
    }
  };
  if (runner !== "uv") run(runner);
  card.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-code-tab]");
    if (tab) select(tab.dataset.codeTab);
    const choice = event.target.closest("[data-code-runner]");
    if (choice) run(choice.dataset.codeRunner);
    const copy = event.target.closest("[data-code-copy]");
    if (copy) {
      const source = copy.closest(".code-snippet")?.querySelector("pre code")
        ?? copy.parentElement.querySelector("code");
      const done = () => {
        copy.innerHTML = `${DONE}<span>Copied</span>`;
        setTimeout(() => { copy.innerHTML = `${COPY}<span>Copy</span>`; }, 1600);
      };
      navigator.clipboard?.writeText(source.textContent).then(done, () => getSelection().selectAllChildren(source))
        ?? getSelection().selectAllChildren(source);
    }
  });
  card.querySelector(".code-tabs").addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tabs = [...card.querySelectorAll("[data-code-tab]")];
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const next = tabs[(at + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    select(next.dataset.codeTab);
    event.preventDefault();
  });
}

// The lesson as Markdown, to paste into an assistant and ask about it: its question, idea, notes, code, example and
// links, all from the course data. Bold stays as Markdown's own **.
export function lessonMarkdown(lesson) {
  const lines = [`# ${lesson.title}`, "", plain(lesson.summary).replace(/\.$/, "") + "."];
  const idea = lesson.takeaway ? [lesson.takeaway] : lesson.takeaways ?? [];
  if (idea.length)
    lines.push("", "## The idea to keep", "", ...idea.map((point) => (idea.length > 1 ? `- ${point}` : point)));
  for (const concept of lesson.concepts ?? []) lines.push("", `**${concept.title}.** ${concept.text}`);
  for (const { file, name, line, text } of lesson.snippets ?? [])
    lines.push("", `## Code: \`${name}\` in ${file}, from line ${line}`, "", "```python", text, "```");
  if (lesson.example) lines.push("", "## Run the example", "", "```bash", lesson.example, "```");
  lines.push("", "## Read more", "", `- Chapter: ${onGitHub(lesson.doc)}`, `- Code: ${onGitHub(lesson.source)}`,
    ...(lesson.reading ?? []).map((item) => `- ${item.title}: ${item.href}`));
  return lines.join("\n") + "\n";
}
