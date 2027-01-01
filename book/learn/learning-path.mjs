import { plain, searchable } from "./text.mjs";
import { studyFor, studyTerms } from "./studies.mjs";

// Lesson ids stay stable when the teaching order changes, preserving saved progress and links.
// Session storage and resume now share one lesson; the earlier "context" lesson became "hooks".
const RENAMED = { resume: "sessions", context: "hooks" };
export const PROGRESS_IDS = 3;

// Saved progress, with the ids of renamed lessons brought up to date. `ids` marks progress that is already
// current. Either former session lesson counts as a completion of their combined page.
export function migrateProgress(progress) {
  if (progress.ids === PROGRESS_IDS) return progress;
  const rename = (id) => RENAMED[id] || id;
  const notes = {};
  for (const [id, value] of Object.entries(progress.notes)) {
    const key = rename(id);
    notes[key] = notes[key] && value && notes[key] !== value ? `${notes[key]}\n\n${value}` : notes[key] || value;
  }
  const firstTry = {};
  for (const [id, value] of Object.entries(progress.firstTry)) firstTry[rename(id)] ||= value;
  return {
    ...progress,
    ids: PROGRESS_IDS,
    completed: [...new Set(progress.completed.map(rename))],
    ...(progress.last ? { last: rename(progress.last) } : {}),
    notes,
    firstTry,
  };
}

function isComplete(lesson, progress) {
  return lesson.path === "introduction" ? Boolean(progress.introDone) : progress.completed.includes(lesson.id);
}

// The course is one line: every lesson in order, the optional deep dives counted as the core lessons are. A lesson
// counts by its number, so one taught in parts counts once, completed when every part is, and the total is the last
// lesson's number. Minutes count every page.
export function pathProgress(lessons, progress) {
  const numbered = numberedLessons(lessons);
  return {
    completed: numbered.filter((pages) => pages.every((lesson) => isComplete(lesson, progress))).length,
    total: numbered.length,
    minutes: lessons.reduce((total, lesson) => total + lesson.minutes, 0),
  };
}

export function resumeLesson(lessons, progress) {
  const pending = lessons.filter((lesson) => !isComplete(lesson, progress));
  return pending.find((lesson) => lesson.id === progress.last) || pending[0];
}

// A lesson with a "parent" is a part of that lesson. The unit of a lesson is the lesson that names it and then its
// parts, in order; a lesson that stands alone has none.
export function unitPages(lessons, lesson) {
  const top = lesson.parent ? lessons.find((item) => item.id === lesson.parent) : lesson;
  const parts = lessons.filter((item) => item.parent === top.id);
  return parts.length ? [top, ...parts] : [];
}

// The lessons as the book numbers them, each as its pages: a unit's parts together, a lesson standing alone by itself.
// A count of lessons, of the course or of a stage, counts these.
export function numberedLessons(lessons) {
  return lessons.filter((lesson) => !lesson.parent).map((lesson) => {
    const unit = unitPages(lessons, lesson);
    return unit.length ? unit : [lesson];
  });
}

// The parts of a unit share one number and take a letter (02-a, 02-b), so a part does not move the numbers after it.
export function lessonNumber(lessons, lesson) {
  const unit = unitPages(lessons, lesson);
  const base = String(lessons.filter((item) => !item.parent).indexOf(unit[0] || lesson) + 1).padStart(2, "0");
  return unit.length ? `${base}-${"abcdefgh"[unit.indexOf(lesson)]}` : base;
}

export function nextLesson(lessons, current) {
  return lessons[lessons.findIndex((lesson) => lesson.id === current.id) + 1];
}

// The lesson that closes a stage's core path, where its design checkpoint is shown: the stage's last core lesson, or
// its last lesson when every one is a deep dive. A reader on the core path meets every checkpoint so.
export function checkpointLesson(lessons, group) {
  const stage = lessons.filter((lesson) => lesson.group === group);
  return stage.findLast((lesson) => lesson.path === "core") || stage.at(-1);
}

// What search reads of a lesson, in four tiers, as plain words: its title and short name, and in the Chinese book its
// English title; the name of the runtime's part it is about (`part`, as the home map names it); its summary and the
// name of its stage; then the headings it is read under (each still section's title and the line beside it, each
// resource's and concept's title) and the idea to keep. `sections` are its still sections, from `leadSections`.
export function searchFields(lesson, groups, sections = [], part = "") {
  const stage = groups.find((group) => group.id === lesson.group)?.label ?? "";
  const blocks = (lesson.resources ?? []).flatMap((block) => [block, ...(block.blocks ?? [])]);
  const study = studyFor(lesson.id);
  const headings = [...sections.flatMap((section) => [section.title, section.sub]), ...blocks.map((block) => block.title),
    ...blocks.flatMap((block) => (block.routes ?? []).flatMap((route) => [route.name, route.harness])),
    ...(lesson.concepts ?? []).map((concept) => concept.title), lesson.takeaway, ...(lesson.takeaways ?? [])];
  return [[lesson.title, lesson.short, lesson.english], [part], [lesson.summary, stage], headings,
    study ? studyTerms(study) : []]
    .map((texts) => searchable(plain(texts.filter(Boolean).join(" "))));
}

// The lessons whose search fields hold the query: those that hold it in an earlier tier first, each tier in the
// course's order. `fields(lesson)` gives the tiers.
export function searchLessons(pages, query, fields) {
  const words = searchable(query);
  const tiers = pages.map((lesson) => fields(lesson).findIndex((text) => text.includes(words)));
  const last = Math.max(-1, ...tiers);
  return Array.from({ length: last + 1 }, (_, tier) => pages.filter((lesson, index) => tiers[index] === tier)).flat();
}

export const REPOSITORY = "https://github.com/fishmingyu/agent-infra-cookbook";

// A lesson's chapter and its code are read on GitHub: a path in the repository, with an optional #section.
export const onGitHub = (path = "") => (path ? `${REPOSITORY}/blob/main/${path}` : REPOSITORY);
// Where the book is published, and the reading form a page's reader can file about it, with the page filled in.
export const SITE = "https://fishmingyu.github.io/agent-infra-cookbook/";
export const reportPage = (lesson) => `${REPOSITORY}/issues/new?template=reading.yml&page=${
  encodeURIComponent(`${SITE}#/lesson/${lesson.id}/0`)}&title=${encodeURIComponent(`Reading: ${lesson.title}`)}`;
