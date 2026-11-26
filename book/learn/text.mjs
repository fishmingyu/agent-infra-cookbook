// The few marks lesson text may carry, as markup and as plain words.

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Lesson text marks its few key phrases as **phrase** and a link to another lesson as [text](#/lesson/id/0);
// everything else is escaped.
const LESSON_LINK = /\[([^\]]+)\]\((#\/[^)\s]+)\)/g;
export const emphasis = (value) =>
  escape(value)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(LESSON_LINK, '<a href="$2">$1</a>');
export const plain = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(LESSON_LINK, "$1");
