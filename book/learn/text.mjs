// The few marks lesson text may carry, as markup and as plain words.

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Lesson text marks its few key phrases as **phrase**, a link to another lesson as [text](#/lesson/id/0) and a
// source on the web as [text](https://...); everything else is escaped.
const LESSON_LINK = /\[([^\]]+)\]\(((#\/|https:\/\/)[^)\s]+)\)/g;
export const emphasis = (value) =>
  escape(value)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(LESSON_LINK, (_, text, href, kind) =>
      kind === "#/" ? `<a href="${href}">${text}</a>` : `<a href="${href}" rel="noopener">${text}</a>`);
export const plain = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(LESSON_LINK, "$1")
    .replace(PAGE_LINK, "$1");
