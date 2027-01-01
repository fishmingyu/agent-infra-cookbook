// The few marks lesson text may carry, as markup and as plain words.

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Code written in backticks, in text already escaped, as `<code>`. A piece of 16 characters or more, which may be wider
// than a narrow line, as a table's cell on a phone, may wrap between its fields, after a dot, so it parts there and
// never between its last letter and the comma after it, which would start the next line; a shorter one fits any
// line the book sets and moves whole.
export const codeMarks = (escaped) => escaped.replace(/`([^`]+)`/g, (_, code) =>
  `<code>${code.length >= 16 ? code.replace(/\.(?=\w)/g, ".<wbr>") : code}</code>`);

// Lesson text marks its few key phrases as **phrase**, code as `code`, a link to another lesson as
// [text](#/lesson/id/0) and a source on the web as [text](https://...); everything else is escaped.
const LESSON_LINK = /\[([^\]]+)\]\(((#\/|https:\/\/)[^)\s]+)\)/g;
export const emphasis = (value) =>
  codeMarks(escape(value))
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(LESSON_LINK, (_, text, href, kind) =>
      kind === "#/" ? `<a href="${href}">${text}</a>` : `<a href="${href}" rel="noopener">${text}</a>`);
export const plain = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(LESSON_LINK, "$1");

// What a page measures of its words holds once the book's fonts have loaded. `refit` runs when they have, where they
// are still loading as it is called; a page drawn after they loaded, as every lesson after the first is, does not wait
// for `document.fonts.ready`, whose reading lays out the whole page at once. Call it after the page's first measuring,
// which starts the loading of any face its words need.
export function afterFonts(refit) {
  if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(refit);
}

// A character the book's fonts lack, as the ↳ of Tracing's spans, is drawn in the first font of its stack the system
// has that holds it. The first time one is laid out the browser asks the system for each family the stack names, one
// at a time, and a switch to Tracing waited 20ms at 1x CPU on them in one frame. Asked once while the book is idle,
// the answers are kept, and no page waits on them.
export function askFallbacks() {
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position: absolute; visibility: hidden; font: 13px var(--mono)";
  probe.textContent = "\u21b3";
  document.body.append(probe);
  void probe.offsetWidth;
  probe.remove();
}
