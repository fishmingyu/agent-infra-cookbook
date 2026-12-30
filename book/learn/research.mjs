// The learning path links to questions. Measurements stay with their context in the lesson.
// The decision has its own inputs and outcomes. It illustrates a mechanism, without simulating a paper.
import { studies, studyFor, studyGroups, studyValue } from "./studies.mjs";
import { emphasis } from "./text.mjs";
import { mark } from "./marks.mjs";

const number = n => String(n).padStart(2, "0");
const source = s => `<a href="${s.url}" rel="noopener" title="${emphasis(s.paper)}">${emphasis(s.source)}</a>`;
const caseLink = (s, label, arrow) => `<a href="#/case/${s.lesson}">${label}${arrow}</a>`;

// A group of marks by count, without implying that the same tasks succeeded in both conditions.
// Only values that share a denominator or a unit get bars. A bar starts at zero and ends at its value over the
// study's scale, 100 unless it names another; a speedup's bar carries a line where it would equal the baseline.
// Conditions measured on two task sets stand under each set's name, in the same order.
export function chart(study) {
  const { measure, outOf, facts, scale = 100, parity } = study;
  const share = n => scale === 100 ? n : Math.round(n / scale * 1000) / 10;
  const sample = ([label, n]) => {
    const graph = outOf
      ? `<div aria-hidden="true" class="study-dots">${Array.from({ length: outOf }, (_, i) =>
        i < n ? '<i class="hit"></i>' : '<i></i>').join("")}</div>`
      : `<div aria-hidden="true" class="study-bar"><i style="width:${share(n)}%"></i>${
        parity ? `<b style="left:${share(parity[0])}%"></b>` : ""}</div>`;
    return `<div class="study-sample"><span>${emphasis(label)}</span>${graph}
        <strong>${studyValue(study, n)}</strong></div>`;
  };
  const comparison = facts ? `<div class="study-facts">${facts.map(([value, label]) =>
    `<div><strong>${value}</strong><span>${emphasis(label)}</span></div>`).join("")}</div>` :
    studyGroups(study).map(([name, rows]) => `<div class="study-rows">${
      name ? `<p>${emphasis(name)}</p>` : ""}${rows.map(sample).join("")}</div>`).join("");
  const key = parity ? `<p class="study-parity"><b aria-hidden="true"></b>${emphasis(parity[1])}</p>` : "";
  // Every row of a chart keeps one width for its values, wide enough for the longest, so its bars line up.
  const longest = facts ? 0 : Math.max(...studyGroups(study).flatMap(([, rows]) => rows)
    .map(([, n]) => studyValue(study, n).length));
  const width = longest > 7 ? ` style="--study-value:${longest}ch"` : "";
  return `<figure class="study-chart"${width}><figcaption>${emphasis(measure)}</figcaption>${comparison}${key}
    </figure>`;
}

export function stageCases(lessons, icon) {
  const relevant = studies.filter(s => lessons.some(lesson => lesson.id === s.lesson));
  if (!relevant.length) return "";
  return `<div class="stage-cases"><span>Research ${relevant.length === 1 ? "case" : "cases"}</span>
    ${relevant.map(s => caseLink(s, emphasis(s.title), icon("arrow"))).join("")}</div>`;
}

function outcome(choice, icon) {
  if (!choice) return `<div class="case-prompt">
    ${mark("loop", 20)}<p>Choose an action to trace the result. Try the other one to compare.</p></div>`;
  return `<div class="case-outcome" data-works="${choice.works === true}" aria-hidden="true">
    <div class="case-path">${choice.path.map(word => `<span>${emphasis(word)}</span>`).join(icon("arrow"))}</div>
    <p><strong>${emphasis(choice.result)}</strong> ${emphasis(choice.why)}</p>
  </div>`;
}

export function researchCase(lesson, icon) {
  const study = studyFor(lesson.id);
  if (!study) return "";
  const at = studies.indexOf(study);
  const next = studies[(at + 1) % studies.length];
  return `<section class="research-case" aria-labelledby="case-title" tabindex="-1">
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
        <div>${source(study)} ${icon("external")} · ${study.date}</div>
      </div>
    </div>
    <footer><span>Next case</span>${caseLink(next, emphasis(next.title), icon("arrow"))}</footer>
  </section>`;
}

// Both pages can exist during a switch. Keep listeners and selections inside the page that owns them.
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
  return () => example?.removeEventListener("change", trace);
}
