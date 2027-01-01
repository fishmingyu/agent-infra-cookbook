// The code behind a lesson and the command that runs its example, as two tabs of one card under the lesson's figures.
// The build resolves each question's `code` references into `snippets` read from the checkout, so the code shown
// is the code in the repository; the card shows nothing when a question has none.
import { laidOut, showLines, watchEdges } from "./edges.mjs";
import { CODE_BREAKS, commandWords, highlightPython } from "./highlight.mjs";
import { onGitHub } from "./learning-path.mjs";
import { chooseTab, tabList } from "./tablist.mjs";
import { plain } from "./text.mjs";
import { studyChange, studyFor, studyGroups, studyValue } from "./studies.mjs";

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

// A fold opens under its first line, or folds again. Open, its pill stands on a row under the fold's last line, past
// what it opened; shut, it goes back to the line it folds under, and keeps the reader's focus either way.
function unfold(snippet, fold, open) {
  const lines = snippet.querySelectorAll(`[data-folded="${fold}"]`);
  for (const line of lines) line.classList.toggle("is-unfolded", open);
  const pill = snippet.querySelector(`[data-code-fold="${fold}"]`);
  if (!pill || !lines.length) return;
  pill.setAttribute("aria-expanded", String(open));
  const focused = document.activeElement === pill;
  (open ? lines[lines.length - 1] : lines[0].previousElementSibling).append(pill);
  if (focused) pill.focus({ preventScroll: true });
}

const copyButton = (label) =>
  `<button type="button" class="code-copy" data-code-copy aria-label="${escape(label)}">${COPY}<span>Copy</span>
  </button>`;

// The highlighted code cut into lines. A span that runs over a line's end, as a docstring's does, is closed there
// and opened again on the next line, so each line stands alone.
export function codeLines(markup) {
  const lines = [""];
  const open = [];
  for (const [token] of markup.matchAll(/<span[^>]*>|<\/span>|[^<]+/g)) {
    if (token === "</span>") open.pop();
    else if (token.startsWith("<span")) open.push(token);
    const [first, ...rest] = token.startsWith("<") ? [token] : token.split("\n");
    lines[lines.length - 1] += first;
    for (const text of rest) {
      lines[lines.length - 1] += "</span>".repeat(open.length);
      lines.push(open.join("") + text);
    }
  }
  return lines;
}

// The docstring of the definition a snippet opens with, as [first, last], indexes of its lines, when it runs over
// three lines or more; its first line stays in view and the rest fold under it. Null for a shorter one or none.
export function docstringFold(text) {
  const lines = text.split("\n");
  const opens = lines.findIndex((line) => /^\s*(async def|def|class)\b/.test(line));
  if (opens < 0) return null;
  // A signature may run over several lines; the body starts after the one that ends in a colon.
  let body = opens;
  while (body < lines.length && !/:\s*(#.*)?$/.test(lines[body])) body += 1;
  const first = body + 1;
  const quote = lines[first]?.trim().match(/^[rbuRBU]?("""|\'\'\')/)?.[1];
  if (!quote) return null;
  if (lines[first].trim().slice(lines[first].trim().indexOf(quote) + 3).includes(quote)) return null;
  const last = lines.findIndex((line, index) => index > first && line.includes(quote));
  return last - first >= 2 ? [first, last] : null;
}

// Ranges of lines in order, those that overlap or touch joined into one: [[180, 181], [182, 183], [187, 187]]
// is [[180, 183], [187, 187]].
export const mergeRanges = (ranges) => [...ranges].sort(([a], [b]) => a - b).reduce((merged, [first, last]) => {
  const previous = merged.at(-1);
  if (previous && first <= previous[1] + 1) previous[1] = Math.max(previous[1], last);
  else merged.push([first, last]);
  return merged;
}, []);

// The lines a stage marks, as the course says them, each line named once: "lines 92–97", "line 12", "lines 3–5, 9".
export const linesLabel = (ranges) => {
  const merged = mergeRanges(ranges);
  const count = merged.reduce((sum, [first, last]) => sum + last - first + 1, 0);
  return `${count === 1 ? "line" : "lines"} ${merged.map(([first, last]) =>
    first === last ? first : `${first}–${last}`).join(", ")}`;
};

// What a snippet folds, as [first, last, docstring] indexes of its lines, in order: its docstring (docstringFold), and
// the blocks its lesson folds (`folds`, ranges numbered as in the file), the machinery a stage passes through that the
// lesson does not teach. A fold's first line stays in view with the control at its end; the lines under it fold.
export function snippetFolds({ line, text }, folds = [], index = 0) {
  const docstring = docstringFold(text);
  return [...(docstring ? [[...docstring, true]] : []), ...folds.filter(([snippet]) => snippet === index)
    .map(([, first, last]) => [first - line, last - line, false])].sort(([a], [b]) => a - b);
}

// About this many lines of a snippet show in its box at once (`.code-block` in styles.css).
export const CODE_ROOM = 22;

// The runs of lines a stage folds away while it is marked, as [first, last] line numbers: where the lines it marks
// in one snippet are further apart than the box shows, each run of three or more unmarked lines between them folds
// under its first, so every marked line shows at once. Empty where they already fit.
export function stageGaps(ranges, room = CODE_ROOM) {
  const merged = mergeRanges(ranges);
  if (!merged.length || merged.at(-1)[1] - merged[0][0] + 1 <= room) return [];
  return merged.slice(1).map(([first], index) => [merged[index][1] + 1, first - 1]).filter(([a, b]) => b - a >= 2);
}

// A pill at the end of a line, which opens the lines folded under it or folds them again. Its words are drawn by CSS
// from its data, so copying the code never copies them. Inside <pre> any space between its tags would show.
// `indent` is how far in, in characters, the lines it holds start, so a pill standing in their place starts there.
const foldPill = (data, hidden, label, indent = 0) => [`<button type="button" class="code-fold" ${data}`,
  ` style="--indent:${indent}" aria-expanded="false"`,
  ` aria-label="${label}"><span data-text="${hidden} more ${hidden === 1 ? "line" : "lines"}"></span>`,
  `<span data-text="fold"></span></button>`].join("");

function snippetMarkup({ file, name, line, text }, steps = {}, index = 0, folds = []) {
  const count = text.split("\n").length;
  // How far in the first of some lines with words starts, by their places in the snippet.
  const source = text.split("\n");
  const indentOf = (from, to) => source.slice(from, to + 1).find((one) => one.trim())?.search(/\S/) ?? 0;
  // The least indent of its lines with words, which a phone leaves out (styles.css), and each line's own.
  const indents = source.filter((one) => one.trim()).map((one) => one.search(/\S/));
  const base = indents.length ? Math.min(...indents) : 0;
  const leadOf = (at) => Math.max(source[at].search(/\S/), 0);
  const shut = snippetFolds({ line, text }, folds, index);
  // What each stage marks in this snippet, by the stage's place in `steps`. A range names its snippet, so two
  // snippets whose line numbers overlap never share a mark.
  const marked = Object.entries(steps).map(([stage, ranges], at) =>
    [stage, ranges.filter(([snippet]) => snippet === index).map(([, first, last]) => [first, last]), at]);
  // A snippet whose lesson folds its machinery already fits each stage's lines, so its stages fold no gaps of their own:
  // a line carries one fold control at most.
  const gaps = shut.some(([, , docstring]) => !docstring) ? []
    : marked.flatMap(([, ranges, at]) => stageGaps(ranges).map(([first, last]) => ({ at, first, last })));
  // Each place a line may wrap on a phone, between names (CODE_BREAKS), marked before the code is colored and
  // set as <wbr> after: a desktop's lines never wrap, so there it changes nothing.
  const lines = codeLines(highlightPython(text.replace(CODE_BREAKS, "$&\u0001"))).map((colored, at) => {
    const markup = colored.replaceAll("\u0001", "<wbr>").replaceAll("-&gt;", '<span class="code-arrow">-&gt;</span>');
    const number = line + at;
    const folded = shut.findIndex(([first, last]) => at > first && at <= last);
    const opens = shut.findIndex(([first]) => at === first);
    const hidden = opens < 0 ? 0 : shut[opens][1] - shut[opens][0];
    const label = opens < 0 ? "" : shut[opens][2] ? `Show the docstring's other ${hidden} lines`
      : `Show the ${hidden === 1 ? "line" : `${hidden} lines`} folded under this one`;
    const control = opens < 0 ? "" : foldPill(`data-code-fold="${opens}"`, hidden, label,
      indentOf(shut[opens][0] + 1, shut[opens][1]));
    // A stage's gap folds under its first line, behind a pill that shows only while that stage is marked and opens
    // that gap alone. A gap is named by its stage and its first line: "0:53".
    const pills = gaps.filter(({ first }) => first === number).map(({ at: stage, first, last }) =>
      foldPill(`data-code-gap="${stage}:${first}" hidden`, last - first,
        `Show the ${last - first} lines between the marked ones`, indentOf(first + 1 - line, last - line))).join("");
    const under = gaps.filter(({ first, last }) => number > first && number <= last)
      .map(({ at: stage, first }) => `${stage}:${first}`);
    // A line's indent is a span of its own, which a phone draws half as wide (`.code-lead`).
    const led = markup.replace(/^((?:<span[^>]*>)*)( +)/, '$1<span class="code-lead">$2</span>');
    return `<span class="code-line" data-line="${number}"${folded < 0 ? "" : ` data-folded="${folded}"`}${
      under.length ? ` data-gaps="${under.join(" ")}"` : ""} style="--lead:${leadOf(at)}">${led}${control}${
      pills}</span>`;
  });
  // What each stage marks, every variant laid in one cell so the caption keeps its width from stage to stage. A range
  // of lines stands whole on its line: a word joiner after its dash keeps "468–472" from breaking there.
  const own = marked.filter(([, ranges]) => ranges.length);
  const now = own.length ? `<span class="code-now" aria-live="polite">${own.map(([stage, ranges]) =>
    `<span data-code-now="${escape(stage)}" aria-hidden="true"><i></i>${escape(stage)} · ${
      linesLabel(ranges).replaceAll("–", "–\u2060")}</span>`)
    .join("")}</span>` : "";
  return `<figure class="code-snippet" data-snippet="${index}">
    <figcaption class="code-file">
      <span class="code-where"><a href="${escape(onGitHub(file))}#L${line}-L${line + count - 1}" rel="noopener">${
        escape(file)}${EXTERNAL}</a>
      <code>${escape(name)}</code>${now}</span>${copyButton(`Copy ${name}`)}
    </figcaption>
    <div class="code-box"><pre class="code-block" data-scroll-name="${escape(name)}, code"
      style="--base:${base}"><code>${
      lines.join("")}</code></pre></div>
  </figure>`;
}

// The two examples that call a real model, and so need a key; every other example runs offline. The Run tab and Go
// deeper both ask this, so the two never disagree.
const NEEDS_KEY = /-m examples\.(01_chat|02_stream)\b/;
export const needsKey = (command) => NEEDS_KEY.test(command);

// What the Run tab says of its example: the first paragraph of the example's docstring, where a span in backticks, a
// command or a flag, is set as code and kept on one line.
export const aboutMarkup = (about) => escape(about).replace(/`([^`]+)`/g, "<code>$1</code>");

export function codeCardMarkup(lesson, runner = "uv") {
  const snippets = lesson.snippets ?? [];
  if (!snippets.length && !lesson.example) return "";
  const id = escape(lesson.id);
  const tab = (name, label, selected) => `<button type="button" role="tab" id="code-tab-${name}-${id}"
    aria-controls="code-panel-${name}-${id}" aria-selected="${selected}" tabindex="${selected ? 0 : -1}"
    data-code-tab="${name}">${label}</button>`;
  const steps = lesson.steps ? ` data-steps="${escape(JSON.stringify(lesson.steps))}"` : "";
  return `<section class="code-card" aria-label="The code behind this lesson"${steps}>
    <div class="code-tabs" role="tablist" aria-label="Code or run">
      ${snippets.length ? tab("code", "Code", true) : ""}${lesson.example ? tab("run", "Run", !snippets.length) : ""}
    </div>
    <div class="code-panels">
      ${snippets.length ? `<div class="code-panel" role="tabpanel" id="code-panel-code-${id}"
        aria-labelledby="code-tab-code-${id}" data-code-panel="code">${
        lesson.codeAbout ? `<p class="code-about">${aboutMarkup(lesson.codeAbout)}</p>` : ""}${
        snippets.map((item, index) => snippetMarkup(item, lesson.steps, index, lesson.folds)).join("")}</div>` : ""}
      ${lesson.example ? `<div class="code-panel" role="tabpanel" id="code-panel-run-${id}"
        aria-labelledby="code-tab-run-${id}" data-code-panel="run" ${snippets.length ? 'aria-hidden="true" inert' : ""}>
        ${lesson.exampleAbout ? `<p class="code-about">${aboutMarkup(lesson.exampleAbout)}</p>` : ""}
        <div class="code-runners" role="radiogroup" aria-label="Run with">${RUNNERS.map(([value, label]) =>
          `<button type="button" role="radio" aria-checked="${value === runner}" data-code-runner="${value}">${
            label}</button>`).join("")}</div>
        <div class="code-command"><code data-code-command="${escape(lesson.example)}">${
          commandWords(escape(command(lesson.example, runner)))}</code>${copyButton("Copy the command")}</div>
        <p class="code-note">${needsKey(lesson.example)
          ? "Calls a real model: set an API key first, as the README says."
          : "Runs offline from the repository’s root, so no API key is needed."}</p>
      </div>` : ""}
    </div>
  </section>`;
}

// Tabs switch in place, each panel at its own height: the tabs stay put and only what is under the card moves. Copy writes the code or the command to the clipboard, and selects it where the clipboard is refused.
let following = null;

export function mountCodeCard(root) {
  following?.abort();
  following = null;
  const card = root.querySelector(".code-card");
  if (!card) return;
  const runner = readRunner();
  const select = (name) => {
    const tabs = [...card.querySelectorAll("[data-code-tab]")];
    chooseTab(tabs, tabs.find((tab) => tab.dataset.codeTab === name));
    for (const panel of card.querySelectorAll("[data-code-panel]")) {
      const on = panel.dataset.codePanel === name;
      panel.toggleAttribute("inert", !on);
      if (on) panel.removeAttribute("aria-hidden");
      else panel.setAttribute("aria-hidden", "true");
    }
    // On a phone a hidden panel takes no room, so its code's box could not scroll to the marks: it does on its return.
    if (name === "code" && marked !== null) mark(marked, "instant");
  };
  const run = (value) => {
    for (const button of card.querySelectorAll("[data-code-runner]"))
      button.setAttribute("aria-checked", String(button.dataset.codeRunner === value));
    const line = card.querySelector("[data-code-command]");
    if (line) line.innerHTML = commandWords(escape(command(line.dataset.codeCommand, value)));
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
    const fold = event.target.closest("[data-code-fold]");
    if (fold) {
      // The pill stays under the pointer: where the box scrolls, it scrolls by as far as the pill moved, so the lines
      // opened stand over it rather than pushing it under the box's faded foot.
      const snippet = fold.closest(".code-snippet"), block = snippet.querySelector(".code-block");
      const was = fold.getBoundingClientRect().top;
      unfold(snippet, fold.dataset.codeFold, fold.getAttribute("aria-expanded") !== "true");
      if (block && block.scrollHeight > block.clientHeight) block.scrollTop += fold.getBoundingClientRect().top - was;
    }
    const gap = event.target.closest("[data-code-gap]");
    if (gap) openGap(gap, gap.getAttribute("aria-expanded") !== "true");
    const copy = event.target.closest("[data-code-copy]");
    if (copy) {
      const source = copy.closest(".code-snippet")?.querySelector("pre code")
        ?? copy.parentElement.querySelector("code");
      // A snippet's lines are blocks with no line break between them, so its text is put together line by line.
      const text = source.querySelector(".code-line")
        ? [...source.querySelectorAll(".code-line")].map((line) => line.textContent).join("\n") : source.textContent;
      const done = () => {
        copy.innerHTML = `${DONE}<span>Copied</span>`;
        setTimeout(() => { copy.innerHTML = `${COPY}<span>Copy</span>`; }, 1600);
      };
      navigator.clipboard?.writeText(text).then(done, () => getSelection().selectAllChildren(source))
        ?? getSelection().selectAllChildren(source);
    }
  });
  // The figure above says which stage it shows; the lines that stage runs are marked, and the code's own box scrolls
  // to them when they are out of its view: at once as the page opens, smoothly as the figure moves on. The page
  // itself never moves. A stage the lesson names no lines for, or a Run trace's phase, leaves nothing marked.
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const steps = JSON.parse(card.dataset.steps || "{}");
  const stages = Object.keys(steps);
  // A stage whose marked lines stand further apart than the box shows folds the lines between them while it is
  // marked. Each gap's pill opens that gap alone, and it stays open while its stage is marked; a stage marked again
  // folds its gaps again, so every line it marks shows at once. A gap is named by its stage and first line, "0:53".
  const opened = new Set();
  let marked = null;
  const gapsOf = (line) => (line.dataset.gaps ?? "").split(" ").filter(Boolean);
  const stageOf = (gap) => Number(gap.split(":")[0]);
  const showGaps = (snippet, at) => {
    const open = (gap) => opened.has(`${snippet.dataset.snippet}:${gap}`);
    for (const line of snippet.querySelectorAll("[data-gaps]"))
      line.classList.toggle("is-gapped", gapsOf(line).some((gap) => stageOf(gap) === at && !open(gap)));
    for (const pill of snippet.querySelectorAll("[data-code-gap]")) {
      const own = stageOf(pill.dataset.codeGap) === at;
      pill.hidden = !own;
      pill.setAttribute("aria-expanded", String(own && open(pill.dataset.codeGap)));
    }
  };
  function openGap(pill, open) {
    const snippet = pill.closest(".code-snippet"), key = `${snippet.dataset.snippet}:${pill.dataset.codeGap}`;
    if (open) opened.add(key);
    else opened.delete(key);
    showGaps(snippet, stageOf(pill.dataset.codeGap));
  }
  // `scroll` is false, "smooth" or "instant".
  const mark = (stage, scroll) => {
    if (stage !== marked) opened.clear();
    marked = stage;
    for (const snippet of card.querySelectorAll(".code-snippet")) {
      const ranges = (steps[stage] ?? []).filter(([index]) => index === Number(snippet.dataset.snippet))
        .map(([, from, to]) => [from, to]);
      showGaps(snippet, stages.indexOf(stage));
      let first = null;
      for (const line of snippet.querySelectorAll(".code-line")) {
        const number = Number(line.dataset.line);
        const on = ranges.some(([from, to]) => number >= from && number <= to);
        line.classList.toggle("is-step", on);
        if (on) first ??= line;
      }
      for (const label of snippet.querySelectorAll("[data-code-now]")) {
        const on = label.dataset.codeNow === stage;
        label.setAttribute("aria-hidden", String(!on));
      }
      if (!first) continue;
      for (const line of snippet.querySelectorAll(".code-line.is-step[data-folded]"))
        unfold(snippet, line.dataset.folded, true);
      if (!scroll) continue;
      const block = snippet.querySelector(".code-block");
      const last = [...snippet.querySelectorAll(".code-line.is-step")].at(-1);
      // A quarter of the box above the first marked line, unless the last would then stand under the box's foot or
      // its fade: it stops on the top of a line it can reach, so its upper edge never cuts a line through its
      // letters, and the edge it holds more past fades (watchEdges), so a mark in that band is not yet in view.
      const tops = [...block.querySelectorAll(".code-line")].filter((line) => line.offsetParent)
        .map((line) => line.offsetTop);
      const to = showLines({ top: first.offsetTop, bottom: last.offsetTop + last.offsetHeight, tops,
        at: block.scrollTop, height: block.clientHeight, max: block.scrollHeight - block.clientHeight,
        fade: parseFloat(getComputedStyle(block).getPropertyValue("--fade")) || 0 });
      if (to !== null) block.scrollTo({ top: to, behavior: reduced || scroll === "instant" ? "instant" : "smooth" });
    }
  };
  // The page is drawn again on every route, and `root` outlives it: the previous card's listener goes with it.
  following = new AbortController();
  // The stage the figure opens on is marked at once, and the code's box stands on its lines as what the card holds is
  // first laid out, before it is painted.
  const figure = root.querySelector("[data-figure-stage]");
  if (figure) {
    mark(figure.dataset.figureStage, false);
    const stop = laidOut(card.querySelector(".code-panels"), () => { if (marked !== null) mark(marked, "instant"); });
    following.signal.addEventListener("abort", stop);
  }
  // A figure drawn for the next page says its stage before that page's card is mounted, while this card is gone.
  root.addEventListener("figure-stage", (event) => { if (card.isConnected) mark(event.detail.name, "smooth"); },
    { signal: following.signal });
  // Code scrolls down a long snippet, and sideways past a long line where the card is narrow, as on a phone: each
  // edge it holds more past fades, so a line is never cut through its letters at the card's right edge either.
  const edges = [...card.querySelectorAll(".code-block")].map((block) => watchEdges(block, "xy"));
  following.signal.addEventListener("abort", () => edges.forEach((release) => release()));
  // The card goes with the page, and its keys with it.
  tabList(card.querySelector(".code-tabs"), (tab) => select(tab.dataset.codeTab));
}

// The lesson as Markdown, to paste into an assistant and ask about it: its summary, idea, notes, code, example and
// links, all from the course data. Bold stays as Markdown's own **.
export function lessonMarkdown(lesson) {
  const lines = [`# ${lesson.title}`, "", plain(lesson.summary)];
  const idea = lesson.takeaway ? [lesson.takeaway] : lesson.takeaways ?? [];
  if (idea.length)
    lines.push("", "## The idea to keep", "", ...idea.map((point) => (idea.length > 1 ? `- ${point}` : point)));
  // A note's rows follow it as a list, each under the tag its chip shows; an aside describes the card and is left out.
  for (const concept of lesson.concepts ?? [])
    lines.push("", `**${concept.title}.** ${concept.text}`,
      ...(concept.rows ?? []).filter((row) => !row.aside).map((row) => `- ${row.tag}: ${row.text}`));
  if (lesson.codeAbout && lesson.snippets?.length) lines.push("", lesson.codeAbout);
  for (const { file, name, line, text } of lesson.snippets ?? [])
    lines.push("", `## Code: \`${name}\` in ${file}, from line ${line}`, "", "```python", text, "```");
  if (lesson.example) lines.push("", "## Run the example", "", "```bash", lesson.example, "```");
  const study = studyFor(lesson.id);
  if (study) {
    // Each value in its unit, as the chart prints it, with its change or its column where the chart prints one; a row
    // measured on a named task set says which.
    let index = 0;
    const rows = study.facts?.map(([value, label]) => [label, value]) ?? studyGroups(study).flatMap(([name, set]) =>
      set.map(([label, n, range], i) => [name ? `${name}: ${label}` : label,
        studyValue(study, n) + (study.change && i ? ` (${studyChange(n, set[0][1])} ${study.change})` : "")
          + (study.column ? ` (${study.column[0]}: ${study.column[1][index++]})` : "")
          + (range ? ` (${study.interval}: ${studyValue(study, range[0])} to ${studyValue(study, range[1])})` : "")]));
    lines.push("", "## Research case", "", study.title, "", study.question, "",
      ...study.choices.map(c => `- **${c.action}** — ${c.path.join(" → ")}. ${c.why}`),
      "", study.measure, "", ...rows.map(row => "- " + row.join(" · ")), "", study.finding, study.limit,
      "", `[${study.paper}](${study.url}) · ${study.date}`);
  }
  lines.push("", "## Read more", "", `- Chapter: ${onGitHub(lesson.doc)}`,
    ...(lesson.guide ? [`- Guide, ${lesson.guide.title} ${onGitHub(lesson.guide.doc)}`] : []),
    `- Code: ${onGitHub(lesson.source)}`,
    ...(lesson.reading ?? []).map((item) => `- ${item.title}: ${item.href}`));
  return lines.join("\n") + "\n";
}
