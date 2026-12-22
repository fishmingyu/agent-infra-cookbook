import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hasLeadIn, leadIn, leadSections, partLink, takeawaysMarkup } from "../book/learn/lead-ins.mjs";
import { PART_LESSONS, lessonPart, renderRuntimeMap } from "../book/learn/engineering.mjs";
import { streamReplayMarkup } from "../book/learn/stream-replay.mjs";
import { plain } from "../book/learn/text.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => curriculum.lessons.find((item) => item.id === id);
const said = (id) => leadSections(id).map((section) => `${section.title} ${section.sub || ""} ${section.text}`).join(" ");

test("lessons open with still sections: a heading, a line beside it if any, and at most two sentences", () => {
  const ids = ["branches", "compaction", "retrieval", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities", "sandbox", "injection", "program", "mcp-loading", "coordination", "teams", "remote-agents",
    "eval", "final-state", "budget", "tracing", "workspace", "testloop", "commands", "checkpoints", "planning", "approvals",
    "always-on", "layers", "experience", "evolve", "self-edit"];
  for (const id of ["request", "loop", "stream", ...ids]) {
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
      // unsaid, and then two at most, with the new word marked. A section with neither sentence nor picture is
      // not a section.
      assert.ok(section.text || section.figure, `${id}: ${section.title} says nothing`);
      if (!section.text) continue;
      // Measured as the reader sees it: a link to another lesson counts its words, not its address.
      assert.ok(plain(section.text).length <= 170 && section.text.split(/[.:] /).length <= 2, `${id}: ${section.title}`);
      assert.ok(section.text.includes("**"), `${id}: ${section.title} marks what matters`);
    }
  }
  // A workbench under a picture is handed to the reader by a heading of its own, as heavy as the workbench: try it.
  // Streaming's panel draws that heading itself, with its switch and Send on the heading's row.
  const last = leadSections("request").at(-1);
  assert.ok(last.hands && last.title === "Try It" && leadIn("request", "before").includes('class="lead-section is-handover"'));
  assert.ok(!leadSections("stream").some((section) => section.hands));
  const panel = streamReplayMarkup();
  assert.ok(panel.indexOf(">Try It</h2>") < panel.indexOf('id="send"') && panel.indexOf('id="send"') < panel.indexOf('class="stream-replay-card"'));
  // Hooks opens on its figure, whose tabs name the three places.
  assert.equal(leadIn("hooks", "before") + leadIn("hooks", "after"), "");
  // Sessions says its two words and stands its parts still before the figure plays: the figure's own parts, and
  // every line between them under the name the figure gives it when something is on it.
  const [stores, resumed] = leadSections("sessions");
  assert.equal(leadSections("sessions").length, 2);
  assert.ok(!resumed.title && !resumed.figure && leadIn("sessions", "after").includes("<strong>1 model request</strong>"));
  assert.ok(stores.text.includes("**Context**") && stores.text.includes("**Session**"));
  for (const name of ["Tools", "Loop", "Context", "Session", "File System"]) assert.ok(stores.figure.includes(`${name}</span>`), name);
  assert.ok(!stores.figure.includes("Model Client"));
  // The block is drawn wide, and turned, its columns as rows, for a phone: the same lines under the same names.
  const names = (form) => [...stores.figure.matchAll(new RegExp(`<small class="is-${form}"[^>]*>([^<]+)</small>`, "g"))]
    .map((match) => match[1]).sort();
  assert.deepEqual(names("wide"), ["call", "load", "result", "save", "use", "write"]);
  assert.deepEqual(names("tall"), names("wide"));
});

test("a lesson defines the words its figure uses before the figure", () => {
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
  // Compaction is named and placed before its figure uses the word: Context does it, through the Model Client,
  // and the summary goes to Session. The same three parts stand in both rows of that picture.
  const placed = leadIn("compaction", "before");
  assert.ok(placed.includes("<strong>compaction</strong>") && placed.includes("Session still holds every message"));
  for (const part of ["Session", "Context", "Model Client"])
    assert.equal(placed.split(`</svg>${part}</span>`).length - 1, 2, part);
  // A summary made in the background goes in apart from being written: its table says what the runtime does with
  // each way the session can have moved, in the reader's words, not the code's ("publication").
  const published = leadIn("compaction", "after");
  assert.ok(published.includes("<strong>in the background</strong>") && published.includes("<th>The runtime</th>"));
  assert.ok(!/publication/i.test(published.replace(/<[^>]+>/g, "")));
  assert.equal(published.split("<th>").length - 1, 2 + 3);
  // The lesson that builds the Loop draws one pass of it: the steps of Loop.run down the Loop, in order, each with
  // the mark of the part that does it but the check, and a card for what each made. Every card hangs on a dashed
  // line but the check's, which leaves the Loop by a solid line marked "no", with the answer; "yes" goes on down.
  const loop = leadIn("loop", "before");
  const steps = [...loop.matchAll(/class="sf-pass-box ([^"]+)">(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g)];
  assert.deepEqual(steps.map((m) => m[2]), ["Build the request", "Ask the model", "Any tool calls?", "Run the calls",
    "Add to messages"]);
  assert.deepEqual(steps.map((m) => m[1]), ["c-runs", "c-reach", "is-check", "c-reach", "c-runs"]);
  assert.equal(loop.split('class="sf-pass-card"').length - 1, steps.length);
  assert.equal(loop.split('class="sf-pass-lead is-exit"').length - 1, 1);
  assert.ok(loop.includes("<small>no</small>") && loop.includes(">yes</small>") && !loop.includes("lead-text"));
  assert.ok(loop.includes("</svg>Loop</h4>") && loop.includes(">You</span>"));
  // Streaming is a picture that keeps moving: pieces from the model, each going on through the Model Client to the
  // Loop as it arrives, as the text shows as it arrives; nothing joins them on the way. Tools has no place in it, and
  // no arrow is named: the motion says it. Both arrows carry the whole reply, letter for letter, and each piece comes
  // up on the Loop's arrow 1.8 s after it set out, as it leaves the Model Client. The sentence under it says what the
  // picture leaves out: a tool call's pieces wait in the Model Client.
  const stream = leadIn("stream", "before");
  for (const part of ["Loop", "Model Client"]) assert.ok(stream.includes(`</svg>${part}</span>`), part);
  assert.ok(!stream.includes("</svg>Tools</span>") && !stream.includes("<small>") && !stream.includes("sf-joined"));
  const lanes = stream.split('<span class="sf-lane ').slice(1).map((lane) =>
    [...lane.matchAll(/class="sf-box sf-piece" style="([^"]*)">([^<]*)</g)]);
  assert.equal(lanes.length, 2);
  for (const lane of lanes) assert.equal(lane.map((match) => match[2]).join(""), "Hello, Ada.");
  lanes[0].forEach((match, i) => assert.equal(match[1], `--i:${i};animation-delay:${1.8 + i * 0.5}s`));
  lanes[1].forEach((match, i) => assert.equal(match[1], `--i:${i}`));
  assert.match(leadSections("stream")[0].text, /\*\*tool call\*\*’s pieces wait in the Model Client/);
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
  assert.match(code, /segment\.classList\.toggle\("is-unnamed", nameWidth\(segment\) \+ 6 > segment\.clientWidth\)/);
  assert.match(code, /const style = getComputedStyle\(segment, "::after"\);/);
  const style = readFileSync(new URL("../book/learn/lead-ins.css", import.meta.url), "utf8");
  assert.match(style, /\.sf-bar > \.sf-seg\.is-unnamed::after \{ visibility: hidden; \}/);
  // Where that part is its row's only one, and nothing else there is named under the bar, it is named under its
  // segment instead, as a narrow part is.
  assert.match(code, /const under = unnamed\.length === 1 && !row\.querySelector\("\.sf-seg\[data-under\]"\);/);
  assert.match(style, /\.sf-bar > \.sf-seg\.is-unnamed\.is-under::after \{\n\s+inset: auto; left: 50%; top: calc\(100% \+ 3px\);/);
  // An abbreviation is spelled out where it first appears.
  // The lesson's own title is the full name and the line beside it gives the letters, so the first section needs
  // no heading: it says what MCP is, and the picture of the parts follows.
  assert.ok(lesson("mcp").title === "Model Context Protocol" && lesson("mcp").summary.startsWith("MCP: "));
  assert.ok(!leadSections("mcp")[0].title && leadSections("mcp")[0].text.startsWith("**MCP** is a protocol"));
  assert.ok(/<section class="lead-section"><p class="lead-text"><strong>MCP<\/strong> is a protocol/.test(leadIn("mcp", "before")));
  assert.ok(said("mcp").includes("MCP server") && leadSections("mcp")[0].figure.includes("MCP Server"));
  // The picture has two forms, Discover and Call, of which the reader shows one. Each is the same four parts
  // joined by a line, and one stream at a time: out, then back. A stream runs round the edge of every part it
  // meets, over it and under it, and it reaches the server. What flows is named in a few plain words, with no
  // name out of the protocol or the code.
  const picture = leadSections("mcp")[0].figure;
  assert.deepEqual([...picture.matchAll(/<input type="radio" name="sf-form" value="\d"[^>]*>([^<]+)</g)].map((m) => m[1]),
    ["Discover", "Call"]);
  // Each form is drawn as a row, and as a column for a phone; the row is read first.
  const [[discover, discoverTall], [call, callTall]] = picture.split(/<div data-pick="\d">/).slice(1)
    .map((form) => form.split('<div class="sf-flowline is-tall"'));
  const streams = (form, which) => [...form.split(`class="sf-run is-${which}"`)[1].split("<mask")[0]
    .matchAll(/class="is-stream" d="([^"]+)"/g)].map((m) => m[1]);
  // Where a stream starts and ends, and how many parts it runs round: a part's edge is two quarter turns a side.
  // The part a stream leaves is not marked: the stream starts at that part's side and marks each part after it.
  const course = (d) => [Number(d.match(/^M(\d+) /)[1]), Number(d.match(/(\d+) \d+V\d+$/)[1]), d.split("Q").length - 1];
  for (const form of [discover, call]) {
    for (const part of ["Loop", "Tools", "MCP Client"]) assert.ok(form.includes(`</svg>${part}</span>`), part);
    // The server's tools are held by the names the model calls them by, mcp__<server>__<tool>; no call is code.
    assert.ok(form.includes(">MCP Server<") && !/tools\/|\(\)/.test(form));
    // One stream out and one back, each drawn over and under the parts, so two lines that part round a part. The
    // stream lies on each part's own border, a pixel inside its box, and is a solid line uncovered along its way.
    for (const which of ["out", "back"]) {
      assert.equal(streams(form, which).length, 2, which);
      assert.equal(form.split(`class="is-reveal is-${which}"`).length - 1, 2, which);
    }
    // Nothing glows, as in every figure: no blurred copy of the line, no halo and no head of light. Nothing along
    // it repeats, so it is no dashed line.
    assert.ok(!/feGaussianBlur|filter=|is-halo|is-aura|is-head|is-spark/.test(form) && !/stroke-dasharray/.test(form));
  }
  // Discover: the MCP Client asks the server, and what comes back passes the client and ends in Tools. The Loop
  // has no hand in it. Call: from the Loop round Tools and the client to the server, and back to the Loop.
  assert.deepEqual(streams(discover, "out").map(course), [[643, 887, 2], [643, 887, 2]]);
  assert.deepEqual(streams(discover, "back").map(course), [[741, 253, 4], [741, 253, 4]]);
  assert.deepEqual(streams(call, "out").map(course), [[155, 887, 6], [155, 887, 6]]);
  assert.deepEqual(streams(call, "back").map(course), [[741, 9, 6], [741, 9, 6]]);
  // Nothing joins the parts until a stream does: no line and no arrow stands there beforehand. A stream draws its
  // own line and lights the head of an arrow at each part it meets, halfway down the part's side.
  for (const form of [discover, call]) {
    assert.ok(!form.includes("is-bed"));
    assert.deepEqual(["out", "back"].map((which) => Number(streams(form, which)[0].match(/^M\d+ (\d+)/)[1])), [62, 62]);
    assert.equal(form.split('class="is-tip"').length - 1, 2);
  }
  const tips = (form, which) => form.split(`class="sf-run is-${which}"`)[1].match(/class="is-tip" d="([^"]+)"/)[1].split("M").length - 1;
  assert.deepEqual([tips(discover, "out"), tips(discover, "back"), tips(call, "out"), tips(call, "back")], [1, 2, 3, 3]);
  // Tools shows what it holds. In Discover it holds the local tool, and the stream that ends in Tools puts the
  // server's two there, one after the other. In Call it holds all three.
  const tools = (form) => [...form.match(/<span class="sf-flow-tools"[^>]*>(.*?)<\/span><\/span>/s)[0]
    .matchAll(/class="player-chip actor-tool( is-new)?"[^>]*>([^<]+)</g)].map((m) => [m[2], Boolean(m[1])]);
  assert.deepEqual(tools(discover), [["read_file", false], ["mcp__example__word_count", true], ["mcp__example__shout", true]]);
  assert.deepEqual(tools(call), [["read_file", false], ["mcp__example__word_count", false], ["mcp__example__shout", false]]);
  // A stream's name comes up with it, one at a time, in the same place over the row.
  for (const form of [discover, call]) assert.equal(new Set([...form.matchAll(/<small class="is-(?:out|back)" style="left:[\d.]+px;top:(\d+)px"/g)].map((m) => m[1])).size, 1);
  assert.ok(discover.includes(">asks for its tools<") && discover.includes(">the tools it offers<"));
  assert.ok(call.includes(">a tool call<") && call.includes(">its result<"));
  assert.ok(discover.includes('class="sf-spot is-idle" style="left:8px') && !call.includes("is-idle"));
  // On a phone the same parts stand in a column at their own size, the stream running down its middle and round each
  // part's two sides: the same streams, the same heads, the same tools and names, and no word scaled down.
  const css = readFileSync(new URL("../book/learn/lead-ins.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width: 600px\) \{\n {2}\.sf-flowline\.is-wide \{ display: none; \}\n {2}\.sf-flowline\.is-tall \{ display: block; \}/);
  // The stream is a solid line of the accent, and the stylesheet draws no glow, halo or head for it.
  assert.match(css, /\.sf-flowline \.is-stream, \.sf-flowline \.is-tip \{ stroke: var\(--accent\); stroke-width: 2; \}/);
  assert.ok(!/is-halo|is-aura|is-head|is-light|sf-lit-|sf-head-/.test(css));
  const down = (d) => [Number(d.match(/^M\d+ (\d+)/)[1]), Number(d.match(/H\d+$/) && d.match(/ (\d+)H\d+$/)[1]), d.split("Q").length - 1];
  assert.deepEqual(streams(discoverTall, "out").map(down), [[303, 391, 2], [303, 391, 2]]);
  assert.deepEqual(streams(discoverTall, "back").map(down), [[349, 113, 4], [349, 113, 4]]);
  assert.deepEqual(streams(callTall, "out").map(down), [[67, 391, 6], [67, 391, 6]]);
  assert.deepEqual(streams(callTall, "back").map(down), [[349, 25, 6], [349, 25, 6]]);
  for (const [wide, tall] of [[discover, discoverTall], [call, callTall]]) {
    assert.deepEqual(tools(tall), tools(wide));
    for (const part of ["Loop", "Tools", "MCP Client"]) assert.ok(tall.includes(`</svg>${part}</span>`), part);
    assert.equal(tall.split('class="is-tip"').length - 1, 2);
    assert.deepEqual([...tall.matchAll(/<small class="is-\w+"[^>]*>([^<]+)</g)].map((m) => m[1]),
      [...wide.matchAll(/<small class="is-\w+"[^>]*>([^<]+)</g)].map((m) => m[1]));
    // Its own ids, so the row's masks never stand in for the column's.
    assert.ok([...tall.matchAll(/id="(sf-flow-[^"]+)"/g)].every((m) => /-tall(-\w+)?$/.test(m[1])));
  }
  // What a part holds is drawn inside that part, under its mark and name: the tools a request offers and a tool's
  // definition in Tools, saved facts in Memory.
  const inside = (id, at, part) => new RegExp(`<div class="sf-held c-[a-z]+"><h4><svg[^>]*class="part-mark[^>]*>.*?</svg>${part}</h4>`, "s")
    .test(leadSections(id)[at].figure);
  assert.ok(inside("mcp", 1, "Tools") && inside("discovery", 1, "Tools"));
  assert.ok(inside("revisions", 0, "Knowledge") && inside("revisions", 1, "Knowledge"));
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
  // Hooks has no still section. Its page opens on its idea, the paragraph that says what a hook is, and the line
  // beside its title says what a hook is for, so the two do not say one thing twice.
  assert.ok(!hasLeadIn("hooks") && lesson("hooks").opens === "idea");
  assert.ok(lesson("hooks").takeaway.startsWith("A **hook** is") && !/your code|three places/i.test(lesson("hooks").summary));
  assert.deepEqual(curriculum.lessons.filter((item) => item.opens).map((item) => item.id), ["hooks"]);
  // Updates & expiry searches Knowledge by key; it does not list facts as Saved facts does.
  assert.ok(said("revisions").includes("**searched**") && said("revisions").includes("**key**"));
});

test("a still figure draws runtime parts as the flow figures do, and carries no code", () => {
  const all = ["request", "loop", "stream", "branches", "compaction", "retrieval", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities", "sandbox"].map((id) => leadIn(id, "before") + leadIn(id, "after")).join("");
  for (const family of ["c-runs", "c-reach"]) assert.ok(all.includes(`sf-part ${family}`), family);
  // Knowledge names a store, as Session and Memory do; what is code is a call on it.
  assert.ok(!/\(\)|SQLite|Knowledge\.|search_knowledge|read_skill|before_request|compact_at/.test(all));
  // The closing table of the unit's last lesson sets the four controls of Hooks and Safety Controls side by side.
  const table = leadIn("sandbox", "after");
  for (const name of ["Hook", "Approval", "Sandbox", "Permissions"]) assert.ok(table.includes(`<th>${name}</th>`), name);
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
    // The link carries the part's mark and name and leads to the home page, which shows where the part is.
    const link = partLink(part);
    assert.ok(link.includes(`href="#/part/${part}"`) && link.includes("part-mark") && !link.includes("undefined"), lesson.id);
    assert.ok(/class="sf-part c-(runs|data|reach|yours)"/.test(link), lesson.id);
    // The map draws that part, and hangs on it the numbered tab of the lesson or of the first lesson of its unit.
    assert.ok(map.includes(`data-component="${part}"`), part);
    const block = map.slice(map.indexOf(`data-component="${part}"`));
    const tabs = block.slice(0, block.indexOf("data-component=", 20));
    const on = PART_LESSONS[part].includes(lesson.id) ? lesson.id : lesson.parent;
    assert.ok(tabs.includes(`href="#/lesson/${on}/0"`) || PART_LESSONS[part].some((id) => tabs.includes(`href="#/lesson/${id}/0"`)), lesson.id);
  }
  // Every lesson is listed by its part, the second parts of a unit too.
  assert.deepEqual(pages.filter((lesson) => !numbered.includes(lesson.id)).map((lesson) => lesson.id), []);
  assert.deepEqual(["request", "output", "messages", "subagents"].map((id) => lessonPart(pages.find((lesson) => lesson.id === id))),
    ["client", "client", "session", "multi"]);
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
  // They stand at the lesson's end, after its idea to keep, so the loop's own idea is said first.
  assert.equal(leadIn("loop", "after"), "");
  assert.ok(leadIn("loop", "end").startsWith('<div class="lead-in is-end">'));
  const page = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.ok(page.indexOf("${ideaToKeep(lesson, opensOnIdea(lesson))}") < page.indexOf('${leadIn(lesson.id, "end")}'));
  assert.ok(page.indexOf('${leadIn(lesson.id, "end")}') > 0);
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
