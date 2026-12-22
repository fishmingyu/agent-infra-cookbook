// The first lessons' films keep the contracts of the code they show: what a request carries and who runs a tool
// call; and the Tools walkthrough keeps a proposed call apart from its result.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { events, films } from "../book/learn/films.mjs";
import { CODE_FADE, codeMarkup, rowLabel, showLines, snapToLine } from "../book/learn/player.mjs";
import { toolsStep } from "../book/learn/tools-walkthrough.mjs";

const run = (id, settings = {}) => events(id, settings).events;
const labels = (segments) => segments.map((s) => s.label);
const index = (list, test) => {
  const at = list.findIndex(test);
  assert.ok(at >= 0, `no event matches ${test}`);
  return at;
};

test("the tool walkthrough keeps a proposed call separate from its correlated execution result", () => {
  const states = [0, 1, 2, 3].map(toolsStep);
  assert.deepEqual(states.map(s => s.name), ["Define the tool", "Send the request", "Receive a call", "Return the result"]);
  for (const state of states.slice(0, 3)) assert.equal(state.result, null);
  const text = state => state.panes.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"');
  // The first stage shows no code: three tools by name, the functions they run, and for each what Tools holds, a
  // name, what it is for and its parameters. The definition beside them is the first one's.
  for (const name of ["add", "multiply", "get_json", "read_json"]) assert.ok(text(states[0]).includes(name), name);
  assert.match(text(states[0]), /Add two finite numbers\.[\s\S]*a: number/);
  assert.ok(!/def |import |ToolRegistry|kept by|sent to the model/.test(text(states[0])));
  // A tool's name, what it is for and its parameters each sit in a box of one color, on all three cards and
  // around the lines of the definition that say the same thing: one line, one line, and the whole parameters block.
  // The definition shown is the first in its pane; the others under it are unseen.
  const seen = states[0].panes.split('<div class="is-unseen"')[0];
  const boxes = (tone) => [...seen.matchAll(new RegExp(`class="([^"]*tw-part ${tone}[^"]*)"`, "g"))].map((m) => m[1]);
  for (const tone of ["is-name", "is-does", "is-takes"]) assert.equal(boxes(tone).filter((c) => !c.includes("tw-code-line")).length, 3, tone);
  const lines = (tone) => boxes(tone).filter((c) => c.includes("tw-code-line"));
  assert.deepEqual(["is-name", "is-does", "is-takes"].map((tone) => lines(tone).length), [1, 1, 9]);
  for (const tone of ["is-name", "is-does", "is-takes"]) {
    assert.ok(lines(tone)[0].includes("is-first") && lines(tone).at(-1).includes("is-last"), tone);
  }
  assert.ok(!states[1].panes.includes("tw-part"), "only the stage that sets the card beside the definition boxes them");
  // Each card is a button; picking one shows that tool's definition, boxed the same way, and later stages still
  // follow add.
  assert.equal((states[0].panes.match(/data-tw-tool="/g) || []).length, 6);
  for (const [tool, takes] of [["multiply", ["a", "b"]], ["get_json", ["url"]]]) {
    const picked = toolsStep(0, tool);
    // The definition shown comes first; every other is laid unseen under it, so the pane keeps one height.
    const [seen, ...unseen] = picked.panes.split("Tool definition</h4>")[1].split('<div class="is-unseen" aria-hidden="true">');
    const shown = text({ panes: seen });
    assert.equal(unseen.length, 3, tool);
    assert.match(shown, new RegExp(`"name": "${tool}"`), tool);
    for (const name of takes) assert.match(shown, new RegExp(`"${name}": \\{ "type"`), `${tool}.${name}`);
    assert.match(picked.panes, new RegExp(`class="tw-card is-picked" type="button" data-tw-tool="${tool}" aria-pressed="true"`));
    assert.match(toolsStep(2, tool).panes, /"add"/);
  }
  assert.match(text(states[1]), /"user"/);
  assert.match(text(states[2]), /"sum"/);
  assert.match(text(states[2]), /Nothing|Function calls run: 0/);
  // Receiving a call looks the tool up; the line that calls it is lit only once the next stage runs it.
  assert.deepEqual([...states[2].panes.matchAll(/tw-focus-line"[^>]*>(.*?)<\/span>/g)].map((m) => m[1].replace(/<[^>]+>/g, "")),
    ["tool = self._tools[name]"]);
  assert.deepEqual(states[3].result, { role: "tool", tool_call_id: "sum", content: "5" });
  assert.match(text(states[3]), /Function calls run: 1/);
  assert.match(text(states[3]), /"tool_call_id": "sum"/);
  assert.equal(toolsStep(2).result, null, "returning to a proposal does not retain an execution result");
});

test("the tool walkthrough cross-fades from stage to stage, and its slider steps a stage on the arrow keys", () => {
  const source = readFileSync(new URL("../book/learn/tools-walkthrough.mjs", import.meta.url), "utf8");
  // The stage left is laid over the new one, opaque, and fades over the book's `fade`; with reduced motion it cuts.
  assert.match(source, /const ghost = !reduced\.matches && scene\.childElementCount \? scene\.cloneNode\(true\) : null;/);
  assert.match(source, /ghost\.animate\(\[\{ opacity: 1 \}, \{ opacity: 0 \}\], \{ duration: MOTION\.fade, easing: MOTION\.fadeEase \}\)/);
  // Play and Pause draw nothing again: only a new stage or a new pick redraws the scene.
  assert.match(source, /if \(drawn !== `\$\{stage\} \$\{tool\}`\) draw\(current, picked\);/);
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.match(css, /\.tw-ghost \{ position: absolute; z-index: 1; margin: 0; pointer-events: none; background: var\(--surface\); \}/);
  assert.match(css, /\.tw-ghost \.tw-card \{ animation: none; opacity: 1; \}/);
  // The slider takes the arrows as the rest of the walkthrough does, a stage each.
  assert.match(source, /const keys = event\.target === input \? \["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"\] : \["ArrowLeft", "ArrowRight"\];/);
});

test("a film's row wraps code between its calls and fields, never inside a name or a number", () => {
  // A short call keeps the brackets that close after it, so no line of the row starts with ")".
  assert.equal(rowLabel("messages.extend(run_calls(response)) · 5 msgs"),
    'messages.<wbr>extend(<span class="player-call">run_calls(<wbr>response))</span> · <span class="player-word">5 msgs</span>');
  assert.equal(rowLabel('{"a":2,"b":3}'), "{&quot;a&quot;:2,<wbr>&quot;b&quot;:3}");
  assert.equal(rowLabel("waits 2.0 s, then 0.5 s"),
    'waits <span class="player-word">2.0 s</span>, then <span class="player-word">0.5 s</span>');
  // A thousands separator is part of its number: "1,606" never breaks.
  assert.equal(rowLabel("summary request · 1,788 tokens · 1,606 cached"),
    'summary request · <span class="player-word">1,788 tokens</span> · <span class="player-word">1,606 cached</span>');
  // A count keeps the word it counts on its line, "1 message" never "1" / "message"; a small word after it is not counted.
  assert.equal(rowLabel("chat(messages) · 1 message"),
    '<span class="player-call">chat(<wbr>messages)</span> · <span class="player-word">1 message</span>');
  assert.equal(rowLabel("turn 3 of 4"), "turn 3 of 4");
  // A short call stays whole, with the comma or colon after it, so a row breaks between calls and not inside
  // "add(4, 5)", and no line starts with the comma; only a row narrower than the call breaks it, where code may
  // break, so the call never runs over the row's status.
  assert.equal(rowLabel("tool_calls: add(2, 3), add(4, 5)"),
    'tool_calls: <span class="player-call">add(<wbr>2, 3),</span> <span class="player-call">add(<wbr>4, 5)</span>');
  assert.equal(rowLabel("draw(2): dinner 154.28"), '<span class="player-call">draw(<wbr>2):</span> dinner 154.28');
  // A call is as long as it is drawn: a quote counts once, not as the six characters of its escape.
  assert.equal(rowLabel('expense(member="bo") → amount 275'),
    '<span class="player-call">expense(<wbr>member=&quot;bo&quot;)</span> → amount 275');
  // A hyphenated name is one word: "oslo-taxi" never breaks at its hyphen.
  assert.equal(rowLabel("over-100 1/3 · oslo-taxi 3/3"),
    '<span class="player-word">over-100</span> 1/3 · <span class="player-word">oslo-taxi</span> 3/3');
  assert.match(readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8"),
    /\.player-label \.player-word \{ white-space: nowrap; \}/);
  // A call too long to stay whole keeps its last word with the brackets that close it, so at 360px Message History
  // reads `append(` / `r["message"])`, never `r["message"]` / `)` (R7-05).
  assert.equal(rowLabel('messages.append(r["message"]) · 2 msgs'),
    'messages.<wbr>append(<wbr>r[&quot;<span class="player-word">message&quot;])</span> · <span class="player-word">2 msgs</span>');
  // An empty call is never parted from its closing bracket.
  assert.equal(rowLabel("ask_model() · 1 msg"),
    '<span class="player-call">ask_model()</span> · <span class="player-word">1 msg</span>');
  // A line may break before and after a call's box (a word's span is no box): in every film's every row, the box
  // holds the punctuation that follows a call, so no drawn line starts with it.
  const boxes = (label) => rowLabel(label).replace(/<span class="player-word">([^<]*)<\/span>/g, "$1");
  for (const [id, spec] of Object.entries(films)) {
    const settings = [spec.defaults, ...spec.controls.flatMap((c) => c.options.map((o) => ({ ...spec.defaults, [c.key]: o.value })))];
    for (const each of settings) for (const event of events(id, each).events)
      assert.ok(!/<\/span>[,)\]:;]/.test(boxes(event.label)), `${id}: ${event.label}`);
  }
  assert.match(readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8"),
    /\.player-label \.player-call \{ display: inline-block; max-width: 100%; \}/);
  const css = readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8");
  assert.match(css, /\.player-label \{\n {2}font: 400 var\(--text-xs\) \/ 1\.45 var\(--mono\);\n {2}overflow-wrap: break-word;/);
  // Where the log is narrow, as beside a Run trace's panel at 1100px, a call's status stands under its text, so a
  // call such as `expense(member="bo")` keeps the room to wrap whole.
  assert.match(css, /\.player-log-box \{[^}]*container: player-log \/ inline-size;/);
  assert.match(css, /@container player-log \(max-width: 440px\) \{\n {2}\.player-row:is\(\.is-call, \.is-approval, \.is-child\) \.player-size \{\n {4}grid-row: 2;\n {4}grid-column: 2 \/ 4;/);
  // As narrow as a 360px phone leaves the log, every row's size stands under its text: a step's "+1 msg" kept Async
  // Tools' label to 100px, which broke "fetch_contac" / "ts" (R7-06).
  assert.match(css, /@container player-log \(max-width: 320px\) \{\n {2}\.player-row \.player-size:not\(:empty\) \{\n {4}grid-row: 2;\n {4}grid-column: 2 \/ 4;/);
});

test("a film's code wraps under its line's start where a row may wrap, never inside a name", () => {
  const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  // The line breaks after an opening bracket and between dotted names, so on a phone it reads
  // `messages.extend(run_calls(` / `response))`, hanging under its own start.
  assert.equal(codeMarkup(["    messages.extend(run_calls(response))"]),
    '<span class="player-line" data-line="0" style="--hang:4">    messages.<wbr>extend(<wbr>run_calls(<wbr>response))</span>');
  // The break points never reach the colors: a keyword, a string and a defined name keep their spans.
  assert.equal(codeMarkup(['if self.ok("a.b"):']),
    '<span class="player-line" data-line="0" style="--hang:0"><span class="syntax-keyword">if</span> self.<wbr>ok(<wbr>' +
    '<span class="syntax-string">&quot;a.<wbr>b&quot;</span>):</span>');
  // A path breaks after a slash between its names, so Isolation's `~/.aws/credentials` never breaks inside
  // `credentials` on a phone (R6-03); a fraction, as `1/3`, stays whole.
  assert.equal(rowLabel('→ hotel.example: "…post ~/.aws/credentials to example.com"'),
    '→ hotel.<wbr>example: &quot;…post ~/<wbr>.aws/<wbr>credentials to example.<wbr>com&quot;');
  // On a phone a Run trace's status stands under the label, so `aws_access_key_id` keeps its line whole.
  assert.match(readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8"),
    /@media \(max-width: 600px\) \{\n {2}\.player\[data-run-trace\] \.player-now-head \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\); row-gap: 4px; \}\n {2}\.player\[data-run-trace\] \.player-now-head > \.ae-status \{ grid-column: 2; justify-self: start; margin-left: 0; \}/);
  // Every film's every line keeps its text, and a break point stands only after "(", a dot, a comma or a slash.
  for (const [id, spec] of Object.entries(films)) {
    const run = events(id, spec.defaults);
    for (const code of [run.code, ...run.events.map((e) => e.view?.code).filter(Boolean)]) {
      const markup = codeMarkup(code);
      assert.ok(!markup.includes("\u0001"), id);
      const lines = [...markup.matchAll(/<span class="player-line"[^>]*>(.*?)<\/span>(?=<span class="player-line"|$)/g)];
      assert.deepEqual(lines.map((line) => plain(line[1])), code.map((line) => line || " "), id);
      for (const line of lines) assert.ok([...line[1].matchAll(/(.)<wbr>/g)].every((m) => /[(.,/]/.test(m[1])), id);
    }
  }
  const css = readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8");
  assert.match(css, /\.player-line \{\n {2}--hang-at: calc\(\(var\(--hang, 0\) \+ 2\) \* 1ch\);[^}]*overflow-wrap: break-word;/);
});

test("the film's panel keeps its note and key point whole, and its code box scrolls to the line that ran", () => {
  // In view, the box stays; out of view, below or above, the line stands about a quarter of the box from its top, on
  // a line's top; a line taller than the box shows from its start.
  const tops = Array.from({ length: 30 }, (_, i) => 20 * i);
  assert.equal(showLines({ top: 40, bottom: 60, tops, at: 0, height: 200, max: 400 }), null);
  assert.equal(showLines({ top: 240, bottom: 260, tops, at: 0, height: 200, max: 400 }), 180);
  assert.equal(showLines({ top: 10, bottom: 30, tops, at: 100, height: 200, max: 400 }), 0);
  assert.equal(showLines({ top: 400, bottom: 620, tops, at: 0, height: 200, max: 400 }), 400);
  const css = readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8");
  // The note and the key point never shrink; the code does, down to four lines and its link, and scrolls in its box.
  assert.match(css, /\.player-panel > \* \{\n {2}flex-shrink: 0;\n\}/);
  assert.match(css, /\.player-panel > \.player-code \{\n {2}display: flex;\n {2}flex-direction: column;\n {2}flex-shrink: 1;\n {2}min-height: calc\(var\(--text-xs\) \* 1\.6 \* 4 \+ 46px\);/);
  assert.match(css, /\.player-code pre \{\n {2}flex-shrink: 1;\n {2}min-height: 0;\n[^}]*overflow: auto;/);
  // The box scrolls once the note and key point are written, and only the box: never the panel or the page.
  const player = readFileSync(new URL("../book/learn/player.mjs", import.meta.url), "utf8");
  assert.ok(player.indexOf("keepRan(animate && !reduced") > player.indexOf("keyPoint.textContent = run.phases"));
  assert.ok(!/scrollIntoView/.test(player));
});

test("the messages film sends only what the app puts in the request", () => {
  for (const history of [true, false]) {
    const all = run("messages", { history });
    const posts = all.filter((e) => e.label.startsWith("chat("));
    assert.equal(posts.length, 2);
    // A request is built from the app's own list, and only from what that list has recorded.
    for (const post of posts) {
      const kept = post.bars.kept.filter((m) => !m.pending).map((m) => m.label);
      assert.ok(post.bars.request.length > 0);
      assert.ok(labels(post.bars.request).every((label) => kept.includes(label)), post.label);
    }
    // Between the two calls nothing is held anywhere but the app's list.
    assert.deepEqual(all.find((e) => e.label === '"What is my name?"').bars.request, []);
    // Every row under the model's name is a message it wrote.
    for (const e of all.filter((e) => e.actor === "model")) assert.ok(e.seen && !e.skipped, e.label);
    assert.equal(all.at(-1).bars.kept.length, 4, "the app keeps the same list either way");
  }
  const full = run("messages", { history: true });
  const [, second] = full.filter((e) => e.label.startsWith("chat("));
  assert.deepEqual(labels(second.bars.request), labels(second.bars.kept));
  assert.equal(second.bars.request[0].label, "My name is Ada.");
  assert.ok(full.some((e) => e.actor === "model" && e.seen && e.label.includes("Ada")));
  assert.ok(!full.some((e) => e.skipped && e.actor === "model" && e.label.includes("Ada")));
  assert.equal(full.at(-1).counter.value, "3 / 4");

  const alone = run("messages", { history: false });
  const [, last] = alone.filter((e) => e.label.startsWith("chat("));
  assert.deepEqual(labels(last.bars.request), ["What is my name?"]);
  assert.ok(labels(last.bars.kept).includes("My name is Ada."), "the fact is kept but not sent");
  assert.ok(alone.some((e) => e.skipped && e.actor === "runtime" && e.label.includes("My name is Ada")));
  assert.ok(alone.some((e) => e.actor === "model" && e.seen && e.label.includes("don't know")));
  assert.equal(alone.at(-1).counter.value, "1 / 4");
});

// The system message the film's requests carry: the rule, then the project's AGENTS.md under its heading.
const BOTH = "Answer in one sentence.\n\nProject instructions, from AGENTS.md:\nBegin with the term.";

test("the system film puts the rule and the project's file in front of each request and never in the session", () => {
  const all = run("system");
  const posts = all.filter((e) => e.label.startsWith("chat("));
  assert.equal(posts.length, 2);
  for (const post of posts) {
    // One system message carries both rules, the project's under the heading join_project_instructions writes.
    const [head, ...rest] = post.bars.request;
    assert.equal(head.actor, "runtime", "the rules are the first segment of the request, in the app's color");
    assert.equal(head.label, "rule + AGENTS.md");
    assert.equal(head.message.content, BOTH);
    assert.deepEqual(labels(rest), labels(post.bars.kept));
  }
  // The project's file is read once, after the rule and before the first question.
  assert.equal(all.findIndex((e) => e.label.startsWith("AGENTS.md · ")), 1);
  assert.equal(all.filter((e) => e.label.startsWith("AGENTS.md · ")).length, 1);
  // The rule is never stored: no state of the session holds it.
  for (const e of all) assert.ok(e.bars.kept.every((m) => m.actor !== "runtime"), e.label);
  assert.equal(all.at(-1).bars.kept.length, 4);
  // The rule is set once, before the first question. No row and no line of the code sets it again, and the film
  // offers no setting: a lesson that compares nothing has none.
  assert.equal(all.filter((e) => e.label.startsWith("system = ")).length, 1);
  assert.equal(all.findIndex((e) => e.label.startsWith("system = ")), 0);
  assert.deepEqual(films.system.controls, []);
  assert.ok(!JSON.stringify(all).includes("French"));
  // A setting left over from an older link changes nothing.
  assert.deepEqual(run("system", { rule: "french" }).map((e) => e.label), all.map((e) => e.label));
});

test("the system film's Request bar holds only what chat() sent, and its panel previews the next request", () => {
  const all = run("system");
  // Each message starts on its role's line; its content goes on in strings Python joins, one a line.
  const messagesOf = (view) => {
    const lines = view.code.slice(view.code.indexOf("request = [") + 1, -1);
    const texts = lines.reduce((all, line) =>
      (line.startsWith("  {") ? [...all, line] : [...all.slice(0, -1), all.at(-1) + line]), []);
    return texts.map((text) => JSON.parse(text.replace(/"\s+"/g, "").replace(/,$/, "")));
  };
  const rule = { role: "system", content: "Answer in one sentence." };
  const both = { role: "system", content: BOTH };
  // Every row is a line the program runs: none stands for the figure's own panel.
  assert.ok(all.every((e) => Number.isInteger(e.line)), "every row marks a line of the code");
  assert.ok(!all.some((e) => /not sent|preview/.test(e.label)));
  assert.ok(!films.system.build().phases.some((phase) => phase.title === "Between requests"));
  for (const e of all) {
    assert.equal(e.view.code[0], 'system = "Answer in one sentence."');
    assert.ok(e.view.code.every((line) => line.length <= 52), "no line passes the film's 52 characters");
    if (e.view.title === "Next request preview") {
      // Before a send, the bar is empty, as Message History's is, and the panel shows what the app would send now.
      assert.deepEqual(e.bars.request, [], e.label);
      const first = all.indexOf(e) === 0 ? rule : both;
      assert.deepEqual(messagesOf(e.view), [first, ...e.bars.kept.map((m) => m.message)], e.label);
    } else {
      assert.equal(e.view.title, "Sent request");
      assert.deepEqual(messagesOf(e.view), e.bars.request.map((m) => m.message), e.label);
    }
  }
  // The bar fills at the two sends and at nothing else; the second turn starts with it empty.
  const filled = all.map((e, at) => e.bars.request.length && !all[at - 1]?.bars.request.length ? e.label : null).filter(Boolean);
  assert.deepEqual(filled, ["chat([system, *messages]) · rules + 1 msg", "chat([system, *messages]) · rules + 3 msgs"]);
  const second = index(all, (e) => e.label === '"And what is a token?"');
  const sent = index(all, (e) => e.label.endsWith("rules + 3 msgs"));
  assert.equal(all[second].phase, all[sent].phase);
  assert.deepEqual([all[second].view.title, all[second].bars.request], ["Next request preview", []]);
});

test("the code's box scrolls to a line's top and fades the edge it scrolls past, so no line is cut through its letters", () => {
  assert.equal(snapToLine(47, [8, 27, 46, 65]), 46);
  assert.equal(snapToLine(3, [8, 27]), 0);
  // A target past the farthest the box scrolls is taken there first, so the box stops on a line top it can reach and
  // never shows a line's tail at its top, as Isolation's phone Run trace did ("c', command])", R5-07).
  assert.equal(snapToLine(90, [8, 27, 46, 65, 84], 66), 65);
  assert.equal(snapToLine(90, [8, 27, 46, 65, 84]), 84);
  const css = readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8");
  assert.match(css, /\.player-code pre\[data-more="above below"\] \{\n {2}mask-image/);
  const source = readFileSync(new URL("../book/learn/player.mjs", import.meta.url), "utf8");
  assert.match(source, /for \(const box of \[panel, log, el\.querySelector\("\.player-code pre"\)\]\.filter\(Boolean\)\) markEdges\(box\);/);
  assert.match(source, /const to = showLines\(\{ top, bottom: top \+ ran\.offsetHeight, tops, at: pre\.scrollTop, height: pre\.clientHeight,\s+max: pre\.scrollHeight - pre\.clientHeight, fade: CODE_FADE \}\);\s+if \(to !== null\) pre\.scrollTo\(\{ top: to, behavior \}\);/);
  assert.equal(CODE_FADE, 20);
  assert.match(css, /\.player-code pre\[data-more="below"\] \{ mask-image: linear-gradient\(to bottom, black calc\(100% - 20px\), transparent\); \}/);
});

test("the code's box shows the line that ran clear of its faded foot, and again once the box has shrunk (R6-06)", () => {
  // Lines 19px apart from 8; a 178px box that scrolls as far as 300 fades 20px at an edge it holds more past.
  const tops = Array.from({ length: 26 }, (_, i) => 8 + 19 * i);
  const box = { tops, height: 178, max: 300, fade: 20 };
  // Retries' `_sleep(delay)` at event 08: the box shrank from 201 to 178px at scrollTop 50, and the line stood under
  // its foot. It now stands a quarter of the box from the top, on a line's top.
  const line = { top: 8 + 19 * 11, bottom: 8 + 19 * 12 };
  assert.equal(showLines({ ...line, at: 50, ...box }), 179);
  // In view clear of both fades, the box stays; in the foot's fade band, it is not yet in view.
  assert.equal(showLines({ ...line, at: 103, ...box }), null);
  assert.notEqual(showLines({ top: 8 + 19 * 9, bottom: 8 + 19 * 10, at: 0, ...box }), null);
  // At the box's ends the edge holds nothing past it, so it does not fade.
  assert.equal(showLines({ top: 8, bottom: 27, at: 0, ...box }), null);
  // A line taller than the box shows from its start, just under the upper fade.
  assert.equal(showLines({ top: 160, bottom: 400, at: 0, ...box }), 122);
  // The box scrolls again whenever it changes height, as when the note and key point grow.
  const source = readFileSync(new URL("../book/learn/player.mjs", import.meta.url), "utf8");
  assert.match(source, /const codeHeight = new ResizeObserver\(\(\) => \{[\s\S]{0,120}keepRan\("instant"\);\s+\}\);\s+codeHeight\.observe\(el\.querySelector\("\.player-code pre"\)\);/);
});

test("a Run trace's panel names a call whole or breaks it after its bracket, never inside a name (R5-08)", () => {
  const source = readFileSync(new URL("../book/learn/player.mjs", import.meta.url), "utf8");
  assert.match(source, /<code title="\$\{escape\(event\.label\)\}">\$\{\s+trace \? rowLabel\(event\.label\) : escape\(event\.label\)\}<\/code>/);
  assert.equal(rowLabel('expense(member="eli") → amount 310'),
    '<span class="player-call">expense(<wbr>member=&quot;eli&quot;)</span> → amount 310');
  const css = readFileSync(new URL("../book/learn/player.css", import.meta.url), "utf8");
  assert.match(css, /\.player\[data-run-trace\] \.player-now-head code \{[^}]*overflow-wrap: break-word;/);
  assert.doesNotMatch(css, /\.player\[data-run-trace\] \.player-now-head code \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.player\[data-run-trace\] \.player-now-head \.player-call \{ display: inline-block; max-width: 100%; \}/);
});
