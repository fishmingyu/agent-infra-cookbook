import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");

test("the mark is one line drawing in two weights, and each file answers the system's dark setting", () => {
  const small = read("mark.svg");
  const large = read("mark-large.svg");
  for (const svg of [small, large]) {
    assert.ok(!svg.includes("<rect"), "no tile behind the mark");
    assert.match(svg, /@media \(prefers-color-scheme: dark\)/);
    assert.equal(svg.match(/<path /g).length, 2, "the ring and the loop");
    assert.equal(svg.match(/<circle /g).length, 3, "the ring's dot and the loop's two nodes");
  }
  // One drawing: the same lines and the same centres in both files. Only the weights differ, heavier in the small one.
  const lines = (svg) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
  const centres = (svg) => [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => `${m[1]},${m[2]}`);
  assert.deepEqual(lines(small), lines(large));
  assert.deepEqual(centres(small), centres(large));
  const weights = (svg) => [...svg.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => Number(m[1]));
  weights(small).forEach((w, i) => assert.ok(w > weights(large)[i]));
});

test("a page paints the mark in ink, so it changes with the theme", () => {
  const styles = read("styles.css");
  const rule = styles.match(/\.brand-mark,\s*\.boot-mark \{([^}]*)\}/);
  assert.ok(rule, "one rule for the top bar and the opening screen");
  assert.match(rule[1], /background: var\(--ink\)/);
  assert.match(rule[1], /mask: url\("mark\.svg"\)/);
  assert.match(styles, /\.boot-mark \{[^}]*mask-image: url\("mark-large\.svg"\)/);
  for (const page of ["app.mjs", "request.html"]) {
    assert.ok(read(page).includes('<span class="brand-mark" aria-hidden="true"></span>'), page);
  }
  assert.ok(read("index.html").includes('<span class="boot-mark" aria-hidden="true"></span>'));
  // An image tag would show the file's own colours, which follow the system and not the book's theme.
  for (const page of ["app.mjs", "request.html", "index.html"]) assert.ok(!/<img[^>]*mark\.svg/.test(read(page)), page);
});
