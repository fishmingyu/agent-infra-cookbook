import { expandedControls } from "./expanded-models.mjs";
import { lessonPart, renderRuntimeMap } from "./engineering.mjs";
import { defaults, forget, newMemory, remember, simulate } from "./labs.mjs";
import {
  PROGRESS_IDS,
  lessonNumber,
  migrateProgress,
  nextLesson,
  pathLessons,
  pathProgress,
  resumeLesson,
  unitPages,
} from "./learning-path.mjs";
import { mountRequest } from "./request-ui.mjs";
import { highlightPython } from "./highlight.mjs";
import { hasFilm, mountPlayer, playerMarkup, stopPlayer } from "./player.mjs";
import { mountStreamReplay, streamReplayMarkup } from "./stream-replay.mjs";
import { flowMarkup, hasFlow, mountFlow } from "./flow.mjs";
import { leadIn, partLink } from "./lead-ins.mjs";
import { hasTimeAxis, mountTimeAxis, timeAxisMarkup } from "./time-axis.mjs";
import { mountToolsWalkthrough, toolsWalkthroughMarkup } from "./tools-walkthrough.mjs";
import { mountStructuredOutput, structuredOutputMarkup } from "./structured-output.mjs";
import { lessonResourcesMarkup, mountLessonResources } from "./lesson-resources.mjs";
import { renderScene } from "./scenes.mjs";
import {
  CONFIDENCE,
  assembleRequest,
  assemblyComplete,
  cardsComplete,
  cardsResult,
  cardsStart,
  checkedColumn,
  comparison,
  debugView,
  edit,
  emphasis,
  emptyPrediction,
  plain,
  ready,
  surface,
} from "./predict.mjs";

const app = document.querySelector("#app");
const searchDialog = document.querySelector("#search-dialog");
const resetDialog = document.querySelector("#reset-dialog");
const diagramDialog = document.querySelector("#diagram-dialog");
let diagramZoom = 1;
let diagramFitWidth = 0;
const STORAGE = "agent-lab-progress-v1";
const THEME = "agent-lab-theme-v1";
const steps = ["Predict", "Experiment", "Understand", "Apply"];
const paths = {
  arrow: "M4 8h12m-5-5 5 5-5 5",
  external: "M6 3H3v10h10v-3M9 2h5v5M7 9l7-7",
  search: "m11 11 4 4M12 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
  book: "M8 3C5 1 3 2 1 3v11c2-1 4-2 7 0m0-11c3-2 5-1 7 0v11c-2-1-4-2-7 0V3Z",
  check: "m3 8 3 3 7-7",
  play: "m5 2 9 6-9 6V2Z",
  reset: "M3 5a6 6 0 1 1-1 5M3 1v4h4",
  chevron: "m6 3 5 5-5 5",
  clock: "M8 4v4l3 2M15 8A7 7 0 1 1 1 8a7 7 0 0 1 14 0Z",
  moon: "M13 10A6 6 0 0 1 6 2a6 6 0 1 0 7 8Z",
  sun: "M8 1v1m0 12v1M1 8h1m12 0h1M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1M11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  menu: "M2 4h12M2 8h12M2 12h12",
  close: "m3 3 10 10M13 3 3 13",
  bulb: "M5 12h6m-5 3h4M5 10C0 5 4 1 8 1s8 4 3 9v1H5v-1Z",
  code: "m5 4-4 4 4 4m6-8 4 4-4 4M9 2 7 14",
  dots: "M3 8h.01M8 8h.01M13 8h.01",
};
const icon = (name, cls = "") =>
  html`<svg
    class="icon ${cls}"
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="${paths[name] || paths.arrow}" />
  </svg>`;
// Interpolated user text must be escaped before composing trusted markup.
const html = (parts, ...values) =>
  parts.reduce((output, part, index) => output + part + (index < values.length ? values[index] : ""), "");
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

let requestMarkup = "";
let releaseRequest = null;
let releaseTools = null;
let releaseStream = null;
let releaseWalk = null;
function coursePages() { return [curriculum.introduction, ...lessons]; }
let curriculum;
let lessons;
let progress = stored(STORAGE, {});
if (!progress || Array.isArray(progress) || typeof progress !== "object") progress = {};
if (!Array.isArray(progress.completed)) progress.completed = [];
if (progress.path !== "full") progress.path = "core";
if (!progress.notes || Array.isArray(progress.notes) || typeof progress.notes !== "object") progress.notes = {};
if (!progress.firstTry || Array.isArray(progress.firstTry) || typeof progress.firstTry !== "object")
  progress.firstTry = {};
progress = migrateProgress(progress);
let storageAvailable = true;
let theme = stored(THEME, "light") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;
const states = new Map();
let route = { id: null, step: 0 };
let timer;

function persist() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(progress));
  } catch {
    storageAvailable = false;
  }
}

// Sample memory starts with the facts the scenario describes, so a prediction about them can be checked.
function scenarioMemory(lesson) {
  return (lesson.predict?.seed || []).reduce((memory, [person, text]) => remember(memory, person, text), newMemory());
}

function state(id) {
  const lesson = lessons.find((item) => item.id === id);
  if (!states.has(id))
    states.set(id, {
      settings: { ...defaults[id] },
      // A lesson that is a figure, an idea and its readings has no prediction or experiment behind it.
      prediction: lesson.predict ? emptyPrediction(lesson) : null,
      confidence: "",
      locked: false,
      checked: [],
      picks: [],
      hint: 0,
      result: null,
      cursor: 0,
      memory: scenarioMemory(lesson),
      memoryError: "",
      observed: false,
      sceneFrame: 0,
      sceneParts: {},
      sceneTime: null,
      assembly: { roles: {}, submitted: false, next: null, mistake: false },
      cards: null,
    });
  return states.get(id);
}

function linkSource(path) {
  return `source/${path}.html`;
}

function readRoute() {
  const match = location.hash.match(/^#\/lesson\/([a-z-]+)(?:\/(\d))?$/);
  if (match?.[1] === "resume") {
    history.replaceState(null, "", "#/lesson/sessions/0");
    return { id: "sessions", step: 0 };
  }
  if (match && coursePages().some((lesson) => lesson.id === match[1])) {
    return { id: match[1], step: Math.max(0, Math.min(3, Number(match[2] || 0))) };
  }
  // The home page, asked to show where one part of the runtime is.
  const part = location.hash.match(/^#\/part\/([a-z]+)$/)?.[1];
  return { id: null, step: 0, ...(part ? { part } : {}) };
}

// Shows where a part is on the home map: the page stands on the part at once, thin rings spread from it and it
// glows faintly, three times. Without motion a ring stands around it for a few seconds.
function showPart(id) {
  const found = document.querySelector(`.runtime-map [data-component="${CSS.escape(id)}"]`);
  if (!found) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  found.scrollIntoView({ block: "center", behavior: "instant" });
  const box = found.getBBox(), rings = [0, 1].map((n) => {
    const ring = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [name, value] of Object.entries({ x: box.x, y: box.y, width: box.width, height: box.height, rx: 8 }))
      ring.setAttribute(name, value);
    ring.setAttribute("class", "e-ripple");
    ring.style.cssText = `--sx:${(box.width + 56) / box.width};--sy:${(box.height + 56) / box.height};--n:${n}`;
    found.parentNode.append(ring);
    return ring;
  });
  found.classList.add("is-found");
  setTimeout(() => { for (const ring of rings) ring.remove(); found.classList.remove("is-found"); }, calm ? 3000 : 5600);
}

function navigate(id, step = 0) {
  location.hash = id ? `/lesson/${id}/${step}` : "/";
}

function header() {
  return html`<header class="topbar">
    <a class="brand" href="#/" aria-label="The Agent Lab home"
      ><img class="brand-mark" src="learn/mark.svg" alt="" width="30" height="30" />
      <span>The Agent Lab<span class="brand-sub">Agent Infra Cookbook</span></span></a
    >
    <nav class="top-nav" aria-label="Main navigation">
      <a href="#/" class="top-link active">Learn by doing</a>
      <a href="reference.html" class="top-link">Reference</a>
    </nav>
    <div class="top-actions">
      <button class="search-button" data-action="search" aria-label="Search the course">
        ${icon("search")}<span>Find a question</span><kbd>/</kbd>
      </button>
      <button
        class="icon-button theme-button"
        data-action="theme"
        aria-label="Switch to ${theme === "light" ? "dark" : "light"} theme"
      >
        ${icon(theme === "light" ? "moon" : "sun")}
      </button>
      <button
        class="icon-button mobile-menu"
        data-action="menu"
        aria-label="Toggle learning path"
        aria-expanded="false"
      >
        ${icon("menu")}
      </button>
    </div>
  </header>`;
}

// Sidebar stages keep their state across navigation, so a link never moves under the pointer. Before any stage has
// been drawn, all are open on the home page and a lesson opens only its own; a lesson always opens its own on arrival.
const stageChoices = new Map();

function sidebar() {
  const { completed: count, total } = pathProgress(coursePages(), progress);
  const current = route.id ? coursePages().find((lesson) => lesson.id === route.id).group : null;
  return html`<aside class="sidebar" aria-label="Learning path">
    <div class="sidebar-head">
      <a class="overview-link ${route.id ? "" : "selected"}" href="#/"
        >${icon("book")} Learning path ${icon("arrow")}</a
      >
    </div>
    <nav class="lesson-nav">
      ${curriculum.groups
        .map(
          (group) =>
            html`<details
              class="nav-group"
              data-stage="${group.id}"
              ${(stageChoices.get(group.id) ?? (!current || group.id === current)) ? "open" : ""}
            >
              <summary><h2>${escape(group.label)}</h2>${icon("chevron")}</summary>
              ${coursePages()
                .filter((lesson) => lesson.group === group.id)
                .map((lesson) => {
                  const done = lesson.id === "request" ? progress.introDone : progress.completed.includes(lesson.id);
                  const unit = unitPages(coursePages(), lesson);
                  const number = lessonNumber(coursePages(), lesson);
                  // A unit gets a row of its own above its first part; it is checked when every part is.
                  const unitDone = unit.every((page) => progress.completed.includes(page.id));
                  const part = unit.length ? "is-part" : "";
                  const head =
                    unit[0] === lesson
                      ? html`<a
                          class="lesson-link lesson-unit ${unitDone ? "completed" : ""}"
                          href="#/lesson/${lesson.id}/0"
                          ><span class="lesson-number">${unitDone ? icon("check") : number.slice(0, 2)}</span
                          ><span>${escape(lesson.unit)}</span></a
                        >`
                      : "";
                  return head + html`<a
                    class="lesson-link ${route.id === lesson.id ? "current" : ""} ${done ? "completed" : ""} ${part}"
                    href="#/lesson/${lesson.id}/0"
                    ${route.id === lesson.id ? 'aria-current="page"' : ""}
                  >
                    <span class="lesson-number">${done ? icon("check") : number.slice(unit.length ? 3 : 0)}</span
                    ><span
                      >${escape(lesson.short)}${lesson.path === "deep-dive"
                        ? '<abbr class="lesson-optional" title="Optional deep dive">*</abbr>'
                        : ""}</span
                    ></a
                  >`;
                })
                .join("")}
            </details>`,
        )
        .join("")}
    </nav>
    <div class="sidebar-bottom">
      <div class="progress-label">
        <span>${progress.path === "core" ? "Core route" : "Full course"}</span
        ><strong>${count}<span> / ${total}</span></strong>
      </div>
      <div
        class="progress-track"
        role="progressbar"
        aria-label="${progress.path === "core" ? "Core route" : "Full course"} lessons completed"
        aria-valuenow="${count}"
        aria-valuemin="0"
        aria-valuemax="${total}"
      >
        <i style="width:${(count / total) * 100}%"></i>
      </div>
      <div class="progress-foot">
        <span>* Optional</span><button data-action="reset-progress">Reset</button>
      </div>
      <p class="progress-note" ${storageAvailable ? "hidden" : ""}>Progress is kept for this visit only</p>
      <a class="sidebar-source" href="https://github.com/fishmingyu/agent-infra-cookbook"
        >Explore the source ${icon("external")}</a
      >
    </div>
  </aside>`;
}

// Standalone pages in book/learn, each testing one runtime contract: [page, lab, question].
const EXPERIMENTS = [
  ["shared-budget", "Shared budget", "Can two workers spend the same tokens?"],
  ["decision-calibration", "Probability", "Can a stricter router make more mistakes?"],
  ["branch-context", "Branches", "Which history changes when a saved handoff arrives late?"],
  ["interactive-inputs", "Input", "When can a new instruction take effect?"],
  ["swarm-dispatch", "Dispatch", "The artifact survived. Must the model run again?"],
  ["swarm-recovery", "Ownership", "Can a replaced worker still publish?"],
  ["child-tree", "Descendants", "Who still owns the child after restart?"],
  ["response-records", "Responses", "Which model output survived the failed save?"],
  ["model-steps", "Model steps", "Where does a cold workflow resume?"],
  ["context-recovery", "Context", "Which decision survived restart?"],
  ["phase-scheduler", "Scheduler", "Who owns the phase after restart?"],
  ["compaction-jobs", "Summaries", "The source committed. Why is the job still running?"],
  ["automatic-summaries", "Automatic summaries", "Keep answering. What must survive?"],
  ["dependency-waits", "Dependencies", "Two children. One worker. Now what?"],
];

function home() {
  const { completed, total } = pathProgress(coursePages(), progress);
  const resume = resumeLesson(coursePages(), progress);
  const start = !progress.introDone ? curriculum.introduction : resume || pathLessons(coursePages(), progress.path)[0];
  const core = pathLessons(coursePages(), "core");
  return html`<main id="main" class="main home-main" tabindex="-1">
    <section class="hero" aria-labelledby="hero-title">
      <div>
        <h1 id="hero-title">What makes a model an agent?</h1>
        <p class="hero-description">
          Watch each mechanism run one event at a time, with the line of Python that does it. Then change the condition it
          depends on and see what breaks.
        </p>
        <div class="path-choice" role="group" aria-label="Choose a learning route">
          ${[
            ["core", "Core route", `${core.length} lessons · recommended first`],
            ["full", "Full course", `${coursePages().length} lessons · includes deep dives`],
          ]
            .map(
              ([path, title, detail]) =>
                html`<button data-action="set-path" data-path="${path}" aria-pressed="${progress.path === path}">
                  <strong>${title}</strong><span>${detail}</span>
                </button>`,
            )
            .join("")}
        </div>
        <a class="button primary hero-cta" href="#/lesson/${start.id}/0"
          >${!progress.introDone
            ? "Start with Talk to an LLM"
            : !resume
            ? "Review this route"
            : completed || resume.id === progress.last
              ? "Continue your route"
              : "Start with the first lesson"}
          ${icon("arrow")}</a
        >
        <p class="hero-note">Begin with a live model request, then explore the simulated lessons. Live sending is optional.</p>
      </div>
      ${renderRuntimeMap(coursePages(), { groups: curriculum.groups })}
    </section>
    <section class="how-it-works" aria-labelledby="how-title">
      <h2 id="how-title">How each lesson works</h2>
      <ol class="method-steps">
        ${[
          ["Watch", "Step through a figure or a film of one run."],
          ["Keep the idea", "Each lesson leaves one idea, stated in a sentence or two."],
          ["Go deeper", "Run the example, or read how other agents handle the same thing."],
        ]
          .map(([name, detail], i) => html`<li><b>${i + 1}</b><strong>${name}</strong><span>${detail}</span></li>`)
          .join("")}
      </ol>
      <p class="project-line">
        <a href="docs/learning-path.html">Routes and reference map ${icon("arrow")}</a>
      </p>
    </section>
    <section class="path-section" aria-labelledby="path-title">
      <div class="section-heading">
        <h2 id="path-title">The learning path: eight stages</h2>
        <span class="path-count"
          >${completed} / ${total} on your ${progress.path === "core" ? "core route" : "full course"} · * optional deep
          dive</span
        >
      </div>
      ${curriculum.groups
        .map(
          (group, groupIndex) =>
            html`<section class="path-group" id="stage-${group.id}">
              <div class="path-group-title">
                <h3>${groupIndex + 1}. ${escape(group.label)}</h3>
                <p>${escape(group.description)}</p>
                ${!lessons.some((lesson) => lesson.group === group.id && lesson.path === "core")
                  ? '<span class="stage-optional">Optional stage</span>'
                  : ""}
              </div>
              <div class="path-rows">
                ${coursePages()
                  .filter((lesson) => lesson.group === group.id)
                  .map((lesson) => {
                    const done = lesson.id === "request" ? progress.introDone : progress.completed.includes(lesson.id);
                    const unit = unitPages(coursePages(), lesson);
                    const number = lessonNumber(coursePages(), lesson);
                    const unitDone = unit.every((page) => progress.completed.includes(page.id));
                    const head =
                      unit[0] === lesson
                        ? html`<div class="path-row path-unit ${unitDone ? "is-complete" : ""} ${
                            unit.every((page) => page.path === "deep-dive") ? "is-optional" : ""}">
                            <span class="path-state">${unitDone ? icon("check") : number.slice(0, 2)}</span>
                            <div class="path-row-copy"><h4>${escape(lesson.unit)}</h4></div>
                            <span class="path-duration">${unit.length} parts</span>
                          </div>`
                        : "";
                    return head + html`<a
                      class="path-row ${done ? "is-complete" : ""} ${unit.length ? "is-part" : ""} ${
                        lesson.path === "deep-dive" ? "is-optional" : ""}"
                      href="#/lesson/${lesson.id}/0"
                      ><span class="path-state">${done ? icon("check") : number.slice(unit.length ? 3 : 0)}</span>
                      <div class="path-row-copy">
                        <h4>${escape(lesson.title)}${lesson.path === "deep-dive"
                          ? '<abbr class="lesson-optional" title="Optional deep dive">*</abbr>' : ""}</h4>
                        <p>${emphasis(lesson.summary)}</p>
                        ${lesson.path === "introduction" ? '<span class="path-tier">Introduction</span>' : ""}
                      </div>
                      <span class="path-duration">~${lesson.minutes} min</span>${icon("arrow", "path-arrow")}</a
                    >`;
                  })
                  .join("")}
              </div>
            </section>`,
        )
        .join("")}
    </section>
    <section class="labs-section" aria-labelledby="labs-title">
      <h2 id="labs-title">Deep dive labs</h2>
      <p class="labs-note">Each lab is a page of its own that tests one contract of the runtime, for after the learning path.</p>
      <ul class="lab-list">
        ${EXPERIMENTS.map(
          ([page, name, question]) =>
            html`<li>
              <a href="learn/${page}.html"><strong>${name}</strong><span>${question}</span></a>
            </li>`,
        ).join("")}
      </ul>
    </section>
    <footer class="page-footer">
      <span>Agent Infra Cookbook</span><a href="reference.html">The complete reference ${icon("arrow")}</a>
    </footer>
  </main>`;
}

function predictionPanel(lesson) {
  const s = state(lesson.id);
  const complete = ready(lesson, s.prediction);
  return html`${surface(lesson, s.prediction, { locked: s.locked, confidence: s.confidence })}
    <div class="pr-confidence">
      <span>How sure are you?</span>
      <div class="pr-seg" role="group" aria-label="Confidence">
        ${CONFIDENCE.map(
          ([value, label]) =>
            html`<button
              data-action="confidence"
              data-value="${value}"
              aria-pressed="${s.confidence === value}"
              ${s.locked ? "disabled" : ""}
            >
              ${label}
            </button>`,
        ).join("")}
      </div>
    </div>
    <div class="step-bottom">
      ${s.locked
        ? html`<button class="text-button" data-action="unlock">Change my prediction</button
            ><a class="button primary" href="#/lesson/${lesson.id}/1">Run the experiment ${icon("arrow")}</a>`
        : html`<span
              >${complete
                ? s.confidence
                  ? "Ready to lock. Nothing is graded until the experiment runs."
                  : "Say how sure you are, then lock it."
                : lesson.predict.type === "turns"
                  ? "Your run needs a final answer, and every tool reply needs at least one call."
                  : "Make a choice in every row and column."}</span
            ><button class="button primary" data-action="lock" ${complete && s.confidence ? "" : "disabled"}>
              Lock my prediction
            </button>`}
    </div>`;
}

// What to go on to after a lesson: its chapter, code and example in this book, then pages from elsewhere.
function goDeeper(lesson) {
  // The example's file, from the command that runs it.
  const example = `examples/${lesson.example.match(/examples\.(\w+)/)[1]}.py`;
  return html`<section class="lesson-more" aria-labelledby="lesson-more-title">
      <h2 id="lesson-more-title">Go deeper</h2>
      <div class="more-grid">
        <div>
          <h3>In this book</h3>
          <ul class="more-list">
            ${moreEntry(lesson.doc, lesson.referenceLabel.split(" · ").slice(1).join(" · "), "The full chapter")}
            ${moreEntry(linkSource(lesson.source), lesson.source, "The code behind this lesson")}
            ${moreEntry(
              linkSource(example),
              example,
              `<code>${escape(lesson.example)}</code>${["request", "messages"].includes(lesson.id) ? " · needs an API key" : ""}`,
            )}
          </ul>
        </div>
        <div>
          <h3>${escape(lesson.readingTitle || "In other agents")}</h3>
          <ul class="more-list">
            ${lesson.reading.map((item) => moreEntry(item.href, item.title, escape(item.note), item.source)).join("")}
          </ul>
        </div>
      </div>
      ${lesson.resources ? html`<details class="lesson-run-trace">
        <summary>Run trace</summary><div></div>
      </details>` : ""}
    </section>`;
}

function lessonPage(lesson) {
  const s = state(lesson.id);
  const number = lessonNumber(coursePages(), lesson);
  const group = curriculum.groups.find((item) => item.id === lesson.group);
  const complete = progress.completed.includes(lesson.id);
  const next = nextLesson(lessons, lesson, progress.path);
  const before = (lesson.id === "messages" ? [curriculum.introduction.id, ...lesson.prerequisites] : lesson.prerequisites)
    .map((id) => coursePages().find((item) => item.id === id))
    .map((item) => html`<a href="#/lesson/${item.id}/0">${lessonNumber(coursePages(), item)} · ${escape(item.short)}</a>`)
    .join('<span aria-hidden="true">, </span>');
  return html`<main id="main" class="main lesson-main" tabindex="-1">
    <header class="lesson-heading">
      <div class="lesson-top"><nav class="lesson-crumbs" aria-label="Breadcrumb">
        <a href="#/">Learning path</a><span
          >${icon("chevron")}Stage ${curriculum.groups.indexOf(group) + 1} · ${escape(group.label)}</span
        ><span aria-current="page">${icon("chevron")}Lesson ${number}</span>
      </nav>${partLink(lessonPart(lesson))}</div>
      <div class="lesson-title"><h1>${escape(lesson.title)}</h1>
        <p class="lesson-summary">${emphasis(lesson.summary.replace(/\.$/, ""))}</p></div>
      <p class="lesson-meta">
        <span>${lesson.path === "core" ? "Core route" : "Optional deep dive"}</span
        ><span>${icon("clock")} ~${lesson.minutes} min</span
        ><span>${before ? html`After <span>${before}</span>` : "No earlier question needed"}</span>${complete
          ? html`<span class="lesson-done"
              >${icon("check")} Completed${progress.firstTry[lesson.id] ? " on the first try" : ""}</span
            >`
          : ""}
      </p>
    </header>
    ${hasFilm(lesson.id) || hasFlow(lesson.id)
      ? filmBody(lesson, s)
      : html`<nav class="step-nav" aria-label="Lesson steps">
      ${steps
        .map(
          (step, index) =>
            html`<a
              href="#/lesson/${lesson.id}/${index}"
              class="step-link ${route.step === index ? "active" : ""} ${route.step > index ? "past" : ""}"
              ${route.step === index ? 'aria-current="step"' : ""}
              ><span>${route.step > index ? icon("check") : index + 1}</span>${step}</a
            >`,
        )
        .join("")}
    </nav>
    <div class="lesson-body">
      <div class="lesson-primary">
        ${route.step === 0
          ? html`<div class="scenario">
                <p>${escape(lesson.scenario)}</p>
              </div>
              <div class="step-intro">
                <h2>${escape(lesson.predict.prompt)}</h2>
                <p>${escape(lesson.predict.instructions)}</p>
              </div>
              <div id="prediction">${predictionPanel(lesson)}</div>`
          : ""}
        ${route.step === 1
          ? html`<div class="step-intro">
                <h2>${escape(lesson.lab.title)}</h2>
                <p>${escape(lesson.lab.intro)}</p>
              </div>
              <div id="experiment">${experiment(lesson)}</div>
              <div class="step-bottom">
                <button class="text-button" data-action="hint">
                  ${icon("bulb")} ${s.hint ? "Another hint" : "Give me a hint"}</button
                ><a class="button primary" href="#/lesson/${lesson.id}/2">Unpack what happened ${icon("arrow")}</a>
              </div>
              <div class="hint-area" aria-live="polite">
                ${s.hint
                  ? html`<p>${icon("bulb")}${escape(lesson.hints[Math.min(s.hint - 1, lesson.hints.length - 1)])}</p>`
                  : ""}
              </div>`
          : ""}
        ${route.step === 2
          ? html`<div id="story-picture">${lessonPicture(lesson, "story")}</div>
              ${ideaToKeep(lesson)}
              <div class="code-card">
                <div class="code-heading">
                  <span>A simplified sketch of the core idea</span
                  ><button class="text-button" data-action="copy-code">Copy</button>
                </div>
                <pre><code>${highlightPython(lesson.code)}</code></pre>
                <a href="${linkSource(lesson.source)}" class="code-source"
                  >Read the real implementation <span>${escape(lesson.source)} ${icon("arrow")}</span></a
                >
              </div>
              <div class="step-bottom">
                <a class="text-button" href="#/lesson/${lesson.id}/1">${icon("reset")} Back to the experiment</a
                ><a class="button primary" href="#/lesson/${lesson.id}/3">Try a new situation ${icon("arrow")}</a>
              </div>`
          : ""}
        ${route.step === 3
          ? html`${lesson.debug ? debugView(lesson, s.picks, false, s.assembly, s.cards) : ""}${checkComplete(lesson, s)
              ? completion(lesson)
              : lesson.debug
                ? ""
                : finishButton(lesson)}`
          : ""}
      </div>
    </div>`}
    ${goDeeper(lesson)}
    <footer class="page-footer">
      <a href="#/">All questions</a>${next
        ? html`<a class="footer-next" href="#/lesson/${next.id}/0"
            ><span>Next on your ${progress.path === "core" ? "core route" : "full course"}</span
            ><strong>${escape(next.title)} ${icon("arrow")}</strong></a
          >`
        : html`<a class="footer-next" href="#/"
            ><span>Route complete</span><strong>Review your route ${icon("arrow")}</strong></a
          >`}
    </footer>
  </main>`;
}

// The mark of each source a lesson links to; the files are logo-<name>.svg.
const LOGO = {
  "Claude Code": "claude",
  "Claude Agent SDK": "claude",
  Codex: "openai",
  "Claude API": "claude",
  "OpenAI API": "openai",
  Pi: "pi",
  "DeepSeek Harness": "deepseek",
  OpenCode: "opencode",
  LangChain: "langchain",
  "LangChain Deep Agents": "langchain",
  LangGraph: "langgraph",
};

// One thing to go on to: its title is the link, and one line under it says what it is. A page from another agent
// starts with that agent's mark.
const moreEntry = (href, title, note, source = "") =>
  html`<li>
    <a href="${escape(href)}" ${source ? 'rel="noopener"' : ""}
      >${source ? `<i class="more-logo logo-${LOGO[source]}" aria-hidden="true"></i>` : ""}${escape(title)}
      ${icon(source ? "external" : "arrow")}</a
    ><span>${note}</span>
  </li>`;

// A lesson with a film is one page: the film, or the figure that takes its place, the idea it shows, then a
// review if it has one.
// A concept may list rows drawn like a film's: an actor's chip, then a line of text. `aside` marks a row that
// is not a message, as it does in a film.
const conceptRows = (rows) =>
  rows
    ? html`<ul class="concept-rows">
        ${rows
          .map(
            (row) =>
              html`<li class="${row.aside ? "is-aside" : ""}">
                <span class="player-chip actor-${row.actor}">${escape(row.tag)}</span><span>${emphasis(row.text)}</span>
              </li>`,
          )
          .join("")}
      </ul>`
    : "";

// A lesson whose figure is about a word that nothing before it defines opens on its idea: the same paragraph, with
// no heading, above the figure. Under the figure only its notes are left.
const opensOnIdea = (lesson) => lesson.opens === "idea";
const openingIdea = (lesson) =>
  opensOnIdea(lesson) ? html`<p class="keep-idea is-opening">${emphasis(lesson.takeaway)}</p>` : "";

// Both lesson forms use the same heading, reading paragraph and definition rows. `opened` says the page has
// already shown the idea above its figure.
function ideaToKeep(lesson, opened = false) {
  const notes = lesson.concepts.length ? html`<dl class="keep-notes">${lesson.concepts.map(concept => html`<div>
      <dt>${escape(concept.title)}</dt><dd>${emphasis(concept.text)}${conceptRows(concept.rows)}</dd>
    </div>`).join("")}</dl>` : "";
  if (opened) return notes ? html`<section class="keep is-notes" aria-label="Notes">${notes}</section>` : "";
  return html`<section class="keep" aria-labelledby="keep-title">
    <h2 id="keep-title">The idea to keep</h2>
    <p class="keep-idea">${emphasis(lesson.takeaway)}</p>
    ${notes}
  </section>`;
}

// A lesson without a check asks nothing at its end: the reader marks it complete.
const finishButton = (lesson) =>
  html`<button class="button primary" data-action="finish">Mark this lesson complete ${icon("check")}</button>`;

function checkComplete(lesson, s) {
  if (!lesson.debug) return progress.completed.includes(lesson.id);
  if (lesson.debug.type === "cards") return Boolean(s.cards) && cardsComplete(lesson.debug, s.cards);
  return lesson.debug.type === "assemble"
    ? assemblyComplete(lesson.debug, s.assembly)
    : s.picks.includes(lesson.debug.answer);
}

function filmBody(lesson, s) {
  const found = checkComplete(lesson, s);
  return html`<div class="lesson-body film-body">
    <div class="lesson-primary">
      ${openingIdea(lesson)}${leadIn(lesson.id, "before")}
      ${lesson.id === "tools"
        ? toolsWalkthroughMarkup()
        : lesson.id === "stream"
          ? streamReplayMarkup()
          : lesson.id === "output"
            ? structuredOutputMarkup()
            : lesson.resources
              ? lessonResourcesMarkup(lesson)
              : hasTimeAxis(lesson.id)
                ? timeAxisMarkup()
                : hasFlow(lesson.id)
                  ? flowMarkup(lesson.id)
                  : playerMarkup(lesson.id)}
      ${leadIn(lesson.id, "after")}
      ${lesson.id === "output" ? "" : ideaToKeep(lesson, opensOnIdea(lesson))}
      ${lesson.debug
        ? html`<section class="film-check" aria-label="Check yourself">
            <h2>Check yourself</h2>
            ${debugView(lesson, s.picks, true, s.assembly, s.cards)}${found ? completion(lesson) : ""}
          </section>`
        : html`<section class="film-check" aria-label="Finish the lesson">
            ${found ? completion(lesson) : finishButton(lesson)}
          </section>`}
    </div>
  </div>`;
}

function completion(lesson) {
  const next = nextLesson(lessons, lesson, progress.path);
  const group = curriculum.groups.find((item) => item.id === lesson.group);
  return html`<section class="completion-card" aria-label="Question complete">
      <span class="completion-symbol">${icon("check")}</span>
      <div>
        <h2>Question complete</h2>
        ${!next || next.group !== lesson.group
          ? html`<div class="stage-checkpoint">
              <span class="label">Stage design checkpoint</span>
              <p>${escape(group.checkpoint)}</p>
              <small>Apply the idea to the report assistant. This reflection does not run or grade a project.</small>
            </div>`
          : ""}
        ${next
          ? html`<p class="next-question">Next: ${lessonNumber(coursePages(), next)} · ${escape(next.title)}</p>`
          : ""}
        <div class="completion-actions">
          ${next
            ? html`<a class="button primary" href="#/lesson/${next.id}/0"
                >${progress.path === "core" ? "Next core question" : "Next question"} ${icon("arrow")}</a
              >`
            : progress.path === "core"
              ? '<button class="button primary" data-action="set-path" data-path="full" data-start="true">Explore the full course</button>'
              : '<a class="button primary" href="#/">Back to your learning path</a>'}${lesson.debug
            ? '<button class="text-button" data-action="retry">Try this question again</button>'
            : ""}
        </div>
      </div>
    </section>`;
}

function toggle(key, title, detail, checked, disabled = false) {
  return html`<label class="toggle-control ${disabled ? "disabled" : ""}"
    ><span><strong>${title}</strong><small>${detail}</small></span
    ><input type="checkbox" data-setting="${key}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} /><span
      class="toggle-track"
      aria-hidden="true"
    ></span
  ></label>`;
}

function select(key, title, choices, selected) {
  return html`<label class="select-control"
    ><span>${title}</span
    ><select data-setting="${key}">
      ${choices
        .map(
          ([value, label]) =>
            html`<option value="${value}" ${String(selected) === String(value) ? "selected" : ""}>${label}</option>`,
        )
        .join("")}
    </select></label
  >`;
}

function range(key, title, value, min, max, step = 1, suffix = "") {
  return html`<label class="range-control"
    ><span>${title}<output data-range-value="${key}">${value}${suffix}</output></span
    ><input
      aria-label="${title}"
      type="range"
      min="${min}"
      max="${max}"
      step="${step}"
      value="${value}"
      data-setting="${key}"
      data-suffix="${suffix}"
    /><span class="range-ends"><small>${min}</small><small>${max}</small></span></label
  >`;
}

function controls(lesson) {
  const p = state(lesson.id).settings;
  if (expandedControls[lesson.id]) {
    const renderControl = (c) =>
      c.type === "toggle"
        ? toggle(c.key, c.label, c.hint, p[c.key])
        : c.type === "select"
          ? select(c.key, c.label, c.options, p[c.key])
          : range(c.key, c.label, p[c.key], c.min, c.max, c.step);
    const primary = expandedControls[lesson.id]
      .filter((c) => !c.advanced)
      .map(renderControl)
      .join("");
    const advanced = expandedControls[lesson.id]
      .filter((c) => c.advanced)
      .map(renderControl)
      .join("");
    return (
      `<div class="expanded-controls">${primary}</div>` +
      (advanced
        ? `<details class="feature-assumptions"><summary>Resource assumptions and routing</summary><div class="expanded-controls">${advanced}</div></details>`
        : "")
    );
  }
  switch (lesson.id) {
    case "durable":
      return (
        range(
          "crashAt",
          "Crash after boundary (1 intent / 2 attempt / 3 effect / 4 result / 5 batch)",
          p.crashAt,
          1,
          5,
        ) +
        select(
          "replay",
          "Trusted replay declaration",
          [
            ["unsafe", "Never replay an interrupted attempt"],
            ["safe", "Declared safe to repeat"],
          ],
          p.replay,
        ) +
        toggle(
          "backendKey",
          "Backend deduplicates operation_id",
          "The backend atomically stores the key with its effect",
          p.backendKey,
        ) +
        toggle(
          "journal",
          "Persist tool tasks",
          "Store intent and each checked result separately from whole conversation batches",
          p.journal,
        )
      );
    case "async":
      return html`<div class="async-primary">
          ${select(
            "focus",
            "Compare execution model",
            [
              ["sync", "Sequential"],
              ["parallel", "Batch-parallel barrier"],
              ["token", "Token-level async · research model"],
              ["turn", "Turn-boundary async · repository"],
            ],
            p.focus,
          ) +
          select(
            "order",
            "Ready branch generation order",
            [
              ["save-first", "Summarize/save first"],
              ["fetch-first", "Fetch contacts first"],
            ],
            p.order,
          )}
        </div>
        <div class="async-costs">
          ${range("htmlTime", "HTML execution cost", p.htmlTime, 2, 14, 1, " units") +
          range("summarizeDecode", "Summarize/save generation cost", p.summarizeDecode, 2, 10, 1, " units") +
          range("fetchTime", "Fetch execution cost", p.fetchTime, 1, 12, 1, " units")}
        </div>
        <details class="async-assumptions">
          <summary>Delivery and request costs</summary>
          <div class="async-costs">
            ${range("prefill", "Prefill per completed result", p.prefill, 0, 2, 0.25, " units") +
            range("turnOverhead", "Overhead per API request", p.turnOverhead, 0, 3, 0.25, " units") +
            range("turnBatch", "Calls per asynchronous API turn", p.turnBatch, 1, 3)}
          </div>
        </details>`;
    case "messages":
      return toggle("history", "Include earlier messages", "Keep the name in the request payload", p.history);
    case "system":
      return toggle("rule", "Replace the rule before turn 2", "Hold ‘Answer in French.’ instead", p.rule !== "sentence");
    case "tools":
      return (
        toggle("execute", "Enable the runtime executor", "Resolve and run a registered Python handler", p.execute) +
        select(
          "arguments",
          "Model’s arguments",
          [
            ["valid", '{"a": 2, "b": 3}'],
            ["invalid", "not JSON"],
          ],
          p.arguments,
        )
      );
    case "loop":
      return range("maxTurns", "Model-request budget", p.maxTurns, 1, 5, 1, " turns");
    case "stream":
      return toggle("wait", "Wait for a complete response", "Validate before executing the tool", p.wait);
    case "sessions":
      return select(
        "session",
        "Session",
        [
          ["file", "JSONSession, saved to chat.json"],
          ["memory", "JSONSession(), not saved"],
          ["none", "No session"],
        ],
        p.session,
      );
    case "compaction":
      return (
        range("history", "Stored history", p.history, 3000, 26000, 500, " units") +
        range("output", "Requested output", p.output, 1000, 16000, 500, " units") +
        toggle("compact", "Enable compaction", "Summarize older history at the 80% threshold", p.compact)
      );
    case "safety":
      return (
        toggle("approval", "Approve this tool call", "This does not expand sandbox permissions", p.approval) +
        select(
          "target",
          "Write target",
          [
            ["outside", "Outside the allowed workspace"],
            ["inside", "drafts/note.txt · inside workspace"],
          ],
          p.target,
        )
      );
    case "eval":
      return (
        range("passed", "Passed scored trials", p.passed, 0, 6) +
        range("failed", "Failed scored trials", p.failed, 0, 6) +
        range("errors", "API errors · not scored", p.errors, 0, 3) +
        select(
          "k",
          "Number of attempts (k)",
          [
            [1, "1 attempt"],
            [2, "2 attempts"],
            [3, "3 attempts"],
          ],
          p.k,
        )
      );
    case "subagents":
      return range("workers", "Maximum concurrent workers", p.workers, 1, 4);
    case "mcp":
      return (
        select(
          "source",
          "Tool source · same schema cost",
          [
            ["mcp", "MCP server"],
            ["local", "Ordinary function tools"],
          ],
          p.source,
        ) +
        range("count", "Total catalog schemas · illustrative", p.count, 20, 400, 20) +
        toggle(
          "refresh",
          "Refresh before the next request",
          "Fetch changes and update the offered registry",
          p.refresh,
        ) +
        select(
          "scope",
          "Registry selection",
          [
            ["all", "Full original registry"],
            ["narrow", "Deliberately narrowed · echo only"],
          ],
          p.scope,
        ) +
        toggle(
          "defer",
          "Discover schemas on demand",
          "Keep echo and find_tools resident; defer other definitions",
          p.defer,
        ) +
        toggle(
          "found",
          "Tool search found weather",
          "A match loads only if the refreshed catalog and current policy permit it",
          p.found,
        )
      );
    case "hooks":
      return toggle("guard", "Attach the Guard hook", "hooks=[Guard()] instead of hooks=[]", p.guard);
    case "output":
      return select(
        "populationType",
        "The schema's type for population",
        [
          ["number", "number"],
          ["string", "string"],
        ],
        p.populationType,
      );
    case "retrieval":
      return toggle("search", "Search the handbook", "Offer search_knowledge instead of pasting the handbook", p.search);
    case "memory":
      return (
        toggle("memory", "Give the agent memory", "Save facts, and list them in each request", p.memory) +
        html`<label class="fact-input"
            ><span>A fact to remember</span
            ><input
              data-setting="text"
              type="text"
              value="${escape(p.text)}"
              maxlength="500"
              placeholder="A short preference…" /></label
          ><button class="button secondary" data-action="remember">Remember this fact ${icon("arrow")}</button>`
      );
    case "revisions":
      return select(
        "state",
        "When the search runs",
        [
          ["live", "At time 10 · Rust holds until 20"],
          ["expired", "At time 30 · Rust has expired"],
          ["forgotten", "After the preference was forgotten"],
        ],
        p.state,
      );
    default:
      return "";
  }
}

function experiment(lesson) {
  const s = state(lesson.id);
  return html`<section class="experiment-panel" data-lab="${escape(lesson.id)}">
    <div class="experiment-controls" data-hold="controls">${controls(lesson)}</div>
    <div class="experiment-toolbar">
      <button class="button primary" data-action="lab-run">${icon("play")}${escape(lesson.lab.action)}</button>
      ${lesson.id === "loop"
        ? '<button class="button secondary" data-action="lab-step">Step once</button>'
        : ""}<button class="text-button experiment-reset" data-action="lab-reset">${icon("reset")} Reset</button>
    </div>
    ${s.memoryError ? html`<p class="inline-error" role="alert">${escape(s.memoryError)}</p>` : ""}
    <div data-hold="compare">${comparison(lesson, s)}</div>
    <div id="live-picture" data-hold="picture">${lessonPicture(lesson, "live")}</div>
    <div class="experiment-output" data-hold="output" aria-live="polite" aria-atomic="false">
      ${s.result ? resultView(lesson, s) : emptyExperiment(lesson)}
    </div>
    <div class="experiment-foot">
      Deterministic simulation. It runs in your browser, with no API calls, shell commands or real side effects.
    </div>
  </section>`;
}

function lessonPicture(lesson, mode) {
  const s = state(lesson.id);
  return renderScene(lesson.id, {
    mode,
    settings: mode === "story" ? undefined : s.settings,
    result: mode === "live" ? s.result : null,
    cursor: s.cursor,
    memory: s.memory,
    frame: s.sceneFrame,
    part: s.sceneParts[mode],
    time: mode === "live" ? (s.sceneTime ?? undefined) : undefined,
  });
}

function emptyExperiment(lesson) {
  return html`<p class="scene-run-prompt">
    ${icon("play")} Change a condition, then ${escape(lesson.lab.action.toLowerCase())} to make the picture respond.
  </p>`;
}

function resultView(lesson, s) {
  const r = s.result;
  const finished = lesson.id !== "loop" || s.cursor >= r.events.length;
  return html`${r.budget ? budgetView(r.budget) : ""}${r.tasks ? timelineView(r.tasks, r.total) : ""}
    ${r.trials
      ? html`<div class="trial-grid" aria-label="Trial outcomes">
          ${r.trials.length
            ? r.trials
                .map(
                  (status, i) =>
                    html`<span class="trial-dot ${status}" title="Trial ${i + 1}: ${status}"
                      >${status === "passed" ? "✓" : status === "failed" ? "×" : "!"}</span
                    >`,
                )
                .join("")
            : '<span class="muted">No trials selected.</span>'}
          <div class="trial-key"><span>✓ passed</span><span>× failed</span><span>! API error</span></div>
        </div>`
      : ""}
    ${r.lists
      ? html`<div class="capability-lists">
          ${r.lists
            .map(
              (list) =>
                html`<div>
                  <span class="label">${escape(list.label)}</span>
                  <div>${list.items.map((item) => html`<code>${escape(item)}</code>`).join("")}</div>
                </div>`,
            )
            .join("")}
        </div>`
      : ""}
    ${lesson.id === "loop"
      ? html`<div class="trace-next">
          ${finished
            ? "<span>End of the trace.</span>"
            : html`<span>Pause here. What do you think happens next?</span
                ><button class="button secondary" data-action="lab-step">Next event ${icon("arrow")}</button>`}
        </div>`
      : ""}
    <div class="trace">
      <div class="trace-header">
        <span>Observation log</span>${lesson.id === "loop"
          ? html`<span>${Math.min(s.cursor, r.events.length)} / ${r.events.length} events</span>`
          : "<span>Illustrative trace</span>"}
      </div>
      ${r.events
        .map(
          (event, index) =>
            html`<div
              class="trace-row ${event.kind} ${lesson.id === "loop" && index >= s.cursor ? "is-later" : ""} ${index ===
              s.revealed
                ? "is-new"
                : ""}"
            >
              <span class="trace-role">${escape(event.role)}</span><span>${escape(event.text)}</span>
            </div>`,
        )
        .join("")}
    </div>
    ${r.title
      ? html`<div class="experiment-outcome ${r.tone} ${finished ? "" : "is-later"}" role="status">
            <span class="outcome-symbol">${icon(r.tone === "success" ? "check" : "bulb")}</span>
            <div>
              <h3>${escape(r.title)}</h3>
              <p>${escape(r.note)}</p>
            </div>
          </div>
          <div class="experiment-stats ${finished ? "" : "is-later"}">
            ${r.stats
              .map((item) => html`<div><strong>${escape(item.value)}</strong><span>${escape(item.label)}</span></div>`)
              .join("")}
          </div>`
      : ""}
    ${r.facts
      ? html`<div class="memory-facts">
          <span class="label">Saved facts in this request</span>${r.facts.length
            ? r.facts
                .map(
                  (fact) =>
                    html`<div>
                      <code>#${fact.id}</code><span>${escape(fact.text)}</span
                      ><button class="text-button" data-action="forget" data-id="${fact.id}">Forget</button>
                    </div>`,
                )
                .join("")
            : "<p>No saved facts.</p>"}
        </div>`
      : ""}
    ${r.payload && finished
      ? html`<details class="payload">
          <summary>
            Inspect
            ${lesson.id === "messages"
              ? "the message payload"
              : lesson.id === "output"
                ? "the schema and validated output"
                : "the request data"}
          </summary>
          <pre>${escape(JSON.stringify(r.payload, null, 2))}</pre>
        </details>`
      : ""}`;
}

function budgetView(budget) {
  const segment = (value, cls, label) =>
    html`<span
      class="budget-segment ${cls}"
      style="width:${Math.max(0, Math.min(100, (value / budget.window) * 100))}%"
      title="${label}: ${value} units"
    ></span>`;
  return html`<div class="budget-visual">
    <div class="budget-caption">
      <span>Model context</span><strong>${budget.total} <small>/ ${budget.window} units</small></strong>
    </div>
    <div class="budget-bar ${budget.fits ? "" : "over-budget"}">
      ${segment(budget.view, "history", "History view")}${segment(budget.schemas, "schemas", "Tool schemas")}${segment(
        budget.output,
        "output",
        "Output reserved",
      )}<i class="threshold" style="left:80%" title="Compaction threshold: 80%"></i>
    </div>
    <div class="budget-key">
      <span><i class="history"></i>History view ${budget.view}</span
      ><span><i class="schemas"></i>Tools ${budget.schemas}</span
      ><span><i class="output"></i>Output ${budget.output}</span>
    </div>
  </div>`;
}

function timelineView(tasks, total) {
  return html`<div class="timeline">
    <div class="timeline-heading"><span>Illustrative schedule</span><span>Time units</span></div>
    ${tasks
      .map(
        (task, index) =>
          html`<div class="timeline-row">
            <span>${escape(task.name)}</span>
            <div class="timeline-lane">
              <i
                class="timeline-task task-${index}"
                style="left:${(task.start / 7) * 100}%;width:${((task.end - task.start) / 7) * 100}%"
                >${task.end - task.start} units</i
              >
            </div>
          </div>`,
      )
      .join("")}
    <div class="timeline-scale"><span>0</span><span>Finish: ${total}</span><span>7</span></div>
  </div>`;
}

function render(focus = true) {
  clearTimeout(timer);
  stopPlayer();
  releaseTools?.();
  releaseTools = null;
  releaseStream?.();
  releaseStream = null;
  releaseWalk?.();
  releaseWalk = null;
  releaseRequest?.();
  releaseRequest = null;
  if (searchDialog.open) searchDialog.close();
  if (diagramDialog.open) diagramDialog.close();
  const previous = route.id;
  const pageTop = window.scrollY;
  const navTop = document.querySelector(".lesson-nav")?.scrollTop ?? 0;
  document.querySelectorAll("details.nav-group").forEach((stage) => stageChoices.set(stage.dataset.stage, stage.open));
  route = readRoute();
  if (route.id && route.id !== previous) stageChoices.set(coursePages().find((lesson) => lesson.id === route.id).group, true);
  if (route.id) {
    progress.last = route.id;
    persist();
  }
  document.title = route.id
    ? `${coursePages().find((lesson) => lesson.id === route.id).title} — The Agent Lab`
    : "The Agent Lab — Learn by asking";
  app.innerHTML =
    header() + sidebar() + (route.id === "request" ? requestMarkup : route.id ? lessonPage(lessons.find((lesson) => lesson.id === route.id)) : home());
  document.body.classList.remove("menu-open");
  if (route.id === "request") releaseRequest = mountRequest(document.querySelector("#main"), {
    onSend() {
      if (progress.introDone) return;
      progress.introDone = true;
      persist();
      document.querySelector("#request-completed").hidden = false;
      document.querySelector(".progress-note").hidden = storageAvailable;
      const link = document.querySelector('.lesson-link[href="#/lesson/request/0"]');
      link?.classList.add("completed");
      const number = link?.querySelector(".lesson-number");
      if (number) number.innerHTML = icon("check");
      const { completed, total } = pathProgress(coursePages(), progress);
      document.querySelector(".progress-label strong").innerHTML = `${completed}<span> / ${total}</span>`;
      const meter = document.querySelector(".progress-track");
      meter.setAttribute("aria-valuenow", completed);
      meter.setAttribute("aria-valuemax", total);
      meter.querySelector("i").style.width = `${completed / total * 100}%`;

    },
  });
  else if (route.id === "tools") releaseTools = mountToolsWalkthrough(app);
  else if (route.id === "stream") releaseStream = mountStreamReplay(app);
  else if (route.id === "output") releaseWalk = mountStructuredOutput(app);
  else if (app.querySelector(".lesson-resources")) releaseWalk = mountLessonResources(app, route.id);
  else if (hasTimeAxis(route.id)) releaseWalk = mountTimeAxis(app);
  else if (hasFlow(route.id)) releaseWalk = mountFlow(app, route.id);
  else mountPlayer(app);
  if (route.id === "request") document.querySelector("#request-completed").hidden = !progress.introDone;
  keepNavPlace(navTop);
  if (focus) {
    // Within a question the tabs stay where the reader left them. A new question starts at the top.
    window.scrollTo({ top: route.id && route.id === previous ? Math.min(pageTop, tabsPinAt()) : 0, behavior: "instant" });
    document.querySelector("#main")?.focus({ preventScroll: true });
    // A link from a lesson's part lands on that part, not at the top of the home page.
    if (!route.id && route.part) showPart(route.part);
  }
}

// The sidebar scrolls only as far as it takes to show the current link.
function keepNavPlace(top) {
  const nav = document.querySelector(".lesson-nav");
  nav.scrollTop = top;
  const link = nav.querySelector('[aria-current="page"]')?.getBoundingClientRect();
  if (!link) return;
  const box = nav.getBoundingClientRect();
  if (link.top < box.top) nav.scrollTop -= box.top - link.top;
  else if (link.bottom > box.bottom) nav.scrollTop += link.bottom - box.bottom;
}

// The page scroll at which the sticky step tabs reach the header.
function tabsPinAt() {
  const tabs = document.querySelector(".step-nav");
  if (!tabs) return Infinity;
  const heading = document.querySelector(".lesson-heading").getBoundingClientRect();
  return Math.max(0, heading.bottom + window.scrollY + parseFloat(getComputedStyle(tabs).marginTop) - parseFloat(getComputedStyle(tabs).top));
}

// Replace a region's content without letting its parts shrink, so what sits below them stays put.
// [data-hold] marks a part whose height depends on the text in it; each keeps the tallest height it has reached.
function swap(container, markup) {
  const held = new Map(
    [...container.querySelectorAll("[data-hold]")].map((part) => [part.dataset.hold, part.getBoundingClientRect().height]),
  );
  container.innerHTML = markup;
  for (const part of container.querySelectorAll("[data-hold]")) {
    const height = held.get(part.dataset.hold);
    if (height) part.style.minHeight = `${height}px`;
  }
}

function updateExperiment() {
  const lesson = lessons.find((item) => item.id === route.id);
  const container = document.querySelector("#experiment");
  if (lesson && container) {
    const active = container.contains(document.activeElement) ? document.activeElement : null;
    const action = active?.dataset.action;
    const setting = active?.dataset.setting;
    const costsOpen = container.querySelector(".async-assumptions, .feature-assumptions")?.open;
    swap(container, experiment(lesson));
    const costs = container.querySelector(".async-assumptions, .feature-assumptions");
    if (costs) costs.open = Boolean(costsOpen);
    if (action) container.querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true });
    else if (setting) container.querySelector(`[data-setting="${setting}"]`)?.focus({ preventScroll: true });
  }
}

function observe(lesson, s) {
  const column = checkedColumn(lesson, s.settings);
  if (s.locked && s.result && column && !s.checked.includes(column)) s.checked.push(column);
}

function runLab(stepped = false) {
  clearTimeout(timer);
  const s = state(route.id);
  s.result = simulate(route.id, s.settings, s.memory);
  observe(
    lessons.find((lesson) => lesson.id === route.id),
    s,
  );
  s.memoryError = "";
  s.observed = true;
  s.sceneTime = null;
  if (route.id !== "loop") {
    updateExperiment();
    return;
  }
  if (stepped) {
    s.cursor = Math.min(s.cursor + 1, s.result.events.length);
    s.revealed = s.cursor - 1;
    updateExperiment();
    s.revealed = null;
  } else {
    s.cursor = 1;
    s.revealed = 0;
    updateExperiment();
    s.revealed = null;
    const advance = () => {
      if (route.id !== "loop" || route.step !== 1 || !s.result) return;
      s.cursor += 1;
      s.revealed = s.cursor - 1;
      updateExperiment();
      s.revealed = null;
      if (s.cursor < s.result.events.length) timer = setTimeout(advance, 650);
    };
    timer = setTimeout(advance, 650);
  }
}

function search(query = "") {
  const matched = coursePages().filter((lesson) =>
    `${lesson.title} ${plain(lesson.summary)} ${lesson.short} ${plain(lesson.takeaway)}`
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  const results = document.querySelector("#search-results");
  if (results)
    results.innerHTML = matched.length
      ? matched
          .map(
            (lesson) =>
              html`<a href="#/lesson/${lesson.id}/0" data-action="search-result"
                ><span>${escape(lesson.title)}<small>${emphasis(lesson.summary)}</small></span
                >${icon("arrow")}</a
              >`,
          )
          .join("")
      : '<p class="search-empty">No matching question. Try “tools”, “memory”, or “context”.</p>';
}

function openSearch() {
  searchDialog.innerHTML = html`<div class="search-dialog-head">
      <h2 id="search-title">Find your next question</h2>
      <button class="icon-button" data-action="close-search" aria-label="Close search">${icon("close")}</button>
    </div>
    <label class="search-field"
      >${icon("search")}<input
        id="course-search"
        type="search"
        placeholder="A question, a concept, a moving part…"
        aria-label="Search questions"
        autocomplete="off"
    /></label>
    <div id="search-results" class="search-results"></div>
    <div class="search-dialog-foot">Search the learning path <kbd>esc</kbd> to close</div>`;
  search("");
  searchDialog.showModal();
  searchDialog.querySelector("input").focus();
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action], [data-scene-node]");
  if (!button) return;
  const action = button.dataset.action || "scene-node";
  if (action === "skip") {
    event.preventDefault();
    document.querySelector("#main")?.focus();
  } else if (action === "search") openSearch();
  else if (action === "close-search" || action === "search-result") searchDialog.close();
  else if (action === "map-stage") {
    // The home map, drawn again as it stands after the chosen stage; focus stays on the chosen button.
    const stage = button.dataset.stage || null;
    button.closest(".runtime-map").outerHTML = renderRuntimeMap(coursePages(), { groups: curriculum.groups, stage });
    document.querySelector(`.runtime-map [data-action="map-stage"][data-stage="${stage || ""}"]`)?.focus({ preventScroll: true });
    // A live region that arrives with its words is not read out: it comes empty, and its line is set a moment later.
    const line = document.querySelector(".runtime-map [data-stage-line]");
    const said = line.innerHTML;
    line.innerHTML = "";
    setTimeout(() => { line.innerHTML = said; }, 60);
  } else if (action === "diagram-expand" || action === "diagram-download") {
    const figure = button.closest(".visual-scene");
    const svg = figure.querySelector(".engineering-art").cloneNode(true);
    if (action === "diagram-download") {
      const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `agent-runtime-${figure.dataset.visual}.svg`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      clearTimeout(timer);
      const markup = new XMLSerializer().serializeToString(svg).replaceAll(svg.id, `expanded-${svg.id}`);
      diagramDialog.innerHTML = html`<div class="diagram-dialog-toolbar">
          <h2 id="diagram-title">${escape(figure.querySelector("h2, h3").textContent)}</h2>
          <div>
            <button data-action="diagram-out" aria-label="Zoom out">−</button>
            <output id="diagram-scale">Fit</output>
            <button data-action="diagram-in" aria-label="Zoom in">+</button>
            <button data-action="diagram-fit">Fit</button>
            <button data-action="diagram-close" aria-label="Close diagram">Close</button>
          </div>
        </div>
        <div class="diagram-dialog-content" tabindex="0" aria-label="Expanded diagram; scroll to pan">${markup}</div>`;
      for (const node of diagramDialog.querySelectorAll("[data-scene-node]")) node.removeAttribute("data-scene-node");
      diagramZoom = 1;
      diagramDialog.showModal();
      diagramFitWidth = diagramDialog.querySelector("svg").getBoundingClientRect().width;
    }
  } else if (action === "diagram-close") diagramDialog.close();
  else if (["diagram-in", "diagram-out", "diagram-fit"].includes(action)) {
    diagramZoom =
      action === "diagram-fit" ? 1 : Math.max(0.5, Math.min(3, diagramZoom * (action === "diagram-in" ? 1.25 : 0.8)));
    const svg = diagramDialog.querySelector("svg");
    if (action === "diagram-fit") {
      svg.style.width = "100%";
      diagramFitWidth = svg.getBoundingClientRect().width;
    } else svg.style.width = `${diagramFitWidth * diagramZoom}px`;
    document.querySelector("#diagram-scale").textContent =
      action === "diagram-fit" ? "Fit" : `${Math.round(diagramZoom * 100)}%`;
  } else if (action === "theme") {
    theme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME, JSON.stringify(theme));
    } catch {
      /* Theme still works for this visit. */
    }
    const themeButton = document.querySelector(".theme-button");
    themeButton.innerHTML = icon(theme === "light" ? "moon" : "sun");
    themeButton.setAttribute("aria-label", `Switch to ${theme === "light" ? "dark" : "light"} theme`);
  } else if (action === "set-path") {
    progress.path = button.dataset.path === "full" ? "full" : "core";
    persist();
    if (button.dataset.start) {
      const next = !progress.introDone ? curriculum.introduction : resumeLesson(coursePages(), progress) || pathLessons(coursePages(), progress.path)[0];
      navigate(next.id);
    } else {
      const scroll = window.scrollY;
      render(false);
      window.scrollTo(0, scroll);
      document.querySelector(`[data-action="set-path"][data-path="${progress.path}"]`)?.focus({ preventScroll: true });
    }
  } else if (action === "menu") {
    const opened = document.body.classList.toggle("menu-open");
    button.setAttribute("aria-expanded", String(opened));
  } else if (action === "reset-progress") {
    resetDialog.innerHTML = html`<div class="reset-content">
      <h2 id="reset-title">Start with a fresh workbench?</h2>
      <p>This clears completed lessons and your notes on this device. Your reference book is unaffected.</p>
      <div>
        <button class="button secondary" data-action="cancel-reset">Keep my progress</button
        ><button class="button primary" data-action="confirm-reset">Reset progress</button>
      </div>
    </div>`;
    resetDialog.showModal();
  } else if (action === "cancel-reset") resetDialog.close();
  else if (action === "confirm-reset") {
    progress = { completed: [], notes: {}, firstTry: {}, path: progress.path, ids: PROGRESS_IDS };
    states.clear();
    persist();
    resetDialog.close();
    render(false);
  } else if (route.id) {
    const s = state(route.id);
    const lesson = lessons.find((item) => item.id === route.id);
    if (["scene-frame", "scene-part", "scene-node", "scene-time"].includes(action)) {
      const place = button.closest("[data-scene-mode]").dataset.sceneMode;
      if (action === "scene-frame") s.sceneFrame = Number(button.dataset.frame);
      else if (action === "scene-time") s.sceneTime = Number(button.dataset.time);
      else s.sceneParts[place] = button.dataset.part || button.dataset.sceneNode;
      const container = document.querySelector(
        `#${place === "question" ? "question" : place === "story" ? "story" : "live"}-picture`,
      );
      swap(container, lessonPicture(lesson, place));
      const selector =
        action === "scene-frame"
          ? `[data-frame="${button.dataset.frame}"]`
          : action === "scene-time"
            ? `[data-time="${button.dataset.time}"]`
            : `[data-part="${s.sceneParts[place]}"]`;
      container.querySelector(`button${selector}`)?.focus({ preventScroll: true });
    } else if (["predict-edit", "confidence", "lock", "unlock"].includes(action)) {
      if (action === "predict-edit") s.prediction = edit(lesson, s.prediction, button.dataset);
      else if (action === "confidence") s.confidence = button.dataset.value;
      else if (action === "unlock") {
        s.locked = false;
        s.checked = [];
      } else if (ready(lesson, s.prediction) && s.confidence) {
        s.locked = true;
        navigate(lesson.id, 1);
        return;
      }
      const focus = Object.entries(button.dataset)
        .map(([key, value]) => `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(value)}"]`)
        .join("");
      document.querySelector("#prediction").innerHTML = predictionPanel(lesson);
      (document.querySelector(`#prediction ${focus}:not(:disabled)`) || document.querySelector("#prediction"))?.focus?.(
        {
          preventScroll: true,
        },
      );
    } else if (["assemble-role", "assemble-check", "assemble-next"].includes(action)) {
      const a = s.assembly;
      if (action === "assemble-role") {
        a.roles[button.dataset.part] = button.dataset.role;
        a.submitted = false;
        a.next = null;
      } else if (action === "assemble-check") {
        a.submitted = true;
        if (!assembleRequest(lesson.debug, a.roles).correct) a.mistake = true;
      } else {
        a.next = button.dataset.choice;
        if (a.next !== lesson.debug.followup.answer) a.mistake = true;
      }
      if (assemblyComplete(lesson.debug, a) && !progress.completed.includes(lesson.id)) {
        progress.completed.push(lesson.id);
        progress.firstTry[lesson.id] = !a.mistake;
        persist();
      }
      const scroll = window.scrollY;
      render(false);
      window.scrollTo(0, scroll);
      const focus = action === "assemble-role"
        ? `[data-part="${button.dataset.part}"][data-role="${button.dataset.role}"]`
        : action === "assemble-next" ? `[data-choice="${button.dataset.choice}"]` : '[data-action="assemble-check"]';
      const target = document.querySelector(`${focus}:not(:disabled)`) ||
        document.querySelector('.request-followup button:not(:disabled)') ||
        document.querySelector('.completion-actions a');
      target?.focus({ preventScroll: true });
    } else if (["cards-place", "cards-move", "cards-check"].includes(action)) {
      const d = lesson.debug;
      const c = (s.cards ||= cardsStart(d));
      if (action === "cards-place") {
        c.place[button.dataset.card] = button.dataset.group;
        c.checked = false;
      } else if (action === "cards-move") {
        const from = c.order.indexOf(button.dataset.card);
        const to = from + Number(button.dataset.dir);
        [c.order[from], c.order[to]] = [c.order[to], c.order[from]];
        c.checked = false;
      } else {
        c.checked = true;
        if (!cardsResult(d, c).correct) c.mistake = true;
      }
      if (cardsComplete(d, c) && !progress.completed.includes(lesson.id)) {
        progress.completed.push(lesson.id);
        progress.firstTry[lesson.id] = !c.mistake;
        persist();
      }
      const scroll = window.scrollY;
      render(false);
      window.scrollTo(0, scroll);
      // A moved card keeps the focus on the button that moved it, wherever the card now stands.
      const focus = action === "cards-check"
        ? '[data-action="cards-check"]'
        : `[data-card="${button.dataset.card}"]${action === "cards-move"
          ? `[data-dir="${button.dataset.dir}"]` : `[data-group="${button.dataset.group}"]`}`;
      (document.querySelector(`${focus}:not(:disabled)`) ||
        document.querySelector(`[data-card="${button.dataset.card}"]:not(:disabled)`) ||
        document.querySelector(".completion-actions a"))?.focus({ preventScroll: true });
    } else if (action === "finish") {
      if (!progress.completed.includes(lesson.id)) {
        progress.completed.push(lesson.id);
        persist();
      }
      const scroll = window.scrollY;
      render(false);
      window.scrollTo(0, scroll);
      document.querySelector(".completion-actions a, .completion-actions button")?.focus({ preventScroll: true });
    } else if (action === "debug-pick") {
      const line = Number(button.dataset.line);
      if (!s.picks.includes(line)) s.picks.push(line);
      if (line === lesson.debug.answer && !progress.completed.includes(lesson.id)) {
        progress.completed.push(lesson.id);
        progress.firstTry[lesson.id] = s.picks[0] === lesson.debug.answer;
        persist();
      }
      const scroll = window.scrollY;
      render(false);
      window.scrollTo(0, scroll);
      document.querySelector(`[data-action="debug-pick"][data-line="${line}"]`)?.focus({ preventScroll: true });
    } else if (action === "hint") {
      s.hint = Math.min(s.hint + 1, lesson.hints.length);
      document.querySelector(".hint-area").innerHTML = html`<p>${icon("bulb")}${escape(lesson.hints[s.hint - 1])}</p>`;
      button.innerHTML = `${icon("bulb")} ${s.hint >= lesson.hints.length ? "Hints revealed" : "Another hint"}`;
    } else if (action === "lab-run") runLab();
    else if (action === "lab-step") runLab(true);
    else if (action === "lab-reset") {
      clearTimeout(timer);
      s.settings = { ...defaults[route.id] };
      s.result = null;
      s.cursor = 0;
      s.memory = scenarioMemory(lesson);
      s.memoryError = "";
      s.observed = false;
      s.sceneTime = null;
      updateExperiment();
    } else if (action === "remember" || action === "forget") {
      try {
        s.memory =
          action === "remember"
            ? remember(s.memory, "default", s.settings.text)
            : forget(s.memory, "default", Number(button.dataset.id));
        s.memoryError = "";
        s.result = simulate(route.id, s.settings, s.memory);
        s.observed = true;
        observe(lesson, s);
      } catch (error) {
        s.memoryError = error.message;
      }
      updateExperiment();
    } else if (action === "retry") {
      s.prediction = emptyPrediction(lesson);
      s.confidence = "";
      s.locked = false;
      s.checked = [];
      s.picks = [];
      s.assembly = { roles: {}, submitted: false, next: null, mistake: false };
      s.cards = null;
      s.hint = 0;
      s.result = null;
      s.cursor = 0;
      if (route.step === 0) render(false);
      else navigate(lesson.id, 0);
    } else if (action === "copy-code") {
      try {
        await navigator.clipboard.writeText(lesson.code);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Select the code to copy";
      }
    }
  }
});

// A step of an order review can be dragged. The row follows the pointer and changes places with every neighbour
// whose middle the pointer has passed; the new order is kept when the pointer lifts. With a mouse the whole row is
// the handle; on a touch screen only its grip is, so a swipe over the list still scrolls the page. Moving a row in
// the list drops its pointer capture, so the drag listens on the document until it ends.
document.addEventListener("pointerdown", (event) => {
  const row = event.target.closest?.(".order-cards li");
  if (!row || event.button || event.target.closest("button") || row.parentElement.hasAttribute("data-locked")) return;
  if (event.pointerType !== "mouse" && !event.target.closest(".order-grip")) return;
  event.preventDefault();
  const list = row.parentElement;
  const middle = (item) => item.getBoundingClientRect().top + item.offsetHeight / 2;
  const held = new AbortController();
  let from = event.clientY;
  row.classList.add("is-dragging");
  const move = (moved) => {
    const top = row.offsetTop;
    while (row.previousElementSibling && moved.clientY < middle(row.previousElementSibling)) {
      list.insertBefore(row, row.previousElementSibling);
    }
    while (row.nextElementSibling && moved.clientY > middle(row.nextElementSibling)) {
      list.insertBefore(row.nextElementSibling, row);
    }
    if (row.offsetTop !== top) {
      // The row has a new place in the list: keep it under the pointer, and drop the marks of the last check.
      from += row.offsetTop - top;
      for (const item of list.children) item.classList.remove("is-right", "is-wrong");
    }
    row.style.transform = `translateY(${moved.clientY - from}px)`;
  };
  const drop = () => {
    held.abort();
    row.classList.remove("is-dragging");
    row.style.transform = "";
    const lesson = lessons.find((item) => item.id === route.id);
    const cards = (state(route.id).cards ||= cardsStart(lesson.debug));
    const order = [...list.children].map((item) => item.dataset.step);
    if (order.join() === cards.order.join()) return;
    cards.order = order;
    cards.checked = false;
    const scroll = window.scrollY;
    render(false);
    window.scrollTo(0, scroll);
  };
  document.addEventListener("pointermove", move, { signal: held.signal });
  document.addEventListener("pointerup", drop, { signal: held.signal });
  document.addEventListener("pointercancel", drop, { signal: held.signal });
});

document.addEventListener("input", (event) => {
  const input = event.target;
  if (input.id === "course-search") search(input.value);
  if (input.type === "range" && input.dataset.setting) {
    const output = document.querySelector(`[data-range-value="${input.dataset.setting}"]`);
    if (output) output.textContent = input.value + (input.dataset.suffix || "");
  }
  if (route.id && input.dataset.setting === "text") state(route.id).settings.text = input.value;
});

document.addEventListener("change", (event) => {
  const input = event.target;
  if (!route.id || !input.dataset.setting) return;
  const s = state(route.id);
  s.settings[input.dataset.setting] =
    input.type === "checkbox" ? input.checked : input.type === "range" ? Number(input.value) : input.value;
  if (input.dataset.setting === "text") return;
  clearTimeout(timer);
  s.cursor = 0;
  s.sceneTime = null;
  if (s.result) {
    s.result = simulate(route.id, s.settings, s.memory);
    observe(
      lessons.find((lesson) => lesson.id === route.id),
      s,
    );
    if (route.id === "loop") s.cursor = s.result.events.length;
  }
  const key = input.dataset.setting;
  updateExperiment();
  document.querySelector(`[data-setting="${key}"]`)?.focus({ preventScroll: true });
});

document.addEventListener("keydown", (event) => {
  if (
    event.key === "/" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !/input|textarea|select/i.test(event.target.tagName) &&
    !searchDialog.open &&
    !diagramDialog.open &&
    !resetDialog.open
  ) {
    event.preventDefault();
    openSearch();
  }
  if (event.key === "Escape") {
    if (searchDialog.open) {
      event.preventDefault();
      searchDialog.close();
    }
    if (resetDialog.open) {
      event.preventDefault();
      resetDialog.close();
    }
    document.body.classList.remove("menu-open");
    document.querySelector(".mobile-menu")?.setAttribute("aria-expanded", "false");
  }
});

// A height kept for one width means nothing at another.
let holdWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth === holdWidth) return;
  holdWidth = window.innerWidth;
  document.querySelectorAll("[data-hold]").forEach((part) => part.style.removeProperty("min-height"));
});

window.addEventListener("hashchange", () => {
  if (curriculum) render();
});
window.addEventListener("pagehide", () => {
  clearTimeout(timer);
});

try {
  const response = await fetch(new URL("./curriculum.json", import.meta.url));
  if (!response.ok) throw new Error(`Course content returned HTTP ${response.status}.`);
  curriculum = await response.json();
  lessons = curriculum.lessons;
  const templateResponse = await fetch(new URL("./request.html", import.meta.url));
  if (!templateResponse.ok) throw new Error("The request lesson could not load.");
  const template = new DOMParser().parseFromString(await templateResponse.text(), "text/html");
  const requestMain = template.querySelector("main");
  requestMain.className = "main request-main request-page request-embedded";
  requestMain.tabIndex = -1;
  for (const link of requestMain.querySelectorAll("a[href]")) {
    link.href = new URL(link.getAttribute("href"), new URL("./request.html", import.meta.url)).href;
  }
  const nextLink = requestMain.querySelector(".rq-footer a");
  nextLink.href = "#/lesson/messages/0";
  // The chapter is the first entry under "Go deeper", which stands above the link to the next lesson.
  nextLink.nextElementSibling?.remove();
  nextLink.parentElement.insertAdjacentHTML("beforebegin", goDeeper(curriculum.introduction));
  requestMain.querySelector(".rq-heading").insertAdjacentHTML("afterend", leadIn("request", "before"));
  // The row over the title ends on the lesson's part, as on every lesson's page.
  const crumbs = requestMain.querySelector(".lesson-crumbs");
  crumbs.outerHTML = `<div class="lesson-top">${crumbs.outerHTML}${partLink(lessonPart(curriculum.introduction))}</div>`;
  requestMarkup = requestMain.outerHTML;
  progress.completed = progress.completed.filter((id) => lessons.some((lesson) => lesson.id === id));
  persist();
  render(false);
} catch (error) {
  app.innerHTML = html`<main id="main" class="boot">
    <h1>The workbench could not open.</h1>
    <p>${escape(error.message)}</p>
    <a class="button primary" href="reference.html">Read the complete reference</a>
    <p>Try reloading, or rebuild the local book if an asset is missing.</p>
  </main>`;
}
