// One rule for the code the book shows, wherever it appears: a key, a string, a number or literal, a keyword,
// a defined name and a comment each have one colour; everything else keeps the text colour. styles.css holds the
// colours.
const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ENTITIES[c]);

const PYTHON_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del",
  "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
  "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
]);

// Wraps each token the pattern finds in a span of its kind. `inside` may decorate a token's escaped text, as the
// tools lesson does to mark matching names; it never sees a key or a comment.
function mark(source, pattern, kindOf, inside) {
  let at = 0;
  let markup = "";
  for (const match of source.matchAll(pattern)) {
    const token = match[0];
    const kind = kindOf(token, source.slice(match.index + token.length));
    const text = kind === "key" || kind === "comment" ? escape(token) : inside(escape(token));
    markup += escape(source.slice(at, match.index)) + (kind ? `<span class="syntax-${kind}">${text}</span>` : text);
    at = match.index + token.length;
  }
  return markup + escape(source.slice(at));
}

// JSON text, pretty or compact, or a line that holds some. A string followed by a colon is a key.
export function highlightJSON(source, inside = (text) => text) {
  const kindOf = (token, rest) =>
    !token.startsWith('"') ? "number" : rest.trimStart().startsWith(":") ? "key" : "string";
  return mark(source, /"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g, kindOf, inside);
}

// A line of code's indent, for the line to hang under its own start when it wraps (`.code-hang` in styles.css).
export const hangStyle = (line) => ` style="--hang:${line.match(/^ */)[0].length}"`;

// Code set a line to a block, each wrapping two places in from its own start, so a wrapped part never reads as a
// line of its own. `highlight` colours one line.
export const hangingLines = (source, highlight = highlightJSON) => source.split("\n").map((line) =>
  `<span class="code-hang"${hangStyle(line)}>${highlight(line) || " "}</span>`).join("");

// Coloured compact JSON, as an SSE line or an event carries it, with a break point after each comma outside a tag and
// after a key's colon, so it wraps between its fields, or between a key and its value, and never inside a name.
// Where code may wrap, in a row's label, a figure's row or a film's code: after an opening bracket, at a dot between
// names, after a comma with no space after it and after a slash between a path's names, so
// `messages.extend(run_calls(response))` breaks between its calls, `expense(member="ada")` after its bracket and
// `~/.aws/credentials` after a slash, never inside an identifier. `codeBreaks` marks them in escaped text.
export const CODE_BREAKS = /\((?=[^\s)])|(?<=[\w)])\.(?=[A-Za-z_])|,(?=[^\s\d])|(?<=[\w.~])\/(?=[A-Za-z_.~])/g;
export const codeBreaks = (text) => text.replace(CODE_BREAKS, "$&<wbr>");
// A shell command wraps only between its words, each word whole where it fits its line (`.cmd-word`, styles.css), so
// a flag never breaks after its dashes (`--` / `sandbox`) as a browser would break a hyphen. `text` is escaped; what a
// reader copies is the command as it is.
// A module path wider than its line breaks only after a dot between its names (`examples.` / `66_message_history`),
// and a name of words wider than its line itself only after an underscore between them (`61_skills_from_` /
// `experience`, R10-C2): each such name is a block of its own in the line (`.cmd-name`), which goes whole to the
// next line where it fits there, and breaks inside only where it does not.
const commandName = (name) => /[A-Za-z0-9]_[A-Za-z]/.test(name)
  ? `<span class="cmd-name">${name.replace(/(?<=[A-Za-z0-9])_(?=[A-Za-z])/g, "_<wbr>")}</span>` : name;
export const commandWords = (text) => text.split(" ").map((word) =>
  `<span class="cmd-word">${word.split(/(?<=[A-Za-z_]\w*\.)(?=\w)/).map(commandName).join("<wbr>")}</span>`).join(" ");
export const fieldBreaks = (markup) => markup.replace(/,(?![^<]*>)|(?<=<\/span>):/g, "$&<wbr>");

// Python source, one line or many. The name after def or class is the defined name.
export function highlightPython(source, inside = (text) => text) {
  let defining = false;
  const kindOf = (token) => {
    const kind = token.startsWith("#") ? "comment" : /^["']/.test(token) ? "string" : /^\d/.test(token) ? "number"
      : PYTHON_KEYWORDS.has(token) ? "keyword" : defining ? "def" : null;
    defining = token === "def" || token === "class";
    return kind;
  };
  const tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[^\n]*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b/g;
  return mark(source, tokens, kindOf, inside);
}
