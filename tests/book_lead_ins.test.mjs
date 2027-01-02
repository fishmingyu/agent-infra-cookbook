import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { flowMarkup, flowStages, flowState, STREAM_RUN } from "../book/learn/flow.mjs";
import { hasLeadIn, leadIn, leadSections, partLink, takeawaysMarkup } from "../book/learn/lead-ins.mjs";
import { PART_LESSONS, lessonPart, renderRuntimeMap } from "../book/learn/engineering.mjs";
import { HOW } from "../book/learn/search-demo.mjs";
import { plain } from "../book/learn/text.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => curriculum.lessons.find((item) => item.id === id);
const said = (id) => leadSections(id).map((section) => `${section.title} ${section.sub || ""} ${section.text}`).join(" ");

test("lessons open with still sections: a heading, a line beside it if any, and at most two sentences", () => {
  const ids = ["branches", "compaction", "retrieval", "indexes", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities", "sandbox", "injection", "isolation", "program", "async", "mcp-loading", "subagents",
    "handoffs", "coordination", "teams", "remote-agents", "eval", "trajectory", "final-state", "resolved", "tracing",
    "workspace", "testloop", "commands", "checkpoints", "done-check", "planning", "plan-mode", "durable",
    "approvals", "always-on", "layers", "improve", "optimize", "experience", "evolve", "self-edit",
    "recursive"];
  // Shared Budget's two sections, three limits that overspend one job and the allowance that holds it, stand before
  // its figure, which plays the ledger in their words: allowance, ledger and reserve. A stream that breaks off, which
  // the example plays next, stands under Go deeper.
  assert.equal(leadIn("budget", "after"), "");
  assert.deepEqual(["before", "deeper"].map((where) => leadIn("budget", where).split('class="lead-section').length - 1),
    [2, 1]);
  for (const id of ["request", "messages", "system", "loop", "stream", "budget", ...ids]) {
    assert.ok(hasLeadIn(id) && leadIn(id, "before").includes('class="lead-section'), id);
    for (const section of leadSections(id)) {
      // A section that hands the reader the panel under it is a heading and its line, and no more.
      if (section.hands) { assert.ok(section.title && section.sub && !section.text && !section.figure, id); continue; }
      // A section that is its picture alone has no heading: the lesson's title already says what it is.
      if (section.bare) assert.ok(section.figure && !section.title, id);
      // A section with no heading is words alone, with no picture.
      else if (!section.title) assert.ok(section.text && !section.figure && !section.sub, id);
      // The line beside a heading is left out where the sentence under it already says it; one that stands is a line.
      else assert.ok(section.title.length <= 34 && (!section.sub || section.sub.length <= 70), `${id}: ${section.title}`);
      // A section has a sentence only where its heading, the line beside it and its picture leave something
      // unsaid, and then two at most, three where they are short, with the new word marked. A section with neither
      // sentence nor picture is not a section.
      assert.ok(section.text || section.figure, `${id}: ${section.title} says nothing`);
      if (!section.text) continue;
      // Measured as the reader sees it: a link to another lesson counts its words, not its address.
      assert.ok(plain(section.text).length <= 210 && section.text.split(/[.:?] /).length <= 3, `${id}: ${section.title}`);
      assert.ok(section.text.includes("**"), `${id}: ${section.title} marks what matters`);
    }
  }
  // A workbench under a picture is handed to the reader by a heading of its own, as heavy as the workbench: try it.
  // Streaming has no workbench: its figure plays the example's stream.
  const last = leadSections("request").at(-1);
  assert.ok(last.hands && last.title === "Try It" && leadIn("request", "before").includes('class="lead-section is-handover"'));
  assert.ok(!leadSections("stream").some((section) => section.hands));
  // Hooks opens on its figure, whose tabs name the three places.
  assert.equal(leadIn("hooks", "before") + leadIn("hooks", "after"), "");
  // Sessions says its two words, and the figure under it stands the parts, as the first stage's figures do, with
  // no picture of its own over it. The figure then plays the example, so nothing after it says the example again.
  const [stores] = leadSections("sessions");
  assert.equal(leadSections("sessions").length, 1);
  assert.equal(leadIn("sessions", "after"), "");
  assert.ok(stores.text.includes("**Context**") && stores.text.includes("**Session**") && !stores.figure);
  const figure = flowMarkup("sessions");
  for (const name of ["Model Client", "Loop", "Tools", "Context", "Session"])
    assert.ok(figure.includes(`>${name}<`), name);
  // Durable Execution goes on from there, with the crash Sessions leaves open and the journal that mends it: one
  // section, and then its first table. What a second call would cost is said before the crash: an order is a payment.
  const [crash, ...more] = leadSections("durable");
  assert.equal(more.length, 0);
  assert.match(crash.sub, /^When the assistant records order 41, .* is paid$/);
  assert.match(crash.text, /^In \[Sessions\]\(#\/lesson\/sessions\/0\) a call is saved only with its result, so a crash /);
  assert.match(crash.text, / may then pay twice\. A \*\*run journal\*\* saves each call before it runs\.$/);
  // Durable Approvals plays the same order and another, and says who Kim is where it first names her, and why her
  // answer may find the process gone.
  const [waits] = leadSections("approvals");
  assert.match(waits.sub, /^Kim, who approves the payments, /);
  assert.match(waits.text, /^The model asks to record two orders, 41 and 99\. .*the process that asked may have crashed\. /);
});

test("Message History says what the runtime is and who does what in it, by the parts its figure draws", () => {
  // Every later page leans on this table. The Loop builds the request and the Model Client sends it (agent/loop.py,
  // Loop._build and Loop._respond), as lesson 01 says of the Model Client.
  const runtime = leadSections("messages").find((section) => section.figure);
  assert.deepEqual([runtime.title, runtime.sub],
    ["The runtime does this for the app", "It is the code around the model, and this book builds it"]);
  const rows = [...runtime.figure.matchAll(/<tr><th>([^<]+)<\/th><td>([^<]+)<\/td><\/tr>/g)].map(([, ...row]) => row);
  assert.deepEqual(rows, [["Session", "keeps the conversation"],
    ["Context", "decides which messages a request carries"],
    ["Loop", "builds the request from them and hands it to the Model Client"],
    ["Model Client", "sends it to the model and reads the response back"]]);
  for (const [part] of rows) assert.ok(flowMarkup("messages").includes(`>${part}<`), part);
  // The figures of this lesson and the next keep to it in every frame, and say before they play who Ada is.
  for (const id of ["messages", "system"]) {
    flowStages(id).forEach((stage, s) => { for (let f = 0; f < stage.frames; f++) {
      const { caption } = flowState(id, s, f);
      assert.doesNotMatch(caption, /Loop sends|Context (?:builds|loads)/, `${id}: ${caption}`);
    } });
    assert.match(leadSections(id).at(-1).text, /Below, Ada, who uses the app, /, id);
  }
  // The roles its rows carry are said too; a rule is no check, which the lesson that sets rules says beside its idea.
  assert.match(plain(leadSections("messages").at(-1).text),
    /^Each message has a role: user is the person, assistant the model\./);
  assert.match(plain(lesson("system").concepts[0].text),
    /^The model is asked to follow the rules and can miss one\./);
});

test("a lesson defines the words its figure uses before the figure", () => {
  // The system prompt is named, and kept apart from the history, before the figure puts it in front of each request.
  assert.ok(leadIn("system", "before").includes("<strong>system prompt</strong>"));
  assert.match(leadSections("system")[0].text,
    /^The model remembers nothing, so every request carries the rules at its front, .+ It stays out of the history, /);
  // Search Indexes says what an embedder makes on the tab whose scores lean on the word, over the rows it scores.
  assert.ok(HOW.vectors.includes("An **embedder** turns each text into a vector"));
  // The window is what compaction is about, and no earlier lesson teaches it.
  assert.ok(leadIn("compaction", "before").includes("<strong>context window</strong>"));
  // It is counted in tokens, which the section says, with the sizes of real models under its picture.
  assert.ok(leadSections("compaction")[0].text.includes("**tokens**, pieces of words, not characters"));
  // The note gives the range windows span and names no model, whose numbers date.
  assert.match(leadSections("compaction")[0].note, /a hundred thousand tokens to a million/);
  assert.doesNotMatch(leadSections("compaction")[0].note, /GPT|Gemini|Claude/);
  // The window and the request that outgrows it are one section and one picture: three requests on one scale,
  // each message in its role's color, and no row named by a count of turns.
  const [window, compaction] = leadSections("compaction").filter((section) => section.figure?.includes("sf-"));
  assert.deepEqual([window.title, compaction.title], ["Context window", "Compaction"]);
  assert.equal(window.figure.split('class="sf-bar-row"').length - 1, 3);
  assert.ok(window.text.includes("**refused**") && window.figure.includes("is-over"));
  for (const role of ["user", "assistant", "tool"]) assert.ok(window.figure.includes(`sf-seg is-${role}`), role);
  assert.ok(!/\d turns?/.test(window.figure));
  // Compaction is named and placed before its figure uses the word. Every request goes from Session through Context to
  // the Loop; near the window Context has the model write the summary, in a request of its own, as the figure draws it,
  // and the summary goes to Session. So Session and Context stand in both rows of that picture, and the Loop and the
  // Model Client in one each.
  const placed = leadIn("compaction", "before");
  assert.ok(placed.includes("<strong>compaction</strong>") && placed.includes("Session still holds every message"));
  for (const [part, times] of [["Session", 2], ["Context", 2], ["Loop", 1], ["Model Client", 1]])
    assert.equal(placed.split(`</svg>${part}</span>`).length - 1, times, part);
  // A summary made in the background goes in apart from being written: its table says what the runtime does with
  // each way the session can have moved, in the reader's words, not the code's ("publication"). It stands after the
  // idea to keep, which it would delay, and calls what the code names a receipt a record, since the page's receipts
  // are expense receipts: one saved with the summary, in the same transaction (agent/context/publication.py).
  assert.ok(!leadIn("compaction", "after").includes("in the background"));
  const published = leadIn("compaction", "deeper");
  assert.ok(published.includes("a <strong>record</strong> with each summary it adds, in the same transaction, so a restart never adds it twice"));
  assert.ok(!/\breceipt\b/.test(published.replace(/<[^>]+>/g, "")));
  assert.ok(published.includes("<strong>in the background</strong>") && published.includes("<th>The runtime</th>"));
  assert.ok(!/publication/i.test(published.replace(/<[^>]+>/g, "")));
  assert.equal(published.split("<th>").length - 1, 2 + 3);
  // The lesson that builds the Loop names the part, says why it asks again and what ends it; its figure plays the
  // steps of Loop.run, so the section draws none.
  const loop = leadIn("loop", "before");
  const [part] = leadSections("loop");
  assert.ok(part.title === "Loop" && !part.figure && part.text.includes("**answer**"));
  assert.deepEqual(flowStages("loop").map((stage) => stage.name),
    ["Request 1 · tool calls", "Request 2 · tool calls", "Request 3 · the answer"]);
  // Streaming is a picture that keeps moving: pieces from the model, each going on through the Model Client to the
  // Loop as it arrives, as the text shows as it arrives; nothing joins them on the way. Tools has no place in it, and
  // no arrow is named: the motion says it. Both arrows carry the text the figure under it streams, letter for letter,
  // and each piece comes up on the Loop's arrow 1.8 s after it set out, as it leaves the Model Client. The sentence
  // that leads to it says what a reader has without streaming, then what changes; what the picture leaves out, a tool
  // call's pieces waiting in the Model Client, the figure plays.
  const stream = leadIn("stream", "before");
  for (const part of ["Loop", "Model Client"]) assert.ok(stream.includes(`</svg>${part}</span>`), part);
  assert.ok(!stream.includes("</svg>Tools</span>") && !stream.includes("<small>") && !stream.includes("sf-joined"));
  const lanes = stream.split('<span class="sf-lane ').slice(1).map((lane) =>
    [...lane.matchAll(/class="sf-box sf-piece" style="([^"]*)">([^<]*)</g)]);
  assert.equal(lanes.length, 2);
  for (const lane of lanes) assert.equal(lane.map((match) => match[2]).join(""), STREAM_RUN.text.join(""));
  lanes[0].forEach((match, i) => assert.equal(match[1], `--i:${i};animation-delay:${1.8 + i * 0.5}s`));
  lanes[1].forEach((match, i) => assert.equal(match[1], `--i:${i}`));
  assert.match(leadSections("stream")[0].text, /^Without streaming, the screen stays empty.* With it, each \*\*text piece\*\*/);
  assert.ok(stream.indexOf("Without streaming") < stream.indexOf("sf-stream"));
  assert.ok(!/tool call/.test(leadSections("stream")[0].text));
  // The second section says what a data: line is, which the figure under it shows a row for; no section tells the
  // figure over again.
  assert.equal(leadSections("stream").length, 2);
  assert.match(leadSections("stream")[1].text, /lines that start with `data:`/);
  // The first lesson's picture keeps moving too: a request rides one arrow there and a response rides the other
  // back, each named on itself, so no arrow carries a word.
  const trip = leadIn("request", "before");
  assert.ok(trip.includes('class="sf-box sf-there">request<') && trip.includes('class="sf-box sf-back">response<'));
  assert.ok(trip.includes('class="sf-lane is-upright is-there"') && !trip.includes("<small>"));
  // An arrow of such a picture carries a word or two: the figure under it says what travels and why.
  for (const picture of [loop, placed])
    for (const [, name] of picture.matchAll(/<small style="[^"]*">([^<]+)<\/small>/g)) assert.ok(name.split(" ").length <= 2, name);
  // Retrieval names the store it searches after its class, Knowledge; Memory is the list Saved Facts keeps.
  assert.ok(leadIn("retrieval", "before").includes("<strong>Knowledge</strong>"));
  assert.ok(!leadIn("retrieval", "before").includes("<strong>Memory</strong>"));
  assert.ok(leadIn("retrieval", "before").includes("<strong>passages</strong>"));
  // Why search at all: most of what several documents say is unrelated to the question. The picture is about
  // what a request holds, so it has no window and refuses nothing, and both rows carry the text that is needed.
  const [unrelated] = leadSections("retrieval");
  assert.ok(unrelated.title === "Unrelated text" && unrelated.text.includes("**costs tokens**"));
  for (const name of ["handbook.md", "expenses.md", "travel.md"]) assert.ok(unrelated.figure.includes(`data-name="${name}"`), name);
  assert.equal(unrelated.figure.split("sf-seg is-needed").length - 1, 3);  // one in each row, one in the legend
  assert.ok(!unrelated.figure.includes("refused") && !unrelated.figure.includes("is-window"));
  assert.equal(unrelated.figure.split("sf-bar is-open").length - 1, 2);
  // A part names itself on its segment only where its whole name fits, measured in its own font, so on a phone
  // "handbook.md" is never cut to "handbook.m" (R06); a narrower part leaves its name to the legend.
  const code = readFileSync(new URL("../book/learn/lead-ins.mjs", import.meta.url), "utf8");
  // Every name is measured before any is left out, so the picture is laid out once for all of them.
  assert.match(code, /const unnamed = named\.map\(\(segment\) => nameWidth\(segment\) \+ 6 > segment\.clientWidth\);/);
  assert.match(code, /named\.forEach\(\(segment, at\) => segment\.classList\.toggle\("is-unnamed", unnamed\[at\]\)\);/);
  assert.match(code, /const style = getComputedStyle\(segment, "::after"\);/);
  const style = readFileSync(new URL("../book/learn/lead-ins.css", import.meta.url), "utf8");
  assert.match(style, /\.sf-bar > \.sf-seg\.is-unnamed::after \{ visibility: hidden; \}/);
  // Where that part is its row's only one, and nothing else there is named under the bar, it is named under its
  // segment instead, as a narrow part is.
  assert.match(code, /const under = unnamed\.length === 1 && !row\.querySelector\("\.sf-seg\[data-under\]"\);/);
  assert.match(style, /\.sf-bar > \.sf-seg\.is-unnamed\.is-under::after \{\n\s+inset: auto; left: 50%; top: calc\(100% \+ 3px\);/);
  // An abbreviation is spelled out where it first appears.
  // The lesson's own title is the full name and the line beside it gives the letters, so the first section needs
  // no heading: it says what an agent does without a protocol, then what MCP is.
  assert.ok(lesson("mcp").title === "Model Context Protocol" && lesson("mcp").summary.startsWith("MCP: "));
  assert.ok(!leadSections("mcp")[0].title && leadSections("mcp")[0].text.startsWith("Without one protocol, "));
  assert.match(leadIn("mcp", "before"), /<section class="lead-section"><p class="lead-text">Without one protocol, /);
  assert.ok(leadSections("mcp")[0].text.includes("**MCP** is that protocol"));
  assert.ok(said("mcp").includes("MCP server"));
  // The figure under the lesson plays what the MCP Client does, listing a server's tools, adapting them and calling
  // one, so no picture before it plays them first: the section says what MCP is for in words alone.
  assert.deepEqual(flowStages("mcp").map((stage) => stage.name), ["List tools", "Adapt them", "Call one"]);
  assert.ok(!leadSections("mcp")[0].figure && !leadIn("mcp", "before").includes("sf-forms"));
  // The stylesheet draws no glow, halo or head for a line that moves, as in every figure.
  const css = readFileSync(new URL("../book/learn/lead-ins.css", import.meta.url), "utf8");
  assert.ok(!/is-halo|is-aura|is-head|is-light|sf-lit-|sf-head-/.test(css));
  // What a part holds is drawn inside that part, under its mark and name: the tools a request offers and a tool's
  // definition in Tools, saved facts in Memory.
  const inside = (id, at, part) => new RegExp(`<div class="sf-held c-[a-z]+"><h4><svg[^>]*class="part-mark[^>]*>.*?</svg>${part}</h4>`, "s")
    .test(leadSections(id)[at].figure);
  assert.ok(inside("mcp", 1, "Tools") && inside("discovery", 1, "Tools"));
  // Updates & Expiry draws Knowledge once before its figure, which draws the store's keys through the week.
  assert.ok(inside("revisions", 0, "Knowledge") && !leadSections("revisions")[1].figure);
  // Every kind of part a bar is cut into has a color.
  const kinds = new Set([...["compaction", "retrieval", "discovery"].flatMap((id) => leadSections(id))
    .flatMap((section) => [...(section.figure || "").matchAll(/class="sf-seg is-([a-z]+)/g)].map((m) => m[1]))]);
  for (const kind of kinds) assert.ok(css.includes(`.sf-seg.is-${kind}`), `no color for a bar's "${kind}"`);
  // What the model sees is whole tools: the local one and the server's two, each with its name, what it is for
  // and its parameters, and the server's named for where they come from.
  const seen = leadSections("mcp")[1].figure;
  assert.equal(seen.split('class="sf-card"').length - 1, 3);
  for (const name of ["read_file", "mcp__example__word_count", "mcp__example__shout"])
    assert.ok(seen.includes(`<code class="tw-part is-name">${name}</code>`), name);
  assert.equal(seen.split('class="tw-part is-does"').length - 1, 3);
  assert.equal(seen.split('class="tw-part is-takes"').length - 1, 3);
  assert.ok(seen.includes("<small>Local</small>") && seen.split("<small>From the MCP server</small>").length === 3);
  // One word for one thing: the sandbox is never also "isolation".
  assert.ok(leadIn("sandbox", "before").includes("<strong>sandbox</strong>"));
  assert.ok(!/isolation/i.test(["safety", "capabilities", "sandbox"].map((id) => said(id) + lesson(id).takeaway).join(" ")));
  // Each lesson of the unit defines its own control and no other: Approval, then Permissions, then the sandbox.
  assert.ok(leadIn("safety", "before").includes("<strong>Approval</strong>") && !/sandbox|permissions/i.test(said("safety")));
  assert.ok(leadIn("capabilities", "before").includes("<strong>permissions</strong>"));
  // Permissions needs no story of a web page to say what it is: the lesson has no section on prompt injection.
  assert.ok(!/prompt injection/i.test(said("capabilities")));
  assert.ok(said("request").includes("Model Client") && leadIn("request", "before").includes("part-mark"));
  // The Skills section lets the reader open each of its three files: a choice in the tree for each, a file for
  // each laid in one place, and a line for each in the request, inside the system message that is given them.
  const skills = leadIn("skills", "before");
  assert.equal(skills.split('<input type="radio" name="sf-pick"').length - 1, 3);
  assert.equal(skills.split(" checked").length - 1, 1);
  for (const [pick, name] of ["calendar", "expenses", "travel"].entries()) {
    assert.ok(skills.includes(`aria-label="Open ${name}/SKILL.md"`), name);
    assert.ok(new RegExp(`<div data-pick="${pick}"><div class="sf-doc"><h4>${name}/SKILL.md</h4>`).test(skills), name);
    assert.ok(new RegExp(`class="sf-row is-listed" data-pick="${pick}"><span class="sf-name">${name}<`).test(skills), name);
  }
  // What is not drawn is an ellipsis: more skills in the tree, the rest of each message in the request. The note
  // on a file's remaining lines is not one of its lines.
  assert.ok(skills.includes('class="is-more" style="--depth:1">…<') && skills.split("<span>…</span>").length - 1 === 2);
  assert.equal(skills.split('class="is-more">… ').length - 1, 3);
  assert.ok(/class="sf-group"><div class="sf-row"><span class="player-chip actor-runtime">system</.test(skills));
  // Hooks has no still section. Its page opens on its idea, the paragraph that says why a line in the system prompt is
  // not enough and what a hook is, and the line beside its title says what a hook is for, so the two do not say one
  // thing twice.
  assert.ok(!hasLeadIn("hooks") && lesson("hooks").opens === "idea");
  assert.match(lesson("hooks").takeaway, /^The system prompt can say .*, and the model may still change it\. A \*\*hook\*\* is /);
  assert.ok(!/your code|three places/i.test(lesson("hooks").summary));
  assert.deepEqual(curriculum.lessons.filter((item) => item.opens).map((item) => item.id), ["hooks"]);
  // Updates & expiry keeps every row of a key and searches the newest; it does not list facts as Saved facts does.
  assert.ok(["**key**", "**revision**", "a search reads only the **newest**"].every((words) => said("revisions").includes(words)));
});

test("a still figure draws runtime parts as the flow figures do, and carries no code", () => {
  const all = ["request", "loop", "stream", "branches", "compaction", "retrieval", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities", "sandbox"].map((id) => leadIn(id, "before") + leadIn(id, "after")).join("");
  for (const family of ["c-runs", "c-reach"]) assert.ok(all.includes(`sf-part ${family}`), family);
  // Knowledge names a store, as Session and Memory do; what is code is a call on it.
  assert.ok(!/\(\)|SQLite|Knowledge\.|search_knowledge|read_skill|before_request|compact_at/.test(all));
  // The closing table of the unit's last lesson sets the four controls of Hooks and Safety Controls side by side,
  // right after its figure and before its idea to keep, the unit's summary where a reader reaches it in order, and
  // nothing of it stands under Go deeper. Permissions is a hook, so the heading puts the two first: the loop runs the
  // hooks in order, then approval, then the command in its sandbox.
  const table = leadIn("sandbox", "after");
  assert.ok(table.includes("Four controls on a call") && !leadIn("sandbox", "deeper"));
  assert.ok(table.includes("<p>Hooks and permissions check first, approval next, the sandbox last</p>"));
  const capabilities = readFileSync(new URL("../agent/ext/safety/capabilities.py", import.meta.url), "utf8");
  assert.match(capabilities, /^class Capabilities\(Hook\):/m);
  for (const name of ["Hook", "Approval", "Sandbox", "Permissions"]) assert.ok(table.includes(`<th>${name}</th>`), name);
  // Sandbox opens on what its limits change and what they do not: bubblewrap mounts the whole disk read-only and
  // Seatbelt allows every read, so a command in either still reads any file the account can. The idea to keep says so
  // again.
  const source = readFileSync(new URL("../agent/tools/shell/sandbox.py", import.meta.url), "utf8");
  assert.ok(source.includes('"--ro-bind", "/", "/"') && source.includes("(allow file-read*{hidden})"));
  const limits = [...leadIn("sandbox", "before")
    .matchAll(/<tr><th[^>]*>([^<]+)<\/th><td[^>]*>.*?<\/td><td[^>]*>(.*?)<\/td><\/tr>/g)]
    .map(([, can, inside]) => [can, inside.replace(/<[^>]+>/g, "")]);
  assert.deepEqual(limits, [["Write", "only project/ and /tmp"], ["Use the network", "none, unless the app opens it"],
    ["Read", "still any file your account can, keys included"]]);
  const sandbox = curriculum.lessons.find((item) => item.id === "sandbox");
  assert.match(sandbox.takeaway, /It can still \*\*read\*\* your files\.$/);
});

test("every lesson names the part it is about at the top of its page, as a link to that part on the home map", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const map = renderRuntimeMap(pages);
  // One table says which part a lesson is about: the map numbers its parts from it, and a lesson's page reads it.
  assert.ok(!pages.some((lesson) => "part" in lesson), "the curriculum does not say it a second time");
  const numbered = Object.values(PART_LESSONS).flat();
  assert.equal(new Set(numbered).size, numbered.length, "a lesson hangs on one part");
  for (const lesson of pages) {
    const part = lessonPart(lesson);
    assert.ok(part, lesson.id);
    // The link carries the part's mark and name and leads to the home page, which shows where the part is. Outside
    // Agents, a system outside the runtime, has no mark, on the map as here.
    const link = partLink(part), outside = part === "agents";
    assert.ok(link.includes(`href="#/part/${part}"`) && !link.includes("undefined"), lesson.id);
    assert.equal(link.includes("part-mark"), !outside, lesson.id);
    assert.ok((outside ? /class="sf-part is-outside"/ : /class="sf-part c-(runs|data|reach|yours)"/).test(link), lesson.id);
    // The map draws that part, and hangs on it the numbered tab of the lesson or of the first lesson of its unit.
    assert.ok(map.includes(`data-component="${part}"`), part);
    const block = map.slice(map.indexOf(`data-component="${part}"`));
    const tabs = block.slice(0, block.indexOf("data-component=", 20));
    const on = PART_LESSONS[part].includes(lesson.id) ? lesson.id : lesson.parent;
    assert.ok(tabs.includes(`href="#/lesson/${on}/0"`) || PART_LESSONS[part].some((id) => tabs.includes(`href="#/lesson/${id}/0"`)), lesson.id);
  }
  // Every lesson is listed by its part, the second parts of a unit too.
  assert.deepEqual(pages.filter((lesson) => !numbered.includes(lesson.id)).map((lesson) => lesson.id), []);
  assert.deepEqual(["request", "output", "messages", "subagents", "harness"]
    .map((id) => lessonPart(pages.find((lesson) => lesson.id === id))), ["client", "client", "session", "multi", "agents"]);
  // A lesson the table lists is on that part, whatever part the first lesson of its unit is on: the third lesson
  // of the Approval unit is about the Sandbox, though the unit opens on Tools.
  assert.deepEqual(["safety", "capabilities", "sandbox"].map((id) => lessonPart(pages.find((lesson) => lesson.id === id))),
    ["tools", "tools", "sandbox"]);
  assert.equal(lessonPart({ id: "later", parent: "sandbox" }), "sandbox");
});

test("a lesson in the newer form ends on one to three points under The idea to keep, and only a core lesson", () => {
  // A lesson whose concepts stand in its body drops `takeaway` and `concepts`; a core one may end on `takeaways`,
  // points the body has already taught. A deep dive ends on none.
  for (const page of curriculum.lessons.filter((item) => "takeaways" in item)) {
    assert.ok(!("takeaway" in page) && !("concepts" in page), page.id);
    assert.equal(page.path, "core", `${page.id}: only a core lesson has takeaways`);
    assert.ok(page.takeaways.length >= 1 && page.takeaways.length <= 3, page.id);
    for (const point of page.takeaways) assert.ok(plain(point).length <= 120 && point.includes("**"), point);
  }
  // The points stand under the heading of the idea to keep, one to a line, with their marked words semibold; a
  // lesson in the newer form without them ends on nothing.
  const markup = takeawaysMarkup({ takeaways: ["A tool <b> has a **definition**.", "One **call**."] });
  assert.match(markup, /class="keep takeaways"[\s\S]*?<h2 id="keep-title">The idea to keep<\/h2>/);
  assert.deepEqual([...markup.matchAll(/<li>(.*?)<\/li>/g)].map((item) => item[1]),
    ["A tool &lt;b&gt; has a <strong>definition</strong>.", "One <strong>call</strong>."]);
  assert.equal(takeawaysMarkup({}), "");
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /if \(!\("takeaway" in lesson\)\) return takeawaysMarkup\(lesson\);/);
});

test("The Agent Loop says where its loop comes from, and that reasoning is now trained in, from its chapter's sources", () => {
  const [, ...after] = leadSections("loop");
  assert.deepEqual(after.map((section) => section.title), ["ReAct", "Chain of thought"]);
  // They stand under Go deeper, after its two lists, so the loop's own idea is said first, and its headings are h3s
  // under Go deeper's h2.
  assert.equal(leadIn("loop", "after") + leadIn("loop", "end"), "");
  assert.ok(leadIn("loop", "deeper").startsWith('<div class="lead-in is-deeper">'));
  assert.ok(leadIn("loop", "deeper").includes("<h3>ReAct</h3>") && !leadIn("loop", "deeper").includes("<h2>"));
  const page = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const deeper = page.indexOf('${leadIn(lesson.id, "deeper")}');
  assert.ok(page.indexOf("${ideaToKeep(lesson, opensOnIdea(lesson))}") < page.indexOf('${leadIn(lesson.id, "end")}'));
  assert.ok(deeper > page.indexOf('<h2 id="lesson-more-title">Go deeper</h2>')
    && deeper < page.indexOf('<p class="page-report">'));
  const [react, thought] = after;
  // ReAct's text: the model wrote its thoughts and actions, and the one marked line is the observation its script wrote.
  const marked = [...react.figure.matchAll(/<span class="is-listed">([^<]+)<\/span>/g)].map(([, line]) => line);
  assert.ok(marked.length === 1 && marked[0].startsWith("Observation 1: "), marked.join(" | "));
  assert.match(react.figure, /Action 1: add\[2, 3\]/);
  assert.match(react.figure, /Action 4: finish\[14\]/);
  // Chain of thought: the request asks for steps only in 2022; now the steps come back in a field of their own.
  const [asked, trained] = thought.figure.split('class="sf-arrow"');
  assert.ok(asked.includes("Let’s think step by step.") && !trained.includes("step by step"));
  assert.ok(trained.includes('<span class="sf-name">reasoning</span>') && !asked.includes("sf-name"));
  assert.ok(thought.text.includes("**Reasoning models**") && thought.text.includes("unasked"));
  // What is left to the runtime is what it does with reasoning: keep it, pay for it, send it back, and let the app set
  // it. That is not the loop's own idea, so the chapter says it, and the lesson's note keeps the thought that ties it
  // to the loop: a model may think again after each tool result.
  const chapter = readFileSync(new URL("../docs/phase3-agent-loop.md", import.meta.url), "utf8");
  const leaves = chapter.split("What that leaves the harness")[1].split("### Sources")[0];
  for (const point of ["**Where it arrives.**", "**What goes back.**", "**What it costs.**", "**Who sets it.**"])
    assert.ok(leaves.includes(point), point);
  assert.match(thought.note, /think again after each tool result: ReAct’s Thought, now inside the model\./);
  // Every page these sections link to, and every model and year they name, is in the chapter's sources.
  const sources = chapter.split("### Sources")[1];
  const said = after.map((section) => `${section.text} ${section.note}`).join(" ");
  for (const [, href] of said.matchAll(/\]\((https:\/\/[^)]+)\)/g)) assert.ok(sources.includes(href), href);
  for (const name of ["o1", "DeepSeek-R1", "2210.03629", "2201.11903", "2205.11916"])
    assert.ok(sources.includes(name), name);
});
