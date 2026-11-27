// The few marks lesson text may carry, as markup and as plain words.

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Lesson text marks its few key phrases as **phrase**, code as `code`, a link to another lesson as
// [text](#/lesson/id/0) and a source on the web as [text](https://...); everything else is escaped.
const LESSON_LINK = /\[([^\]]+)\]\(((#\/|https:\/\/)[^)\s]+)\)/g;
export const emphasis = (value) =>
  escape(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(LESSON_LINK, (_, text, href, kind) =>
      kind === "#/" ? `<a href="${href}">${text}</a>` : `<a href="${href}" rel="noopener">${text}</a>`);
export const plain = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(LESSON_LINK, "$1");
