import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { highlightJSON, highlightPython } from "../book/learn/highlight.mjs";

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

test("the build marks the reference by the same rule", () => {
  const python = 'import sys, json; sys.path.insert(0, "scripts"); import book_markdown as b; ' +
    'print(json.dumps([b.highlight_python(sys.argv[1]), b.highlight_json(sys.argv[2])]))';
  const code = 'def f(a):  # note\n    return "x" if a else 2\n';
  const data = '{"a": "x", "n": 2, "ok": false}';
  const built = execFileSync("python3", ["-c", python, code, data], { encoding: "utf8" });
  const [builtPython, builtJSON] = JSON.parse(built);
  // The two escape quotes differently, so compare what each marked, not the markup.
  assert.deepEqual(kinds(builtPython), kinds(highlightPython(code)));
  assert.deepEqual(kinds(builtJSON), kinds(highlightJSON(data)));
});
