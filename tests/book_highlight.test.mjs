import assert from "node:assert/strict";
import test from "node:test";

import { readFileSync } from "node:fs";
import { hangingLines, hangStyle, highlightJSON, highlightPython } from "../book/learn/highlight.mjs";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const plain = (markup) => markup.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]);
// Each marked token as [kind, text], in order.
const kinds = (markup) =>
  [...markup.matchAll(/<span class="syntax-(\w+)">(.*?)<\/span>/g)].map((m) => [m[1], plain(m[2])]);

test("JSON is marked by key, string, and number or literal, pretty or compact", () => {
  const source = 'data: {"name":"add","arguments":"{\\"a\\": 2,","index":0,"done":null}';
  const marked = highlightJSON(source);
  assert.equal(plain(marked), source);
  assert.deepEqual(kinds(marked), [
    ["key", '"name"'], ["string", '"add"'], ["key", '"arguments"'], ["string", '"{\\"a\\": 2,"'],
    ["key", '"index"'], ["number", "0"], ["key", '"done"'], ["number", "null"],
  ]);
  assert.deepEqual(kinds(highlightJSON('{\n  "a": -1.5\n}')), [["key", '"a"'], ["number", "-1.5"]]);
});

test("Python is marked by keyword, defined name, string, number and comment", () => {
  const source = 'def add(a, b):  # sums\n    return a + 2 if a else "none"';
  const marked = highlightPython(source);
  assert.equal(plain(marked), source);
  assert.deepEqual(kinds(marked), [
    ["keyword", "def"], ["def", "add"], ["comment", "# sums"], ["keyword", "return"], ["number", "2"],
    ["keyword", "if"], ["keyword", "else"], ["string", '"none"'],
  ]);
  // A word inside a string or a comment is not a keyword.
  assert.deepEqual(kinds(highlightPython('x = "for"  # in')), [["string", '"for"'], ["comment", "# in"]]);
});

test("text is escaped, and a decoration never reaches a key or a comment", () => {
  assert.equal(highlightPython("a < b"), "a &lt; b");
  const tag = (text) => text.replace(/x/g, "<b>x</b>");
  assert.equal(
    highlightJSON('{"x": "x"}', tag),
    '{<span class="syntax-key">&quot;x&quot;</span>: <span class="syntax-string">&quot;<b>x</b>&quot;</span>}',
  );
  assert.equal(highlightPython("x  # x", tag), '<b>x</b>  <span class="syntax-comment"># x</span>');
});

test("a line of code that wraps hangs two places in from its own start, never at the line's left edge", () => {
  const source = '{\n  "description": "Read the text of a local file.",\n    "x": 1\n}';
  const lines = [...hangingLines(source).matchAll(/<span class="code-hang" style="--hang:(\d+)">(.*?)<\/span>(?=<span class="code-hang"|$)/g)];
  assert.deepEqual(lines.map((line) => Number(line[1])), [0, 2, 4, 0]);
  assert.deepEqual(lines.map((line) => plain(line[2])), source.split("\n"));
  assert.equal(hangStyle("      }"), ' style="--hang:6"');
  // The stylesheet takes the indent and two places more as the line's left padding, and pulls its first line back.
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.code-hang, \.tw-code-line, \.so-tool-json-line \{\n {2}--hang-at: calc\(\(var\(--hang, 0\) \+ 2\) \* 1ch\);\n {2}text-indent: calc\(-1 \* var\(--hang-at\)\);/);
  assert.match(css, /\.code-hang \{ display: block; padding-left: var\(--hang-at\); white-space: pre-wrap; \}/);
  const walkthrough = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(walkthrough, /\.tw-code-line \{ display: block; padding-left: var\(--hang-at\);/);
  const output = readFileSync(new URL("../book/learn/structured-output.css", import.meta.url), "utf8");
  assert.match(output, /\.so-tool-json-line \{[^}]*padding: 0 12px 0 calc\(12px \+ var\(--hang-at\)\);/);
});
