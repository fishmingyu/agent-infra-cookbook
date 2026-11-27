import { flowMarkup, mountFlow } from "./flow.mjs";
import { hangingLines, highlightJSON, highlightPython } from "./highlight.mjs";
import { requestBars } from "./lead-ins.mjs";
import { lessonDiagramMarkup, mountLessonDiagram } from "./lesson-diagrams.mjs";
import { mark } from "./marks.mjs";
import { mountPlayer, playerMarkup, stopPlayer } from "./player.mjs";
import { mountSearchDemo, searchDemoMarkup } from "./search-demo.mjs";
import { mountSwarmSlots, swarmSlotsMarkup } from "./swarm-slots.mjs";
import { emphasis, plain } from "./text.mjs";

// Static resources stay in reading order. Each table names its rows and columns so the same
// comparison works by eye, by keyboard or with a screen reader. A table and a list of terms sit in the frame
// of a still figure, under their heading.
const headingId = title => "resource-" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// A row's tone (`rowTones`, ok or bad) colours the verdict in one column, which the table names by its heading
// (`toneColumn`); a table that names none colours its last. So a verdict has one colour in every lesson.
export const toneColumn = (block) => {
  const at = block.toneColumn === undefined ? block.columns.length - 1 : block.columns.indexOf(block.toneColumn);
  if (at < 1) throw new Error(`${block.title}: no column named ${block.toneColumn} to tone`);
  return at;
};

// A table of three or more columns stacks on a phone (lesson-resources.css): each row stands as a block, its name
// over its values, each value under the name of its column, which `data-label` carries.
function comparison(block) {
  const headings = block.columns.map(label => `<th scope="col">${emphasis(label)}</th>`).join("");
  const toned = block.rowTones ? toneColumn(block) : -1;
  const stacks = block.columns.length >= 3;
  const label = index => stacks && block.columns[index] ? ` data-label="${emphasis(plain(block.columns[index]))}"` : "";
  // A value's words stand in one span, so stacked beside its label they stay one block.
  const value = (cell, index) => `<td${label(index)}${index === toned ? " data-toned" : ""}>${
    stacks ? `<span>${emphasis(cell)}</span>` : emphasis(cell)}</td>`;
  const row = (cells, tone = "") => `<tr data-tone="${tone}"><th scope="row"${label(0)}>${emphasis(cells[0])}</th>
    ${cells.slice(1).map((cell, index) => value(cell, index + 1)).join("")}</tr>`;
  const id = headingId(block.title);
  return `<section class="resource-comparison"><h2 id="${id}">${emphasis(block.title)}</h2>
    <div class="lead-figure"><table class="sf-table resource-table${stacks ? " is-stacking" : ""}" aria-labelledby="${id}">
    <thead><tr>${headings}</tr></thead>
    <tbody>${block.rows.map((cells, i) => row(cells, block.rowTones?.[i])).join("")}</tbody>
    ${block.footer ? `<tfoot><tr><th scope="row">${emphasis(block.footer[0])}</th>
      ${block.footer.length > 2 ? block.footer.slice(1).map((cell, index) => value(cell, index + 1)).join("")
        : `<td colspan="${block.columns.length - 1}">${emphasis(block.footer[1])}</td>`}</tr></tfoot>` : ""}</table></div></section>`;
}

// A part's code, coloured. Compact JSON has no space to wrap at, so where a phone wraps a line (lesson-resources.css)
// it breaks after a comma, between one field and the next, never inside a number or a name.
// Each line wraps under its own start (hangingLines), as the book's other code does.
const coloured = (code, language) => hangingLines(code, language === "python" ? highlightPython
  : (line) => highlightJSON(line).replace(/,(?![^<]*>)/g, ",<wbr>"));

function specimen(block) {
  const parts = block.parts.map(({ label, mark: part, lines = [], code, language }) => {
    return `<div class="resource-part"><h3>${part ? mark(part) : ""}${emphasis(label)}</h3>
      ${code ? `<pre><code>${coloured(code, language)}</code></pre>` : ""}
      ${lines.map(line => `<p>${emphasis(line)}</p>`).join("")}</div>`;
  }).join("");
  return `<section class="resource-specimen" data-layout="${block.layout ?? "columns"}">
    <h2>${emphasis(block.title)}</h2><div class="resource-parts">${parts}</div></section>`;
}

function resource(block, id) {
  switch (block.kind) {
    case "pair":
      return `<div class="resource-pair">${block.blocks.map(item => resource(item, id)).join("")}</div>`;
    case "specimen":
      return specimen(block);
    case "comparison":
      return comparison(block);
    // A list of terms may open with a paragraph that says what they have in common, as Code Mode's sources do.
    case "terms":
      return `<section class="resource-terms"><h2>${emphasis(block.title)}</h2>
        ${block.text ? `<p>${emphasis(block.text)}</p>` : ""}<div class="lead-figure"><dl>${block.items.map(([term, meaning]) =>
          `<div><dt>${emphasis(term)}</dt><dd>${emphasis(meaning)}</dd></div>`).join("")}</dl></div></section>`;
    // A diagram may say under it what it draws otherwise than its example runs, as Retries does its attempts' lengths.
    case "diagram":
      return block.disclosure
        ? `<details class="resource-replay"><summary>${emphasis(block.disclosure)}</summary><div></div></details>`
        : lessonDiagramMarkup(id) + (block.note ? `<p class="resource-note">${emphasis(block.note)}</p>` : "");
    // The lesson's parts, with the state each holds, played as a flow figure.
    case "flow":
      return flowMarkup(id);
    // A schedule the reader sets: Agent Swarm's six items run with any max_running from one to six.
    case "slots":
      return swarmSlotsMarkup();
    // A search the reader runs: Search Indexes' handbook, a question and an index, every chunk's score.
    case "search":
      return searchDemoMarkup();
    // Requests drawn to one scale, as the compaction lesson draws them: what each conversation sends. Their sizes are
    // the book's, not an example's, and the `note` under them says so.
    case "context":
      return `<section class="resource-context"><h2>${emphasis(block.title)}</h2>
        ${block.text ? `<p>${emphasis(block.text)}</p>` : ""}${requestBars(block.groups, block.legend)}${
        block.note ? `<p class="lead-note">${emphasis(block.note)}</p>` : ""}</section>`;
  }
}

export function lessonResourcesMarkup(lesson) {
  return `<div class="lesson-resources">${lesson.resources.map(block => resource(block, lesson.id)).join("")}</div>`;
}

export function mountLessonResources(root, id) {
  const primary = root.querySelector(".lesson-resources");
  let release = primary.querySelector("[data-lesson-diagram]") ? mountLessonDiagram(primary, id)
    : primary.querySelector(".flow") ? mountFlow(primary, id) : null;
  mountSwarmSlots(primary);
  mountSearchDemo(primary);
  const replay = primary.querySelector(".resource-replay");
  replay?.addEventListener("toggle", () => {
    if (!replay.isConnected) return;
    release?.();
    const slot = replay.lastElementChild;
    slot.innerHTML = replay.open ? lessonDiagramMarkup(id) : "";
    release = replay.open ? mountLessonDiagram(slot, id) : null;
  });
  // The Run trace is an entry under Go deeper; opening it plays the run under the two lists.
  const trace = root.querySelector(".lesson-run-trace");
  const opener = root.querySelector(".more-trace");
  opener.addEventListener("click", () => {
    const open = trace.hidden;
    trace.hidden = !open;
    opener.setAttribute("aria-expanded", String(open));
    trace.innerHTML = open ? playerMarkup(id, { trace: true }) : "";
    if (open) mountPlayer(trace);
    else stopPlayer();
  });
  return () => release?.();
}
