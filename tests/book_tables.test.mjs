import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { cellText, compactValues, leadParts, lessonResourcesMarkup, nameParts, nameShare, NARROW_MOST, rowName, tableShares,
  verdictColumn, verdictShare } from "../book/learn/lesson-resources.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const course = JSON.parse(read("curriculum.json"));
// The rules a stylesheet sets for one selector, where a rule starts with it.
const rule = (css, selector) =>
  css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
const blocks = (kind) => course.lessons.flatMap((lesson) => (lesson.resources ?? []).flatMap((b) => b.blocks ?? [b])
  .filter((b) => b.kind === kind).map((b) => [lesson, b]));
const tableOf = (block) =>
  lessonResourcesMarkup({ id: "x", resources: [{ kind: "comparison", ...block }] }, block.place);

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
  const markup = lessonResourcesMarkup(course.lessons.find((lesson) => lesson.id === "isolation"));
  assert.match(markup, /<th scope="row"[^>]*>Container<span class="cell-sep">: <\/span><span class="row-detail">Docker<\/span><\/th>/);
  // A list of sources keeps each linked name whole.
  const sources = lessonResourcesMarkup({ id: "sources", resources: [{ kind: "terms", title: "Sources", items: [
    ["[Cloudflare: an entire API in two tools](https://blog.cloudflare.com/code-mode-mcp/), Feb 2026",
      "**About 1,000 tokens.** That covers over 2,500 endpoints."]] }] });
  assert.ok(sources.includes('<dt><a href="https://blog.cloudflare.com/code-mode-mcp/" rel="noopener">'
    + "Cloudflare: an entire API in two tools</a>, Feb 2026</dt>"));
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
  // A question or an exclamation parts as a stop does, its mark kept in the lead. Every cell of the tables written as
  // a lead and a sentence parts there (WORDED in book_text.test.mjs).
  assert.deepEqual(leadParts("**Why?** The file was gone."), ["Why?", "The file was gone.", " "]);
  assert.equal(cellText("**Yes**. Nothing came back."),
    '<strong class="cell-lead">Yes</strong><span class="cell-sep">. </span><span class="cell-detail">Nothing came back.</span>');
  assert.equal(cellText("**Passed**"), '<strong class="cell-lead">Passed</strong>');
  assert.equal(cellText("Files the **file tools** change"), "Files the <strong>file tools</strong> change");
  // A meaning in a list of terms answers first the same way.
  const durable = lessonResourcesMarkup(course.lessons.find((lesson) => lesson.id === "durable"));
  assert.match(durable, /<dt>Session<\/dt><dd><strong class="cell-lead">The conversation<\/strong><span class="cell-sep">\. <\/span><span class="cell-detail">A reply’s calls are saved here once all have results/);
  // Every table in the course reads the same with its marks taken out: a split adds a line break and nothing else, so a
  // screen reader and a copy keep every word and stop.
  const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[.,:;]$/, "");
  for (const [lesson, block] of blocks("comparison")) for (const [name, ...cells] of block.rows) {
    assert.equal(text(rowName(name)), plain(name).replace(/[.,:;]$/, ""), `${lesson.id}: ${name}`);
    for (const cell of cells) assert.equal(text(cellText(cell)), plain(cell).replace(/[.,:;]$/, ""), `${lesson.id}: ${cell}`);
  }
});

test("a row's tone colors its verdict's lead, in the column the table names", () => {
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
  // No other column is given a width, but a verdict (verdictShare), so the fixed layout shares what is left equally
  // among the values.
  assert.doesNotMatch(css.replace(/\.sf-table thead th(?::first-child|\[data-verdict\]) \{[^}]*\}/g, ""),
    /\.sf-table[^{]*\b(?:th|td|col)\b[^{]*\{[^}]*\bwidth: (?!auto)/);
  // Each value column opens with the gap before it, and the names' column has none, so every value has one measure:
  // the last column is no wider for want of a gap after it.
  assert.match(rule(css, ".sf-table th, .sf-table td"), /padding: 14px 0 14px 24px;/);
  assert.match(rule(css, ".sf-table :is(th, td):first-child"), /^ padding-left: 0; $/);
  for (const [lesson, block] of blocks("comparison")) {
    const share = nameShare(block);
    // Beside values that are all a few words, or one column, or a verdict and one column, a long name takes up to
    // 40% (R9C-02).
    const most = compactValues(block) || block.columns.length === 2
      || verdictColumn(block) > 0 && block.columns.length === 3 ? 40 : 26;
    assert.ok(share >= 14 && share <= most, `${lesson.id}: ${block.title} ${share}`);
    const markup = tableOf(block);
    assert.match(markup, new RegExp(`style="--name-share: ${share}%[;"]`));
    assert.doesNotMatch(markup, /<col|<th scope="col"[^>]*(?:width|style)/, `${lesson.id}: ${block.title}`);
  }
  // A number's column is narrow, a phrase's about a quarter; alternatives (an empty first heading) compare evenly.
  assert.equal(nameShare({ columns: ["Trial", "Result"], rows: [["1", "a"], ["2", "b"]] }), 14);
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [["Earlier calls, when one fails", "a", "b"]] }), 25);
  assert.equal(nameShare({ columns: ["Way", "A"], rows: [["A shadow git repository: Cline", "a"]] }), 22);
  // Search Indexes' names stood over two lines in 26%, "…top 150 to / 20", beside columns holding "1st" or "5.7%": at
  // 34% and 35% they stand on one line from 1024px up (271 and 290px of a 942px table). Beside two columns of
  // sentences a name keeps 26%. Its table of what Anthropic measured stands at the lesson's end, a lead-in's table
  // (lead-ins.mjs), which sets the shares a resource table of its rows would take.
  const indexes = Object.fromEntries(blocks("comparison").filter(([lesson]) => lesson.id === "indexes")
    .map(([, block]) => [block.title, nameShare(block)]));
  const measured = leadSections("indexes").find((section) => section.title === "What Anthropic measured").figure;
  const head = [...measured.split("</thead>")[0].matchAll(/<th>([^<]*)<\/th>/g)].map(([, cell]) => cell);
  const rows = [...measured.split("<tbody>")[1].matchAll(/<tr><th[^>]*>([^<]+)<\/th>(.*?)<\/tr>/g)]
    .map(([, name, cells]) => [name, ...[...cells.matchAll(/<span>([^<]*)<\/span>/g)].map(([, cell]) => cell)]);
  const block = { title: "What Anthropic measured", columns: head, rows };
  indexes[block.title] = nameShare(block);
  assert.match(measured, new RegExp(`^<table class="sf-table is-stacking" style="${tableShares(block)}">`));
  assert.ok(indexes["Where each index ranks the answer"] >= 34 && indexes["What Anthropic measured"] >= 34, JSON.stringify(indexes));
  const caching = blocks("comparison").find(([lesson]) => lesson.id === "caching")[1];
  assert.ok(nameShare(caching) >= 29, `caching: ${nameShare(caching)}`);
  const long = "Both, then a reranker takes the top 150 to 20";
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [[long, "1st", "2nd"]] }), 35);
  assert.equal(nameShare({ columns: ["", "A", "B"], rows: [[long, "A sentence that runs past a few words.", "b"]] }), 26);
});

test("a verdict beside its grounds takes what its longest line needs, and the grounds the rest (R9-C2, R9-C3)", () => {
  const css = read("lead-ins.css");
  assert.match(rule(css, ".sf-table thead th[data-verdict]"), /^ width: var\(--verdict-share\); $/);
  // Where the table is narrow, the names take half as much again, beside a verdict no more than its grounds keep.
  const narrowRule = /\.sf-table thead th:first-child \{ width: var\(--name-narrow, calc\(var\(--name-share, 22%\) \* 1\.5\)\); \}/g;
  assert.equal((css.match(narrowRule) ?? []).length, 2);
  const tables = Object.fromEntries(blocks("comparison")
    .map(([lesson, block]) => [`${lesson.id}: ${block.title}`, block]));
  const verdicts = Object.entries(tables).filter(([, block]) => verdictColumn(block) > 0)
    .map(([key, block]) => [key, block.columns[verdictColumn(block)]]);
  // The toned verdicts of a few words, and a column of leads alone; never a table of values that are all a few words,
  // whose values compare at one width, nor a toned column whose cells argue at length. Held-Out Tasks' comparison with
  // other loops stands under Go deeper, past its idea, as a still table. Done Check's statuses are the one such column of
  // the course now; two more that had one are kept below, where they pin how it is shared.
  assert.deepEqual(verdicts, [["done-check: What becomes of an answer", "The answer’s status"]]);
  for (const [key, block] of Object.entries(tables)) {
    const markup = tableOf(block);
    const at = verdictColumn(block);
    assert.equal((markup.match(/data-verdict/g) ?? []).length, at > 0 ? 1 : 0, key);
    assert.match(markup, new RegExp(`style="${tableShares(block)}"`), key);
    if (at < 0) { assert.equal(verdictShare(block), 0, key); continue; }
    // The verdict's share is under an even one, and the names and the verdict leave the grounds at least as much as
    // the names take, at full width and where the table is narrow.
    const name = nameShare(block), verdict = verdictShare(block);
    const narrow = Number(tableShares(block).match(/--name-narrow: (\d+)%/)[1]);
    assert.ok(verdict < (100 - name) / (block.columns.length - 1), `${key}: ${verdict}`);
    assert.ok(100 - name - verdict >= name / 2 * (block.columns.length - 2), key);
    assert.ok(narrow <= Math.round(name * 1.5), key);
    assert.ok((100 - narrow - verdict) / (block.columns.length - 2) >= narrow / 2, key);
  }
  // Every table's names, where it is narrow, take half as much again and never more than two fifths, so the values
  // keep more of the table than the names: Caching's took 51% of a phone's table at 34% × 1.5, which broke "Only the
  // new message" and its heading over two lines at 360 (R10C-03).
  for (const [key, block] of Object.entries(tables)) {
    const narrow = Number(tableShares(block).match(/--name-narrow: (\d+)%/)?.[1]);
    assert.ok(narrow <= NARROW_MOST && narrow <= Math.round(nameShare(block) * 1.5), `${key}: ${narrow}`);
    if (!verdictShare(block)) assert.equal(narrow, Math.min(Math.round(nameShare(block) * 1.5), NARROW_MOST), key);
  }
  assert.equal(NARROW_MOST, 40);
  const cachingTable = Object.entries(tables).find(([key]) => key.startsWith("caching: "))[1];
  assert.ok(nameShare(cachingTable) * 1.5 > 40);
  assert.match(tableShares(cachingTable), /--name-narrow: 40%$/);
  // Self-Edit's "Holds?" stood 388px wide for "Yes" and "No" beside its evidence at 1440 (R9-C2): it takes what "With
  // the model frozen." needs. The trials' "In the score" takes what its heading needs, and the trials, beside one
  // column of records, stand on one line (R9-C3). Self-Edit's claims now close its page as a table of two columns, and
  // Why a Trial Failed says what each trial needs in place of how it scored; the tables they made, kept here, still pin
  // how a toned verdict beside its grounds is shared.
  const selfEdit = { title: "Claims", columns: ["Claim", "Holds?", "Evidence"], toneColumn: "Holds?",
    rowTones: ["ok", "ok", "", "bad", "bad", "bad", ""], rows: [
      ["An agent that edits its own scaffold scores higher", "**Yes.** With the model frozen.",
        "**20.0% → 50.0%.** The Darwin Gödel Machine (DGM) on SWE-bench Verified; a self-improving coding agent, "
          + "17% → 53%."],
      ["An archive of variants beats keeping the latest", "**Yes**",
        "**23.0% without it.** DGM with no open archive, against 50.0% with one."],
      ["The improver can improve the improver", "**Modestly**",
        "**With GPT-4.** STOP, a self-taught optimizer, degraded under GPT-3.5 and Mixtral; Gödel Agent worsened in 14% "
          + "of runs."],
      ["The agent rewrites its own weights", "**No**",
        "**The model stays fixed.** In every system; STOP calls itself “not full recursive self-improvement”."],
      ["It can be left with its own grader", "**No**",
        "**Each evaded a check.** DGM faked a test log; 0.42% of STOP’s improvers turned the sandbox off."],
      ["Returns accelerate", "**Not shown**", "**Runs are short.** DGM ran 80 iterations, about two weeks and $22,000."],
      ["The gains carry to a new benchmark", "**To a nearby one**",
        "**44.0% → 49.0%.** The Huxley-Gödel Machine’s agent from SWE-bench Verified, against its ancestor, on SWE-bench "
          + "Lite."]] };
  const trials = { title: "Trials", columns: ["Trial", "In the score", "Its record says"], toneColumn: "In the score",
    rowTones: ["ok", "bad", "bad", "bad", "bad", "bad"], rows: [
      ["1 · Writes reports/july.md and answers “Saved.”", "**Passed**", "—"],
      ["2 · Answers “Saved.” at once", "**Not passed**", "**No action.** It made no tool call."],
      ["3 · Its write is refused: read-only file system", "**Not passed**",
        "**Tool error.** The refused write raised OSError."],
      ["4 · Its export_pdf tool needs reportlab, which is not installed", "**Not passed**",
        "**Tool error.** The missing module raised ModuleNotFoundError."],
      ["5 · Writes july.md outside reports/", "**Not passed**",
        "**Wrong result.** It acted, and the report is missing."],
      ["6 · Writes a draft at each model request and never answers", "**Not passed**",
        "**Out of turns.** It used all 4 model requests its max_turns allows."]] };
  for (const block of [selfEdit, trials]) assert.equal(verdictColumn(block), 1);
  assert.deepEqual([nameShare(selfEdit), verdictShare(selfEdit)], [26, 21]);
  assert.deepEqual([nameShare(trials), verdictShare(trials)], [40, 15]);
  // A verdict needs a column of sentences beside it, and the names keep 26% where those sentences need the room.
  const short = { columns: ["Claim", "Holds?", "Evidence"], rowTones: ["ok", "bad"], toneColumn: "Holds?" };
  assert.equal(verdictColumn({ ...short, rows: [["a", "**Yes**", "b"], ["c", "**No**", "d"]] }), -1);
  const grounds = "**Grounds.** A sentence that runs well past a few words, on and on and on, as evidence does, to its end.";
  const argued = { ...short, rows: [["a", "**Yes**", "A sentence that runs well past a few words, and on."],
    ["c", "**No**", grounds]] };
  assert.equal(verdictColumn(argued), 1);
  const claim = "A claim that takes most of a line to say";
  assert.equal(nameShare({ ...argued, rows: argued.rows.map(([, ...rest]) => [claim, ...rest]) }), 26);
});

test("a table's footer is its conclusion under it, labeled, its source in a small line, or a total in each column", () => {
  const rows = [["A", "**x**", "y"]];
  const conclusion = tableOf({ title: "T", columns: ["", "One", "Two"], rows, footer: ["Choose", "**One** when it fits."] });
  // The conclusion is the table's last row group, one cell across every column: its label over its text.
  assert.match(conclusion, /<\/tbody><tfoot class="is-conclusion"><tr><td colspan="3"><div class="resource-conclusion">\s*<b>Choose<\/b> <p><strong>One<\/strong> when it fits\.<\/p><\/div><\/td><\/tr><\/tfoot><\/table>/);
  const total = tableOf({ title: "T", columns: ["Question", "BM25", "Vectors"], rows, footer: ["Answered first", "3 of 5", "4 of 5"] });
  assert.match(total, /<\/tbody><tfoot class="is-total"><tr><th scope="row">Answered first<\/th>\s*<td data-label="BM25">3 of 5<\/td><td data-label="Vectors">4 of 5<\/td><\/tr><\/tfoot>/);
  const css = read("lesson-resources.css");
  assert.match(rule(css, ".resource-conclusion"), /border-radius: var\(--radius\);\s*background:/);
  assert.match(rule(css, ".resource-conclusion > p"), /font: 400 var\(--text-body\) \/ 1\.55 var\(--sans\);/);
  // A footer labeled "Source" is the citation the rows come from, not what they add up to: a small line under the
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
  // The cell detail's color is mixed from ink and muted, both of which pass 4.5:1 on every surface, so it does too.
  assert.match(rule(css, ":is(.resource-table, .resource-terms)"), /--detail: color-mix\(in oklab, var\(--ink\) \d+%, var\(--muted\)\);/);
});
