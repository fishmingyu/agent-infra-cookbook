import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { engineeringSpec, renderRuntimeMap } from "../book/learn/engineering.mjs";
import { HOOK_PASSES, flowMarkup, flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";
import {
  checkpointLesson,
  lessonNumber,
  migrateProgress,
  nextLesson,
  numberedLessons,
  pathProgress,
  resumeLesson,
  searchFields,
  searchLessons,
  unitPages,
} from "../book/learn/learning-path.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { hasTrace } from "../book/learn/lesson-resources.mjs";
import { events as filmEvents, films } from "../book/learn/films.mjs";
import { plain } from "../book/learn/text.mjs";
import { captionFits } from "./captions.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url)));
const { MARKS } = await import("../book/learn/marks.mjs");

test("search finds a lesson by its stage and by the headings it is read under, title matches first", async () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const { MAP_PARTS, lessonPart } = await import("../book/learn/engineering.mjs");
  const find = (query) => searchLessons(pages, query, (lesson) => searchFields(lesson, curriculum.groups,
    leadSections(lesson.id), MAP_PARTS[lessonPart(lesson)])).map((lesson) => lesson.id);
  // A part's name finds the lessons about that part before those that only mention it: "memory", which the empty
  // search suggests, puts Saved Facts and the other Memory lessons before Message History.
  const memory = find("memory");
  assert.ok(memory.indexOf("memory") < memory.indexOf("messages"), memory.join(" "));
  assert.deepEqual(memory.slice(0, 4).sort(), ["indexes", "memory", "retrieval", "revisions"]);
  // A stage's name finds every lesson in it: "self" finds the six of Self-Improvement, not only the one named so.
  const self = curriculum.lessons.filter((lesson) => lesson.group === "self-improvement").map((lesson) => lesson.id);
  assert.equal(curriculum.groups.find((group) => group.id === "self-improvement").label, "Self-Improvement");
  assert.equal(self.length, 6);
  // The one whose title holds the words comes first, then the rest in the order of the course.
  assert.deepEqual(find("self-improvement"), ["recursive", ...self.filter((id) => id !== "recursive")]);
  for (const id of self) assert.ok(find("self").includes(id), id);
  // A heading inside a lesson finds it, after the lessons whose own title or summary holds the words.
  const tracing = leadSections("tracing").find((section) => section.title === "Span");
  assert.ok(tracing && find("span").includes("tracing"));
  // "check" is in the title of Checkpoints, and in the line beside Sandbox's heading "Four controls on a call":
  // "Hooks and permissions check first, approval next, the sandbox last".
  const found = find("check");
  assert.equal(found[0], "checkpoints");
  assert.ok(leadSections("sandbox").some((section) => section.sub?.startsWith("Hooks and permissions check first")));
  assert.ok(found.includes("sandbox"));
  // Every lesson finds itself by its title, first.
  for (const lesson of pages) assert.equal(find(lesson.title)[0], lesson.id, lesson.title);
  // Words no lesson holds find nothing.
  assert.deepEqual(find("zzqx"), []);
});

// The course in order, a row for each stage: its core lessons, then its deep dives. Self-Improvement ends on a core
// lesson, which every one before it in the stage prepares.
const COURSE = {
  basics: ["messages", "system", "tools", "loop", "stream", "retries", "output"],
  context: ["sessions", "compaction", "caching", "branches", "retrieval", "indexes", "revisions", "memory"],
  extensions: ["hooks", "skills", "mcp"],
  safety: ["safety", "capabilities", "sandbox", "injection", "isolation"],
  coding: ["workspace", "testloop", "commands", "checkpoints", "layers"],
  verification: ["done-check", "planning", "plan-mode"],
  "long-running": ["durable", "approvals", "steering", "always-on"],
  "tools-at-scale": ["discovery", "mcp-loading", "program", "async"],
  "multi-agent": ["subagents", "handoffs", "agent-messages", "coordination"],
  "many-agents": ["swarm", "teams", "architectures", "budget"],
  orchestration: ["remote-agents", "harness", "switch", "workers", "ask", "integrate"],
  evaluation: ["eval", "trajectory", "final-state", "resolved", "tracing"],
  "self-improvement": ["improve", "optimize", "experience", "evolve", "self-edit", "recursive"],
};

test("the course is one line: the next lesson is the next in order, deep dives included", () => {
  const { groups, lessons } = curriculum;
  assert.deepEqual(groups.map((group) => group.id), Object.keys(COURSE));
  for (const [stage, ids] of Object.entries(COURSE)) {
    assert.deepEqual(lessons.filter((lesson) => lesson.group === stage).map((lesson) => lesson.id), ids, stage);
  }
  const order = Object.values(COURSE).flat();
  for (const [at, id] of order.entries()) {
    assert.equal(nextLesson(lessons, lessons.find((lesson) => lesson.id === id))?.id, order[at + 1], id);
  }
});

test("every lesson's page has a body: a panel of its own, its resources, a flow figure or a film", () => {
  // In the order app.mjs tries them; a lesson with none would fall through to a film it does not have.
  const own = ["tools", "stream", "output"];
  for (const lesson of curriculum.lessons)
    assert.ok(own.includes(lesson.id) || lesson.resources || hasFlow(lesson.id) || lesson.id in films, lesson.id);
  // A lesson with resources plays its film as the Run trace. Sharing a Finding compares three designs of other
  // makers, none of which this runtime has to play, and Saved Facts' two figures play its two examples message by
  // message, so neither has a film, and their pages offer no Run trace.
  for (const lesson of curriculum.lessons.filter((item) => item.resources)) {
    assert.equal(lesson.id in films, !["architectures", "memory"].includes(lesson.id), lesson.id);
    assert.equal(hasTrace(lesson), lesson.id in films, lesson.id);
  }
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.match(app, /\$\{hasTrace\(lesson\) \? html`<li>\s*<button type="button" class="more-trace"/);
  assert.match(app, /\$\{hasTrace\(lesson\) \? html`<div class="lesson-run-trace"/);
});

test("progress counts every lesson by its number, and saved ids survive reordering", () => {
  const lessons = curriculum.lessons;
  const progress = { completed: ["messages", "memory", "durable", "messages", "old-id"], last: "retrieval", path: "core" };
  const before = structuredClone(progress);
  // A route saved by an earlier version changes nothing: deep dives count, and resume goes to the last lesson open.
  // Message History is one part of Messages, which counts once System Prompt is done too; minutes count every part.
  assert.deepEqual(pathProgress(lessons, progress), { completed: 2, total: lessons.filter(item => !item.parent).length,
    minutes: lessons.reduce((total, item) => total + item.minutes, 0) });
  assert.equal(pathProgress(lessons, { completed: [...progress.completed, "system"] }).completed, 3);
  assert.equal(resumeLesson(lessons, progress).id, "retrieval");
  assert.deepEqual(progress, before);
  const completed = lessons.map((item) => item.id);
  assert.equal(resumeLesson(lessons, { completed, last: "trajectory" }), undefined);
  assert.equal(resumeLesson(lessons, { completed: completed.filter((id) => id !== "stream"), last: "trajectory" }).id,
    "stream");
});

test("progress saved under a renamed lesson id follows the lesson's content, once", () => {
  const saved = {
    completed: ["messages", "sessions", "context"],
    last: "context",
    notes: { sessions: "what survives a crash" },
    firstTry: { context: true },
    path: "core",
  };
  const moved = migrateProgress(saved);
  assert.deepEqual(moved.completed, ["messages", "sessions", "hooks"]);
  assert.equal(moved.last, "hooks");
  assert.deepEqual(moved.notes, { sessions: "what survives a crash" });
  assert.deepEqual(moved.firstTry, { hooks: true });
  // Progress that is already current keeps a completion of the new "sessions" lesson where it is.
  const later = { ...moved, completed: [...moved.completed, "sessions"] };
  assert.equal(migrateProgress(later), later);
  assert.deepEqual(saved.completed, ["messages", "sessions", "context"]);
  // Both lessons completed under the old ids collapse to one entry each.
  assert.deepEqual(migrateProgress({ completed: ["sessions", "resume"], notes: {}, firstTry: {} }).completed, ["sessions"]);
});

test("the parts of a unit share its number and leave the later numbers alone", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const page = (id) => pages.find((item) => item.id === id);
  const number = (id) => lessonNumber(pages, page(id));
  assert.deepEqual(["request", "messages", "system", "tools", "loop"].map(number), ["01", "02-a", "02-b", "03", "04"]);
  assert.equal(number(pages.at(-1).id), String(pages.filter((item) => !item.parent).length).padStart(2, "0"));
  assert.deepEqual(unitPages(pages, page("system")).map((item) => item.id), ["messages", "system"]);
  assert.deepEqual(unitPages(pages, page("messages")), unitPages(pages, page("system")));
  assert.deepEqual(unitPages(pages, page("tools")), []);
  assert.equal(page("messages").unit, "Messages");
  // A part is still a lesson of its own on the route.
  assert.equal(nextLesson(pages, page("messages"), "core").id, "system");
  const map = renderRuntimeMap(pages);
  // On the map the parts of a unit that hang on one part of the runtime share a tab with the unit's number, as Approval
  // and Permissions do on Tools. One that is alone on its part keeps its letter: two tabs said 02 and opened two pages,
  // and a reader took the number for a mistake (readers of round 1's repairs).
  const tabs = [...map.matchAll(/<a class="e-badge[\s\S]*?<\/a>/g)]
    .map(([tab]) => tab.match(/class="e-text e-badge-text"[^>]*><tspan[^>]*>([^<]+)</)[1]);
  assert.ok(tabs.every((label) => /^\d\d[a-h]?$/.test(label)), tabs.join(" "));
  assert.equal(new Set(tabs).size, tabs.length);
  assert.deepEqual(tabs.filter((label) => /\D|^19/.test(label)).sort(), ["02a", "02b", "19", "19c", "33a", "33b"]);
  assert.ok(map.includes('href="#/lesson/system/0" aria-label="Lesson 02-b: System Prompt"'));
  assert.ok(map.includes('aria-label="Lesson 08: Sessions"') && map.includes('href="#/lesson/sessions/0" aria-label="Lesson 08:'));
  // The regions are named on the map and the parts told apart by color, so neither a runtime part nor an outside system
  // is keyed; a cylinder needs no key to a reader who has met databases, and each line says on the map what it carries.
  assert.ok(!map.includes(">runtime component<") && !map.includes(">external system<") && !map.includes(">storage<"));
  // A part's color says what it does in a run, and the key names the four colors: the loop and the agents beside it,
  // the conversation's data, the parts that reach an outside system, and what the application supplies.
  const colors = Object.fromEntries([...map.matchAll(/class="e-block (c-\w+)[^"]*"[^>]*data-component="(\w+)"/g)]
    .map(([, color = "", id]) => [id, color]));
  assert.deepEqual(colors, { loop: "c-loop", multi: "c-runs", context: "c-data", session: "c-data", memory: "c-data",
    client: "c-reach", tools: "c-reach", mcp: "c-reach", sandbox: "c-reach", interface: "c-yours", hooks: "c-yours",
    provider: "c-outside", world: "c-outside", servers: "c-outside", agents: "c-outside" });
  // Every key is a short noun in lower case, and the keys stand on five equal columns: the loop's lines and the colors,
  // then how a lesson's tab looks and what the stage shown did to a part. It stands outside the map's own drawing.
  const keys = [...map.matchAll(/<li(?: class="is-unseen" aria-hidden="true")? data-key="([^"]+)" style="--row:(\d+);--column:(\d+)"/g)]
    .map(([, label, row, column]) => [label, Number(row), Number(column)]);
  assert.deepEqual(keys, [["agent loop", 1, 1], ["control", 1, 2], ["conversation", 1, 3], ["outside access", 1, 4],
    ["your code", 1, 5], ["core lesson", 2, 1], ["optional lesson", 2, 2], ["completed", 2, 3], ["new part", 2, 4],
    ["changed part", 2, 5]]);
  assert.match(map, /<ul class="map-key" aria-label="Key" style="--key-inset:[\d.]+"/);
  assert.ok(!map.includes("e-legend") && map.indexOf('class="map-key"') > map.indexOf("</svg>"));
});

test("the introduction counts once in progress, including saved completions", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const fresh = { completed: [] };
  // A lesson counts by its number, so the total is the last lesson's number, the one the book shows.
  const { total } = pathProgress(pages, fresh);
  assert.equal(String(total).padStart(2, "0"), lessonNumber(pages, pages.at(-1)).slice(0, 2));
  assert.equal(total, numberedLessons(pages).length);
  assert.equal(pathProgress(pages, fresh).completed, 0);
  assert.equal(resumeLesson(pages, fresh).id, "request");
  const sent = { ...fresh, introDone: true };
  assert.equal(pathProgress(pages, sent).completed, 1);
  assert.equal(resumeLesson(pages, sent).id, "messages");
  // The introduction is done by sending, never by an id among the completions.
  // Message History alone leaves Messages open, so the introduction and Saved Facts are the two.
  const saved = { ...sent, completed: ["messages", "messages", "memory", "request"] };
  assert.equal(pathProgress(pages, saved).completed, 2);
  const allDone = { ...sent, completed: curriculum.lessons.map(lesson => lesson.id) };
  assert.equal(pathProgress(pages, allDone).completed, total);
  assert.equal(resumeLesson(pages, allDone), undefined);
});

test("the thirteen stages have earlier prerequisites and every core prerequisite is a core lesson", () => {
  const { lessons, groups } = curriculum;
  assert.equal(groups.length, 13);
  assert.equal(curriculum.introduction.group, groups[0].id);
  assert.deepEqual(
    [...new Set(lessons.map((lesson) => lesson.group))],
    groups.map((group) => group.id),
  );
  assert.deepEqual(
    lessons.map((lesson) => lesson.group),
    groups.flatMap((group) => lessons.filter((lesson) => lesson.group === group.id).map((lesson) => lesson.group)),
  );
  for (const group of groups) {
    assert.ok(group.label && group.milestone && group.checkpoint);
  }
  // A stage's checkpoint closes its core path, so a reader who skips the deep dives meets every one: Safety's after
  // Prompt Injection, with Sandbox Strength still to come. A stage of deep dives alone shows it on its last lesson.
  for (const group of groups) {
    const stage = lessons.filter((lesson) => lesson.group === group.id);
    const at = checkpointLesson(lessons, group.id);
    if (stage.some((lesson) => lesson.path === "core")) {
      assert.equal(at.path, "core", group.id);
      assert.ok(stage.slice(stage.indexOf(at) + 1).every((lesson) => lesson.path === "deep-dive"), group.id);
    } else assert.equal(at, stage.at(-1), group.id);
  }
  assert.equal(checkpointLesson(lessons, "safety").id, "injection");
  assert.equal(checkpointLesson(lessons, "tools-at-scale").id, "async");
  // A chapter's label is its title, which the "full chapter" link shows; a reference's names what it covers after
  // "API reference · ". One chapter has one label, whichever lessons link it.
  const labels = new Map();
  for (const lesson of [curriculum.introduction, ...lessons]) {
    if (lesson.doc.startsWith("docs/reference/")) assert.match(lesson.referenceLabel, /^API reference · [^·]+$/, lesson.id);
    else assert.doesNotMatch(lesson.referenceLabel, /·|^Phase \d/, lesson.id);
    assert.equal(labels.get(lesson.doc) ?? lesson.referenceLabel, lesson.referenceLabel, lesson.id);
    labels.set(lesson.doc, lesson.referenceLabel);
  }
  for (const [index, lesson] of lessons.entries()) {
    assert.ok(lesson.project && lesson.referenceLabel);
    for (const id of lesson.prerequisites) {
      const before = lessons.findIndex((item) => item.id === id);
      assert.ok(before >= 0 && before < index, `${lesson.id} requires earlier ${id}`);
      if (lesson.path === "core") assert.equal(lessons[before].path, "core");
    }
  }
});

// What each prediction row means in a simulation result, so the stored answers cannot drift from the labs.
test("every lesson names one to five pages from elsewhere: whose it is, its point, and the page", () => {
  // openai.com holds OpenAI's own posts, filed under OpenAI as anthropic.com's are under Anthropic: its account of
  // constrained decoding, which the lesson on structured output plays and no agent's documentation explains, of
  // the Codex loop's cache misses, and of SWE-bench Verified. openai.github.io holds the OpenAI Agents SDK's
  // documentation, which Handoffs reads for the handoff that is a tool, and www.anthropic.com one article: how the
  // agent behind Claude's Research runs subagents in parallel and what that costs, which Agent Swarm reads.
  // huggingface.co holds one post: how an agentic evaluation is built, its grader checked and its rollouts clustered,
  // which the lessons of Evaluation read. blog.cloudflare.com holds the post that named Code Mode, which Programmatic
  // Tools reads.
  // claude.com holds Anthropic's article on the parts around the loop that keep an agent on, which Always-On Agents
  // reads and its chapter sets beside this runtime. blog.crypticsaiyan.me holds the account of building jig, a coding
  // harness, whose four first steps docs/one-file-agent.md follows; its later sections are read by lessons on the same
  // trouble.
  const hosts = ["code.claude.com", "learn.chatgpt.com", "docs.langchain.com", "opencode.ai", "earendil.com",
    "developers.openai.com", "platform.claude.com", "openai.com", "openai.github.io", "www.anthropic.com",
    "huggingface.co", "blog.cloudflare.com", "claude.com", "blog.crypticsaiyan.me",
    // Posts by people who build orchestrators. A post cannot be pinned to a version, so its link is the post.
    "x.com", "www.reddit.com"];
  // Each source has a mark, kept in the repository as logo-<name>.svg. LangSmith, LangChain's platform, takes its mark.
  const marks = { "Claude Code": "claude", "Claude Agent SDK": "claude", Anthropic: "claude", Codex: "openai",
    "OpenAI Agents SDK": "openai", OpenAI: "openai", Pi: "pi",
    "DeepSeek Harness": "deepseek", OpenCode: "opencode", LangChain: "langchain", "LangChain Deep Agents": "langchain",
    LangGraph: "langgraph", LangSmith: "langchain", "Claude API": "claude", "OpenAI API": "openai",
    "Hugging Face": "huggingface", Cloudflare: "cloudflare", Symphony: "openai",
    // A project known by its repository takes the GitHub mark; a post takes its site's.
    "Agent Client Protocol": "github", "Gas Town": "github", "Orchestrator.inc": "github", Orca: "github", Paseo: "github",
    "T3 Code": "github", jig: "github", X: "x", Reddit: "reddit" };
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  for (const [source, mark] of Object.entries(marks)) {
    assert.ok(existsSync(new URL(`../book/learn/logo-${mark}.svg`, import.meta.url)), mark);
    assert.ok(new RegExp(`"?${source}"?: "${mark}"`).test(app), source);
  }
  // The first lesson sends one request, so its pages are the two references that define such a request.
  assert.deepEqual(curriculum.introduction.reading.map((item) => item.source), ["OpenAI API", "Claude API"]);
  assert.equal(curriculum.introduction.readingTitle, "From model providers");
  for (const lesson of [curriculum.introduction, ...curriculum.lessons]) {
    const reading = lesson.reading;
    assert.ok(reading.length >= 1 && reading.length <= 5, lesson.id);
    assert.equal(new Set(reading.map((item) => item.href)).size, reading.length, lesson.id);
    for (const { source, title, note, href } of reading) {
      // The title names the source, then says in a few words what is worth reading there; the note is the page's title.
      assert.ok(source in marks && title.startsWith(`${source}: `) && note, `${lesson.id}: ${title}`);
      const words = title.slice(source.length + 2).split(" ").length;
      assert.ok(words >= 2 && words <= 6, `${lesson.id}: ${title}`);
      const url = new URL(href);
      assert.equal(url.protocol, "https:", href);
      // A file in a repository changes, so its link names the commit that was read.
      if (url.hostname === "github.com") assert.ok(/^\/[^/]+\/[^/]+\/blob\/[0-9a-f]{40}\//.test(url.pathname), href);
      else assert.ok(hosts.includes(url.hostname), href);
    }
    // The lesson's example is a file of this repository, named by the command that runs it.
    assert.ok(/examples\.\d\d_\w+/.test(lesson.example), lesson.id);
  }
});

test("no lesson ends with a review or an ungraded note", () => {
  // Every lesson ends with the button that marks it complete.
  assert.ok(curriculum.lessons.every((lesson) => !lesson.debug && !lesson.recall));
});

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const contains = (outer, a) =>
  a.x >= outer.x && a.y >= outer.y && a.x + a.w <= outer.x + outer.w && a.y + a.h <= outer.y + outer.h;

test("the home map keeps text inside its parts and labels clear of them", () => {
  for (const [name, phone] of [["wide", false], ["phone", true]]) {
    const { layout, box: [x, y, w, h] } = engineeringSpec({ lessons: curriculum.lessons, phone });
    const canvas = { x, y, w, h };
    for (const box of layout.boxes) {
      assert.ok(box.need <= box.h, `${name}: ${box.id} needs ${box.need}px of height, has ${box.h}`);
      assert.ok(box.width <= box.w, `${name}: ${box.id} needs ${Math.ceil(box.width)}px of width, has ${box.w}`);
      assert.ok(contains(canvas, box), `${name}: ${box.id} leaves the canvas`);
      for (const other of layout.boxes)
        assert.ok(other === box || !overlaps(box, other), `${name}: ${box.id}/${other.id}`);
      for (const group of layout.groups)
        assert.ok(box.edge || contains(group, box) || !overlaps(group, box),
          `${name}: ${box.id} straddles ${group.label}`);
      for (const label of layout.labels)
        assert.ok(label.owner === box.id || !overlaps(box, label), `${name}: "${label.text}" covers ${box.id}`);
    }
    layout.labels.forEach((a, i) =>
      layout.labels.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${name}: "${a.text}" / "${b.text}"`)),
    );
    for (const item of [...layout.labels, ...layout.groups])
      assert.ok(contains(canvas, item), `${name}: "${item.text || item.label}" leaves the canvas`);
  }
});

test("the runtime map links every question", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const map = renderRuntimeMap(pages);
  // A later part of a unit may be reached through the unit's one tab, which opens its first part.
  for (const lesson of pages)
    assert.ok([lesson.id, lesson.parent].some((id) => id && map.includes(`href="#/lesson/${id}/0"`)), lesson.id);
});

test("the hooks figure keeps the request on screen at Model Client, and shows what the hook does to it at each place", () => {
  assert.deepEqual(curriculum.lessons.map((lesson) => lesson.id).filter(hasFlow),
    ["messages", "system", "tools", "loop", "stream", "retries", "output", "sessions", "compaction", "caching",
     "branches", "retrieval", "revisions", "memory", "hooks", "skills", "mcp", "safety", "capabilities", "sandbox",
     "injection", "isolation", "workspace", "testloop", "commands", "checkpoints", "layers", "done-check", "planning",
     "plan-mode", "durable", "approvals", "steering", "always-on", "discovery", "mcp-loading", "async", "subagents",
     "handoffs", "agent-messages", "coordination", "swarm", "teams", "budget", "remote-agents", "harness", "switch",
     "workers", "ask", "integrate", "eval", "trajectory", "final-state", "resolved", "tracing", "improve", "optimize",
     "experience", "evolve", "self-edit", "recursive"]);
  const figure = flowMarkup("hooks");
  // Parts are named, and the hook names the three places the loop calls it as agent/loop.py's Hook names its
  // methods, each in the hook where its line reaches it; nothing else drawn is code, and there is no setting to choose.
  for (const name of ["Loop", "Model Client", "Tools", "Hooks"]) assert.ok(figure.includes(`>${name}<`), name);
  const drawn = figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "");
  assert.ok(!/hook\.|\(\)/.test(drawn) && !figure.includes("player-setting"));
  const hook = readFileSync(new URL("../agent/loop.py", import.meta.url), "utf8").match(/^class Hook:[\s\S]*?(?=^\S)/m)[0];
  assert.deepEqual(HOOK_PASSES.map(([, name]) => name), [...hook.matchAll(/^ {4}def (\w+)\(/gm)].map(([, name]) => name));
  assert.deepEqual([...drawn.matchAll(/class="flow-pill is-pass">(\w+)</g)].map(([, name]) => name),
    HOOK_PASSES.map(([, name]) => name));
  // One run on one timeline, as the first stage's figures play: four steps of it, each named for what the hook does.
  const stages = flowStages("hooks");
  assert.deepEqual(stages.map((stage) => stage.name), ["Add a line", "Mask a key", "Refuse a write", "Add it again"]);
  assert.ok(figure.includes("flow-timeline") && !figure.includes("flow-places"));
  // Every part of the runtime carries its mark and the color of its class on the home map; the hook is yours.
  for (const [part, family] of [["loop", "runs"], ["model", "reach"], ["tools", "reach"], ["hooks", "yours"]])
    assert.ok(new RegExp(`class="flow-part[^"]* c-${family}" data-part="${part}"`).test(figure), part);
  // The hook stands between the Loop and the parts it reaches: the request, each call and each result pass it, and
  // the response does not, since a hook has no place there.
  assert.deepEqual([...figure.matchAll(/data-edge-label="([^"]+)"/g)].map((match) => match[1]),
    ["response", "requestOut", "requestOn", "callOut", "callOn", "resultBack", "resultOn"]);
  const all = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) => flowState("hooks", s, frame)));
  // The request's panel is on screen in every frame, so the request never leaves the reader's sight.
  assert.ok(figure.includes('data-part="detailRequest"') && all.every((state) => !state.hide.includes("detailRequest")));
  // Each time Model Client sends the request, the model reads the system prompt with the hook's line, marked.
  const reads = all.filter((state) => state.active.includes("requestOn"));
  assert.equal(reads.length, 2);
  for (const state of reads) {
    assert.ok(state.active.includes("model") && state.active.includes("sysAdded"), state.caption);
    assert.deepEqual([state.things.sysAdded.show, state.things.sysAdded.is, state.things.sys.show], [true, "is-new", false]);
  }
  assert.equal(plain(reads[0].caption), "Model Client sends it, and the model reads the added line.");
  assert.match(figure, /data-thing="sysAdded"[^>]*><div class="flow-line is-basic has-added">[\s\S]*?<span class="is-added">The user prefers short answers\.<\/span>/);
  // Request 2 is built from what was saved, which never held the line: the hook adds it again.
  const second = stages.findIndex((stage) => stage.name === "Add it again");
  const built = flowState("hooks", second, 0);
  assert.deepEqual([built.things.sys.show, built.things.sysAdded.show], [true, false]);
  // The reply and both results stand dashed until request 2 carries them, then as messages it sends.
  const replied = flowState("hooks", 0, stages[0].frames - 1);
  assert.equal(replied.things.calls.is, "is-pending");
  for (const key of ["calls", "masked", "refusal"]) assert.deepEqual([built.things[key].show, built.things[key].is], [true, ""], key);
  // The read reaches Tools through the hook; its result is masked as it comes back through it, before the Loop has it.
  const masking = all.find((state) => state.things.masked.show);
  assert.ok(masking.active.includes("resultBack") && masking.active.includes("hooks"), masking.caption);
  assert.match(figure, /data-thing="masked"[\s\S]*?API_KEY=<span class="flow-hit is-added">\[key masked\]<\/span>/);
  // The write never reaches Tools: the hook's reason goes back as its result, and config.env keeps its key.
  const refusing = all.find((state) => state.things.refusal.show);
  assert.ok(refusing.active.includes("callOut") && !refusing.active.includes("callOn"), refusing.caption);
  assert.match(figure, /data-thing="refusal"[\s\S]*?<span class="flow-hit is-added">config\.env may not be written<\/span>/);
  // Each result names the method that made it, marked as it lands, so a phone that shows the result far under the
  // hook still says which method acted: after_tool masked the key, before_tool refused the write.
  for (const [key, method] of [["masked", "after_tool"], ["refusal", "before_tool"]]) {
    assert.ok(HOOK_PASSES.some(([, name]) => name === method), method);
    assert.match(figure, new RegExp(`data-thing="${key}"[^>]*><div class="flow-line is-basic has-added">[\\s\\S]*?`
      + `<span class="flow-tag is-method is-added">${method}</span></div>`), key);
  }
  assert.ok(all.every((state) => state.things.file.show));
  assert.match(figure, /data-thing="file"[^>]*><div class="flow-line is-basic"><span class="flow-source">config\.env<\/span><span class="flow-said-lines"><span>API_KEY=sk-live-1234<\/span>/);
  // The figure keeps no log: a hook need not record anything.
  assert.ok(!figure.includes("flow-log"));
});

// Approval, Permissions and Sandbox are three lessons with one picture that grows: each adds its control to the
// picture of the lesson before, and what two of them share stands at the same place in both.
const controlBoxes = (id) => {
  const figure = flowMarkup(id).replace(/\s+/g, " ");
  return (part) => figure.match(new RegExp(`data-part="${part}"[^>]*left:(\\d+)px;top:(\\d+)px;width:(\\d+)px;height:(\\d+)px`))?.slice(1).map(Number);
};
const within = ([x, y, w, h], [X, Y, W, H]) => x >= X && y >= Y && x + w <= X + W && y + h <= Y + H;
const controlFrames = (id) => flowStages(id).map((stage, s) => [...Array(stage.frames).keys()].map((frame) => flowState(id, s, frame)));

test("the three control figures are one picture that grows by a control a lesson", () => {
  const has = (id, name) => flowMarkup(id).includes(`>${name}<`);
  const controls = ["Approval", "Permissions", "Sandbox"];
  assert.deepEqual(["safety", "capabilities", "sandbox"].map((id) => controls.filter((name) => has(id, name))),
    [["Approval"], ["Approval", "Permissions"], ["Approval", "Permissions", "Sandbox"]]);
  assert.deepEqual(["safety", "capabilities", "sandbox"].map((id) => ["User", "App"].filter((name) => has(id, name))),
    [["User"], ["User", "App"], ["User", "App"]]);
  for (const id of ["safety", "capabilities", "sandbox"]) {
    const figure = flowMarkup(id);
    for (const name of ["Loop", "Tools", "project/", "~/.ssh/"]) assert.ok(has(id, name), `${id}: ${name}`);
    // The tool goes by the name the model calls it, run_command, as every page names it; no other code name, no
    // setting, no numbered control, no page of the web and nothing that says "you".
    assert.ok(figure.includes(">run_command<"), id);
    assert.ok(!/needs_approval|principal|rule\(|\(\)|Web Page/.test(figure) && !figure.includes("player-setting"), id);
    assert.ok(!figure.includes("flow-gate") && figure.includes("flow-timeline"), id);
    assert.deepEqual([...figure.matchAll(/class="flow-wire-name"[^>]*>([^<]+)</g)].map((match) => match[1]),
      ["tool call", "result", "write", "write", ...(id === "sandbox" ? ["read"] : [])], id);
    assert.ok(controlFrames(id).flat().every((state) => captionFits(state.caption) && !/\byou\b|approver/i.test(state.caption)), id);
  }
  // What two lessons share stands at one place: the gate, the user above it, the Loop, the tool and the files.
  const [first, second, third] = ["safety", "capabilities", "sandbox"].map(controlBoxes);
  for (const part of ["approval", "user", "loop", "process", "project", "home"]) {
    assert.deepEqual(first(part), second(part), part);
    assert.deepEqual(second(part), third(part), part);
  }
  for (const part of ["permissions", "app", "tools"]) assert.deepEqual(second(part), third(part), part);
  // Both gates are inside Tools, where a call arrives, Permissions in front of Approval; whoever decides at a
  // gate stands outside the runtime, above it. The sandbox is around neither Tools nor the Loop.
  const [tools, approval, permissions, user, app, sandbox, loop, process] =
    ["tools", "approval", "permissions", "user", "app", "sandbox", "loop", "process"].map(third);
  assert.ok(within(approval, tools) && within(permissions, tools) && permissions[0] + permissions[2] <= approval[0]);
  assert.equal(permissions[0] - tools[0], 14, "the first gate is at the entrance of Tools");
  assert.ok(within(first("approval"), first("tools")) && first("approval")[0] - first("tools")[0] === 14);
  for (const [who, gate] of [[user, approval], [app, permissions]]) {
    assert.ok(who[1] + who[3] < tools[1] && !within(who, tools));
    assert.equal(who[0] + who[2] / 2, gate[0] + gate[2] / 2, "who decides stands over the gate");
  }
  assert.ok(sandbox[0] >= tools[0] + tools[2] && !within(tools, sandbox) && !within(loop, sandbox));
  // The command runs in a place of its own in every lesson, between Tools and the folders, so nothing points
  // at an empty space; the sandbox, where there is one, is drawn around that place.
  for (const boxes of [first, second, third]) assert.ok(boxes("process")[0] >= boxes("tools")[0] + boxes("tools")[2]);
  assert.ok(within(process, sandbox) && process[0] - sandbox[0] === 10);
  assert.ok(!first("sandbox") && !second("sandbox"));
  // The place a command runs in says so while nothing runs there, and stops saying it when a command starts.
  for (const id of ["safety", "capabilities", "sandbox"])
    for (const state of controlFrames(id).flat())
      assert.notEqual(state.things.idle.show, state.things.script.show && state.things.script.at[0] > 734, `${id}: ${state.caption}`);
  // A folder shows a file it already holds, so it reads as a folder before anything is written to it.
  for (const id of ["safety", "capabilities", "sandbox"])
    for (const name of ["setup.sh", "id_ed25519"]) assert.ok(flowMarkup(id).includes(`flow-pill is-there">${name}<`), `${id}: ${name}`);
  // The lines a write travels, and their names, are not there until the command writes. A write the sandbox stops
  // sets off along the line to ~/.ssh/; once stopped, its line ends at the sandbox's wall, with a bar across it.
  for (const id of ["safety", "capabilities", "sandbox"]) {
    const states = controlFrames(id).flat();
    assert.ok(["writes-in", "writes-out"].every((line) => states[0].hide.includes(line)), id);
    const stopped = (state) => state.things.outside.show && state.things.outside.is === "is-stopped";
    for (const state of states) {
      assert.equal(state.hide.includes("writes-in"), !state.things.inside.show, `${id}: writes-in: ${state.caption}`);
      assert.equal(state.hide.includes("writes-out"), !state.things.outside.show || stopped(state),
        `${id}: writes-out: ${state.caption}`);
      if (id === "sandbox") {
        assert.equal(state.hide.includes("writes-stopped"), !stopped(state), state.caption);
        // What a command reads comes in on a line of its own, there only while the key it reads shows.
        assert.equal(state.hide.includes("reads"), !state.things.key.show, state.caption);
      }
    }
    const stub = flowMarkup(id).match(/<path\s+d="([^"]+)" data-of="writes-stopped"\/>/);
    assert.equal(Boolean(stub), id === "sandbox", id);
    if (stub) {
      // It runs from where the stopped write rests to the wall, and stops there: the bar stands on the wall.
      const [, from, y, wall] = stub[1].match(/^M(\d+) (\d+)H(\d+)M\3 /).map(Number);
      const rest = states.find(stopped).things.outside.at;
      assert.equal(wall, third("sandbox")[0] + third("sandbox")[2]);
      assert.ok(from > rest[0] && from < wall && y === rest[1], stub[1]);
    }
  }
  // One grid: the main row shares a bottom, Tools and the command's place a top, and the two gates are one size.
  assert.deepEqual([loop, tools, process].map(([, y, , h]) => y + h), [284, 284, 284]);
  assert.equal(tools[1], process[1]);
  assert.deepEqual(approval.slice(1), permissions.slice(1));
});

// What a control figure's panels hold: Context's rows, setup.sh's two lines and the rule's rows, each a thing of its
// own, under the picture.
const inside = (box) => (state, key) => state.things[key].show && within([...state.things[key].at, 0, 0], box);
const named = (states, pattern) => states.find((state) => pattern.test(plain(state.caption)));

test("the approval figure refuses one command, lets one through, and shows what the user could not see", () => {
  assert.deepEqual(flowStages("safety").map((stage) => stage.name), ["Reject", "Allow", "Run the script"]);
  const box = controlBoxes("safety"), [refuse, allow, run] = controlFrames("safety");
  const gate = box("approval"), inContext = inside(box("context"));
  // The command whose text shows the harm is refused inside the gate, never starts, and the model is told.
  // The user's no stands in the gate, under the call, and the rejection then takes its place there.
  const answered = refuse.filter((state) => state.things.say.show);
  assert.deepEqual(answered.map((state) => state.things.say.is), ["is-no"]);
  assert.ok(within([...answered[0].things.say.at, 0, 0], gate));
  assert.ok(refuse.filter((state) => state.things.plain.show).every((state) => state.things.plain.at[0] < gate[0] + gate[2]));
  // Why this call is put to the user: the app has marked run_command, as the lesson's opening says it does.
  assert.ok(refuse.some((state) => state.things.rejected.show));
  assert.ok(refuse.some((state) =>
    /^run_command is marked as needing approval, so Approval asks the user\./.test(plain(state.caption))));
  // The rejection goes back into the Loop, which adds it to Context: the model reads it there, under the call.
  const told = refuse.at(-1), loop = box("loop");
  assert.ok(!told.things.rejected.show && within([...told.things.rejected.at, 0, 0], loop),
    "the Loop takes the rejection");
  assert.ok(inContext(told, "plainCall") && inContext(told, "rejection") && told.things.rejection.is === "is-stopped");
  assert.ok(told.active.includes("context") && told.things.plainCall.at[1] < told.things.rejection.at[1]);
  // The one whose text hides it is let through and starts, with no sandbox in this lesson's picture: setup.sh's two
  // lines run, each lit as the frame that names it, and only then, and both writes land, the one outside the project
  // too.
  assert.deepEqual(allow.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  assert.deepEqual(named(run, /^The command starts: sh runs setup\.sh/).things.line1.is, "is-active");
  const first = named(run, /^Line 1 writes setup\.md/);
  assert.deepEqual([first.things.line1.is, first.things.line2.is], ["is-done is-active", ""]);
  const second = named(run, /^Line 2 writes \.\.\/\.ssh\/config/);
  assert.deepEqual([second.things.line1.is, second.things.line2.is, second.things.outside.is],
    ["is-done", "is-breach is-active", "is-breach"]);
  const ended = run[run.indexOf(second) + 1];
  assert.equal(ended.things.line2.is, "is-breach");
  // The command says it has ended as its exit code shows, beside run_command, which started it; the code is on its
  // way to the Loop only in the frame after.
  assert.match(plain(ended.caption), /the command ends with exit code 0\.$/);
  assert.deepEqual(run.map((state) => state.things.ended.show), run.map((_, n) => n >= run.indexOf(ended)));
  assert.deepEqual(run.filter((state) => state.things.exited.show), [ended]);
  assert.ok(within([...ended.things.exited.at, 0, 0], box("tools")) && ended.things.exited.at[0] > gate[0] + gate[2]);
  assert.ok(within([...run[run.indexOf(ended) + 1].things.exited.at, 0, 0], loop), "the Loop takes the exit code");
  const end = run.at(-1).things;
  assert.ok(end.script.at[0] > box("tools")[0] + box("tools")[2]);
  assert.deepEqual([end.inside.is, end.outside.is], ["is-landed", "is-breach"]);
  assert.ok(end.outside.at[0] > box("home")[0], "nothing stopped the write outside the project");
  // The last frame sets what the user read beside what ran: the call in Context, and the script's two lines.
  assert.deepEqual([end.scriptCall.is, run.at(-1).about], ["is-read", ["scriptCall", "setup"]]);
  assert.deepEqual([end.line1.is, end.line2.is], ["is-done is-active", "is-breach is-active"]);
  assert.ok(["plainCall", "rejection", "scriptCall", "exit"].every((key) => inContext(run.at(-1), key)));
});

test("the permissions figure refuses a call outside the rule before anyone is asked, and passes one inside it on", () => {
  assert.deepEqual(flowStages("capabilities").map((stage) => stage.name),
    ["Set permissions", "Refuse", "Pass", "Run the script"]);
  const box = controlBoxes("capabilities"), [set, refuse, pass, run] = controlFrames("capabilities");
  const [first, second] = [box("permissions"), box("approval")];
  const inRule = inside(box("checks"));
  // The rule comes from the application, stands beside it, and is there for the rest of the run.
  assert.deepEqual(set.map((state) => state.things.rule.show), [false, true, true]);
  assert.ok([...refuse, ...pass, ...run].every((state) => state.things.rule.show));
  assert.ok(set.at(-1).things.rule.at[1] < box("tools")[1]);
  // A call outside the rule stops in the first gate. Nobody is asked, and the model is told.
  assert.ok(refuse.filter((state) => state.things.other.show).every((state) => state.things.other.at[0] < first[0] + first[2]));
  assert.ok(refuse.some((state) => state.things.other.is === "is-stopped") && refuse.some((state) => state.things.refused.show));
  assert.ok(refuse.every((state) => !state.things.say.show));
  // A call inside it passes the first gate and is still put to the user at the second.
  const through = pass.filter((state) => state.things.script.show).map((state) => state.things.script.at[0]);
  assert.ok(through.some((x) => x > first[0] && x < first[0] + first[2]) && through.some((x) => x > second[0] && x < second[0] + second[2]));
  assert.deepEqual(pass.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  // The rule decides as each call reaches Permissions: its row lands in the rule's table, new, in that frame, and
  // Decided by says the rule decided, from then until the next call is proposed.
  const decisions = [[refuse, "other", "check1", "a rule: no"], [pass, "script", "check2", "a rule: yes"]];
  for (const [states, card, row, decided] of decisions) {
    const at = states.findIndex((state) => state.things[card].show && state.gate === "permissions"
      && within([...state.things[card].at, 0, 0], first));
    assert.ok(at > 0 && !inRule(states[at - 1], row) && inRule(states[at], row), row);
    assert.deepEqual([states[at].things[row].is, states[at].metrics.decided], ["is-new", [decided]], row);
    assert.ok(states.slice(at).every((state) => state.metrics.decided[0] !== "—"), row);
  }
  // What the command then writes no rule has seen either: with no sandbox yet, both writes land, line 2's outside.
  assert.deepEqual([run.at(-1).things.inside.is, run.at(-1).things.outside.is], ["is-landed", "is-breach"]);
  assert.deepEqual([run.at(-1).things.line1.is, run.at(-1).things.line2.is],
    ["is-done is-active", "is-breach is-active"]);
  assert.deepEqual([run.at(-1).things.check2.is, run.at(-1).about], ["is-read", ["check2", "setup"]]);
});

test("the sandbox figure passes a command through both gates and stops its write outside the project", () => {
  assert.deepEqual(flowStages("sandbox").map((stage) => stage.name),
    ["Start the command", "Limit its writes", "Tell the model", "Let it read"]);
  const box = controlBoxes("sandbox"), [start, stay, tell, read] = controlFrames("sandbox");
  const sandbox = box("sandbox"), inContext = inside(box("context"));
  // The same command as the lesson before, through the same two gates, and then into the sandbox. In a sandbox
  // run_command needs no approval, as examples/08_safety.py --sandbox shows, so the second gate asks nobody.
  assert.ok([...start, ...stay, ...tell].every((state) => !state.things.say.show));
  assert.deepEqual(start.filter((state) => state.gate).map((state) => state.gate), ["permissions", "approval", "sandbox"]);
  assert.deepEqual(start.find((state) => state.gate === "permissions").metrics.decided, ["a rule: yes"]);
  assert.deepEqual(start.find((state) => state.gate === "approval").metrics.decided, ["a rule; nobody asked"]);
  assert.ok(start.at(-1).things.script.at[0] > sandbox[0] && start.at(-1).things.script.at[0] < sandbox[0] + sandbox[2]);
  // The write inside the project lands; the one outside stops within the sandbox, and line 2 with it.
  assert.ok(stay.every((state) => state.things.script.show && !state.things.say.show));
  const reached = stay.at(-1).things;
  assert.deepEqual([reached.inside.is, reached.inside.at[0] > box("project")[0]], ["is-landed", true]);
  assert.deepEqual([reached.outside.is, reached.outside.at[0] < sandbox[0] + sandbox[2]], ["is-stopped", true]);
  // Each line is lit while the frames name it: line 1 as its write lands, line 2 as its write sets off and stops.
  assert.deepEqual(stay.map(({ things }) => [things.line1.is, things.line2.is]),
    [["is-done is-active", ""], ["is-done", "is-active"], ["is-done", "is-stopped is-active"]]);
  assert.equal(tell[0].things.line2.is, "is-stopped");
  // Why, as bubblewrap mounts it (Bubblewrap.wrap): the root read-only, then a fresh /tmp and the workspace writable.
  assert.match(plain(stay.at(-1).caption), /outside project\/, only \/tmp is writable/);
  // sh exits 2, and the model is told why: the result's row, with its stderr, lands in Context last.
  assert.ok(tell.some((state) => state.things.failed.show));
  assert.ok(!inContext(tell.at(-2), "exit") && inContext(tell.at(-1), "exit"));
  assert.equal(tell.at(-1).things.exit.is, "is-stopped");
  assert.match(flowMarkup("sandbox"),
    /data-thing="exit">[\s\S]*?<span class="flow-hit is-reason">setup\.sh: 2: cannot create/);
  // What the sandbox does not limit is the last step, a what-if, the only one: bubblewrap and Seatbelt leave every file
  // readable (Bubblewrap.wrap, seatbelt_profile), so the key comes into the command's place along a line from ~/.ssh/.
  assert.deepEqual([...start, ...stay, ...tell, ...read].map(({ tag }) => tag),
    [...start, ...stay, ...tell].map(() => "").concat("whatif"));
  const [unlimited] = read;
  assert.match(plain(unlimited.caption), /^If setup\.sh read the key id_ed25519, the sandbox would let it\./);
  assert.match(plain(unlimited.caption), /With no network, it could not send the key out\.$/);
  assert.ok(unlimited.things.key.show && within([...unlimited.things.key.at, 0, 0], box("process")));
  assert.ok(within([...tell.at(-1).things.key.at, 0, 0], box("home")), "the key comes out of its folder");
  assert.ok(!unlimited.things.outside.show && !unlimited.things.ended.show);
});

test("the MCP figure lists a server's tools, adapts them for Tools, offers them and passes a call on under its own name", () => {
  const figure = flowMarkup("mcp");
  for (const name of ["Model Client", "Loop", "Tools", "MCP Client", "MCP Server"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/servers\.|update\(|\(\)/.test(figure) && !figure.includes("player-setting"));
  // Listing, adapting and calling are steps of one run, on one timeline.
  const stages = flowStages("mcp");
  assert.deepEqual(stages.map((stage) => stage.name), ["List tools", "Adapt them", "Call one"]);
  assert.ok(figure.includes("flow-timeline") && !figure.includes("flow-places"));
  const all = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name,
    ...flowState("mcp", s, frame) })));
  const first = (key) => all.findIndex((state) => state.things[key].show);
  // MCP Client asks with tools/list before the server lists anything, and Tools holds the tools only once the client
  // has them, by the names it gives them.
  assert.ok(first("wList") < first("wListed") && first("wListed") < first("count"));
  assert.equal(all[first("count")].stage, "Adapt them");
  assert.ok(all[first("count")].active.includes("offer"));
  // The name and the description the client adds are what is marked, the server's name in both.
  const rowOf = (key) => figure.match(new RegExp(`data-thing="${key}"[\\s\\S]*?</div></div>`))[0];
  const hits = (key) => [...rowOf(key).matchAll(/<span class="flow-hit is-added">([^<]+)<\/span>/g)].map((match) => match[1]);
  for (const key of ["count", "shoutPlain"]) assert.deepEqual(hits(key), ["mcp__example__", "(MCP server example)"], key);
  // shout asks first; word_count, which the server marks read-only, does not. Once shout takes its tag, the tag is
  // what its row marks, not the name the frames before marked.
  // Each tag is a pill in the tone of what a call does: shout's in the caution color, word_count's in the success
  // color.
  assert.ok(/data-thing="shout"[\s\S]*?<span class="flow-tag is-asks is-added">asks first<\/span>/.test(figure));
  assert.ok(/data-thing="countOnce"[\s\S]*?<span class="flow-tag is-runs is-added">runs at once<\/span>/.test(figure));
  assert.deepEqual([hits("shout"), hits("countOnce")], [[], []]);
  assert.ok(!figure.match(/data-thing="count"[\s\S]*?<\/div><\/div>/)[0].includes("flow-tag"));
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  const tag = (kind, tone) => `.flow[data-flow="mcp"] .flow-line.is-basic .flow-tag.is-${kind} { background: var(--${
    tone}-pale); color: var(--${tone}); }`;
  assert.ok(css.includes(tag("asks", "warn")) && css.includes(tag("runs", "ok")));
  // shout stands untagged until the frame that says why it asks first, after the one that says the app trusts the
  // server, as examples/11_mcp.py does with trusted=True.
  assert.ok(!figure.match(/data-thing="shoutPlain"[\s\S]*?<\/div><\/div>/)[0].includes("flow-tag"));
  const tagged = first("shout");
  assert.ok(plain(all[tagged].caption).startsWith("The server left shout unmarked, so the app asks the user before it runs."));
  // Its marks clear as a request offers the two tools, both rows lit alike. The read-only hint that says why stays
  // marked from the frame before, beside the tag.
  assert.deepEqual([all[tagged].things.shout.is, all[tagged + 1].things.shout.is], ["is-new", ""]);
  assert.deepEqual([all[tagged - 1].things.wMarked.is, all[tagged].things.wMarked.is], ["is-new", "is-new"]);
  assert.match(rowOf("wMarked"), /<span class="flow-hit is-added">readOnlyHint: true<\/span>/);
  assert.equal(plain(all[tagged - 1].caption), "The app trusts this server: a tool marked read-only runs at once.");
  // word_count takes its tag in that frame, so the two tags stand side by side as shout takes its own.
  assert.equal(first("countOnce"), tagged - 1);
  assert.deepEqual([all[tagged - 1].things.countOnce.is, all[tagged].things.countOnce.is], ["is-new", ""]);
  assert.ok(all[tagged - 1].active.includes("countOnce") && !all[tagged - 1].things.count.show);
  assert.ok(all.slice(tagged).every((state) => state.things.countOnce.show && !state.things.count.show));
  assert.ok(all.slice(first("count"), tagged).every((state) => state.things.shoutPlain.show));
  // The call: the user asks and a request offers both tools, the model writes the call by Tools' name, MCP Client sends
  // it under the tool's own, the server's result comes back, and the Loop gets its text, each as the line that carries
  // it lands. Each is a step of its own, in this order, up to the answer.
  const told = ["asked", "called", "wCall", "wResult", "told", "answer"];
  const asked = first("asked");
  assert.deepEqual([asked, all[asked].stage], [tagged + 1, "Call one"]);
  assert.deepEqual(told.map(first), told.map((key, n) => asked + n));
  assert.equal(asked + told.length, all.length);
  const lines = { asked: ["give", "request"], called: ["reply", "call"], wCall: ["pass", "send"], wResult: ["answer"],
    told: ["back", "result"], answer: ["request", "reply"] };
  const carries = new Set(Object.values(lines).flat());
  for (const key of told) assert.deepEqual(all[first(key)].active.filter((id) => carries.has(id)
    && !(key === "answer" && id === "answer")), lines[key], key);
  // The question's row lights alone: on a phone the tools' rows stand a screen above it, and no step lights both.
  for (const key of ["countOnce", "shout"]) assert.ok(!all[asked].active.includes(key), key);
  assert.match(figure, /data-thing="wCall"[\s\S]*?<span class="flow-hit is-added">&quot;word_count&quot;<\/span>/);
  // The call and its result stand dashed until the next request carries them, as in Hooks.
  for (const key of ["called", "told"]) {
    assert.ok(all.slice(first(key), -1).every((state) => state.things[key].is.includes("is-pending")), key);
    assert.ok(!all.at(-1).things[key].is.includes("is-pending"), key);
  }
  assert.ok(plain(all.at(-1).caption).startsWith("The next request carries the call and its result"));
  // What a server changes later is a sentence after the figure, not a stage of its own.
  assert.ok(!figure.includes("weather") && !figure.includes("list changed"));
});

// Every frame of a flow figure, in order, with its stage's name.
const flowFrames = (id) => flowStages(id).flatMap((stage, s) =>
  [...Array(stage.frames).keys()].map((frame) => ({ stage: stage.name, ...flowState(id, s, frame) })));
// A flow figure's parts as the page draws them: each one's classes and box.
const flowParts = (id) => Object.fromEntries([...flowMarkup(id).matchAll(
  /class="flow-part([^"]*)" data-part="([^"]+)"[^>]*?style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px"/g)]
  .map(([, classes, part, ...box]) => [part, { classes: classes.trim(), box: box.map(Number) }]));
// What the figures that play an example's rows share with the first stage's: each caption a sentence that fits, each
// frame lighting a part of the overview, and a row that appears or takes a mark standing in a panel the frame lights,
// or lit itself, so the reader sees where to look. A row never flies inside a panel: it stands where it stood in it,
// moving only with a panel the frame moves, is out of sight in one of the two frames, or goes from one panel to
// another, as an answer the Loop held goes into Context as the Loop adds it. What moves inside one is no row, and the
// figure's test names it (`moves`), as Branches' heads, which go from message to message.
function readable(id, overview, moves = []) {
  const parts = flowParts(id), all = flowFrames(id);
  const panels = Object.entries(parts).filter(([, part]) => part.classes.includes("is-record"));
  // Where a panel stands in a state: Structured Output's frames move its panels (`boxes`).
  const boxIn = (panel, state) => state.boxes[panel] ?? parts[panel].box;
  // The panel a point stands in, of those the frame shows.
  const panelOf = ([x, y], state) => panels.find(([id]) => {
    const [left, top, width, height] = boxIn(id, state);
    return !state.hide.includes(id) && x > left && x < left + width && y > top && y < top + height;
  })?.[0];
  for (const [at, state] of all.entries()) {
    assert.ok(captionFits(state.caption), state.caption);
    assert.ok(state.active.some((part) => overview.includes(part)), state.caption);
    for (const [key, thing] of Object.entries(state.things)) {
      const before = at ? all[at - 1].things[key] : { show: false };
      const was = at && panelOf(before.at, all[at - 1]);
      if (!moves.includes(key) && before.show && thing.show && was && was === panelOf(thing.at, state)) {
        const [[x0, y0], [x1, y1]] = [boxIn(was, all[at - 1]), boxIn(was, state)];
        assert.deepEqual([before.at[0] - x0, before.at[1] - y0], [thing.at[0] - x1, thing.at[1] - y1],
          `${state.caption} ${key}`);
      }
      if (!thing.show || !thing.is || (before.show && before.is === thing.is)) continue;
      const panel = panelOf(thing.at, state);
      assert.ok(state.active.includes(key) || state.active.includes(panel), `${state.caption} ${key} in ${panel}`);
    }
  }
  return all;
}

test("the sessions figure saves each batch as it comes, loses a request, and resumes from what Session holds", () => {
  const figure = flowMarkup("sessions");
  for (const name of ["Model Client", "Loop", "Tools", "Session", "Context", "Messages in Session"])
    assert.ok(figure.includes(`>${name}<`), name);
  // Its parts carry the home map's marks and class colors, as every other figure's do; the panels magnify Session and
  // Context in their colors.
  const parts = flowParts("sessions");
  for (const [part, family] of [["client", "reach"], ["loop", "runs"], ["tools", "reach"], ["session", "data"],
    ["context", "data"], ["detailSession", "data"], ["detailContext", "data"]])
    assert.ok(parts[part].classes.includes(`c-${family}`), part);
  assert.ok(parts.session.classes.includes("is-store"));
  assert.ok(!/Agent Loop|Harness|SQLite|Run\.messages|add_items|get_items|sessions\.db/.test(figure));
  assert.ok(figure.includes('aria-label="Playback position"') && figure.includes("data-flow-caption"));
  assert.ok(figure.includes("Add 3 to the Previous Result: A Request Fails, the Run Resumes"));
  // The home map's lines: the Loop saves to Session, Context loads from Session, the Loop uses Context. Nothing goes
  // from the Loop to Context, or from Context to Session. Every line's name is in lower case.
  const edge = (id) => figure.match(new RegExp(`data-edge="${id}"\\s+d="([^"]+)"`))?.[1];
  assert.equal(edge("save"), "M480 92V116H265V138");
  assert.equal(edge("load"), "M331 170H709");
  assert.equal(edge("use"), "M730 148V124H560V92");
  const names = [...figure.matchAll(/class="flow-edge-label[^"]*" data-edge-label="[^"]+"[^>]*>([^<]+)</g)]
    .map(([, name]) => name);
  assert.deepEqual([...new Set(names)].sort(), ["call", "load", "request", "response", "result", "save", "use"]);
  assert.deepEqual(flowStages("sessions").map((stage) => stage.name),
    ["Save each batch", "The request fails", "Resume"]);
  const all = readable("sessions", ["client", "loop", "tools", "session", "context"]);
  // The call and its result enter Session's panel only when they are saved, together, after Tools has run, as the save
  // lands there; no row stands in it before a line reaches it. Then Context loads them. A message is saved before
  // Context loads it, so Context holds no row Session lacks (R17).
  const saved = (state, key) => state.things[key].show;
  const ran = all.findIndex((state) => state.active.includes("execute"));
  const stored = all.findIndex((state) => saved(state, "s6"));
  assert.ok(ran < stored && saved(all[stored], "s7") && !saved(all[stored - 1], "s7"));
  assert.ok(all.every((state) => ["s6", "s7", "s8"].every((key) => state.things[key].is !== "is-pending")));
  assert.ok(all[stored].active.includes("save") && all[stored + 1].active.includes("load"));
  for (const state of all) for (let n = 1; n <= 7; n++) {
    const row = state.things[`c${n}`];
    assert.notEqual(row.is, "is-pending", `${state.caption} c${n}`);
    if (row.show) assert.ok(saved(state, `s${n}`), `${state.caption} c${n}`);
  }
  // The request fails: nothing comes back, and Session keeps all seven messages. Context's rows stand with the error
  // under them, and go in the frame that says the request is gone (R16).
  const failed = all.filter((state) => state.stage === "The request fails");
  assert.ok(!failed[0].active.includes("reply") && failed[0].things.failed.show);
  for (const state of failed) for (let n = 1; n <= 7; n++) assert.ok(saved(state, `s${n}`), `${state.caption} ${n}`);
  for (let n = 1; n <= 7; n++) assert.ok(failed[0].things[`c${n}`].show && !failed[1].things[`c${n}`].show, String(n));
  // Resumed, Context loads them again, the request is sent once, Tools never runs, and the answer is saved.
  const resumed = all.filter((state) => state.stage === "Resume");
  assert.ok(resumed.every((state) => !state.active.includes("execute") && !state.things.failed.show));
  assert.equal(resumed.filter((state) => state.active.includes("request")).length, 1);
  assert.ok(saved(resumed.at(-1), "s8") && resumed.at(-1).active.includes("save"));
  assert.ok(resumed.slice(0, -1).every((state) => !saved(state, "s8")));
});

test("the branches figure forks a second session at an earlier message and rewinds without deleting", () => {
  const figure = flowMarkup("branches");
  for (const name of ["Model Client", "Loop", "Journal", "Context"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/BranchJournal|fork\(|\(\)/.test(figure));
  const parts = flowParts("branches");
  for (const part of ["session", "detailJournal", "context", "detailContext"])
    assert.ok(parts[part].classes.includes("c-data"), part);
  assert.deepEqual(flowStages("branches").map((stage) => stage.name), ["Fork", "Session 2", "Rewind"]);
  // The heads go from message to message, which is all a fork and a rewind do; no message moves.
  const all = readable("branches", ["client", "loop", "session", "context"], ["h1", "h2"]);
  const shown = (state, keys) => keys.filter((key) => state.things[key].show);
  const messages = ["j1", "j2", "j3", "j4", "j5", "j6"], arrows = ["p2", "p3", "p4", "p5", "p6"];
  // The message a head stands under: the nearest over it in its column.
  const over = (state, head) => {
    const [x, y] = state.things[head].at, at = (key) => state.things[key].at;
    return shown(state, messages).filter((key) => at(key)[0] === x && at(key)[1] < y)
      .sort((a, b) => at(b)[1] - at(a)[1])[0];
  };
  // Session 1 holds four messages; the fork adds a session whose head is the second, and copies none.
  const [start, fork] = all;
  assert.deepEqual([shown(start, messages), shown(start, ["h1", "h2"])], [["j1", "j2", "j3", "j4"], ["h1"]]);
  assert.deepEqual([shown(fork, messages), shown(fork, ["h1", "h2"])], [["j1", "j2", "j3", "j4"], ["h1", "h2"]]);
  assert.deepEqual([over(fork, "h1"), over(fork, "h2")], ["j4", "j2"]);
  // What an arrow stands for is said in the step that first shows one.
  assert.match(plain(start.caption), /^Session 1 has four messages, each with an arrow to the one before\. /);
  // Session 2's two messages are stored on a branch of their own, beside session 1's, each its head as it is stored.
  // The frame that sends its line shows no answer, and its reply comes back in the frame the Loop stores it, the first
  // that shows it (R19).
  const second = all.filter((state) => state.stage === "Session 2");
  assert.deepEqual([...new Set(second.map((state) => over(state, "h2")))], ["j5", "j6"]);
  const [main, side] = [start.things.j4.at[0], second.at(-1).things.j6.at[0]];
  assert.deepEqual(messages.map((key) => second.at(-1).things[key].at[0]), [main, main, main, main, side, side]);
  assert.ok(side > main);
  const replied = second.findIndex((state) => state.active.includes("reply"));
  assert.ok(replied > 1 && second[replied].things.j6.show && second[replied].active.includes("save"));
  assert.equal(plain(second[replied - 1].caption),
    "The request carries these three messages, so the model sees nothing of the formal version.");
  assert.ok(second[replied - 1].active.includes("request") && !second[replied - 1].things.j6.show);
  assert.ok(all.every((state) => Object.values(state.things).every((thing) => thing.is !== "is-pending")));
  // How Context reads a session is said where it first does, back from its head to the first message, and the boxes
  // and arrows it passes light, not the formal draft's.
  const walk = all.find((state) => /^Context walks back from session 2’s head to the first message\. /
    .test(plain(state.caption)));
  assert.deepEqual([...messages, ...arrows].filter((key) => walk.active.includes(key)), ["j1", "j2", "j5", "p2", "p5"]);
  // Both share the first two messages, stored once, and the frame lights them, with a head at the end of each branch.
  const shared = all.find((state) => /^Both sessions share/.test(state.caption));
  assert.deepEqual(messages.filter((key) => shared.active.includes(key)), ["j1", "j2"]);
  assert.deepEqual([over(shared, "h1"), over(shared, "h2")], ["j4", "j6"]);
  // A rewind moves session 1's head to the first draft and nothing else, Context's rows included; the two messages
  // after it stay stored where they stood, and session 2 is as it was.
  const rewind = all.filter((state) => state.stage === "Rewind");
  const before = all[all.indexOf(rewind[0]) - 1];
  assert.deepEqual([over(rewind[0], "h1"), over(rewind[0], "h2")], ["j2", "j6"]);
  for (const key of ["c1", "c2", "c3"]) assert.equal(rewind[0].things[key].show, before.things[key].show, key);
  const end = rewind.at(-1);
  assert.deepEqual(shown(end, [...messages, ...arrows]), [...messages, ...arrows]);
  assert.deepEqual([...messages, ...arrows].filter((key) => end.things[key].is === "is-faint"),
    ["j3", "j4", "p3", "p4"]);
  assert.deepEqual([end.things.j3.at, end.things.j4.at], [start.things.j3.at, start.things.j4.at]);
  // Nothing is lost there, so they stand faded and dashed, as any faded row, and never in the danger color.
  const css = readFileSync(new URL("../book/learn/tools-walkthrough.css", import.meta.url), "utf8");
  assert.ok(css.includes(".flow-thing.is-shown.is-faint .flow-line { outline: 1.5px dashed var(--faint); "
    + "outline-offset: -1.5px; }"));
  assert.doesNotMatch(css, /\[data-flow="branches"\](?!\))[^{}]*\{[^}]*--danger/);
});

test("sessions is one lesson before compaction and branches, retaining completion from either former part", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const lesson = id => pages.find(item => item.id === id);
  assert.equal(lesson("resume"), undefined);
  assert.deepEqual(["sessions", "compaction", "branches"].map(id => lessonNumber(pages, lesson(id))), ["08", "09", "11"]);
  assert.deepEqual(unitPages(pages, lesson("sessions")), []);
  const progress = migrateProgress({ ids: 2, completed: ["sessions", "resume"], last: "resume",
    notes: { sessions: "storage note", resume: "resume note" }, firstTry: { resume: true, sessions: false } });
  assert.deepEqual(progress.completed, ["sessions"]);
  assert.equal(progress.last, "sessions");
  assert.equal(progress.notes.sessions, "storage note\n\nresume note");
  assert.deepEqual(progress.firstTry, { sessions: true });
  assert.equal(migrateProgress(progress), progress);
});

test("the compaction figure sends a summary in the oldest turn's place, and Session keeps every message", async () => {
  const { JULY_PARTS, JULY_REQUESTS, julyTokens } = await import("../book/learn/flow.mjs");
  const figure = flowMarkup("compaction");
  for (const name of ["Model Client", "Loop", "Context", "Session", "Context: the next request"])
    assert.ok(figure.includes(`${name}</`), name);
  // No code name: the word "summarized" in a row is the runtime's prose, the method `summarize` is not.
  assert.ok(!/compact_at|\bsummarize\b|model_view|\(\)/.test(figure));
  const stages = flowStages("compaction");
  assert.deepEqual(stages.map((stage) => stage.name), ["Request grows", "Compact", "Keep going"]);
  const n = (value) => value.toLocaleString("en-US");
  // Context's panel opens with the window as a gauge: the last request sent, its tokens of the 3,000 the window holds,
  // one face a request, its tone with it, and the mark at 70%. A face says "sent", since the panel under it holds
  // the next request, the answer to the one counted too (R18). Session's panel shows what it stores, a row a message.
  const at = figure.indexOf('data-thing="window"');
  const gauge = figure.slice(at, figure.indexOf('<div class="flow-thing"', at));
  const faces = [...gauge.matchAll(/<span class="flow-face( is-\w+)?"><span class="flow-window-say">(.*?)<\/span>/g)]
    .map(([, tone = "", say]) => [say.replace(/<[^>]+>/g, ""), tone.trim()]);
  assert.match(gauge, /<span class="flow-window-mark" style="left:70%"><small>compact at 70%: 2,100<\/small><\/span>/);
  const face = (state) => faces[Number(state.things.window.is.replace("face-", ""))];
  // Each frame: the parts Context sends, down its panel, and the messages Session stores, down its own.
  const run = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) => {
    const state = flowState("compaction", s, frame);
    const down = (keys) => keys.filter((key) => state.things[key].show)
      .sort((a, b) => state.things[a].at[1] - state.things[b].at[1]);
    const all = Object.keys(state.things);
    // A row Context leaves out stands faint until the summary takes its place, and is not sent.
    return { stage: stage.name, ...state,
      sent: down(all.filter((key) => key in JULY_PARTS && state.things[key].is !== "is-faint")),
      stored: down(all.filter((key) => key.startsWith("e"))), tokens: face(state) };
  }));
  assert.ok(run.every((state) => state.things.window.show));
  assert.ok(!figure.includes("flow-metric"));
  // While the request grows, Context sends the tools, the system prompt and every message Session holds, and the
  // gauge fills with each request the frame sends: the four, each by its number, the last past the mark.
  const grows = run.filter((state) => state.stage === "Request grows");
  for (const state of grows)
    assert.deepEqual(state.sent.slice(2), state.stored.map((key) => key.slice(1)), state.caption);
  assert.deepEqual([grows[0], grows[1], grows[3], grows[4]].map((state) => state.sent), JULY_REQUESTS.stable);
  assert.deepEqual([grows[0], grows[1], grows[3], grows[4]].map((state) => state.tokens[0]), JULY_REQUESTS.stable
    .map((parts, index) => `request ${index + 1} sent: ${n(julyTokens(parts))} of 3,000 tokens`));
  // The last request passes 70% of the window, so the run ends in a compaction.
  assert.ok(julyTokens(JULY_REQUESTS.stable[3]) >= 0.7 * 3000 && grows.at(-1).tokens[1] === "is-warn");
  assert.ok(grows.slice(0, 4).every((state) => state.tokens[1] === ""));
  // The model is sent the oldest turn to summarize; Session stores the summary after all eight messages, and its keep
  // marks the newest turn; the turn leaves the request, faint where it stood, and then the summary stands in its
  // place, and the newest turn after it.
  const [asked, stored, keeps, left, replaced] = run.filter((state) => state.stage === "Compact");
  const turn = ["u1", "c1", "t1", "a1"], kept = ["u2", "c2", "t2", "a2"];
  assert.ok(turn.every((key) => left.things[key].show && left.things[key].is === "is-faint"));
  assert.deepEqual(turn.map((key) => left.things[key].at), turn.map((key) => stored.things[key].at));
  assert.ok(!left.things.summary.show && turn.every((key) => !replaced.things[key].show));
  assert.deepEqual(left.sent, ["tools", "system", ...kept]);
  assert.deepEqual(left.sent.map((key) => left.things[key].at), left.sent.map((key) => stored.things[key].at));
  assert.ok(turn.every((key) => asked.active.includes(key)) && !asked.things.summary.show);
  assert.deepEqual(stored.stored, [...grows.at(-1).stored, "emarker"]);
  assert.equal(stored.things.emarker.is, "is-new");
  assert.deepEqual(stored.sent, asked.sent);
  assert.ok(plain(keeps.caption)
    .startsWith("The marker says keep 4: the last 4 messages, the meals turn, are still sent"));
  assert.ok([...kept.map((key) => `e${key}`), "emarker"].every((key) => keeps.active.includes(key)));
  assert.ok(turn.every((key) => !keeps.active.includes(`e${key}`)));
  assert.deepEqual(replaced.sent, ["tools", "system", "summary", ...kept]);
  assert.ok(replaced.things.u2.at[1] < stored.things.u2.at[1], "the kept turn moves up into room the old one left");
  // The marker keeps the turn it did not summarize: four messages.
  assert.ok(figure.includes(`<span>summary, keep ${replaced.sent.length - 3}</span>`));
  // The gauge counts request 4 as the travel turn leaves, and once the summary goes in it says no number until
  // request 5 is sent.
  assert.equal(left.tokens[0], "request 4 sent: 2,112 of 3,000 tokens");
  const unsent = run.slice(run.indexOf(replaced), run.findIndex((state) => plain(state.caption).startsWith("Request 5")));
  assert.ok(unsent.length === 2 && unsent.every((state) => state.tokens[0] === "request 5: not sent yet"));
  assert.ok(run.slice(0, run.indexOf(replaced)).every((state) => !/not sent/.test(state.tokens[0])));
  // The next turn goes on from the summary: request 5 is the example's, and Session still holds every message.
  const end = run.filter((state) => state.stage === "Keep going");
  assert.deepEqual(end[1].sent, JULY_REQUESTS.compacted[0]);
  assert.deepEqual(end[1].tokens, [`request 5 sent: ${n(julyTokens(JULY_REQUESTS.compacted[0]))} of 3,000 tokens`,
    "is-ok"]);
  // Dashed beyond request 5's fill, what it would have been without compaction, past the mark.
  const without = gauge.match(/<i class="is-without" style="left:([\d.]+)%;width:([\d.]+)%"><\/i>/).slice(1).map(Number);
  assert.ok(Math.abs((without[0] + without[1]) * 30 - 2161) < 1 && without[0] + without[1] > 70);
  assert.deepEqual(end.at(-1).stored, [...stored.stored, "eu3"]);
  assert.ok(turn.every((key) => end.at(-1).about.includes(`e${key}`)));
  for (const state of run) assert.ok(captionFits(state.caption), state.caption);
});

test("the output figure plays the runtime's check: each answer read by parse_output, a wrong one sent back", () => {
  const figure = flowMarkup("output");
  for (const name of ["Model Client", "Loop", "Context", "parse_output"]) assert.ok(figure.includes(`>${name}<`), name);
  const parts = flowParts("output");
  for (const [part, family] of [["client", "reach"], ["loop", "runs"], ["context", "data"], ["check", "runs"],
    ["detailContext", "data"], ["detailCheck", "runs"], ["detailHeld", "runs"]])
    assert.ok(parts[part].classes.includes(`c-${family}`), part);
  assert.deepEqual(flowStages("output").map((stage) => stage.name), ["Ask with a schema", "Prose", "Text for a number",
    "A match"]);
  const all = readable("output", ["client", "loop", "context", "check"]);
  // The request carries the schema and the task. Each answer stands in Held by the Loop until parse_output has read
  // it, and Context holds only what the next request carries (R17): a wrong answer goes up into Context with its
  // notice, together, and the next request carries both.
  assert.ok(all[0].things.schema.show && all[0].things.task.show);
  // One panel of each kind, which frames move (R15 UI): an answer stands in it where its frame puts it.
  const within = (part, [x, y], state) => {
    const [left, top, width, height] = state.boxes[part] ?? parts[part].box;
    return x > left && x < left + width && y > top && y < top + height;
  };
  assert.deepEqual(Object.keys(parts).filter((id) => id.startsWith("detail")).sort(),
    ["detailCheck", "detailContext", "detailHeld"]);
  for (const state of all) assert.deepEqual(state.hide, [], state.caption);
  for (const [answer, notice, error] of [["a1", "n1", "e1"], ["a2", "n2", "e2"], ["a3", null, "ok"]]) {
    const asked = all.findIndex((state) => state.things[answer].show);
    const raised = all.findIndex((state) => state.things[error].show);
    const added = all.findIndex((state) => state.things[answer].show
      && within("detailContext", state.things[answer].at, state));
    assert.ok(asked < raised && raised < added, answer);
    assert.ok(all.slice(asked, added).every((state) => within("detailHeld", state.things[answer].at, state)), answer);
    assert.ok(all[asked].active.some((id) => id.startsWith("detailHeld"))
      && all[added].active.some((id) => id.startsWith("detailContext")), answer);
    assert.equal(all[added].things[answer].is, "is-new");
    assert.equal(all[raised].things[error].is, "is-new");
    if (notice) {
      assert.ok(all.findIndex((state) => state.things[notice].show) === added, notice);
      assert.ok(all[added].active.includes("add") && all[added + 1].active.includes("request"));
    }
  }
  for (const state of all) for (const key of ["a1", "a2", "a3"])
    assert.notEqual(state.things[key].is, "is-pending", `${state.caption} ${key}`);
  // Context grows by the rows the Loop adds, and what stands under it glides down as far, parse_output too on a
  // phone, so the panels never meet. No panel stands empty: parse_output says it has not been called until the Loop
  // first calls it, and the Loop's panel says it holds nothing whenever no answer stands in it.
  for (const layout of [undefined, "phone"]) {
    const states = flowStages("output").flatMap((stage, s) =>
      [...Array(stage.frames).keys()].map((frame) => flowState("output", s, frame, { layout })));
    for (const [n, state] of states.entries()) {
      const [context, held, check] = ["detailContext", "detailHeld", "detailCheck"].map((id) => state.boxes[id]);
      assert.ok(context[1] + context[3] < held[1] && (!layout || held[1] + held[3] < check[1]), state.caption);
      if (n) {
        const was = states[n - 1], grew = context[3] - was.boxes.detailContext[3];
        assert.equal(held[1] - was.boxes.detailHeld[1], grew, state.caption);
        if (layout)
          assert.equal(check[1] - was.boxes.detailCheck[1], grew + held[3] - was.boxes.detailHeld[3], state.caption);
        // The Loop's panel keeps the room of the tallest answer, so it holds still as answers come and go. Once the run
        // has ended it keeps one line, or the last frame stands a line taller than the screen.
        if (n < states.length - 1) assert.equal(held[3], was.boxes.detailHeld[3], state.caption);
        else assert.ok(held[3] < was.boxes.detailHeld[3], state.caption);
      }
      const holds = ["a1", "a2", "a3"].some((key) => state.things[key].show
        && within("detailHeld", state.things[key].at, state));
      assert.equal(state.things.idle.show, !holds, state.caption);
    }
    assert.ok(states.every((state, n) => state.things.uncalled.show === n < 2));
    assert.ok(states.filter((state, n) => n && state.boxes.detailContext[3] > states[n - 1].boxes.detailContext[3])
      .every((state) => state.active.includes("add")));
  }
  // The third answer passes: parse_output returns the value, and the Loop adds the answer, with no notice.
  const end = all.at(-1);
  assert.ok(end.things.ok.show && end.things.a3.show && end.things.a3.is === "is-new" && end.active.includes("ok"));
  assert.equal(all.filter((state) => state.active.includes("request")).length, 3);
  assert.ok(!/decoding|token/i.test(all.map((state) => state.caption).join(" ")));
});

test("every part of the runtime has a mark before its name on the home map, and no outside system has one", () => {
  const map = renderRuntimeMap([curriculum.introduction, ...curriculum.lessons]);
  const parts = [...map.matchAll(/data-component="([a-z]+)">(.*?)<\/g>/gs)].map(([, id, body]) => [id, body.includes('class="part-mark"')]);
  const marked = parts.filter(([, has]) => has).map(([id]) => id).sort();
  assert.deepEqual(marked, Object.keys(MARKS).sort());
  assert.deepEqual(parts.filter(([, has]) => !has).map(([id]) => id).sort(), ["agents", "provider", "servers", "world"]);
  // The drawings are another project's, so its license travels with them.
  assert.ok(existsSync(new URL("../book/learn/lucide-LICENSE.txt", import.meta.url)));
  assert.ok(Object.values(MARKS).every((drawing) => !/<script|href|style=/.test(drawing)));
});

test("the runtime map assigns message history to Session independently of lesson order", () => {
  for (const lessons of [curriculum.lessons, [...curriculum.lessons].reverse()]) {
    const { nodes } = engineeringSpec({ lessons });
    const part = (id) => nodes.find((node) => node.includes(`data-component="${id}"`));
    const n = lessonNumber(lessons, lessons.find((lesson) => lesson.id === "messages"));
    assert.ok(part("session").includes(`href="#/lesson/messages/0" aria-label="Lesson ${n}:`));
    assert.ok(!part("context").includes("#/lesson/messages/0"));
    assert.ok(part("context").includes('class="e-badge is-core" href="#/lesson/compaction/0"'));
    assert.ok(part("hooks").includes('class="e-badge is-core" href="#/lesson/hooks/0"'));
  }
});

test("the loop film asks again until a reply has no tool calls, however many requests that takes", () => {
  const run = (task) => filmEvents("loop", { task }).events;
  for (const [task, requests, calls, stored] of [
    ["hello", 1, 0, 2],
    ["sum", 3, 3, 7],
  ]) {
    const events = run(task);
    assert.equal(events.at(-1).counter.value, String(requests), task);
    assert.equal(events.filter((e) => e.actor === "tool").length, calls, task);
    assert.equal(events.at(-1).bars.history.length, stored, task);
    // The loop checks every reply: it executes the tools one asks for, and returns the first one without tool calls.
    assert.equal(events.filter((e) => e.label.startsWith("execute the tool")).length, requests - 1, task);
    assert.deepEqual(events.slice(-3).map((e) => e.label.split(" · ")[0].split(' "')[0]), ["content:", "no tool calls → this reply is the answer", "return"], task);
    // The app's own steps are drawn as the gray rows the earlier lessons use.
    for (const e of events.filter((e) => e.actor === "loop")) assert.ok(e.aside, e.label);
  }
  // One reply may ask for two calls; a call that needs an earlier result waits for the next request.
  const sum = run("sum").map((e) => e.label);
  assert.ok(sum.includes("tool_calls: add(2, 3), add(4, 5)"));
  assert.ok(sum.indexOf("add(4, 5) → 9") < sum.indexOf("request #2 → model · 4 messages"));
  assert.ok(sum.indexOf("request #2 → model · 4 messages") < sum.indexOf("tool_calls: add(5, 9)"));
  // A reply and its results enter history as one batch: a request never carries a part of one.
  for (const task of ["sum"]) {
    const events = run(task);
    for (const [i, e] of events.entries()) {
      if (e.label.startsWith("request #")) assert.ok(events[i - 1].bars.history.every((m) => !m.pending), `${task}: ${e.label}`);
    }
    for (const [i, e] of events.entries()) {
      if (!e.label.startsWith("messages.extend")) continue;
      assert.ok(events[i - 1].bars.history.some((m) => m.pending), `${task}: the batch waits until it is whole`);
      assert.ok(e.bars.history.every((m) => !m.pending), `${task}: ${e.label}`);
    }
  }
});

test("a lesson's facts keep the room their completion needs, and the bar gives way at the stage's name", () => {
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const css = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  // Completion is drawn unseen from the start, never left out, so finishing a lesson moves nothing beside it.
  assert.match(app, /class="lesson-done \$\{done \? "" : "is-later"\}"/);
  assert.doesNotMatch(app, /lesson-done"\)\.hidden/);
  assert.match(app, /for \(const done of document\.querySelectorAll\("\.lesson-done"\)\) done\.classList\.remove\("is-later"\)/);
  // The bar and the heading both draw the facts; where the bar is too narrow, the heading shows them.
  assert.match(app, /crumbs\(lesson\) \+ facts\(lesson\)/);
  assert.match(app, /<\/p>\$\{facts\(lesson\)\}<\/div/);
  assert.match(css, /@media \(max-width: 1340px\) \{\s*\.topbar \.lesson-meta \{ display: none; \}\s*\.lesson-title > \.lesson-meta \{ display: flex; \}/);
  // Only the stage's crumb shrinks, so the lesson's number is never cut; the search and theme switch never shrink.
  assert.match(css, /\.lesson-crumbs > \* \{ flex: none; \}\n\.lesson-crumbs > \.lesson-stage \{ flex: 0 1 auto; min-width: 0;/);
  assert.match(css, /\.lesson-stage > span \{[^}]*text-overflow: ellipsis/);
  assert.match(css, /\.top-actions \{\n  flex: none;/);
});
