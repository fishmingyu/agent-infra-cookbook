// The learning path links to questions. Measurements stay with their context in the lesson.
// The decision has its own inputs and outcomes. It illustrates a mechanism, without simulating a paper.
import { drawOnce } from "./figure-motion.mjs";
import { studies, studyChange, studyFor, studyGroups, studyValue } from "./studies.mjs";
import { emphasis, wordBreaks } from "./text.mjs";
import { mark } from "./marks.mjs";

const number = n => String(n).padStart(2, "0");
const source = s => `<a href="${s.url}" rel="noopener" title="${emphasis(s.paper)}">${emphasis(s.source)}</a>`;
const caseLink = (s, label, arrow) => `<a href="#/case/${s.lesson}">${label}${arrow}</a>`;

// A group of marks by count, without implying that the same tasks succeeded in both conditions.
// Only values that share a denominator or a unit get bars. A bar starts at zero and ends at its value over the
// study's scale, 100 unless it names another; a speedup's bar carries a line where it would equal the baseline.
// Conditions measured on two task sets stand under each set's name, in the same order. Under the last set the
// scale's ticks stand on the bars' own axis, in the study's unit, and a faint line rises from each through the rows.
// Each row carries its place (`--row`) and each square its own (`--i`): on the screen the chart is drawn once, the
// bars growing from zero a row after another and the squares lighting in order, each value showing as its mark
// lands (`mountResearch`). Without that, and with reduced motion, it stands whole.
// The ticks of a scale: four steps where a round step makes them, else three or five, else its two ends.
export const ticksFor = scale => {
  const steps = [0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100];
  const count = n => steps.find(step => Math.abs(scale / step - n) < 1e-9);
  const step = count(4) ?? count(3) ?? count(5) ?? scale;
  return Array.from({ length: Math.round(scale / step) + 1 }, (_, i) => Math.round(i * step * 100) / 100);
};
export function chart(study) {
  const { measure, outOf, square, facts, scale = 100, parity, change, column, series, interval, floors = [] } = study;
  const share = n => scale === 100 ? n : Math.round(n / scale * 1000) / 10;
  let row = 0;
  // A column of its own beside the values: where the finding is a change, each row after its set's first prints its
  // change from it; otherwise what the study gives for each row, as Letta's costs, and where the study gives those on a
  // scale of their own (`column[2]`), as the asks a remembered yes costs, each with a short bar on it, so a difference
  // the choices turn on shows as the bars do. Where a row has an interval, it is
  // drawn across the bar and said after the value, for a screen reader. A row of an architecture takes its color, as
  // the route maps and Letta's charts draw it. A value known only as a floor (`floors`, by row), as a run ended after
  // 300 seconds, draws a bar whose end points on.
  const head = change ?? column?.[0];
  const sample = ([label, n, range], i, [[, base]]) => {
    const index = row++;
    const graph = outOf
      ? `<div aria-hidden="true" class="study-dots">${Array.from({ length: outOf }, (_, i) =>
        i < n ? `<i class="hit" style="--i:${i}"></i>` : '<i></i>').join("")}</div>`
      : `<div aria-hidden="true" class="study-bar"><i${floors.includes(index) ? ' class="is-floor"' : ""}${
        ` style="width:${share(n)}%"`}></i>${range ? `<em style="left:${
        share(range[0])}%;width:${Math.round((share(range[1]) - share(range[0])) * 10) / 10}%"></em>` : ""}${
        parity ? `<b style="left:${share(parity[0])}%"></b>` : ""}</div>`;
    const style = [`--row:${index}`, ...outOf ? [`--hits:${n}`] : [],
      ...series ? [`--arch:var(--series-${series[index]})`] : []].join(";");
    const mini = column?.[2] ? `<span class="study-mini" aria-hidden="true"><i style="width:${
      Math.round(parseFloat(column[1][index]) / column[2] * 1000) / 10}%"></i></span>` : "";
    const extra = change ? `<small>${i ? studyChange(n, base) : ""}</small>`
      : column ? `<small>${mini}${column[1][index]}</small>`
      : "";
    return `<div class="study-sample${series ? " has-arch" : ""}" style="${style}"><span>${
      emphasis(label)}</span>${graph}
        <strong>${studyValue(study, n)}${range ? `<span class="sr-only">, ${interval} ${
          studyValue(study, range[0])} to ${studyValue(study, range[1])}</span>` : ""}</strong>${extra}</div>`;
  };
  const ticks = ticksFor(scale);
  const axis = outOf || facts ? "" : `<div class="study-sample study-axis" aria-hidden="true"><span></span><div>${
    ticks.map(t => `<span style="left:${share(t)}%">${studyValue(study, t, true)}</span>`)
      .join("")}</div><span></span></div>`;
  const groups = facts ? [] : studyGroups(study);
  const comparison = facts ? `<div class="study-facts">${facts.map(([value, label], i) =>
    `<div style="--row:${i}"><strong>${value}</strong><span>${emphasis(label)}</span></div>`).join("")}</div>` :
    groups.map(([name, rows], i) => `<div class="study-rows"${outOf ? "" : ` style="--study-step:${
      share(ticks[1])}%"`}>${name || head ? `<p${head ? ' class="study-head"' : ""}><span>${emphasis(name)}</span>${
        head ? `<span>${head}</span>` : ""}</p>` : ""}${rows.map(sample).join("")}${
      i === groups.length - 1 ? axis : ""}</div>`).join("");
  // A key under the chart: the line a speedup is read against, what a square counts, or what a row's interval is.
  const key = parity ? `<p class="study-parity"><b aria-hidden="true"></b>${emphasis(parity[1])}</p>`
    : square ? `<p class="study-square"><i aria-hidden="true"></i>Each square is ${square}</p>`
    : interval ? `<p class="study-interval"><i aria-hidden="true"></i>${emphasis(interval)}</p>` : "";
  // Every row of a chart keeps one width for its values, wide enough for the longest, so its bars line up.
  const longest = facts ? 0 : Math.max(...studyGroups(study).flatMap(([, rows]) => rows)
    .map(([, n]) => studyValue(study, n).length));
  const width = longest > 7 ? ` style="--study-value:${longest}ch"` : "";
  // A model's name that joins letters and a number with a hyphen, as GPT-5.4, never breaks at it.
  const caption = emphasis(measure).replace(/\b([A-Za-z]+-\d[\w.]*)/g, '<span class="study-name">$1</span>');
  const classes = `study-chart${head ? " has-column" : ""}${column?.[2] ? " has-mini" : ""}`;
  return `<figure class="${classes}"${width}><figcaption>${caption}</figcaption>${comparison}${key}
    </figure>`;
}

export function stageCases(lessons, icon) {
  const relevant = studies.filter(s => lessons.some(lesson => lesson.id === s.lesson));
  if (!relevant.length) return "";
  return `<div class="stage-cases"><span>Optional: ${relevant.length === 1 ? "a research case" : "research cases"}</span>
    ${relevant.map(s => caseLink(s, `<span>${wordBreaks(emphasis(s.title))}</span>`, icon("arrow"))).join("")}</div>`;
}

const count = n => n.toLocaleString("en-US");
// A result that is a share draws it under its path: each row's part of its whole on one scale, 0 to 100%, the
// choice's own row last, as a chart's finding is.
const shares = ([caption, rows]) => `<figure class="case-shares"><figcaption>${emphasis(caption)}</figcaption>${
  rows.map(([label, part, whole]) => `<div><span>${emphasis(label)}</span><span class="case-share"><i style="width:${
    Math.round(part / whole * 1000) / 10}%"></i></span><b>${count(part)} of ${count(whole)} · ${
    Math.round(part / whole * 100)}%</b></div>`).join("")}</figure>`;

function outcome(choice, icon) {
  if (!choice) return `<div class="case-prompt">
    ${mark("loop", 20)}<p>Choose an action to trace the result. Try the other one to compare.</p></div>`;
  // The path's last step is the outcome: on the ground the other steps stand on, marked by its rule and its glyph.
  const last = choice.path.length - 1;
  return `<div class="case-outcome" data-works="${choice.works === true}" aria-hidden="true">
    <div class="case-path">${choice.path.map((word, n) => `<span>${n === last
      ? `<span class="case-end">${icon(choice.works === true ? "check" : "close")}${wordBreaks(emphasis(word))}</span>`
      : wordBreaks(emphasis(word))}</span>`).join(icon("arrow"))}</div>
    ${choice.shares ? shares(choice.shares) : ""}<p><strong>${emphasis(choice.result)}</strong> ${
      emphasis(choice.why)}</p>
  </div>`;
}

export function researchCase(lesson, icon) {
  const study = studyFor(lesson.id);
  if (!study) return "";
  const at = studies.indexOf(study);
  const next = studies[(at + 1) % studies.length];
  return `<section class="research-case"${
    lesson.inEnglish ? ' lang="zh-CN"' : ""} aria-labelledby="case-title" tabindex="-1">
    <header><span>${icon("book")} Research case ${number(at + 1)} / ${number(studies.length)}</span>
      <a href="#/lesson/${study.lesson}/0" data-lesson-start>Read ${emphasis(lesson.title)}</a>
    </header>
    <h2 id="case-title">${emphasis(study.title)}</h2>
    <div class="case-grid">
      <div class="case-example">
        <fieldset>
          <legend>${emphasis(study.question)}</legend>
          ${study.choices.map(({ action }, i) => `<label>
            <input type="radio" name="try-${study.lesson}" value="${i}">${emphasis(action)}</label>`).join("")}
        </fieldset>
        <div class="case-results" role="status" aria-atomic="true">
          ${outcome(null, icon)}${study.choices.map(choice => outcome(choice, icon)).join("")}
        </div>
      </div>
      <div class="case-evidence">
        <h3>What the study measured</h3>${chart(study)}
        <p>${emphasis(study.finding)}</p><p>${emphasis(study.limit)}</p>
        <div>${source(study)} ${icon("external")} · <span class="case-date">${study.date}</span></div>
      </div>
    </div>
    <footer><span>Next case</span>${caseLink(next, emphasis(next.title), icon("arrow"))}</footer>
  </section>`;
}

// Both pages can exist during a switch. Keep listeners and selections inside the page that owns them.
// A chart draws once, when half of it is on the screen (figure-motion.mjs).
export function mountResearch(main) {
  const example = main.querySelector(".case-example");
  function trace(event) {
    const at = Number(event.target.value);
    example.querySelector(".case-prompt").setAttribute("aria-hidden", "true");
    example.querySelectorAll(".case-outcome").forEach((node, i) => {
      node.setAttribute("aria-hidden", String(i !== at));
    });
  }
  example?.addEventListener("change", trace);
  const charts = drawOnce([...main.querySelectorAll(".study-chart")]);
  return () => {
    example?.removeEventListener("change", trace);
    charts();
  };
}
