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

// Chinese stands with no spaces between its words, and a character is as wide as two letters, so what counts a text's
// words, finds its last one or reckons its width asks here. In English each gives what the text's spaces and its
// length say.
const HAN = "\u3400-\u9fff", WIDE = `\u3000-\u303f${HAN}\uff00-\uffef`;
const characters = (text, set = HAN) => text.match(new RegExp(`[${set}]`, "g"))?.length ?? 0;

// How many words a text takes as long to read as: a Chinese character takes 0.6 of a word's time.
export const readingWords = (text) => characters(text)
  ? Math.round(characters(text) * 0.6) + (text.match(/[A-Za-z0-9][A-Za-z0-9'’.,:/_-]*/g)?.length ?? 0)
  : text.split(/\s+/).length;

// How long a sentence beside a moving picture stays, in ms: 700ms to find it and look back at the picture, then 270ms a
// word, some 220 words or 370 Chinese characters a minute, a beginner's pace. Every stepped figure's Play keeps to it.
export const readingMs = (text) => 700 + readingWords(text) * 270;
// How long a thing a step brings into view takes to look over, given its markup: 250ms to find it and 100ms a word,
// since a row of a message or of JSON is skimmed beside the sentence that says what it means.
export const lookMs = (markup = "") => {
  const words = markup.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>|&\w+;/g, " ").trim();
  return 250 + (words ? readingWords(words) * 100 : 0);
};

// How many letters wide a text stands.
export const textWidth = (text) => text.length + characters(text, WIDE);

// Markup whose Chinese may break where a word starts, as the browser's own dictionary has its words: for a title in a
// column so narrow that its phrases do not fit, set with `word-break: keep-all`, which breaks it nowhere else.
const words = Intl.Segmenter && new Intl.Segmenter("zh", { granularity: "word" });
export function wordBreaks(markup) {
  if (!words || !characters(markup)) return markup;
  const starts = ({ segment, index }, text) => index && characters(segment[0]) && !/[（《“]/.test(text[index - 1]);
  return markup.replace(/<[^>]*>|[^<]+/g, (part) => part.startsWith("<") ? part
    : [...words.segment(part)].map((word) => (starts(word, part) ? "<wbr>" : "") + word.segment).join(""));
}

// A text that holds Chinese in lines of at most `width` letters, each after the first `hang` spaces in; null for a text
// without any, which breaks at its spaces, as each figure's own rows do. Chinese may break between any two characters,
// but no line starts with a closing mark or ends on an opening one, and a word in Latin letters stays whole, as a
// number does with the character that counts it, as in 第 5 行.
const OPENING = "（【《“‘", CLOSING = "，。、；：？！）】》”’…", MARKS = `${WIDE}${OPENING}${CLOSING}`;
const COUNTED = `(?:第\\s)?[\\d.,]+\\s[${HAN}]`;
const PIECES = new RegExp(`(\\s*)([${OPENING}]*(?:${COUNTED}|[${MARKS}]|[^\\s${MARKS}]+)[${CLOSING}]*)`, "g");
export function chineseLines(text, width, hang = 0) {
  if (!characters(text, WIDE)) return null;
  const lines = [];
  for (const [, space, piece] of text.matchAll(PIECES)) {
    const line = lines.at(-1);
    if (line !== undefined && textWidth(line + space + piece) <= width) lines[lines.length - 1] = line + space + piece;
    else lines.push(" ".repeat(lines.length ? hang : 0) + piece);
  }
  return lines;
}

// A text as search compares it: in lower case, in Chinese without the space beside a Latin word, which few readers
// type, and with the book's own word for one they may type in Chinese and it keeps in English.
const TYPED = { 智能体: "agent", 技能: "skill", 钩子: "hook" };
export const searchable = (text) => text.toLowerCase().trim()
  .replace(new RegExp(Object.keys(TYPED).join("|"), "g"), (word) => TYPED[word])
  .replace(new RegExp(`(?<=[${HAN}])\\s+|\\s+(?=[${HAN}])`, "g"), "");

// Where a text's last word starts, a name from the code of several words, as `sh -c`, kept whole: after its last space,
// and in Chinese no sooner than what it ends on, two characters, a name or a Latin word, with the marks that close it.
const LAST = new RegExp(`(?:[${HAN}]{1,2}|\`[^\`]*\`|[^\\s\`${MARKS}]+)[${CLOSING}]*$`);
export function lastWord(text) {
  let at = 0, code = false;
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] === "`") code = !code;
    else if (!code && /\s/.test(text[i]) && /\S/.test(text[i + 1])) at = i + 1;
  }
  return Math.max(at, characters(text) ? text.trimEnd().search(LAST) : 0);
}

// What a page measures of its words holds once the book's fonts have loaded. `refit` runs when they have, where they
// are still loading as it is called; a page drawn after they loaded, as every lesson after the first is, does not wait
// for `document.fonts.ready`, whose reading lays out the whole page at once. Call it after the page's first measuring,
// which starts the loading of any face its words need.
export function afterFonts(refit) {
  if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(refit);
}

// A character the book's fonts lack, as ↳, is drawn in the first font of its stack the system has that holds it. The
// first time one is laid out the browser asks the system for each family the stack names, one at a time, and a switch
// to a page that held one waited 20ms at 1x CPU on them in one frame. Asked once while the book is idle, the answers
// are kept, and no page waits on them.
export function askFallbacks() {
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position: absolute; visibility: hidden; font: 13px var(--mono)";
  probe.textContent = "\u21b3";
  document.body.append(probe);
  void probe.offsetWidth;
  probe.remove();
}
