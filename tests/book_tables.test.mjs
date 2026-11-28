import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { cellText, compactValues, leadParts, lessonResourcesMarkup, nameParts, nameShare, rowName } from "../book/learn/lesson-resources.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const course = JSON.parse(read("curriculum.json"));
// The rules a stylesheet sets for one selector, where a rule starts with it.
const rule = (css, selector) =>
  css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
const blocks = (kind) => course.lessons.flatMap((lesson) => (lesson.resources ?? []).flatMap((b) => b.blocks ?? [b])
  .filter((b) => b.kind === kind).map((b) => [lesson, b]));
const tableOf = (block) => lessonResourcesMarkup({ id: "x", resources: [{ kind: "comparison", ...block }] });

test("a row's name written \"Name: detail\" parts at its first \": \" outside a link, code or bold", () => {
  assert.deepEqual(nameParts("A shadow git repository: Cline"), ["A shadow git repository", "Cline", ": "]);
  assert.deepEqual(nameParts("x1: a scan: too small"), ["x1", "a scan: too small", ": "]);
  // A ": " inside a link's words, or in code, is part of the name.
  const source = "[Cloudflare: tools as a TypeScript API](https://blog.cloudflare.com/code-mode/), Sep 2025";
  assert.deepEqual(nameParts(source), [source, "", ""]);
  assert.deepEqual(nameParts("Uses `a: b`"), ["Uses `a: b`", "", ""]);
  assert.deepEqual(nameParts("[A: b](https://a.example/), 2024: the detail"), ["[A: b](https://a.example/), 2024", "the detail", ": "]);
  assert.deepEqual(nameParts("**Null agent**: does nothing"), ["**Null agent**", "does nothing", ": "]);
  assert.deepEqual(nameParts("Look up contacts"), ["Look up contacts", "", ""]);
  // The name stands in the cell's own style; the detail is a line of its own, and what parted them is read, not seen.
  assert.equal(rowName("A shadow git repository: Cline"),
    'A shadow git repository<span class="cell-sep">: </span><span class="row-detail">Cline</span>');
  assert.equal(rowName("Look up contacts"), "Look up contacts");
  const markup = lessonResourcesMarkup(course.lessons.find((lesson) => lesson.id === "layers"));
  assert.match(markup, /<th scope="row"[^>]*>A shadow git repository<span class="cell-sep">: <\/span><span class="row-detail">Cline<\/span><\/th>/);
  // Code Mode's sources keep their linked names whole.
  const program = lessonResourcesMarkup(course.lessons.find((lesson) => lesson.id === "program"));
  assert.match(program, /<dt><a href="https:\/\/blog\.cloudflare\.com\/code-mode\/" rel="noopener">Cloudflare: tools as a TypeScript API<\/a>, Sep 2025<\/dt>/);
});

test("a cell that opens with a bold span answers first: the span is its lead, the rest its detail", () => {
  assert.deepEqual(leadParts("**Yes**. Nothing came back."), ["Yes", "Nothing came back.", ". "]);
  assert.deepEqual(leadParts("**Stand.** The program stops"), ["Stand", "The program stops", ". "]);
  assert.deepEqual(leadParts("**Resolved**: it reads results.json"), ["Resolved", "it reads results.json", ": "]);
  assert.deepEqual(leadParts("**Passed**"), ["Passed", "", ""]);
  assert.deepEqual(leadParts("Files the **file tools** change"), [null, "Files the **file tools** change", ""]);
  // A span that runs on into its sentence, with no stop, comma or colon after it, is no lead: the cell stays one line
  // of text. As leads these read "Its task" over "alone" and "put()" over "from a webhook…" (ML9-01 to ML9-03).
  for (const cell of ["**Its task** alone", "**Finishes** first", "**Esc** stops the response or tool call",
    "**put()** from a webhook, a file watcher or a **finished child**. One that arrives waits.",
    "**Waits** until the current turn ends; missed runs fire **once**"])
    assert.deepEqual(leadParts(cell), [null, cell, ""], cell);
  assert.equal(cellText("**Its task** alone"), "<strong>Its task</strong> alone");
  // Every cell of the 14 tables written as a lead and a sentence (WORDED in book_text.test.mjs) still parts there.
  const worded = ["final-state", "resolved", "program", "evolve", "self-edit", "isolation", "subagents", "async",
    "optimize", "swarm", "retries", "durable"];
  const titles = ["Three benchmarks graded by final state, as their sources report them", "Before you trust a headline score",
    "Five coding benchmarks, as their sources report them", "This runtime’s program beside Code Mode",
    "The grader one writes first, and the one that holds", "Three systems, and how their graders earn trust",
    "What the claims of recursive self-improvement rest on", "What each level shares with the host",
    "Anthropic’s research lead and this runtime", "Three ways to run the reads", "How others keep a prompt change",
    "Subagents or a swarm", "What the client sends again", "What the next worker can do"];
  const found = blocks("comparison").filter(([lesson, block]) => worded.includes(lesson.id) && titles.includes(block.title));
  assert.equal(found.length, 14);
  for (const [lesson, block] of found) {
    for (const cell of block.rows.flatMap((row) => row.slice(1)))
      assert.notEqual(leadParts(cell)[0], null, `${lesson.id}: ${cell}`);
  }
  assert.equal(cellText("**Yes**. Nothing came back."),
    '<strong class="cell-lead">Yes</strong><span class="cell-sep">. </span><span class="cell-detail">Nothing came back.</span>');
  assert.equal(cellText("**Passed**"), '<strong class="cell-lead">Passed</strong>');
  assert.equal(cellText("Files the **file tools** change"), "Files the <strong>file tools</strong> change");
  // A meaning in a list of terms answers first the same way.
  const evaluation = lessonResourcesMarkup(course.lessons.find((lesson) => lesson.id === "eval"));
  assert.match(evaluation, /<dt>A lost connection<span class="cell-sep">: <\/span><span class="row-detail">the multiply task’s trial 3<\/span><\/dt><dd><strong class="cell-lead">Not scored<\/strong><span class="cell-sep">\. <\/span><span class="cell-detail">Two scored trials/);
  // Every table in the course reads the same with its marks taken out: a split adds a line break and nothing else, so a
  // screen reader and a copy keep every word and stop.
  const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[.,:;]$/, "");
  for (const [lesson, block] of blocks("comparison")) for (const [name, ...cells] of block.rows) {
    assert.equal(text(rowName(name)), plain(name).replace(/[.,:;]$/, ""), `${lesson.id}: ${name}`);
    for (const cell of cells) assert.equal(text(cellText(cell)), plain(cell).replace(/[.,:;]$/, ""), `${lesson.id}: ${cell}`);
  }
});

test("a row's tone colours its verdict's lead, in the column the table names", () => {
  const table = { title: "T", columns: ["Trial", "Outcome", "Note"], toneColumn: "Outcome",
    rows: [["1", "**Passed**: on the first try", "**fine**"], ["2", "**Failed**", "plain"]], rowTones: ["ok", "bad"] };
  const markup = tableOf(table);
  assert.match(markup, /<tr data-tone="ok">[\s\S]*?<td data-label="Outcome" data-toned><strong class="cell-lead">Passed<\/strong><span class="cell-sep">: <\/span><span class="cell-detail">on the first try<\/span><\/td>\s*<td data-label="Note"><strong class="cell-lead">fine<\/strong><\/td>/);
  assert.match(markup, /<tr data-tone="bad">[\s\S]*?<td data-label="Outcome" data-toned><strong class="cell-lead">Failed<\/strong><\/td>/);
  const css = read("lesson-resources.css");
  assert.match(rule(css, '.resource-table tr[data-tone="ok"] td[data-toned] strong'), /color: var\(--ok\);/);
  assert.match(rule(css, '.resource-table tr[data-tone="bad"] td[data-toned] strong'), /color: var\(--danger\);/);
  // The lead is a line of its own in ink at 600; bold later in a cell is lighter, so the leads carry the scan.
  assert.match(rule(css, ":is(.resource-table td, .resource-terms dd) .cell-lead"), /display: block; font-weight: 600; color: var\(--ink\);/);
  assert.match(rule(css, ":is(.resource-table tbody td, .resource-terms dd) strong:not(.cell-lead)"), /font-weight: 500;/);
  // Where the tone column's verdict is bold it is the cell's lead in every toned table of the course.
  for (const [lesson, block] of blocks("comparison")) {
    if (!block.rowTones) continue;
    const at = block.toneColumn === undefined ? block.columns.length - 1 : block.columns.indexOf(block.toneColumn);
    block.rows.forEach((row, i) => {
      if (["ok", "bad"].includes(block.rowTones[i]) && row[at].startsWith("**"))
        assert.ok(cellText(row[at]).startsWith('<strong class="cell-lead">'), `${lesson.id}: ${row[at]}`);
    });
  }
});

test("a table's value columns share its width equally, after the row names' share", () => {
  const css = read("lead-ins.css");
  assert.match(rule(css, ".sf-table"), /table-layout: fixed;/);
  assert.match(rule(css, ".sf-table thead th:first-child"), /width: var\(--name-share, 22%\);/);
  // No other column is given a width, so the fixed layout shares what is left equally among the values.
  assert.doesNotMatch(css.replace(/\.sf-table thead th:first-child \{[^}]*\}/g, ""), /\.sf-table[^{]*\b(?:th|td|col)\b[^{]*\{[^}]*\bwidth: (?!auto)/);
  // Each value column opens with the gap before it, and the names' column has none, so every value has one measure:
  // the last column is no wider for want of a gap after it.
  assert.match(rule(css, ".sf-table th, .sf-table td"), /padding: 14px 0 14px 24px;/);
  assert.match(rule(css, ".sf-table :is(th, td):first-child"), /^ padding-left: 0; $/);
  for (const [lesson, block] of blocks("comparison")) {
    const share = nameShare(block);
    // Beside values that are all a few words, or one column, a long name takes up to 40% (R9C-02).
    const most = compactValues(block) || block.columns.length === 2 ? 40 : 26;
    assert.ok(share >= 14 && share <= most, `${lesson.id}: ${block.title} ${share}`);
    const markup = tableOf(block);
    assert.match(markup, new RegExp(`style="--name-share: ${share}%"`));
    assert.doesNotMatch(markup, /<col|<th scope="col"[^>]*(?:width|style)/, `${lesson.id}: ${block.title}`);
  }
  // A number's column is narrow, a phrase's about a quarter; alternatives (an empty first heading) compare evenly.
  assert.equal(nameShare({ columns: ["Trial", "Result"], rows: [["1", "a"], ["2", "b"]] }), 14);
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [["Earlier calls, when one fails", "a", "b"]] }), 25);
  assert.equal(nameShare({ columns: ["Way", "A"], rows: [["A shadow git repository: Cline", "a"]] }), 22);
  // Search Indexes' names stood over two lines in 26%, "…top 150 to / 20", beside columns holding "1st" or "5.7%": at
  // 34% and 35% they stand on one line from 1024px up (271 and 290px of a 942px table). Beside two columns of
  // sentences a name keeps 26%.
  const indexes = Object.fromEntries(blocks("comparison").filter(([lesson]) => lesson.id === "indexes")
    .map(([, block]) => [block.title, nameShare(block)]));
  assert.ok(indexes["Where each index ranks the answer"] >= 34 && indexes["What Anthropic measured"] >= 34, JSON.stringify(indexes));
  const caching = blocks("comparison").find(([lesson]) => lesson.id === "caching")[1];
  assert.ok(nameShare(caching) >= 29, `caching: ${nameShare(caching)}`);
  const long = "Both, then a reranker takes the top 150 to 20";
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [[long, "1st", "2nd"]] }), 35);
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [[long, "A sentence that runs past a few words.", "b"]] }), 26);
});

test("a table's footer is its conclusion under it, labelled, its source in a small line, or a total in each column", () => {
  const rows = [["A", "**x**", "y"]];
  const conclusion = tableOf({ title: "T", columns: ["", "One", "Two"], rows, footer: ["Choose", "**One** when it fits."] });
  // The conclusion is the table's last row group, one cell across every column: its label over its text.
  assert.match(conclusion, /<\/tbody><tfoot class="is-conclusion"><tr><td colspan="3"><div class="resource-conclusion">\s*<b>Choose<\/b> <p><strong>One<\/strong> when it fits\.<\/p><\/div><\/td><\/tr><\/tfoot><\/table>/);
  const total = tableOf({ title: "T", columns: ["Question", "BM25", "Vectors"], rows, footer: ["Answered first", "3 of 5", "4 of 5"] });
  assert.match(total, /<\/tbody><tfoot class="is-total"><tr><th scope="row">Answered first<\/th>\s*<td data-label="BM25">3 of 5<\/td><td data-label="Vectors">4 of 5<\/td><\/tr><\/tfoot>/);
  const css = read("lesson-resources.css");
  assert.match(rule(css, ".resource-conclusion"), /border-radius: var\(--radius\);\s*background:/);
  assert.match(rule(css, ".resource-conclusion > p"), /font: 400 var\(--text-body\) \/ 1\.55 var\(--sans\);/);
  // A footer labelled "Source" is the citation the rows come from, not what they add up to: a small line under the
  // table, its label at 600, in the muted text of a row's detail (R9C-02).
  const source = tableOf({ title: "T", columns: ["Index", "Misses"], rows: [["A", "5.7%"]],
    footer: ["Source", "Anthropic, [Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval), 2024"] });
  assert.match(source, /<\/tbody><tfoot class="is-source"><tr><td colspan="2"><p class="resource-source"><b>Source<\/b>: Anthropic, <a href="https:\/\/www\.anthropic\.com\/news\/contextual-retrieval" rel="noopener">Contextual Retrieval<\/a>, 2024<\/p><\/td><\/tr><\/tfoot><\/table>/);
  assert.match(rule(css, ".resource-source"), /color: var\(--muted\); font: 400 var\(--text-xs\) \/ 1\.5 var\(--sans\);/);
  // Every footer in the course is one of the three.
  for (const [lesson, block] of blocks("comparison")) if (block.footer) {
    const markup = tableOf(block);
    const kind = block.footer.length > 2 ? "is-total" : block.footer[0] === "Source" ? "is-source" : "is-conclusion";
    assert.ok(markup.includes(`<tfoot class="${kind}">`), `${lesson.id}: ${block.title}`);
    if (kind === "is-total") assert.equal(block.footer.length, block.columns.length, `${lesson.id}: ${block.title}`);
  }
});

test("on a phone a stacked row is a block under its name, each value under its column's name", () => {
  const css = read("lead-ins.css");
  const phone = css.slice(css.indexOf("@media (max-width: 600px) {\n  .sf-table.is-stacking"));
  assert.match(rule(phone, ".sf-table.is-stacking :is(th, td)[data-label]::before"),
    /content: attr\(data-label\); display: block;/);
  assert.match(rule(phone, ".sf-table.is-stacking tbody th"), /font-weight: 600; font-size: var\(--text-body\); color: var\(--ink\);/);
  // Where every value is a few words, two stand side by side under the row's name, which spans both.
  assert.match(rule(phone, ".sf-table.is-stacking.is-compact tr"), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(rule(phone, ".sf-table.is-stacking.is-compact tr > :is(th, td[colspan])"), /grid-column: 1 \/ -1;/);
  assert.equal(compactValues({ columns: ["Q", "A", "B"], rows: [["q", "**1st**", "not found"]] }), true);
  assert.equal(compactValues({ columns: ["Q", "A", "B"], rows: [["q", "**Yes**. Nothing came back, so try again", "x"]] }),
    false);
  // A value is no grid of its label beside its words: the label stands over it.
  assert.doesNotMatch(phone.slice(0, phone.indexOf("\n}\n")), /td\[data-label\][^{]*\{[^}]*grid-template-columns/);
  // A lead keeps its line on a phone as on a wide screen: nothing in the phone block undoes it.
  assert.doesNotMatch(phone.slice(0, phone.indexOf("\n}\n")), /cell-lead|cell-detail|row-detail/);
});

test("a row's detail is a size smaller and never under 11px, and every text style passes 4.5:1", () => {
  const css = read("lesson-resources.css");
  assert.match(rule(css, ":is(.resource-table tbody th, .resource-terms dt) .row-detail"), /font: 400 var\(--text-xs\)/);
  assert.match(read("tokens.css"), /--text-xs: 13px;/);
  // The cell detail's colour is mixed from ink and muted, both of which pass 4.5:1 on every surface, so it does too.
  assert.match(rule(css, ":is(.resource-table, .resource-terms)"), /--detail: color-mix\(in oklab, var\(--ink\) \d+%, var\(--muted\)\);/);
});
