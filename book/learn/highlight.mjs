// One rule for the code the book shows, wherever it appears: a key, a string, a number or literal, a keyword,
// a defined name and a comment each have one colour; everything else keeps the text colour. The build marks the
// reference's code with the same classes in scripts/book_markdown.py, and styles.css holds the colours.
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
