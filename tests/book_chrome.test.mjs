import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { codeCardMarkup, linesLabel, mergeRanges } from "../book/learn/code-card.mjs";
import { scrollerRole } from "../book/learn/edges.mjs";
import { actorOf } from "../book/learn/film-kit.mjs";
import { events, films } from "../book/learn/films.mjs";
import { flowMarkup } from "../book/learn/flow.mjs";
import { lessonResourcesMarkup, toneColumn } from "../book/learn/lesson-resources.mjs";
import { logMarkup, playerMarkup } from "../book/learn/player.mjs";
import { structuredOutputMarkup } from "../book/learn/structured-output.mjs";
import { chooseTab, tabKey } from "../book/learn/tablist.mjs";
import { PLAY_WORDS, playButton, playState, positionText, timelineMarkup, timelinePlan, transportMarkup }
  from "../book/learn/timeline.mjs";

const learn = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
const curriculum = JSON.parse(learn("curriculum.json"));

test("one tab list owns the keys: the arrows move the choice and wrap, Home and End go to the ends", () => {
  assert.equal(tabKey("ArrowRight", 0, 3), 1);
  assert.equal(tabKey("ArrowRight", 2, 3), 0);
  assert.equal(tabKey("ArrowLeft", 0, 3), 2);
  assert.equal(tabKey("Home", 2, 3), 0);
  assert.equal(tabKey("End", 0, 3), 2);
  assert.equal(tabKey("ArrowDown", 1, 3), null);
  assert.equal(tabKey("Enter", 1, 3), null);
  // The tab chosen is selected and is the list's one stop for Tab.
  const tabs = [0, 1, 2].map(() => ({ attributes: {}, tabIndex: 0, setAttribute(name, value) { this.attributes[name] = value; } }));
  chooseTab(tabs, tabs[1]);
  assert.deepEqual(tabs.map((tab) => [tab.attributes["aria-selected"], tab.tabIndex]), [["false", -1], ["true", 0], ["false", -1]]);
});

test("every tab list in the book is one: its role, one Tab stop, and the helper's keys", () => {
  const lists = {
    request: learn("request.html"),
    code: codeCardMarkup({ id: "loop", example: "uv run python -m examples.04_agent_loop --offline",
      snippets: [{ file: "agent/loop.py", name: "run", line: 1, text: "def run():\n    return 1" }] }),
    output: flowMarkup("output"),
    hooks: flowMarkup("hooks"),
    mcp: flowMarkup("mcp"),
  };
  for (const [name, markup] of Object.entries(lists)) {
    for (const [list] of markup.matchAll(/role="tablist"[\s\S]*?<\/div>/g)) {
      const tabs = list.match(/role="tab"/g) ?? [];
      assert.ok(tabs.length >= 2, name);
      // Exactly one tab is selected, and every other is out of the Tab order.
      assert.equal((list.match(/aria-selected="true"/g) ?? []).length, 1, name);
      assert.equal((list.match(/tabindex="-1"/g) ?? []).length, tabs.length - 1, name);
    }
  }
  // No flow figure is a figure of places now: Structured Output, Hooks and MCP play on a timeline, so none has a tab
  // list, and each stage is a stop named for its figure (`data-scroll-name`, edges.mjs), whose arrows scroll it.
  for (const id of ["output", "hooks", "mcp"]) {
    assert.doesNotMatch(lists[id], /role="tablist"|role="tabpanel"/, id);
    assert.match(lists[id], /<div class="flow-viewport" data-scroll-name="[^"]+">/, id);
  }
  // A flow's arrow keys step the figure, or change its place, from anywhere in it but its stage, which they scroll
  // (R9-01, safety and tools: on a phone they stepped the figure and the stage could not be scrolled by the keyboard).
  assert.match(learn("flow.mjs"), /if \(event\.defaultPrevented \|\| !\["ArrowLeft", "ArrowRight"\]\.includes\(event\.key\)\) return;\n\s+if \(event\.target\.closest\("\.flow-viewport"\)\) return;\n\s+event\.preventDefault\(\);/);
  assert.deepEqual(scrollerRole("", true), { tabindex: "0" });
  // Every script that draws one uses the helper, and none keeps a key handler of its own.
  for (const name of ["request-ui.mjs", "code-card.mjs", "flow.mjs"]) {
    const source = learn(name);
    assert.ok(source.includes('from "./tablist.mjs"') && source.includes("tabList("), name);
    assert.ok(!/ArrowLeft.*Home|"Home"/.test(source.replace(/\/\/.*$/gm, "")) || name === "flow.mjs", name);
  }
});

test("Play, Pause and Replay share one cell, so the clock and the track never move", () => {
  const button = playButton();
  assert.deepEqual([...button.matchAll(/<span data-play="(\w+)">(\w+)<\/span>/g)].map(([, key, word]) => [key, word]),
    Object.entries(PLAY_WORDS));
  assert.match(button, /class="button primary tw-play" data-tw="play" data-state="play"/);
  const fake = { dataset: { state: "play" } };
  playState(fake, "replay");
  assert.equal(fake.dataset.state, "replay");
  const css = learn("stage.css");
  assert.match(css, /\.tw-play > span \{ grid-area: 1 \/ 1; visibility: hidden; \}/);
  for (const state of Object.keys(PLAY_WORDS))
    assert.ok(css.includes(`.tw-play[data-state="${state}"] > [data-play="${state}"]`), state);
  // No figure writes Play's words itself.
  for (const name of ["flow.mjs", "lesson-diagrams.mjs", "player.mjs", "structured-output.mjs"])
    assert.ok(!/textContent = [^;\n]*"(Pause|Replay)"/.test(learn(name)), name);
});

test("every played figure has the one transport: lesson diagrams, flow figures, Tools, films and the output figures", () => {
  const plain = timelineMarkup(timelinePlan([{ name: "Run", frames: 5 }]), 0, { marks: false, step: "event", max: 5 });
  assert.ok(plain.includes("is-plain") && !plain.includes("data-tw-stage") && !plain.includes("flow-time-mark"));
  assert.match(plain, /aria-label="Previous event"[\s\S]*data-tw="play"[\s\S]*aria-label="Next event"[\s\S]*data-timecode/);
  assert.match(plain, /max="5" value="0" step="1"/);
  assert.ok(!transportMarkup({ counter: false }).includes("data-timecode"));
  const figures = {
    tools: flowMarkup("tools"),
    film: playerMarkup("messages"),
    output: structuredOutputMarkup(),
    flow: flowMarkup("approvals"),
    places: flowMarkup("output"),
  };
  for (const [name, markup] of Object.entries(figures)) {
    assert.ok(markup.includes('data-tw="frame-back"') && markup.includes('data-tw="frame-next"'), name);
    assert.ok(markup.includes('class="button primary tw-play"') && markup.includes("data-timecode"), name);
    assert.ok(!/data-p="(toggle|back|next|seek)"|data-output-play|data-tw="(back|next)"|player-progress/.test(markup), name);
  }
  // Tools' four stages are marks on its track, not a row of tabs over the figure.
  assert.equal((figures.tools.match(/data-tw-stage=/g) ?? []).length, 4);
  assert.ok(!figures.tools.includes("tw-stages"));
  // A film counts its events and keeps "shown to the user" beside its plain track.
  assert.match(figures.film, /class="tw-controls flow-timeline is-plain player-controls"[\s\S]*class="player-seen"/);
});

test("a figure's slider says the stage, its sentence and the frame, in a lesson diagram as in a flow figure", () => {
  assert.equal(positionText("Refuse", "The model proposes a command.", 0, 13), "Refuse: The model proposes a command. 1 of 14");
  for (const name of ["flow.mjs", "lesson-diagrams.mjs"])
    assert.match(learn(name), /"aria-valuetext",\s+positionText\(/, name);
});

test("a Run trace keeps each phase heading's row from the phase's first event, so no row already shown moves", () => {
  const run = events("retries", films.retries.defaults);
  const heads = (at) => [...logMarkup(run, at, true).matchAll(/<li class="player-phase( is-later)?" data-phase-from="(\d+)" data-phase-reveal="(\d+)" ?(hidden)?>/g)]
    .map(([, later, from, reveal, hidden]) => ({ later: Boolean(later), from: Number(from), reveal: Number(reveal), hidden: Boolean(hidden) }));
  for (let at = 0; at < run.events.length; at++) {
    for (const head of heads(at)) {
      // The row stands once the phase has begun, and is said only with its last event.
      assert.equal(head.hidden, head.from > at, `${at}: ${head.from}`);
      assert.equal(head.later, head.reveal > at, `${at}: ${head.reveal}`);
    }
  }
  // In a film the heading is said with the phase's first event.
  const film = [...logMarkup(run, 0, false).matchAll(/data-phase-from="(\d+)" data-phase-reveal="(\d+)"/g)];
  assert.ok(film.length === run.phases.length && film.every(([, from, reveal]) => from === reveal));
  // No heading's row is left blank while its phase plays: it says the words before its colon, or the whole of a
  // heading with none, and the whole heading once the phase is done; the two share one cell.
  const layers = events("layers", films.layers.defaults);
  const titles = layers.phases.map((phase) => phase.title);
  assert.ok(titles.some((title) => title.includes(": ")) && titles.some((title) => !title.includes(": ")));
  for (const title of titles) {
    const [lead] = title.split(": ");
    const markup = logMarkup(layers, layers.events.length - 1, true);
    if (lead === title) assert.ok(markup.includes(`>${escapeHtml(title)}</li>`), title);
    else assert.ok(markup.includes(`<span class="player-phase-lead">${escapeHtml(lead)}</span><span class="player-phase-whole">${
      escapeHtml(title)}</span></li>`), title);
  }
  const css = learn("player.css");
  // The page's own `.is-later` keeps a thing's room unseen; a heading that stands faint overrides it.
  assert.match(css, /\.player-phase\.is-later \{[^}]*visibility: visible;/);
  assert.match(learn("styles.css"), /\n\.is-later \{\s+visibility: hidden;/);
  assert.match(css, /\.player-phase\.is-later \.player-phase-whole,\s*\.player-phase:not\(\.is-later\) \.player-phase-lead \{\s+visibility: hidden;/);
  assert.match(css, /\.player-phase > span \{\s+grid-area: 1 \/ 1;/);
});

test("the system role has one color, the runtime's gray, in a chip and in a film's bar", () => {
  assert.equal(actorOf("session", "system"), "runtime");
  assert.equal(actorOf("you", "user"), "you");
  assert.equal(actorOf("session", undefined), "session");
  // The System film draws its rule as a Session part with a system message; the player shows it in the system's gray.
  assert.ok(learn("player.mjs").includes("actorOf(segment.actor, segment.message?.role)"));
  assert.ok(learn("app.mjs").includes("actorOf(row.actor, row.tag)"));
  assert.match(logMarkup({ phases: [{ title: "Rule", events: [0] }], events: [{ phase: 0, actor: "session", tag: "system",
    label: "rule", note: "" }] }, 0, false), /player-chip actor-runtime">system/);
});

test("the code card names a stage's lines once: ranges that touch or overlap are one", () => {
  assert.deepEqual(mergeRanges([[182, 183], [180, 181], [187, 187]]), [[180, 183], [187, 187]]);
  assert.deepEqual(mergeRanges([[3, 8], [5, 6], [9, 9], [12, 14]]), [[3, 9], [12, 14]]);
  assert.equal(linesLabel([[180, 181], [182, 183], [187, 187]]), "lines 180–183, 187");
  assert.equal(linesLabel([[12, 12], [12, 12]]), "line 12");
});

test("a table colors its verdict in the column it names, the last by default", () => {
  const table = { title: "T", columns: ["Trial", "Outcome", "Note"], rows: [["1", "**Passed**", "**fine**"]], rowTones: ["ok"] };
  assert.equal(toneColumn(table), 2);
  assert.equal(toneColumn({ ...table, toneColumn: "Outcome" }), 1);
  assert.throws(() => toneColumn({ ...table, toneColumn: "Verdict" }), /no column named Verdict/);
  const markup = lessonResourcesMarkup({ id: "x", resources: [{ kind: "comparison", ...table, toneColumn: "Outcome" }] });
  // Three columns stack on a phone, so each value carries its column's name; a bold opening is the cell's lead.
  assert.match(markup, /<tr data-tone="ok">[\s\S]*<td data-label="Outcome" data-toned><strong class="cell-lead">Passed<\/strong><\/td>\s*<td data-label="Note"><strong class="cell-lead">fine/);
  // Every toned table in the course names a column it has.
  for (const lesson of curriculum.lessons)
    for (const block of lesson.resources ?? []) if (block.rowTones) assert.ok(toneColumn(block) > 0, lesson.id);
  assert.match(learn("lesson-resources.css"), /tr\[data-tone="ok"\] td\[data-toned\] strong/);
});

test("the interface calls a page a lesson, links on in title case with a drawn arrow, and shows a summary without its stop", () => {
  const app = learn("app.mjs");
  assert.ok(!/Question complete|Next question|Find (a|your next) question|No matching question|Search questions|All questions/.test(app));
  for (const words of ["Mark this lesson complete", "Completed", "Previous lesson", "Next lesson", "Find a lesson", "Find your next lesson", "Search lessons", "All lessons"])
    assert.ok(app.includes(words), words);
  const request = learn("request.html");
  assert.match(request, /Next: Message History <svg class="icon"/);
  // In the book that line gives way to the row every lesson ends on.
  assert.match(app, /querySelector\("\.rq-footer"\)[\s\S]*?footer\.outerHTML = lessonFooter\(curriculum\.introduction\)/);
  // That row: the lesson before (all lessons for the first), the button that marks the lesson complete or says it
  // is, and the lesson after (the course again for the last). Once complete, the next lesson stands out.
  const footer = app.slice(app.indexOf("function lessonFooter("), app.indexOf("\n}\n", app.indexOf("function lessonFooter(")));
  for (const part of ["Previous lesson", "All lessons", 'data-action="finish"', "Completed", "Next lesson", "Review the course", "is-done"])
    assert.ok(footer.includes(part), part);
  // The first lesson's page is drawn from one template, so every render draws its row again for the progress now.
  assert.match(app,
    /function requestPage\(main\) \{[^}]*\.lesson-footer"\)\.outerHTML = lessonFooter\(curriculum\.introduction\)/);
  assert.equal(app.match(/if \(route\.id === "request"\) requestPage\(main\);/g)?.length, 2);
  assert.ok(!app.includes("completion-card") && !app.includes("finishButton"));
  assert.ok(!/completion-(card|symbol|actions)|film-check/.test(learn("styles.css")));
  assert.match(learn("styles.css"), /\.lesson-footer\.is-done \.footer-next \{[^}]*background: var\(--accent-pale\)/);
  assert.ok(!/[→↗]/.test(request));
  // A summary goes through one helper, which drops its closing stop, wherever the interface shows it: under a
  // lesson's title and in search. The learning path on the home page lists the lessons by title alone, as the
  // sidebar does.
  assert.ok(!app.includes("emphasis(lesson.summary)") && (app.match(/summaryOf\(lesson\)/g) ?? []).length === 2);
  const rows = app.indexOf('<div class="path-rows">');
  const path = app.slice(rows, app.indexOf("</section>`,", rows));
  assert.ok(path.includes("${escape(lesson.title)}") && !path.includes("summaryOf") && !path.includes("<p>"));
});

test("the phone's sidebar is inert while closed, search keeps its place and its keys, and the small phone keeps the mark", () => {
  const app = learn("app.mjs");
  // Under 1280px, on a tablet as on a phone, the sidebar is the drawer, so a lesson's column holds its figures.
  assert.ok(app.includes('const drawer = matchMedia("(max-width: 1279px)");'));
  assert.ok(app.includes("sidebar.inert = drawer.matches && !open"));
  assert.ok(app.includes('role="combobox"') && app.includes('role="listbox"') && app.includes("aria-activedescendant"));
  const css = learn("styles.css");
  assert.match(css, /#search-dialog \{[^}]*margin-block: 12dvh auto;/);
  assert.match(css, /\.search-field:focus-within \{[^}]*box-shadow:/);
  // The foot names the keys only where there is a keyboard to press them: a reader who only touches the screen sees
  // no "esc to close", and closes search with the close button at its head.
  assert.match(app, /Search the learning path <span class="search-keys"\n\s+><kbd>esc<\/kbd> to close<\/span>/);
  assert.match(css, /@media \(hover: none\) and \(pointer: coarse\) \{\n {2}\.search-keys \{ display: none; \}\n\}/);
  assert.ok(app.includes('data-action="close-search" aria-label="Close search"'));
  assert.match(css, /\.topbar:has\(\.lesson-crumbs\) \.brand-name \{ display: none; \}/);
  // A key an input method takes, as Enter to keep the letters typed in Pinyin, opens no result and closes nothing.
  assert.match(app, /const isComposing = \(event\) => event\.isComposing \|\| event\.keyCode === 229;/);
  assert.match(app, /if \(event\.target\.id !== "course-search" \|\| isComposing\(event\)\) return;/);
  assert.match(app, /document\.addEventListener\("keydown", \(event\) => \{\n {2}if \(isComposing\(event\)\) return;/);
  assert.ok(app.includes('<span class="brand-name">The Agent Lab'));
});

test("no box round a stop in the header clips, so the crumbs' path keeps its whole ring, and only the stage clips its name", () => {
  const css = learn("styles.css").replace(/\/\*[^]*?\*\//g, "");
  const app = learn("app.mjs");
  // Every rule, at any width, for a box that holds the header's stops: the bar, the crumbs and the actions.
  const holders = /(^|[\s>+~])(\.topbar|\.lesson-crumbs|\.top-actions)$/;
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(",").some((selector) => holders.test(selector.trim())));
  assert.ok(rules.length >= 6, "the bar's, the crumbs' and the actions' rules are found");
  for (const [, selectors, body] of rules)
    assert.doesNotMatch(body, /(^|[;\s])(overflow(-x|-y)?|contain|clip-path)\s*:/, `${selectors.trim()} clips a stop's ring`);
  // The path's link is flush at the crumbs' left edge: a ring 2px out at 2px would be cut there by any clip (R9 G1).
  assert.match(app, /<nav class="lesson-crumbs" aria-label="Breadcrumb">\s*<a href="#\/">Learning path<\/a>/);
  // The stage's name gives way inside its own crumb, which holds no stop.
  assert.match(css, /\.lesson-crumbs > \.lesson-stage \{[^}]*overflow: hidden;/);
  const stage = app.match(/<span class="lesson-stage"[^]*?<\/span\s*><span aria-current/)?.[0] ?? "";
  assert.ok(stage && !stage.includes("<a"), "the stage's crumb holds no link");
});

test("both headers link to the repository in their top-right corner, by GitHub's mark and a name for it", () => {
  const app = learn("app.mjs");
  const request = learn("request.html");
  const path = app.match(/const GITHUB_MARK = \[\n([\s\S]*?)\]\.join\(" "\);/)[1].match(/"([^"]*)"/g)
    .map((piece) => piece.slice(1, -1)).join(" ");
  // The app's header and Talk to an LLM's draw the same mark, filled, in a link named for a screen reader.
  assert.ok(request.includes(`<path d="${path}"/>`));
  assert.match(app, /githubLink = \(\) => html`<a class="icon-button github-link" href="\$\{onGitHub\(\)\}"/);
  assert.match(request, /<a class="icon-button github-link" href="https:\/\/github\.com\/fishmingyu\/agent-infra-cookbook"/);
  for (const page of [app, request]) {
    assert.match(page, /aria-label="Agent Infra Cookbook on GitHub"/);
    assert.match(page, /viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"/);
  }
  // It stands among the top actions, after search in the app and after the theme on Talk to an LLM.
  const actions = app.slice(app.indexOf('<div class="top-actions">'), app.indexOf("</header>"));
  assert.ok(actions.indexOf('data-action="search"') < actions.indexOf("githubLink()"));
  assert.ok(actions.indexOf("githubLink()") < actions.indexOf('data-action="theme"'));
  assert.ok(request.indexOf('class="top-actions"') < request.indexOf("github-link"));
});

test("every lesson ends with a line that opens the reading form, its page filled in with the lesson's address", async () => {
  const { reportPage, SITE, REPOSITORY } = await import("../book/learn/learning-path.mjs");
  const url = new URL(reportPage({ id: "evolve", title: "Evolve a Program" }));
  assert.equal(`${url.origin}${url.pathname}`, `${REPOSITORY}/issues/new`);
  assert.equal(url.searchParams.get("template"), "reading.yml");
  assert.equal(url.searchParams.get("page"), `${SITE}#/lesson/evolve/0`);
  assert.equal(url.searchParams.get("title"), "Reading: Evolve a Program");
  // The form's field is named page, so GitHub fills it from the address.
  assert.match(learn("../../.github/ISSUE_TEMPLATE/reading.yml"), /\n {4}id: page\n/);
  assert.match(learn("app.mjs"), /<p class="page-report">Anything on this page hard to read or use\?\n\s+<a href="\$\{reportPage\(lesson\)\}"/);
});
