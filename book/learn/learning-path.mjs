// Lesson ids stay stable when the teaching order changes, preserving saved progress and links.
export function pathLessons(lessons, path) {
  return path === "full" ? lessons : lessons.filter((lesson) => lesson.path === "core");
}

export function pathProgress(lessons, progress) {
  const selected = pathLessons(lessons, progress.path);
  return {
    completed: selected.filter((lesson) => progress.completed.includes(lesson.id)).length,
    total: selected.length,
    minutes: selected.reduce((total, lesson) => total + lesson.minutes, 0),
  };
}

export function resumeLesson(lessons, progress) {
  const pending = pathLessons(lessons, progress.path).filter((lesson) => !progress.completed.includes(lesson.id));
  return pending.find((lesson) => lesson.id === progress.last) || pending[0];
}

export function nextLesson(lessons, current, path) {
  const position = lessons.findIndex((lesson) => lesson.id === current.id);
  return pathLessons(lessons, path).find((lesson) => lessons.indexOf(lesson) > position);
}
