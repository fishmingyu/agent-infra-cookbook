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

export function pathLessons(lessons, path) {
  return path === "full" ? lessons : lessons.filter((lesson) => lesson.path === "core" || lesson.path === "introduction");
}

function isComplete(lesson, progress) {
  return lesson.path === "introduction" ? Boolean(progress.introDone) : progress.completed.includes(lesson.id);
}

export function pathProgress(lessons, progress) {
  const selected = pathLessons(lessons, progress.path);
  return {
    completed: selected.filter((lesson) => isComplete(lesson, progress)).length,
    total: selected.length,
    minutes: selected.reduce((total, lesson) => total + lesson.minutes, 0),
  };
}

export function resumeLesson(lessons, progress) {
  const pending = pathLessons(lessons, progress.path).filter((lesson) => !isComplete(lesson, progress));
  return pending.find((lesson) => lesson.id === progress.last) || pending[0];
}

// A lesson with a "parent" is a part of that lesson. The unit of a lesson is the lesson that names it and then its
// parts, in order; a lesson that stands alone has none.
export function unitPages(lessons, lesson) {
  const top = lesson.parent ? lessons.find((item) => item.id === lesson.parent) : lesson;
  const parts = lessons.filter((item) => item.parent === top.id);
  return parts.length ? [top, ...parts] : [];
}

// The parts of a unit share one number and take a letter (02-a, 02-b), so a part does not move the numbers after it.
export function lessonNumber(lessons, lesson) {
  const unit = unitPages(lessons, lesson);
  const base = String(lessons.filter((item) => !item.parent).indexOf(unit[0] || lesson) + 1).padStart(2, "0");
  return unit.length ? `${base}-${"abcdefgh"[unit.indexOf(lesson)]}` : base;
}

export function nextLesson(lessons, current, path) {
  const position = lessons.findIndex((lesson) => lesson.id === current.id);
  return pathLessons(lessons, path).find((lesson) => lessons.indexOf(lesson) > position);
}

export const REPOSITORY = "https://github.com/fishmingyu/agent-infra-cookbook";

// A lesson's chapter and its code are read on GitHub: a path in the repository, with an optional #section.
export const onGitHub = (path = "") => (path ? `${REPOSITORY}/blob/main/${path}` : REPOSITORY);
