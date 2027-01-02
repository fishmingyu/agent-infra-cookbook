import { MAP_PARTS, MAP_PHONE, lessonPart, renderRuntimeMap } from "./engineering.mjs";
import {
  PROGRESS_IDS,
  checkpointLesson,
  lessonNumber,
  migrateProgress,
  numberedLessons,
  onGitHub,
  pathProgress,
  reportPage,
  resumeLesson,
  searchFields,
  searchLessons,
  unitPages,
} from "./learning-path.mjs";
import { mountRequest } from "./request-ui.mjs";
import { mountPlayer, playerMarkup, stopPlayer } from "./player.mjs";
import { mountStreamReplay, streamReplayMarkup } from "./stream-replay.mjs";
import { flowMarkup, hasFlow, mountFlow } from "./flow.mjs";
import { fitStills, leadIn, leadSections, partLink, restLoops, takeawaysMarkup } from "./lead-ins.mjs";
import { mountToolsWalkthrough, toolsWalkthroughMarkup } from "./tools-walkthrough.mjs";
import { mountStructuredOutput, structuredOutputMarkup } from "./structured-output.mjs";
import { hasTrace, lessonResourcesMarkup, mountLessonResources } from "./lesson-resources.mjs";
import { askFallbacks, emphasis, lastWord, plain, searchable, wordBreaks } from "./text.mjs";
import { codeCardMarkup, lessonMarkdown, mountCodeCard, needsKey } from "./code-card.mjs";
import { commandWords } from "./highlight.mjs";
import { laidOut, watchEdges } from "./edges.mjs";
import { actorOf } from "./film-kit.mjs";
import { drawOnce, glidePage } from "./figure-motion.mjs";
import { headerHeight } from "./timeline.mjs";
import { checkpointAnswers } from "./checkpoint-answers.mjs";
import { mountJumps } from "./lesson-jumps.mjs";
import { studyFor } from "./studies.mjs";
import { mountResearch, researchCase, stageCases } from "./research.mjs";

const app = document.querySelector("#app");
const searchDialog = document.querySelector("#search-dialog");
const resetDialog = document.querySelector("#reset-dialog");
const STORAGE = "agent-lab-progress-v1";
const THEME = "agent-lab-theme-v1";
// The language a reader chose, which index.html opens the book in on a later visit.
const LANGUAGE = "agent-lab-language-v1";
const paths = {
  arrow: "M4 8h12m-5-5 5 5-5 5",
  back: "M12 8H4m5-5-5 5 5 5",
  copy: "M5.5 5.5v-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"
    + "M3.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z",
  external: "M6 3H3v10h10v-3M9 2h5v5M7 9l7-7",
  search: "m11 11 4 4M12 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
  book: "M8 3C5 1 3 2 1 3v11c2-1 4-2 7 0m0-11c3-2 5-1 7 0v11c-2-1-4-2-7 0V3Z",
  check: "m3 8 3 3 7-7",
  chevron: "m6 3 5 5-5 5",
  clock: "M8 4v4l3 2M15 8A7 7 0 1 1 1 8a7 7 0 0 1 14 0Z",
  moon: "M13 10A6 6 0 0 1 6 2a6 6 0 1 0 7 8Z",
  sun: "M8 1v1m0 12v1M1 8h1m12 0h1M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1M11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  menu: "M2 4h12M2 8h12M2 12h12",
  close: "m3 3 10 10M13 3 3 13",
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
// GitHub's mark, from Octicons (MIT, GitHub, Inc.), links the header to the repository. It is filled where the
// interface icons above are drawn in lines, as every source's mark is; request.html carries the same path.
const GITHUB_MARK = [
  "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2",
  "0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0",
  "0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16",
  "1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51",
  "1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68",
  "1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z",
].join(" ");
const githubLink = () => html`<a class="icon-button github-link" href="${onGitHub()}"
  aria-label="Agent Infra Cookbook on GitHub" title="Agent Infra Cookbook on GitHub"
  ><svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"
    ><path d="${GITHUB_MARK}" /></svg
></a>`;
// The same page in the book's other language, each language named in its own words. The English book is at the site's
// root and the Chinese one, built from it (scripts/build_book.py), in zh/. The root opens the Chinese book where the
// browser asks for it, so the address of EN says that English was chosen (index.html), in a tab of its own too.
const CHINESE = document.documentElement.lang === "zh-CN";
const languageLink = () => CHINESE
  ? html`<a class="icon-button language-link" href="../?lang=en${escape(location.hash)}" data-action="language"
      lang="en" hreflang="en" title="Read in English">EN</a>`
  : html`<a class="icon-button language-link" href="zh/${escape(location.hash)}" data-action="language" lang="zh-CN"
      hreflang="zh-CN" title="阅读中文版">中文</a>`;
// A reader who changes the language stays where they were reading: a press on the link keeps which of the page's texts
// and figures is first on the screen, how much of it is `past` the screen's top, and how far `under` it one stands that
// starts on the screen. The page in the other language, which has the same ones in the same order, opens there.
const PLACE = "agent-lab-place-v1";
const FIGURES = ":is(.walkthrough, .so-figure, .player)";
const placesOf = (main) => main.querySelectorAll(`:is(h1, h2, h3, p, li, dt, dd, tr, pre, ${FIGURES})`
  + `:not(${FIGURES} *, .lesson-in-english)`);
function keepPlace() {
  const places = [...placesOf(app.querySelector("#main"))], line = headerHeight();
  const at = places.findIndex((place) => place.getBoundingClientRect().bottom > line);
  if (!window.scrollY || at < 0) return;
  const { top, height } = places[at].getBoundingClientRect();
  sessionStorage.setItem(PLACE, JSON.stringify({ hash: location.hash, chinese: !CHINESE, at,
    past: Math.max(0, line - top) / height, under: Math.max(0, top - line) }));
}
function keptPlace() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE));
    sessionStorage.removeItem(PLACE);
    return kept?.hash === location.hash && kept.chinese === CHINESE ? kept : null;
  } catch {
    return null;
  }
}
function goToPlace(main, { at, past, under }) {
  const place = placesOf(main)[at]?.getBoundingClientRect();
  if (!place) return;
  window.scrollTo({ top: scrollY + place.top + past * place.height - under - headerHeight(), behavior: "instant" });
}
// A lesson's summary is a line, not a sentence: it is shown without a closing stop wherever it stands.
const summaryOf = (lesson) => emphasis(lesson.summary.replace(/[.。]$/, ""));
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

// What the reader has done, as the browser keeps it for both of the book's languages, whatever an earlier visit left
// there.
function savedProgress() {
  let saved = stored(STORAGE, {});
  if (!saved || Array.isArray(saved) || typeof saved !== "object") saved = {};
  if (!Array.isArray(saved.completed)) saved.completed = [];
  // The course is one line: every lesson in order, the optional ones marked. A route saved by an earlier visit is
  // dropped.
  delete saved.path;
  if (!saved.notes || Array.isArray(saved.notes) || typeof saved.notes !== "object") saved.notes = {};
  if (!saved.firstTry || Array.isArray(saved.firstTry) || typeof saved.firstTry !== "object") saved.firstTry = {};
  return migrateProgress(saved);
}

let requestMarkup = "";
let releaseRequest = null;
let releaseTools = null;
let releaseStream = null;
let releaseWalk = null;
let releaseStills = null;
function coursePages() { return [curriculum.introduction, ...lessons]; }
// The lessons the reader has completed, the introduction included once a request was sent.
function finishedIds() { return new Set([...progress.completed, ...(progress.introDone ? [curriculum.introduction.id] : [])]); }
let curriculum;
let lessons;
let progress = savedProgress();
let storageAvailable = true;
let theme = stored(THEME, "light") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;
let route = { id: null };

function persist() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(progress));
  } catch {
    storageAvailable = false;
  }
}

// The whole page changes theme in one frame: no color eases from the old theme while the rest has changed.
function showTheme(next) {
  if (next === theme) return;
  theme = next;
  document.documentElement.classList.add("is-switching-theme");
  document.documentElement.dataset.theme = theme;
  const settled = () => document.documentElement.classList.remove("is-switching-theme");
  requestAnimationFrame(() => requestAnimationFrame(settled));
  const themeButton = document.querySelector(".theme-button");
  themeButton.innerHTML = icon(theme === "light" ? "moon" : "sun");
  themeButton.setAttribute("aria-label", `Switch to ${theme === "light" ? "dark" : "light"} theme`);
}

function readRoute() {
  const topic = location.hash.match(/^#\/case\/([a-z-]+)$/)?.[1];
  if (topic && studyFor(topic)) return { id: topic, atCase: true };
  const match = location.hash.match(/^#\/lesson\/([a-z-]+)(?:\/(\d))?$/);
  if (match?.[1] === "resume") {
    history.replaceState(null, "", "#/lesson/sessions/0");
    return { id: "sessions" };
  }
  // A lesson's address ends in a step number, as links from before a lesson was one page do; every page ignores it.
  if (match && coursePages().some((lesson) => lesson.id === match[1])) return { id: match[1] };
  // The home page, asked to show where one part of the runtime is.
  const part = location.hash.match(/^#\/part\/([a-z]+)$/)?.[1];
  return { id: null, ...(part ? { part } : {}) };
}

// Shows where a part is on the home map: the page stands on the part at once and thin rings spread from it, three
// times. Without motion a ring stands around it for a few seconds. A part of a later stage than the map opened on is
// shown on the whole runtime.
function showPart(id) {
  const part = () => document.querySelector(`.runtime-map [data-component="${CSS.escape(id)}"]`);
  const figure = document.querySelector(".runtime-map");
  if (figure && !part()) showMapStage(figure, null, { instant: true });
  const found = part();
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
  setTimeout(() => { for (const ring of rings) ring.remove(); }, calm ? 3000 : 5600);
}

// Where a lesson is in the course: the path, its stage and its number. It stands in the top bar, over the page's
// column, so it stays in view as the page scrolls. Where the bar is short, the stage's name gives way.
function crumbs(lesson) {
  const group = curriculum.groups.find((item) => item.id === lesson.group);
  const stage = `Stage ${curriculum.groups.indexOf(group) + 1} · ${escape(group.label)}`;
  return html`<nav class="lesson-crumbs" aria-label="Breadcrumb">
    <a href="#/">Learning path</a><span class="lesson-stage" title="${stage}"
      >${icon("chevron")}<span>${stage}</span></span
    ><span aria-current="page">${icon("chevron")}Lesson ${lessonNumber(coursePages(), lesson)}</span>
  </nav>`;
}

// What a reader may want to know before reading on, after the breadcrumb: that the lesson is optional, how long it
// takes, and that it is done. The bar holds them where it has room and the heading, under the title, where it has
// not, so a page draws both. Completion is drawn from the start, unseen until the lesson is done, so being done moves
// nothing beside it. Progress saved when lessons ended on a check may say a lesson was done on the first try.
function facts(lesson) {
  const done = lesson.path === "introduction" ? progress.introDone : progress.completed.includes(lesson.id);
  const firstTry = progress.firstTry[lesson.id];
  return html`<p class="lesson-meta">
    ${lesson.path === "deep-dive" ? "<span>Optional deep dive</span>" : ""}<span>${icon("clock")} ~${lesson.minutes} min</span
    ><span class="lesson-done ${done ? "" : "is-later"}"
      >${icon("check")}<span
        >Completed${firstTry ? "<span> on the first try</span>" : ""}</span
      ></span
    >
  </p>`;
}

function header(lesson) {
  return html`<header class="topbar">
    <div class="brand-slot"><a class="brand" href="#/" aria-label="The Agent Lab home"
      ><span class="brand-mark" aria-hidden="true"></span>
      <span class="brand-name">The Agent Lab<span class="brand-sub">Agent Infra Cookbook</span></span></a
    ></div>${lesson ? crumbs(lesson) + facts(lesson) : ""}
    <div class="top-actions">
      <button class="search-button" data-action="search" aria-label="Search the course">
        ${icon("search")}<span>Find a lesson</span><kbd>/</kbd>
      </button>
      ${languageLink()}
      ${githubLink()}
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
        <span>Lessons completed</span
        ><strong>${count}<span> / ${total}</span></strong>
      </div>
      <div
        class="progress-track"
        role="progressbar"
        aria-label="Lessons completed"
        aria-valuenow="${count}"
        aria-valuemin="0"
        aria-valuemax="${total}"
      >
        <i style="width:${(count / total) * 100}%"></i>
      </div>
      <div class="progress-foot">
        <span>* Optional</span><button data-action="reset-progress">Reset progress</button>
      </div>
      <p class="progress-note" ${storageAvailable ? "hidden" : ""}>Progress is kept for this visit only</p>
      <a class="sidebar-source" href="${onGitHub()}"
        >Explore the source ${icon("external")}</a
      >
    </div>
  </aside>`;
}

// The home map as drawn for the lessons finished, kept, so a switch home draws it in a task before the rest. Where
// the column is too narrow for the wide map, it is drawn in one column (MAP_PHONE), and drawn again, at once, when the
// window crosses that width. It opens on the stage of the lesson to go on with, the first on a first visit, so it
// shows what the reader has built so far and not fifteen parts at once; the whole runtime once every lesson is done.
let homeMap = [];
const mapPhone = matchMedia(MAP_PHONE);
const drawMap = (stage = null) => renderRuntimeMap(coursePages(), { groups: curriculum.groups, stage,
  done: finishedIds(), phone: mapPhone.matches });
const stageReached = () => progress.introDone ? resumeLesson(coursePages(), progress)?.group ?? null
  : curriculum.groups[0].id;
function runtimeMap() {
  const stage = stageReached(), key = `${[...finishedIds()].join()} ${stage} ${mapPhone.matches}`;
  if (homeMap[0] !== key) homeMap = [key, drawMap(stage)];
  return homeMap[1];
}
mapPhone.addEventListener("change", () => {
  const figure = document.querySelector(".runtime-map");
  if (figure) showMapStage(figure, figure.dataset.stage || null, { instant: true });
});

function showCase(main) {
  const panel = main.querySelector(".research-case");
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: "start", behavior: "instant" });
}

function home() {
  const { completed, total } = pathProgress(coursePages(), progress);
  const resume = resumeLesson(coursePages(), progress);
  // The core path: the lessons with no asterisk, which stand without the others.
  const route = coursePages().filter((lesson) => lesson.path !== "deep-dive"), core = numberedLessons(route).length;
  const hours = Math.round(route.reduce((sum, { minutes }) => sum + minutes, 0) / 60);
  const start = !progress.introDone ? curriculum.introduction : resume || coursePages()[0];
  return html`<main id="main" class="main home-main" tabindex="-1">
    <section class="hero" aria-labelledby="hero-title">
      <div class="home-intro">
        <h1 id="hero-title">What turns a model into an agent?</h1>
        <div class="hero-description">${[
          `A loop around it. The model itself only writes text: to read a file, it has to ask. The program around it,
            the runtime, reads the file, sends back the contents and lets the model decide what to do next. This course
            builds that runtime in Python: first the loop, then saved conversations, a sandbox and other agents.`,
          `For readers who write Python and have taken operating systems and databases. Each lesson is one page: one
            idea, an animation that plays it step by step, and the code behind it. You need only a browser, and no API
            key.`,
        ].map((text) => `<p>${wordBreaks(text)}</p>`).join("")}</div>
        <div class="course-start">
          <a class="button primary hero-cta" href="#/lesson/${start.id}/0"
            >${!progress.introDone
              ? "Start Lesson 01: Talk to an LLM"
              : !resume
              ? "Review the course"
              : completed || resume.id === progress.last
                ? "Continue the course"
                : "Start with the first lesson"}
            ${icon("arrow")}</a
          >
          <span>${core} core lessons, about ${hours} hours · ${total - core} optional</span>
        </div>
      </div>
      <div class="map-guide">
        <h2>Inside the runtime</h2>
        <p>It grows with the course. Pick a stage to see what it adds.<span class="map-guide-tabs"> Press a number on a
          part to open that lesson.</span></p>
      </div>
      ${runtimeMap()}
    </section>
    <section class="path-section" aria-labelledby="path-title" tabindex="-1">
      <div class="section-heading">
        <h2 id="path-title">The learning path: ${curriculum.groups.length} stages</h2>
        <span class="path-count"
          ><span>${completed} / ${total} lessons completed ·</span>
          <a href="${onGitHub("docs/learning-path.md")}" rel="noopener">Each lesson’s code, on GitHub ${icon("external")}</a></span
        >
      </div>
      <p class="path-note">Take the ${core} lessons without an asterisk first, in order; you can follow them without the
        others. Research cases are optional too: each sets a problem; you choose a design, then see what a published
        study measured.</p>
      ${curriculum.groups
        .map(
          (group, groupIndex) =>
            html`<section class="path-group" id="stage-${group.id}" aria-label="${escape(group.label)}" tabindex="-1">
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
                            <div class="path-row-copy"><h4>${escape(lesson.unit)}${
                              unit.every((page) => page.path === "deep-dive")
                                ? '<abbr class="lesson-optional" title="Optional deep dive">*</abbr>' : ""}</h4></div>
                            <span class="path-duration" title="Completed when every part is">${unit.length} parts</span>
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
                      </div>
                      <span class="path-duration">~${lesson.minutes} min</span>${icon("arrow", "path-arrow")}</a
                    >`;
                  })
                  .join("")}
              </div>
              ${stageCases(lessons.filter(lesson => lesson.group === group.id), icon)}
            </section>`,
        )
        .join("")}
    </section>
    <footer class="page-footer">
      <span>Agent Infra Cookbook</span>
    </footer>
  </main>`;
}

// What to go on to after a lesson: its chapter, code and example in the repository, then pages from elsewhere, and
// under the two lists the sections that go past the lesson (`deeper`, lead-ins.mjs), so after its idea to keep a page
// holds only that idea's notes.
function goDeeper(lesson) {
  // The example's file, from the command that runs it.
  const example = `examples/${lesson.example.match(/examples\.(\w+)/)[1]}.py`;
  // A chapter is named by its title; a reference's label, "API reference · Streaming events", by what it covers.
  const chapter = lesson.referenceLabel.split(" · ").at(-1);
  return html`<section class="lesson-more" aria-labelledby="lesson-more-title">
      <h2 id="lesson-more-title">Go deeper</h2>
      <div class="more-grid">
        <div>
          <h3>In the repository</h3>
          <ul class="more-list">
            ${moreEntry(onGitHub(lesson.doc), chapter, "The full chapter")}
            ${lesson.guide ? moreEntry(onGitHub(lesson.guide.doc), lesson.guide.title, escape(lesson.guide.note)) : ""}
            ${moreEntry(onGitHub(lesson.source), lesson.source, "The code behind this lesson")}
            ${moreEntry(
              onGitHub(example),
              example,
              `<code>${commandWords(escape(lesson.example))}</code>${
                needsKey(lesson.example) ? " · needs an API key" : ""}`,
            )}
            ${(lesson.moreExamples || []).map((more) => {
              // Another example that goes further than the lesson's own: its file, what it shows, and its command.
              const file = `examples/${more.example.match(/examples\.(\w+)/)[1]}.py`;
              // The command stands on a line of its own under what the example shows, so no separator dangles.
              return moreEntry(onGitHub(file), file,
                `${escape(more.note)}<br><code>${commandWords(escape(more.example))}</code>`);
            }).join("")}
            ${hasTrace(lesson) ? html`<li>
              <button type="button" class="more-trace" aria-expanded="false" aria-controls="lesson-run-trace"
                >Run trace${icon("chevron")}</button
              ><span>One run of this lesson, event by event</span>
            </li>` : ""}
          </ul>
        </div>
        <div>
          <h3>${escape(lesson.readingTitle || "Elsewhere")}</h3>
          <ul class="more-list">
            ${lesson.reading.map((item) => moreEntry(item.href, item.title, escape(item.note), item.source)).join("")}
          </ul>
        </div>
      </div>
      ${leadIn(lesson.id, "deeper")}
      <p class="page-report">Anything on this page hard to read or use?
        <a href="${reportPage(lesson)}" rel="noopener">Tell us${icon("external")}</a></p>
      ${hasTrace(lesson) ? html`<div class="lesson-run-trace" id="lesson-run-trace" tabindex="-1" hidden></div>` : ""}
    </section>`;
}

const copyLesson = (lesson) => html`<button type="button" class="lesson-step" data-action="copy-lesson"
  data-lesson="${escape(lesson.id)}" aria-label="Copy this lesson as Markdown" title="Copy this lesson as Markdown"
  >${icon("copy")}</button>`;

// The lessons before and after this one, as two buttons beside the title; the arrow keys follow them too.
function stepNav(lesson) {
  const pages = coursePages();
  const at = pages.findIndex((item) => item.id === lesson.id);
  const step = (item, name, label) => item
    ? html`<a class="lesson-step" href="#/lesson/${item.id}/0" data-step="${name}"
        aria-label="${label}: ${escape(item.title)}"
        title="${label}: ${escape(item.title)} (${name === "back" ? "←" : "→"})"
        >${icon(name)}</a>`
    : html`<span class="lesson-step" aria-hidden="true">${icon(name)}</span>`;
  return html`<nav class="lesson-steps" aria-label="Lesson order">${step(pages[at - 1], "back", "Previous lesson")}${
    step(pages[at + 1], "arrow", "Next lesson")}</nav>`;
}

function lessonPage(lesson) {
  return html`<main id="main" class="main lesson-main" tabindex="-1">
    <header class="lesson-heading">
      <div class="lesson-title"><h1>${escape(lesson.title)}</h1>
        <p class="lesson-summary">${summaryOf(lesson)}</p>${facts(lesson)}</div
      ><div class="lesson-head-actions">${partLink(lessonPart(lesson))}${copyLesson(lesson)}${stepNav(lesson)}</div>
    </header>
    ${lesson.inEnglish
      ? '<p class="lesson-in-english">This lesson is not in Chinese yet. It is in English below.</p>' : ""}
    ${lessonBody(lesson)}
    ${goDeeper(lesson)}
    ${lessonFooter(lesson)}
  </main>`;
}

// A lesson ends on one row: the lesson before it, the button that marks this one complete, and the lesson after it,
// in the order the arrows by its title follow. The first lesson offers all lessons where the one before would be, and
// the last offers the course again. Once the lesson is complete the button says so and the next lesson stands out.
function lessonFooter(lesson) {
  const pages = coursePages();
  const at = pages.findIndex((item) => item.id === lesson.id);
  const [before, after] = [pages[at - 1], pages[at + 1]];
  const done = finishedIds().has(lesson.id);
  return html`<footer class="page-footer lesson-footer${done ? " is-done" : ""}">
    ${before
      ? html`<a class="footer-prev" href="#/lesson/${before.id}/0"
          ><span>Previous lesson</span><strong>${icon("back")} ${escape(before.title)}</strong></a
        >`
      : html`<a class="footer-prev" href="#/"><strong>All lessons</strong></a>`}
    ${done
      ? html`<span class="footer-done">Completed ${icon("check")}</span>`
      : html`<button class="button primary" data-action="finish">Mark this lesson complete ${icon("check")}</button>`}
    ${after
      ? html`<a class="footer-next" href="#/lesson/${after.id}/0"
          ><span>Next lesson</span><strong>${escape(after.title)} ${icon("arrow")}</strong></a
        >`
      : html`<a class="footer-next" href="#/"><span>Course complete</span><strong>Review the course ${icon("arrow")}</strong></a>`}
  </footer>`;
}

// The mark of each source a lesson links to; the files are logo-<name>.svg.
const LOGO = {
  "Claude Code": "claude",
  "Claude Agent SDK": "claude",
  Anthropic: "claude",
  Codex: "openai",
  "OpenAI Agents SDK": "openai",
  "Claude API": "claude",
  "OpenAI API": "openai",
  OpenAI: "openai",
  Pi: "pi",
  "DeepSeek Harness": "deepseek",
  OpenCode: "opencode",
  LangChain: "langchain",
  "LangChain Deep Agents": "langchain",
  LangGraph: "langgraph",
  LangSmith: "langchain",
  "Hugging Face": "huggingface",
  Cloudflare: "cloudflare",
  Symphony: "openai",
  "Agent Client Protocol": "github",
  "Gas Town": "github",
  "Orchestrator.inc": "github",
  Orca: "github",
  Paseo: "github",
  "T3 Code": "github",
  jig: "github",
  X: "x",
  Reddit: "reddit",
};

// One thing to go on to: its title is the link, and one line under it says what it is. A page starts with its
// source's mark: an agent's or a provider's, GitHub's for a project known by its repository, the site's for a post.
// The title's last word and the link's icon never part, so a title that wraps ends on its icon and never leaves it
// alone at the line's end.
const moreEntry = (href, title, note, source = "") => {
  const last = lastWord(title), away = /^https?:/.test(href);
  return html`<li>
    <a href="${escape(href)}" ${away ? 'rel="noopener"' : ""}${source ? ' class="has-logo"' : ""}
      >${source ? `<i class="more-logo logo-${LOGO[source]}" aria-hidden="true"></i>` : ""}${
      escape(title.slice(0, last))}<span class="more-end">${escape(title.slice(last))}${
      icon(away ? "external" : "arrow")}</span></a
    ><span>${note}</span>
  </li>`;
};

// A concept may list rows drawn like a film's: an actor's chip, then a line of text. `aside` marks a row that
// is not a message, as it does in a film.
const conceptRows = (rows) =>
  rows
    ? html`<ul class="concept-rows">
        ${rows
          .map(
            (row) =>
              html`<li class="${row.aside ? "is-aside" : ""}">
                <span class="player-chip actor-${actorOf(row.actor, row.tag)}">${escape(row.tag)}</span
                ><span>${emphasis(row.text)}</span>
              </li>`,
          )
          .join("")}
      </ul>`
    : "";

// A lesson whose figure is about a word that nothing before it defines opens on its idea: the same paragraph, with
// no heading, above the figure. Under the figure only its notes are left.
const opensOnIdea = (lesson) => lesson.opens === "idea" && "takeaway" in lesson;
const openingIdea = (lesson) =>
  opensOnIdea(lesson) ? html`<p class="keep-idea is-opening">${emphasis(lesson.takeaway)}</p>` : "";

// Both lesson forms use the same heading, reading paragraph and definition rows; a lesson in the newer form ends on
// its `takeaways`, if any (lead-ins.mjs). `opened` says the page has already shown the idea above its figure.
function ideaToKeep(lesson, opened = false) {
  if (!("takeaway" in lesson)) return takeawaysMarkup(lesson);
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

// A lesson is one page: its figure, a film, or a panel of its own, with the still sections around it, the idea it
// shows. The button that marks it complete is in the row it ends on.
// In the Chinese book a lesson not in Chinese yet says so to the browser too: its body is in English, but for its
// research case (research.mjs) and its stage's design question.
function lessonBody(lesson) {
  return html`<div class="lesson-body film-body"${lesson.inEnglish ? ' lang="en"' : ""}>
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
              : hasFlow(lesson.id)
                ? flowMarkup(lesson.id)
                : playerMarkup(lesson.id)}
      ${leadIn(lesson.id, "after")}
      ${codeCardMarkup(lesson)}
      ${ideaToKeep(lesson, opensOnIdea(lesson))}
      ${lesson.resources ? lessonResourcesMarkup(lesson, "end") : ""}
      ${leadIn(lesson.id, "end")}
      ${researchCase(lesson, icon)}
      ${stageCheckpoint(lesson)}
    </div>
  </div>`;
}

// Every stage ends in a design question. Comparing an answer leaves lesson progress alone.
function stageCheckpoint(lesson) {
  if (checkpointLesson(lessons, lesson.group) !== lesson) return "";
  const group = curriculum.groups.find((item) => item.id === lesson.group);
  const { answer, evidence } = checkpointAnswers[group.id];
  return html`<section class="stage-checkpoint"${lesson.inEnglish ? ' lang="zh-CN"' : ""}
      aria-label="Stage design checkpoint">
      <h2>Stage design checkpoint</h2>
      <p>${escape(group.checkpoint)}</p>
      <details><summary>${icon("chevron")} Compare a worked answer</summary>
        <p>${escape(answer)}</p>
        <p><strong>What to check</strong> ${escape(evidence)}</p>
      </details>
    </section>`;
}

// The blocks of a lesson's column, each of which places and paints nothing past its own box: none has a margin that
// meets one inside it, or holds what stands outside it, as Streaming's fixed tooltips do. A lesson's page opens on
// them part by part (arrive).
const BLOCKS = ["#main > .lesson-body > .lesson-primary > :not(.lesson-resources, .so-lesson, .stream-replay)",
  "#main > .lesson-body > .lesson-primary > .lesson-resources > *", "#main > .lesson-more", "#main > .lesson-footer"]
  .join(", ");

// A lesson's page opens on its first screen: before it is first painted, the browser lays out only the blocks near
// the window (`data-arriving`, styles.css), and the others are laid out one a frame after that, in order, each with its
// figures fitted as it is, until the page is whole. A block further down stands at a guessed height until then, below
// the window, so the page opens in a frame however long it is, and nothing the reader can see moves. A block the
// browser has drawn stays as it was drawn, laid out apart from the page, which keeps its height while it is out of
// view. Returns a function that stops.
function arrive(main) {
  const blocks = [...main.querySelectorAll(BLOCKS)];
  for (const block of blocks) block.dataset.arriving = "";
  const drawn = new Set();
  const seen = ({ target, skipped }) => { if (!skipped) drawn.add(target); };
  main.addEventListener("contentvisibilityautostatechange", seen, { capture: true });
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(next); });
  function next() {
    const block = blocks.shift();
    if (!drawn.has(block)) block.removeAttribute("data-arriving");
    if (blocks.length) frame = requestAnimationFrame(next);
    else main.removeEventListener("contentvisibilityautostatechange", seen, { capture: true });
  }
  return () => cancelAnimationFrame(frame);
}

// A page prepared out of sight (switchTo) is laid out a few blocks at a time, in order, about `room` elements a step,
// the others held unlaid (`data-held`, styles.css), and it shows whole: every block at its height, wherever the reader
// scrolls or jumps to as it shows. Each step is laid out as it is let in, so the time a task takes counts it, and a
// task lets in steps until its deadline. Unseen, a figure that holds what stands outside it, as Structured Output's and
// Streaming's do, is held part by part too, and the home page is held by its hero's halves and its stages. Returns a
// function that lets in steps until `deadline`, at least one, and says whether any block is still held.
const HELD = `${BLOCKS}, #main > .lesson-body > .lesson-primary > :is(.so-lesson, .stream-replay) > *, `
  + "#main.home-main > .hero > *, #main.home-main > .path-section > *, #main.home-main > .page-footer";
function holdBlocks(main, room = 100) {
  const held = [...main.querySelectorAll(HELD)];
  for (const block of held) block.dataset.held = "";
  return (deadline = 0) => {
    do {
      for (let used = 0; held.length;) {
        const size = held[0].getElementsByTagName("*").length;
        if (used && used + size > room) break;
        used += size;
        held.shift().removeAttribute("data-held");
      }
      if (main.isConnected) main.getBoundingClientRect();
    } while (held.length && performance.now() < deadline);
    return held.length > 0;
  };
}

// A page's figure, mounted on `main`.
function mountFigure(main) {
  if (route.id === "request") releaseRequest = mountRequest(main, {
    onSend() {
      if (progress.introDone) return;
      progress.introDone = true;
      persist();
      const footer = document.querySelector(".lesson-footer");
      if (footer) footer.outerHTML = lessonFooter(curriculum.introduction);
      for (const done of document.querySelectorAll(".lesson-done")) done.classList.remove("is-later");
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
  else if (route.id === "tools") releaseTools = mountToolsWalkthrough(main);
  else if (route.id === "stream") releaseStream = mountStreamReplay(main);
  else if (route.id === "output") releaseWalk = mountStructuredOutput(main);
  else if (main.querySelector(".lesson-resources")) releaseWalk = mountLessonResources(main, route.id);
  else if (hasFlow(route.id)) releaseWalk = mountFlow(main, route.id);
  else mountPlayer(main);
}

// What a page holds beside its figure: its code card, and what fits its stills to their boxes. Returns a function that
// releases it.
function mountRest(main) {
  mountJumps(main);
  mountCodeCard(main);
  // The home map scrolls inside its column on a phone, and fades the edge past which it holds more, as a figure does.
  const map = watchEdges(main.querySelector(".runtime-map > .engineering-viewport"), "x");
  const axis = main.querySelector(".map-stages"), stages = watchEdges(axis, "x");
  if (axis) laidOut(axis, () => showStageItem(axis, { instant: true }));
  // The map plays one turn of its loop when half of it is first on the screen (engineering.mjs, lapPlan).
  const lap = drawOnce([...main.querySelectorAll(".runtime-map > .engineering-viewport")]);
  const [stills, loops] = [fitStills(main), restLoops(main)];
  const cases = mountResearch(main);
  return () => { stills(); loops(); map(); stages(); lap(); cases(); };
}

// The first lesson's page comes from its own template, drawn once; its facts go under its title, as on every lesson's
// page, and its last row is drawn again for the reader's progress now.
function requestPage(main) {
  main.querySelector(".rq-heading .lesson-title").insertAdjacentHTML("beforeend", facts(curriculum.introduction));
  main.querySelector(".lesson-footer").outerHTML = lessonFooter(curriculum.introduction);
}

// What a switch does between painted frames: its parts in order, each in a task after a frame, as many a task as fit
// in `budget` ms; a part lays out what it changes, so the time counts it. `FRAME` in the list waits for a painted
// frame, so what the part before it fits as it is first laid out is fitted before the next. A part that returns false
// is not done, and runs again, in the same task while there is time; one that returns `FRAME` runs again after a
// frame. Each part is given the task's deadline, and whether it is the task's first. Returns a function that stops
// before the next part.
const FRAME = "frame";
function afterFrames(parts, budget = 12) {
  let frame = 0, task = 0;
  const next = () => {
    frame = requestAnimationFrame(() => {
      task = setTimeout(() => {
        const deadline = performance.now() + budget;
        for (let first = true; typeof parts[0] === "function"; first = false) {
          const done = parts[0](deadline, first);
          if (done === FRAME) break;
          if (done !== false) parts.shift();
          if (performance.now() >= deadline) break;
        }
        if (parts[0] === FRAME) parts.shift();
        if (parts.length) next();
      });
    });
  };
  next();
  return () => { cancelAnimationFrame(frame); clearTimeout(task); };
}

// A page being prepared out of sight (switchTo): the function that drops it.
let preparing = null;

// A switch from one page to another, where the sidebar stays drawn: the page the reader leaves stands as it is while
// the next is prepared out of sight (afterFrames), in tasks of about 12ms between frames: drawn and parsed, then laid
// out where it will stand, at the window's top (`is-staged`, styles.css), a few blocks a step (holdBlocks) until it is
// whole, then its figure is mounted, and the rest it holds, each fitted as it is first laid out. After a frame, which
// fits them unseen, it takes the old page's place in one frame, with the top bar it goes with and the sidebar marked
// for it, and comes up from a faint copy of itself; nothing on it moves after that. A switch made meanwhile drops it
// (render).
function switchTo(draw, topbar, navTop) {
  const old = app.querySelector("#main");
  const holder = document.createElement("div");
  let page, main, admit, laid = false, mounted = () => {};
  const stop = afterFrames([
    () => { if (!route.id) runtimeMap(); },
    () => { page = draw(); },
    () => {
      holder.innerHTML = page;
      main = holder.firstElementChild;
      if (route.id === "request") requestPage(main);
      admit = holdBlocks(main);
    },
    () => {
      main.classList.add("is-staged");
      main.style.width = `${old.getBoundingClientRect().width}px`;
      old.after(main);
      main.getBoundingClientRect();
    },
    // The figure is mounted first in a task, once every block is laid out, so no step of the page waits with it.
    (deadline, first) => {
      if (!laid) {
        laid = !admit(deadline);
        return false;
      }
      if (!first) return FRAME;
      mountFigure(main);
    },
    () => { mounted = mountRest(main); },
    FRAME,
    () => {
      preparing = null;
      app.querySelector(".topbar").outerHTML = topbar;
      old.remove();
      main.classList.remove("is-staged");
      main.style.width = "";
      main.classList.add("is-arriving");
      // The sidebar marks the page it shows as the page shows, a stage it opens with it.
      markSidebar(app.querySelector(".sidebar"));
      keepNavPlace(navTop);
      window.scrollTo({ top: 0, behavior: "instant" });
      main.focus({ preventScroll: true });
      // A link from a lesson's part lands on that part, not at the top of the home page.
      if (!route.id && route.part) showPart(route.part);
      if (route.atCase) showCase(main);
    },
  ]);
  preparing = () => { stop(); main?.remove(); };
  return () => mounted();
}

function release() {
  preparing?.();
  preparing = null;
  stopPlayer();
  releaseTools?.();
  releaseTools = null;
  releaseStream?.();
  releaseStream = null;
  releaseWalk?.();
  releaseWalk = null;
  releaseRequest?.();
  releaseRequest = null;
  releaseStills?.();
  releaseStills = null;
}

// `opening` says the page opens at its top, as a new lesson does: it is drawn part by part (arrive).
function render(focus = true, { opening = focus } = {}) {
  release();
  if (searchDialog.open) searchDialog.close();
  const previous = route.id;
  const fromCase = route.atCase;
  const pageTop = window.scrollY;
  const navTop = document.querySelector(".lesson-nav")?.scrollTop ?? 0;
  document.querySelectorAll("details.nav-group").forEach((stage) => stageChoices.set(stage.dataset.stage, stage.open));
  route = readRoute();
  if (route.id && route.id !== previous) stageChoices.set(coursePages().find((lesson) => lesson.id === route.id).group, true);
  // A reader may browse the research without losing the lesson to continue on the home page.
  if (route.id && !route.atCase) {
    progress.last = route.id;
    persist();
  }
  document.title = route.id
    ? `${coursePages().find((lesson) => lesson.id === route.id).title} — The Agent Lab`
    : "The Agent Lab — Learn by asking";
  const topbar = header(route.id && coursePages().find((lesson) => lesson.id === route.id));
  const page = () => route.id === "request" ? requestMarkup
    : route.id ? lessonPage(lessons.find((lesson) => lesson.id === route.id)) : home();
  // The sidebar stays drawn while the reader's progress is the same, so a switch lays out the new page alone and the
  // sidebar keeps its scroll; only which link is current, and which stages are open, change on it.
  const side = app.querySelector(".sidebar");
  const kept = side && sidebarDrawnFor === progressKey();
  // A switch to another page prepares it out of sight while the page left stands, and marks the sidebar as it shows
  // (switchTo).
  const switching = kept && focus && route.id !== previous;
  if (kept && !switching) {
    markSidebar(side);
    app.querySelector(".topbar").outerHTML = topbar;
    app.querySelector("#main").outerHTML = page();
  } else if (!kept) {
    app.innerHTML = topbar + sidebar() + page();
    sidebarDrawnFor = progressKey();
  }
  setMenu(false, { focus: false });
  // The sidebar's list of lessons fades the edge past which it holds more, so a row past its edge is never cut through
  // its letters (R7-G1).
  if (switching) {
    const switched = switchTo(page, topbar, navTop);
    const nav = watchEdges(app.querySelector(".lesson-nav"));
    releaseStills = () => { switched(); nav(); };
    return;
  }
  // The sidebar keeps its place as it is first laid out, before it is painted and before its edges are marked. It is
  // measured before the page's figures, which are each fitted as they are first laid out, so it reads a page that no
  // figure has yet changed.
  const place = laidOut(app.querySelector(".lesson-nav"), () => keepNavPlace(navTop));
  const nav = watchEdges(app.querySelector(".lesson-nav"));
  const main = app.querySelector("#main");
  // A page just opened comes up from a faint copy of itself (styles.css, "Page switch").
  if (route.id !== previous) main.classList.add("is-arriving");
  if (route.id === "request") requestPage(main);
  // A new lesson opens at its top, part by part; a page drawn again where the reader stands is drawn whole at once.
  const arriving = !route.atCase && opening && route.id && route.id !== previous ? arrive(main) : () => {};
  mountFigure(main);
  const mounted = mountRest(main);
  // A direct case link needs the real heights above it. Wait for the lesson figures to fit first.
  const jump = route.atCase && (focus || !previous) ? laidOut(main, () => showCase(main)) : () => {};
  releaseStills = () => { arriving(); mounted(); place(); nav(); jump(); };
  if (focus) {
    // A page drawn again stays where the reader left it. A new page starts at the top.
    window.scrollTo({ top: !fromCase && route.id && route.id === previous ? pageTop : 0, behavior: "instant" });
    main.focus({ preventScroll: true });
    // A link from a lesson's part lands on that part, not at the top of the home page.
    if (!route.id && route.part) showPart(route.part);
  }
}

// What the sidebar draws besides the route: the lessons completed, the first lesson's own mark and where progress is
// kept.
let sidebarDrawnFor = "";
const progressKey = () => JSON.stringify([progress.completed, progress.introDone, storageAvailable]);

// The sidebar as sidebar() would draw it for the route now: the current link, the overview link and the open stages.
function markSidebar(side) {
  // A stage the route opens opens at once, so keepNavPlace measures the link where it ends up.
  side.classList.add("is-settling");
  requestAnimationFrame(() => requestAnimationFrame(() => side.classList.remove("is-settling")));
  side.querySelector(".overview-link").classList.toggle("selected", !route.id);
  const group = route.id ? coursePages().find((lesson) => lesson.id === route.id).group : null;
  for (const stage of side.querySelectorAll("details.nav-group"))
    stage.open = stageChoices.get(stage.dataset.stage) ?? (!group || stage.dataset.stage === group);
  for (const link of side.querySelectorAll(".lesson-link:not(.lesson-unit)")) {
    const current = link.getAttribute("href") === `#/lesson/${route.id}/0`;
    link.classList.toggle("current", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

// The sidebar scrolls only as far as it takes to show the current link clear of the fade at either edge (edges.mjs),
// so the link the reader is on is never faded.
const NAV_CLEAR = 40;
function keepNavPlace(top) {
  const nav = document.querySelector(".lesson-nav");
  nav.scrollTop = top;
  const link = nav.querySelector('[aria-current="page"]')?.getBoundingClientRect();
  if (!link) return;
  const box = nav.getBoundingClientRect();
  if (link.top < box.top + NAV_CLEAR) nav.scrollTop -= box.top + NAV_CLEAR - link.top;
  else if (link.bottom > box.bottom - NAV_CLEAR) nav.scrollTop += link.bottom - (box.bottom - NAV_CLEAR);
}

// The home map as it stands after a stage. The axis keeps its buttons, so its filled line slides to the chosen
// stage and focus stays where it is; on the map, what the stage does without fades out, then the map is drawn as it
// stands and what the stage brings fades in. What stays is told from what is new by where it stands and what it
// says, not by its classes, which a stage changes.
let mapTimer;
const mapPart = (node) => (node.matches("[data-component]") ? node : node.querySelector("[data-component]"))?.dataset.component;
const mapMark = (node) => mapPart(node) ? `part ${mapPart(node)}`
  : `${node.tagName} ${["d", "x", "y", "cx", "cy", "href", "transform"].map((name) => node.getAttribute(name) ?? "").join(" ")} ${node.textContent}`;
const mapMarks = (svg) => new Set([...svg.children].map(mapMark));
let stopMapGlide = () => {};
// On a phone the stages are one row over the map that scrolls sideways: the one shown stands in its middle.
function showStageItem(axis, { instant = false } = {}) {
  const item = axis.querySelector('[aria-pressed="true"]');
  if (axis.scrollWidth <= axis.clientWidth) return;
  const still = instant || matchMedia("(prefers-reduced-motion: reduce)").matches;
  axis.scrollTo({ left: item.offsetLeft - (axis.clientWidth - item.offsetWidth) / 2, behavior: still ? "instant" : "smooth" });
}
// `reveal`: a stage chosen by a tap or a click, which the page goes to on a phone; a key's press leaves the page where
// the focus is.
function showMapStage(figure, stage, { instant = false, reveal = false } = {}) {
  clearTimeout(mapTimer);
  stopMapGlide();
  const next = document.createElement("template");
  next.innerHTML = drawMap(stage);
  const fresh = next.content.firstElementChild;
  figure.classList.toggle("is-phone", fresh.classList.contains("is-phone"));
  const axis = figure.querySelector(".map-stages"), freshAxis = fresh.querySelector(".map-stages");
  // The block behind the item shown leaves by the edge on the side it is going to.
  axis.dataset.dir = Number(freshAxis.style.getPropertyValue("--at")) < Number(axis.style.getPropertyValue("--at")) ? "up" : "down";
  axis.style.cssText = freshAxis.style.cssText;
  const items = freshAxis.querySelectorAll("button");
  axis.querySelectorAll("button").forEach((item, i) => {
    item.className = items[i].className;
    item.setAttribute("aria-pressed", items[i].getAttribute("aria-pressed"));
  });
  showStageItem(axis, { instant });
  // A live region that arrives with its words is not read out: each is emptied, and its words are set a moment later.
  const lines = [...figure.querySelectorAll("[data-stage-line]")], said = fresh.querySelectorAll("[data-stage-line]");
  for (const line of lines) line.innerHTML = "";
  setTimeout(() => lines.forEach((line, i) => { line.innerHTML = said[i].innerHTML; }), 60);
  // Its room, until then and after, is that of the stage's copy.
  for (const copy of figure.querySelectorAll("[data-line-of]"))
    copy.classList.toggle("is-shown", copy.dataset.lineOf === (stage || ""));
  if (stage) figure.dataset.stage = stage;
  else delete figure.dataset.stage;
  // The key keeps every cell: what this stage draws is keyed, and the rest waits unseen in its place.
  figure.querySelector(".map-key")?.replaceWith(fresh.querySelector(".map-key"));
  const viewport = figure.querySelector(".engineering-viewport");
  const old = viewport.querySelector("svg"), drawn = fresh.querySelector(".engineering-viewport svg");
  const before = mapMarks(old), after = mapMarks(drawn);
  const leaving = [...old.children].filter((node) => !after.has(mapMark(node)));
  // A part that stays may gain the mark that says this stage changes it; the mark fades in with what is new.
  const changed = new Set([...old.children].filter((node) => node.querySelector(".e-change")).map(mapMark));
  const draw = () => {
    [...drawn.children].map((node) => !before.has(mapMark(node)) ? node
      : !changed.has(mapMark(node)) && node.querySelector(".e-change")).filter(Boolean).forEach((node, n) => {
      node.classList.add("e-enter");
      node.style.setProperty("--n", Math.min(n, 10));
    });
    old.replaceWith(drawn);
  };
  // A map drawn again for a window that crossed MAP_PHONE takes its place at once.
  if (instant) return old.replaceWith(drawn);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // On a phone the page goes to the row of stages, under its header, with the stage's words and its map below; what the
  // stage does without fades meanwhile, and what it brings fades in as the page arrives.
  let glide = 0;
  if (reveal && figure.classList.contains("is-phone")) {
    const moved = glidePage(scrollY + figure.getBoundingClientRect().top - headerHeight(), { on: figure, instant: still });
    [glide, stopMapGlide] = [moved.wait, moved.stop];
  }
  if (still) return draw();
  for (const node of leaving) node.classList.add("e-leave");
  const wait = Math.max(leaving.length ? 170 : 0, glide);
  if (!wait) return draw();
  mapTimer = setTimeout(draw, wait);
}

// Search is drawn once, in idle time after the course loads or at the first `/`, and kept: its dialog, and a result for
// every lesson, each built once. A search shows the results it matches, so opening search lays out only the dialog, and
// a key typed moves results rather than building them.
let searchResults = null;
let searchEmpty = null;
const searchFieldsOf = new Map();
function searchPanel() {
  if (searchResults) return searchDialog.querySelector("#search-results");
  searchDialog.innerHTML = html`<div class="search-dialog-head">
      <h2 id="search-title">Find your next lesson</h2>
      <button class="icon-button" data-action="close-search" aria-label="Close search">${icon("close")}</button>
    </div>
    <label class="search-field"
      >${icon("search")}<input
        id="course-search"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls="search-results"
        placeholder="A lesson, a concept, a study…"
        aria-label="Search lessons"
        autocomplete="off"
    /></label>
    <div id="search-results" class="search-results" role="listbox" aria-label="Lessons"></div>
    <div class="search-dialog-foot">Search the learning path <span class="search-keys"
      ><kbd>esc</kbd> to close</span></div>`;
  const results = searchDialog.querySelector("#search-results");
  // The results fade the edge past which there are more, as every list that scrolls does (R7-G1). The dialog stays for
  // the page's life, and so does what watches its edges.
  watchEdges(results);
  const made = document.createElement("template");
  made.innerHTML = coursePages().map((lesson) => html`<a href="#/lesson/${lesson.id}/0" data-action="search-result"
      role="option" id="search-result-${lesson.id}" aria-selected="false" tabindex="-1"
      ><span class="search-number">${lessonNumber(coursePages(), lesson)}</span
      ><span class="search-words"><strong>${escape(lesson.title)}</strong><small>${summaryOf(lesson)}</small></span
      >${icon("arrow")}</a
    >`).join("") + '<p class="search-empty">No matching lesson. Try “tools”, “memory”, or “context”.</p>';
  const nodes = [...made.content.children];
  searchEmpty = nodes.pop();
  searchResults = new Map(coursePages().map((lesson, index) => [lesson.id, nodes[index]]));
  results.append(...nodes);
  activeResult(0, { scroll: false });
  return results;
}

// A lesson is found by its title and its part, then its summary and stage, then by the headings it is read under; see
// searchFields.
function search(query = "") {
  const results = searchPanel();
  const matched = searchLessons(coursePages(), query, (lesson) => {
    if (!searchFieldsOf.has(lesson.id)) searchFieldsOf.set(lesson.id,
      searchFields(lesson, curriculum.groups, leadSections(lesson.id), MAP_PARTS[lessonPart(lesson)]));
    return searchFieldsOf.get(lesson.id);
  });
  // Keep ordinary lesson searches at the top of the lesson. A paper or case title opens its exercise.
  const term = searchable(query);
  for (const lesson of matched) {
    const study = studyFor(lesson.id);
    if (!study) continue;
    const node = searchResults.get(lesson.id);
    const fields = searchFieldsOf.get(lesson.id);
    const direct = term === searchable(study.source) || !fields.slice(0, -1).some(text => text.includes(term));
    node.href = direct ? `#/case/${lesson.id}` : `#/lesson/${lesson.id}/0`;
    node.querySelector("small").textContent = direct
      ? `${study.source} · ${study.title}` : plain(lesson.summary).replace(/[.。]$/, "");
  }
  results.replaceChildren(...(matched.length ? matched.map((lesson) => searchResults.get(lesson.id)) : [searchEmpty]));
  // The first result stands chosen, as Enter opens it, at the top of the list.
  activeResult(matched.length ? 0 : -1, { scroll: false });
  results.scrollTop = 0;
}

// The result the arrow keys stand on, -1 for none. The focus stays in the field, so the reader can type on; the field
// names the result it stands on, and the list scrolls to show it.
function activeResult(at, { scroll = true } = {}) {
  const field = document.querySelector("#course-search");
  const options = [...document.querySelectorAll("#search-results [role=option]")];
  options.forEach((option, index) => {
    const chosen = String(index === at);
    if (option.getAttribute("aria-selected") !== chosen) option.setAttribute("aria-selected", chosen);
  });
  if (!field) return;
  if (options[at]) {
    field.setAttribute("aria-activedescendant", options[at].id);
    if (scroll) options[at].scrollIntoView({ block: "nearest" });
  } else field.removeAttribute("aria-activedescendant");
}

// Search opens on every lesson, the first chosen at the top of the list: what was typed before is cleared, and a list
// already whole is only put back at its top.
function openSearch() {
  const results = searchPanel();
  const field = searchDialog.querySelector("#course-search");
  if (field.value) {
    field.value = "";
    search("");
  } else activeResult(0, { scroll: false });
  searchDialog.showModal();
  // A closed dialog is not laid out, so the list is put back at its top once it shows.
  results.scrollTop = 0;
  field.focus();
}

document.addEventListener("click", (event) => {
  // A click on the scrim beside an open drawer, which is the body's own, closes the drawer.
  if (event.target === document.body && document.body.classList.contains("menu-open")) return setMenu(false);
  // On the ordinary lesson URL this link already points to the current page.
  if (event.target.closest("[data-lesson-start]") && !route.atCase && !event.metaKey && !event.ctrlKey
      && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: "instant" });
    app.querySelector("#main").focus({ preventScroll: true });
    return;
  }
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "skip") {
    event.preventDefault();
    document.querySelector("#main")?.focus();
  } else if (action === "search") openSearch();
  else if (action === "close-search" || action === "search-result") searchDialog.close();
  else if (action === "copy-lesson") {
    const lesson = coursePages().find((item) => item.id === button.dataset.lesson);
    const done = () => {
      button.innerHTML = icon("check");
      button.setAttribute("aria-label", "Copied");
      setTimeout(() => {
        button.innerHTML = icon("copy");
        button.setAttribute("aria-label", "Copy this lesson as Markdown");
      }, 1600);
    };
    navigator.clipboard?.writeText(lessonMarkdown(lesson)).then(done, () => {});
  } else if (action === "map-stage") {
    // A key's press clicks with no count of clicks (`detail` 0): the page stays where the focus is.
    showMapStage(button.closest(".runtime-map"), button.dataset.stage || null, { reveal: event.detail > 0 });
  } else if (action === "stage-lessons") {
    // From a phone's map to its stage's lessons, or for the whole runtime to the top of the list.
    const list = document.querySelector(button.dataset.stage ? `#stage-${button.dataset.stage}` : ".path-section");
    glidePage(scrollY + list.getBoundingClientRect().top - headerHeight(), { on: list,
      instant: matchMedia("(prefers-reduced-motion: reduce)").matches });
    list.focus({ preventScroll: true });
  }
  else if (action === "language") {
    try {
      localStorage.setItem(LANGUAGE, JSON.stringify(CHINESE ? "en" : "zh"));
      keepPlace();
    } catch {
      /* The link still opens the other language. */
    }
  } else if (action === "theme") {
    showTheme(theme === "light" ? "dark" : "light");
    try {
      localStorage.setItem(THEME, JSON.stringify(theme));
    } catch {
      /* Theme still works for this visit. */
    }
  } else if (action === "menu") setMenu(!document.body.classList.contains("menu-open"));
  else if (action === "reset-progress") {
    resetDialog.innerHTML = html`<div class="reset-content">
      <h2 id="reset-title">Start with a fresh workbench?</h2>
      <p>This clears completed lessons and your notes on this device.</p>
      <div>
        <button class="button secondary" data-action="cancel-reset">Keep my progress</button
        ><button class="button primary" data-action="confirm-reset">Reset progress</button>
      </div>
    </div>`;
    resetDialog.showModal();
  } else if (action === "cancel-reset") resetDialog.close();
  else if (action === "confirm-reset") {
    progress = { completed: [], notes: {}, firstTry: {}, ids: PROGRESS_IDS };
    persist();
    resetDialog.close();
    render(false);
  } else if (action === "finish" && route.id && !preparing) {
    // While the next page is prepared, the page being left would complete the next lesson: its button does nothing.
    if (route.id === curriculum.introduction.id) progress.introDone = true;
    else if (!progress.completed.includes(route.id)) progress.completed.push(route.id);
    persist();
    const scroll = window.scrollY;
    render(false);
    window.scrollTo(0, scroll);
    document.querySelector(".lesson-footer .footer-next")?.focus({ preventScroll: true });
  }
});

document.addEventListener("input", (event) => {
  if (event.target.id === "course-search") search(event.target.value);
});

// The pointer chooses the result it moves onto, so one result alone stands chosen, whether the keys or the pointer
// chose it.
searchDialog.addEventListener("pointermove", (event) => {
  const option = event.target.closest?.("#search-results [role=option]");
  if (!option || option.getAttribute("aria-selected") === "true") return;
  const options = [...searchDialog.querySelectorAll("#search-results [role=option]")];
  activeResult(options.indexOf(option), { scroll: false });
});

// A key an input method takes is not one for the page, as Enter to keep the letters typed or Escape to drop them.
// Safari tells it by the key's code alone.
const isComposing = (event) => event.isComposing || event.keyCode === 229;

// In the search field the arrow keys move through the results, and Enter opens the one they stand on, or the first.
document.addEventListener("keydown", (event) => {
  if (event.target.id !== "course-search" || isComposing(event)) return;
  const options = [...document.querySelectorAll("#search-results [role=option]")];
  const at = options.findIndex((option) => option.getAttribute("aria-selected") === "true");
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (options.length)
      activeResult(event.key === "ArrowDown" ? Math.min(options.length - 1, at + 1) : Math.max(0, at - 1));
  } else if (event.key === "Enter" && options.length) {
    event.preventDefault();
    location.hash = options[Math.max(0, at)].getAttribute("href");
    searchDialog.close();
  }
});

// Under 1280px, on a tablet as on a phone, the sidebar is a drawer over the page, so a lesson's column is wide enough
// for its figures (styles.css). Closed, it is inert, so Tab never walks the links it holds off the screen; opened,
// the focus goes into it, on the current lesson, and closed again it comes back to the menu button.
const drawer = matchMedia("(max-width: 1279px)");
function setMenu(open, { focus = true } = {}) {
  document.body.classList.toggle("menu-open", open);
  const button = document.querySelector(".mobile-menu");
  button?.setAttribute("aria-expanded", String(open));
  const sidebar = document.querySelector(".sidebar");
  if (!sidebar) return;
  sidebar.inert = drawer.matches && !open;
  if (!focus || !drawer.matches) return;
  const current = sidebar.querySelector('[aria-current="page"]') ?? sidebar.querySelector("a[href]");
  // The drawer opens on the current lesson, in the middle of the list, clear of the fade at the list's foot.
  if (open && current) {
    const nav = sidebar.querySelector(".lesson-nav");
    const link = current.getBoundingClientRect(), box = nav.getBoundingClientRect();
    nav.scrollTop += link.top - box.top - (box.height - link.height) / 2;
  }
  if (open) current?.focus({ preventScroll: true });
  else button?.focus({ preventScroll: true });
}
drawer.addEventListener("change", () => setMenu(false, { focus: false }));

document.addEventListener("keydown", (event) => {
  if (isComposing(event)) return;
  if (
    event.key === "/" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !/input|textarea|select/i.test(event.target.tagName) &&
    !searchDialog.open &&
    !resetDialog.open
  ) {
    event.preventDefault();
    openSearch();
  }
  // On a lesson, the arrow keys go to the lesson before or after it, unless something on the page has the focus.
  if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && route.id && !event.defaultPrevented
      && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      && (event.target === document.body || event.target.id === "main") && !searchDialog.open && !resetDialog.open) {
    const step = document.querySelector(`a.lesson-step[data-step="${event.key === "ArrowLeft" ? "back" : "arrow"}"]`);
    if (step) {
      event.preventDefault();
      location.hash = step.getAttribute("href");
    }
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
    if (document.body.classList.contains("menu-open")) setMenu(false);
  }
});

window.addEventListener("hashchange", () => {
  if (curriculum) render();
});

// The book in the other language is a page of its own, and a reader may have the book open in two tabs. What was done
// there since this page read it is read again, so this page never writes an older progress over it: at once where
// another tab saved it, and where a Back brings this page out of the browser's cache, which also shows it.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE) progress = savedProgress();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted || !curriculum || !storageAvailable) return;
  showTheme(stored(THEME, "light") === "dark" ? "dark" : "light");
  const before = progressKey(), scroll = window.scrollY;
  progress = savedProgress();
  if (progressKey() === before) return;
  render(false);
  window.scrollTo(0, scroll);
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
  // As on every lesson's page, the code card and the idea to keep stand over "Go deeper", whose first entry is the
  // chapter. Under it, the page ends on the row every lesson ends on.
  const footer = requestMain.querySelector(".rq-footer");
  footer.insertAdjacentHTML("beforebegin", codeCardMarkup(curriculum.introduction) + ideaToKeep(curriculum.introduction)
    + goDeeper(curriculum.introduction));
  footer.outerHTML = lessonFooter(curriculum.introduction);
  requestMain.querySelector(".rq-heading").insertAdjacentHTML("afterend", leadIn("request", "before"));
  // As on every lesson's page, the title's line ends on the lesson's part; the top bar and render() add where the
  // lesson is and how long it takes.
  requestMain.querySelector(".rq-heading").insertAdjacentHTML("beforeend",
    `<div class="lesson-head-actions">${partLink(lessonPart(curriculum.introduction))}${
      copyLesson(curriculum.introduction)}${
      stepNav(curriculum.introduction)}</div>`);
  requestMarkup = requestMain.outerHTML;
  progress.completed = progress.completed.filter((id) => lessons.some((lesson) => lesson.id === id));
  persist();
  // A page opened anew starts at its top; one reloaded, or reached back or forward, may be put back where it was, and
  // one the reader came to from the other language opens where they were reading, once its figures fit.
  const kept = keptPlace();
  const anew = performance.getEntriesByType("navigation")[0]?.type === "navigate";
  render(false, { opening: anew && !kept });
  if (kept) {
    const main = app.querySelector("#main");
    laidOut(main, () => goToPlace(main, kept));
  }
  (window.requestIdleCallback ?? setTimeout)(askFallbacks);
  (window.requestIdleCallback ?? setTimeout)(searchPanel);
} catch (error) {
  app.innerHTML = html`<main id="main" class="boot">
    <h1>The workbench could not open.</h1>
    <p>${escape(error.message)}</p>
    <a class="button primary" href="${onGitHub()}">Read the repository on GitHub</a>
    <p>Try reloading, or rebuild the local book if an asset is missing.</p>
  </main>`;
}
