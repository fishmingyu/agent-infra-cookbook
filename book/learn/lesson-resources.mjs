import { flowMarkup, mountFlow } from "./flow.mjs";
import { hangingLines, highlightJSON, highlightPython } from "./highlight.mjs";
import { requestBars } from "./lead-ins.mjs";
import { lessonDiagramMarkup, mountLessonDiagram } from "./lesson-diagrams.mjs";
import { mark } from "./marks.mjs";
import { mountPlayer, playerMarkup, stopPlayer } from "./player.mjs";
import { mountSearchDemo, searchDemoMarkup } from "./search-demo.mjs";
import { sketchMarkup } from "./sketches.mjs";
import { mountSwarmSlots, swarmSlotsMarkup } from "./swarm-slots.mjs";
import { emphasis, plain } from "./text.mjs";

// Static resources stay in reading order. Each table names its rows and columns so the same
// comparison works by eye, by keyboard or with a screen reader. A table and a list of terms sit in the frame
// of a still figure, under their heading.
const headingId = title => "resource-" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// A row's tone (`rowTones`, ok or bad) colors the verdict in one column, which the table names by its heading
// (`toneColumn`); a table that names none colors its last. So a verdict has one color in every lesson.
export const toneColumn = (block) => {
  const at = block.toneColumn === undefined ? block.columns.length - 1 : block.columns.indexOf(block.toneColumn);
  if (at < 1) throw new Error(`${block.title}: no column named ${block.toneColumn} to tone`);
  return at;
};

// Lesson text a table or a list of terms holds, with the marks of text.mjs. Links, code and bold spans are kept
// whole: a split never falls inside one.
const KEPT = /\[[^\]]+\]\((?:#\/|https:\/\/)[^)\s]+\)|`[^`]+`|\*\*.+?\*\*/g;

// A row's name written "Name: detail" parts at its first ": " outside a link, code or bold span: the name stands on
// its own line and the detail, quieter, under it ("A shadow git repository: Cline"). Gives [name, detail, the mark
// that parted them]; a name with none is [name, "", ""].
export function nameParts(text) {
  const kept = [...text.matchAll(KEPT)].map(match => [match.index, match.index + match[0].length]);
  for (let at = text.indexOf(": "); at >= 0; at = text.indexOf(": ", at + 1))
    if (!kept.some(([start, end]) => at >= start && at < end)) return [text.slice(0, at), text.slice(at + 2), ": "];
  return [text, "", ""];
}

// A cell that opens with a bold span answers first: the span is its lead, on a line of its own, and the rest its
// detail under it ("**Yes.** Nothing came back…"). The stop, comma or colon that parted the two, inside the span or
// after it, is left to the line break; it stays in the text a screen reader or a copy reads. A question or an
// exclamation keeps its mark in the lead. A span that fills its cell is a lead alone. Gives [lead, detail, mark]; a
// cell that opens otherwise, or whose span runs on into its sentence with no stop, comma or colon ("**Its task**
// alone"), has no lead: [null, text, ""].
export function leadParts(text) {
  const open = /^\*\*(.+?)\*\*/.exec(text);
  if (!open) return [null, text, ""];
  const [, lead, inside] = /^(.*?)([.,:;]?)$/.exec(open[1]);
  const [after] = /^[.,:;]?\s*/.exec(text.slice(open[0].length));
  const detail = text.slice(open[0].length + after.length);
  if (detail && !inside && !after.trim() && !/[?!]$/.test(lead)) return [null, text, ""];
  return [lead, detail, inside + after];
}

// What parts a name from its detail, or a lead from its: unseen, since a line break does its work on the page.
const parted = (mark) => mark.trim() ? `<span class="cell-sep">${emphasis(mark)}</span>` : " ";

// A row's name: its own line, then its detail.
export const rowName = (text) => {
  const [name, detail, mark] = nameParts(text);
  return detail ? `${emphasis(name)}${parted(mark)}<span class="row-detail">${emphasis(detail)}</span>` : emphasis(text);
};

// A value: its lead and detail, or plain text.
export const cellText = (text) => {
  const [lead, detail, mark] = leadParts(text);
  if (lead === null) return emphasis(text);
  return `<strong class="cell-lead">${emphasis(lead)}</strong>${
    detail ? `${parted(mark)}<span class="cell-detail">${emphasis(detail)}</span>` : ""}`;
};

// What a line of so many characters needs of a table's width from 1024px up, with the gap before its column.
const lineShare = (chars) => Math.round(chars * 0.6 + 8);
// A value column's longest line: its heading, or a cell's lead or detail, each a line of its own.
const longestLine = (block, at) => Math.max(plain(block.columns[at]).length,
  ...block.rows.flatMap((row) => leadParts(row[at] ?? "").slice(0, 2)).map((line) => plain(line).length));

// The row names' column takes a share of the table set by its longest name (the part before a detail) and its
// heading, from 14% for a number, so that from 1024px up a name stands on one line where it can. Beside two or more
// columns of sentences a phrase takes at most 26%; beside values that are all a few words (`compactValues`), or one
// column, which have room to spare, up to 40%, so "Both, then a reranker takes the top 150 to 20" no longer leaves
// "20" on a line of its own beside columns three-quarters empty (R9C-02). Beside a verdict and one column of
// sentences (`verdictColumn`) it takes up to 40% too, where that column keeps what its longest line needs, so
// Trajectory's trials stand on one line beside their records. The value columns share the rest equally
// (`table-layout: fixed`), so alternatives set side by side always compare at one width; a verdict alone takes less
// (`verdictShare`).
export function nameShare(block) {
  const names = block.rows.map(([name]) => plain(nameParts(name)[0]).length);
  const verdict = verdictColumn(block);
  const need = (at) => lineShare(longestLine(block, at));
  const most = verdict > 0 && block.columns.length === 3
    ? Math.max(26, Math.min(40, 100 - need(verdict) - need(3 - verdict)))
    : compactValues(block) || block.columns.length === 2 ? 40 : 26;
  return Math.min(most, Math.max(14, lineShare(Math.max(plain(block.columns[0]).length, ...names))));
}

// A table's verdict column: a short answer in each row, beside a column of sentences that gives its grounds, as
// "Holds?" beside "Evidence". It is the column the rows' tones color (`toneColumn`), or else one whose every cell is
// a lead alone, where each cell is a lead of a few words (24 characters or fewer) and at most a detail as short. A
// verdict and its grounds are no alternatives, so the verdict need not stand as wide as its grounds. A table of one
// value column, or of values that are all a few words (`compactValues`), has none: its values compare at one width.
// Gives the column's index, or -1.
export function verdictColumn(block) {
  if (block.columns.length < 3 || compactValues(block)) return -1;
  const cells = (at) => block.rows.map((row) => leadParts(row[at] ?? ""));
  const short = (at) => cells(at)
    .every(([lead, detail]) => lead !== null && plain(lead).length <= 24 && plain(detail).length <= 24);
  const toned = block.rowTones ? toneColumn(block) : -1;
  if (toned > 0) return short(toned) ? toned : -1;
  return block.columns.findIndex((_, at) => at > 0 && short(at) && cells(at).every(([, detail]) => !detail));
}

// The verdict column's share of the table, reckoned as a name's: what its longest line needs, a lead, a detail or its
// heading, so that from 1024px up each stands on one line, and never more than an even share. The other value columns
// share the rest equally. 0 where the table has no verdict column.
export function verdictShare(block) {
  const at = verdictColumn(block);
  if (at < 0) return 0;
  const even = Math.floor((100 - nameShare(block)) / (block.columns.length - 1));
  return Math.min(even, lineShare(longestLine(block, at)));
}

// A table's shares, as its style. Where the table is narrow, in a pair or a narrow column (lead-ins.css), its names
// take half as much again, never more than two fifths (`--name-narrow`), so the values keep more of the table than
// the names, and beside a verdict at most half of what the verdict leaves, so its grounds keep as much as the names.
// Caching's names took 51% of a phone's table at 34% × 1.5, its leads broken over two lines (R10C-03).
export const NARROW_MOST = 40;
export function tableShares(block) {
  const name = nameShare(block), verdict = verdictShare(block);
  const narrow = Math.min(Math.round(name * 1.5), NARROW_MOST, verdict ? Math.floor((100 - verdict) / 2) : 100);
  return verdict ? `--name-share: ${name}%; --verdict-share: ${verdict}%; --name-narrow: ${narrow}%`
    : `--name-share: ${name}%; --name-narrow: ${narrow}%`;
}

// Every value of a table, and of its total, is a few words, so on a phone two stand side by side.
export const compactValues = (block) => [...block.rows, ...(block.footer?.length > 2 ? [block.footer] : [])]
  .every(cells => cells.slice(1).every(cell => plain(cell).length <= 24));

// A table of three or more columns stacks on a phone (lead-ins.css): each row stands as a block under its name,
// each value under the name of its column, which `data-label` carries; where every value is a few words
// (`is-compact`), two stand side by side. A footer of two cells is the table's conclusion, its label over its text,
// in one cell across the table, or, labeled "Source", the citation its rows come from, a small line under it; a
// footer of more cells is a total, one in each column.

function comparison(block) {
  const verdict = verdictColumn(block);
  const headings = block.columns.map((label, index) =>
    `<th scope="col"${index === verdict ? " data-verdict" : ""}>${emphasis(label)}</th>`).join("");
  const toned = block.rowTones ? toneColumn(block) : -1;
  const stacks = block.columns.length >= 3;
  const kind = stacks ? ` is-stacking${compactValues(block) ? " is-compact" : ""}` : "";
  const label = index => stacks && block.columns[index] ? ` data-label="${emphasis(plain(block.columns[index]))}"` : "";
  const value = (cell, index) => `<td${label(index)}${index === toned ? " data-toned" : ""}>${cellText(cell)}</td>`;
  const row = (cells, tone = "") => `<tr data-tone="${tone}"><th scope="row"${label(0)}>${rowName(cells[0])}</th>
    ${cells.slice(1).map((cell, index) => value(cell, index + 1)).join("")}</tr>`;
  const id = headingId(block.title);
  const footer = !block.footer ? "" : block.footer.length > 2
    ? `<tfoot class="is-total"><tr><th scope="row">${emphasis(block.footer[0])}</th>
      ${block.footer.slice(1).map((cell, index) => value(cell, index + 1)).join("")}</tr></tfoot>`
    : block.footer[0] === "Source"
    ? `<tfoot class="is-source"><tr><td colspan="${block.columns.length}"><p class="resource-source"><b>Source</b>: ${
      emphasis(block.footer[1])}</p></td></tr></tfoot>`
    : `<tfoot class="is-conclusion"><tr><td colspan="${block.columns.length}"><div class="resource-conclusion">
      <b>${emphasis(block.footer[0])}</b> <p>${emphasis(block.footer[1])}</p></div></td></tr></tfoot>`;
  return `<section class="resource-comparison"><h2 id="${id}">${emphasis(block.title)}</h2>
    <div class="lead-figure"><table class="sf-table resource-table${kind}" aria-labelledby="${id}"
      style="${tableShares(block)}">
    <thead><tr>${headings}</tr></thead>
    <tbody>${block.rows.map((cells, i) => row(cells, block.rowTones?.[i])).join("")}</tbody>${footer}</table>
    </div></section>`;
}

// A part's code, colored. Compact JSON has no space to wrap at, so where a phone wraps a line (lesson-resources.css)
// it breaks after a comma, between one field and the next, never inside a number or a name.
// Each line wraps under its own start (hangingLines), as the book's other code does.
const colored = (code, language) => hangingLines(code, language === "python" ? highlightPython
  : (line) => highlightJSON(line).replace(/,(?![^<]*>)/g, ",<wbr>"));

function specimen(block) {
  const parts = block.parts.map(({ label, mark: part, lines = [], code, language }) => {
    return `<div class="resource-part"><h3>${part ? mark(part) : ""}${emphasis(label)}</h3>
      ${code ? `<pre><code>${colored(code, language)}</code></pre>` : ""}
      ${lines.map(line => `<p>${emphasis(line)}</p>`).join("")}</div>`;
  }).join("");
  // A specimen may open with a sentence that sets up what its parts set side by side, as a list of terms does.
  return `<section class="resource-specimen" data-layout="${block.layout ?? "columns"}">
    <h2>${emphasis(block.title)}</h2>${block.text ? `<p>${emphasis(block.text)}</p>` : ""}<div class="resource-parts">${
    parts}</div></section>`;
}

// A floor plan seen from above, once per program database: the walls, the printer S and the mail room M, how many of
// the routes a database keeps end on each square, a grid's blocks as dashed lines, and the route that reached M. Its
// numbers are examples/71_map_elites.py's, which a test checks.
const SQUARE = 40;
function floorPlan(floor, { ends = {}, blocks = 0, path = null }) {
  const [w, h] = [floor[0].length, floor.length];
  const center = ([x, y]) => `${x * SQUARE + SQUARE / 2},${y * SQUARE + SQUARE / 2}`;
  // The squares and their names first, then the blocks and the route, and the ends last, over the route they end.
  const squares = floor.flatMap((row, y) => [...row].map((mark, x) => `<rect class="floor-square${
    mark === "#" ? " is-wall" : ""}" x="${x * SQUARE}" y="${y * SQUARE}" width="${SQUARE}" height="${SQUARE}"/>${
    mark === "S" || mark === "M"
      ? `<text class="floor-name" x="${x * SQUARE + 4}" y="${y * SQUARE + 13}">${mark}</text>` : ""}`)).join("");
  // A count stands a little below and right of the square's middle, clear of the name in its top left corner.
  const counts = Object.entries(ends).map(([at, count]) => {
    const [x, y] = at.split(",").map(Number);
    const [cx, cy] = [x * SQUARE + SQUARE / 2 + 4, y * SQUARE + SQUARE / 2 + 4];
    return `<circle class="floor-end" cx="${cx}" cy="${cy}" r="11"/><text class="floor-count" x="${cx}" y="${
      cy + 4.5}">${count}</text>`;
  }).join("");
  const across = (count, size) => [...Array(Math.ceil(count / blocks) - 1)].map((_, i) => (i + 1) * blocks * size);
  const lines = blocks ? across(w, SQUARE).map((x) => `<line class="floor-block" x1="${x}" y1="0" x2="${x}" y2="${
    h * SQUARE}"/>`).join("") + across(h, SQUARE).map((y) => `<line class="floor-block" x1="0" y1="${y}" x2="${
    w * SQUARE}" y2="${y}"/>`).join("") : "";
  // The route that arrived, with a small dot where it turns, so its corners do not read as routes of their own.
  const route = path ? `<polyline class="floor-route" points="${path.map(center).join(" ")}"/>${path.slice(1, -1)
    .map((point) => `<circle class="floor-turn" cx="${center(point).split(",")[0]}" cy="${center(point).split(",")[1]}"
      r="4"/>`).join("")}` : "";
  return `<svg class="floor-plan" viewBox="-1 -1 ${w * SQUARE + 2} ${h * SQUARE + 2}" aria-hidden="true">${squares}${
    lines}${route}${counts}</svg>`;
}

// A grid's feature map, apart from the floor: one cell for each block, its elite's id and score over those it
// replaced, struck out; the ids on the line to the route that arrived are in the accent.
function featureMap(map) {
  const line = new Set(map.line ?? []);
  const id = (name) => `<span class="${line.has(name) ? "is-line" : ""}">${name}</span>`;
  const cells = [...Array(map.rows)].flatMap((_, y) => [...Array(map.columns)].map((_, x) => {
    const held = map.cells[`${x},${y}`] ?? [];
    const [elite, ...replaced] = [...held].reverse();
    const shown = elite ? `<b>${id(elite[0])} ${elite[1].toFixed(2)}</b>` : "";
    return `<div class="feature-cell${elite ? "" : " is-empty"}">${shown}${
      replaced.map(([name, score]) => `<s>${id(name)} ${score.toFixed(2)}</s>`).join("")}</div>`;
  })).join("");
  const said = `${plain(map.title)}: ${plain(map.description)}`.replace(/"/g, "&quot;");
  return `<figure class="floor-panel feature-panel" role="img" aria-label="${said}"><figcaption>${
    emphasis(map.title)}</figcaption>
    <div class="feature-map" style="--columns:${map.columns}">${cells}</div></figure>`;
}

function floor(block) {
  const panels = block.panels.map((panel) => `<figure class="floor-panel" role="img" aria-label="${
    plain(panel.label).replace(/"/g, "&quot;")}: ${plain(panel.description).replace(/"/g, "&quot;")}">
      <figcaption>${emphasis(panel.label)}</figcaption>${floorPlan(block.floor, panel)}</figure>`).join("");
  return `<section class="resource-floor"><h2>${emphasis(block.title)}</h2>
    ${block.text ? `<p>${emphasis(block.text)}</p>` : ""}<div class="floor-panels">${panels}${
    block.map ? featureMap(block.map) : ""}</div>
    ${block.legend ? `<p class="floor-legend">${emphasis(block.legend)}</p>` : ""}
    ${block.note ? `<p class="lead-note">${emphasis(block.note)}</p>` : ""}</section>`;
}

function resource(block, id) {
  switch (block.kind) {
    case "pair":
      return `<div class="resource-pair">${block.blocks.map(item => resource(item, id)).join("")}</div>`;
    case "specimen":
      return specimen(block);
    case "comparison":
      return comparison(block);
    // Program databases drawn on the floor plan their routes cross: Evolve a Program's MAP-Elites grid.
    case "floor":
      return floor(block);
    // A list of terms may open with a paragraph that says what they have in common, as Code Mode's sources do. A term
    // is a row's name and its meaning a value: "Name: detail" and a leading bold span part as they do in a table.
    case "terms":
      return `<section class="resource-terms"><h2>${emphasis(block.title)}</h2>
        ${block.text ? `<p>${emphasis(block.text)}</p>` : ""}<div class="lead-figure"><dl>${block.items.map(([term, meaning]) =>
          `<div><dt>${rowName(term)}</dt><dd>${cellText(meaning)}</dd></div>`).join("")}</dl></div></section>`;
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
    // A section with a still picture of its own: its heading, a sentence or two, the picture and a note (sketches.mjs).
    case "sketch":
      return sketchMarkup(block);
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
  // A lesson may play a diagram and a flow, as Plans & Verification plays its plan, then plan mode: each runs alone.
  const diagram = primary.querySelector("[data-lesson-diagram]") ? mountLessonDiagram(primary, id) : null;
  const flow = primary.querySelector(".flow") ? mountFlow(primary, id) : null;
  let replayed = null;
  mountSwarmSlots(primary);
  mountSearchDemo(primary);
  const replay = primary.querySelector(".resource-replay");
  replay?.addEventListener("toggle", () => {
    if (!replay.isConnected) return;
    replayed?.();
    const slot = replay.lastElementChild;
    slot.innerHTML = replay.open ? lessonDiagramMarkup(id) : "";
    replayed = replay.open ? mountLessonDiagram(slot, id) : null;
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
  return () => { diagram?.(); flow?.(); replayed?.(); };
}
