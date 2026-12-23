import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { engineeringSpec, renderRuntimeMap } from "../book/learn/engineering.mjs";
import { flowMarkup, flowStages, flowState, hasFlow } from "../book/learn/flow.mjs";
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
import { events as filmEvents, films } from "../book/learn/films.mjs";
import { hasTimeAxis } from "../book/learn/time-axis.mjs";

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
  // A stage's name finds every lesson in it: "self" finds the four of Self-Improvement, not only the one named so.
  const self = curriculum.lessons.filter((lesson) => lesson.group === "self-improvement").map((lesson) => lesson.id);
  assert.equal(curriculum.groups.find((group) => group.id === "self-improvement").label, "Self-Improvement");
  assert.equal(self.length, 4);
  assert.deepEqual(find("self-improvement"), self);
  for (const id of self) assert.ok(find("self").includes(id), id);
  // A heading inside a lesson finds it, after the lessons whose own title or summary holds the words.
  const tracing = leadSections("tracing").find((section) => section.title === "Span");
  assert.ok(tracing && find("span").includes("tracing"));
  // "check" is in the title of Checkpoints, and in the line beside Sandbox's heading "Four things that can stop a
  // call", under Go deeper: "Hooks and permissions check first, approval next, the sandbox last".
  const found = find("check");
  assert.equal(found[0], "checkpoints");
  assert.ok(leadSections("sandbox").some((section) => section.sub?.startsWith("Hooks and permissions check first")));
  assert.ok(found.includes("sandbox"));
  // Every lesson finds itself by its title, first.
  for (const lesson of pages) assert.equal(find(lesson.title)[0], lesson.id, lesson.title);
  // Words no lesson holds find nothing.
  assert.deepEqual(find("zzqx"), []);
});

test("the course is one line: the next lesson is the next in order, deep dives included", () => {
  const lessons = curriculum.lessons;
  const lesson = (id) => lessons.find((item) => item.id === id);
  // A stage's deep dives come after its core lessons, so Prompt Caching follows Context Compaction, and Branches it.
  assert.equal(nextLesson(lessons, lesson("sessions")).id, "compaction");
  assert.equal(nextLesson(lessons, lesson("compaction")).id, "caching");
  assert.equal(nextLesson(lessons, lesson("caching")).id, "branches");
  assert.equal(nextLesson(lessons, lesson("loop")).id, "stream");
  assert.equal(nextLesson(lessons, lesson("stream")).id, "retries");
  assert.equal(nextLesson(lessons, lesson("retries")).id, "output");
  // Safety's core ends on Prompt Injection, after the Safety Controls unit, and its deep dive, Isolation Levels,
  // follows. Tools at Scale has only deep dives; they stand between Safety and subagents.
  assert.equal(nextLesson(lessons, lesson("sandbox")).id, "injection");
  assert.equal(nextLesson(lessons, lesson("injection")).id, "isolation");
  assert.equal(nextLesson(lessons, lesson("isolation")).id, "discovery");
  // Tools on Demand: Tool Search, then MCP Loading, its second part.
  assert.equal(nextLesson(lessons, lesson("discovery")).id, "mcp-loading");
  assert.equal(nextLesson(lessons, lesson("mcp-loading")).id, "program");
  assert.equal(nextLesson(lessons, lesson("async")).id, "subagents");
  // Multi-Agent: its two core lessons, Subagents and Agent Swarm, then its deep dives.
  assert.equal(nextLesson(lessons, lesson("subagents")).id, "swarm");
  assert.equal(nextLesson(lessons, lesson("swarm")).id, "handoffs");
  assert.equal(nextLesson(lessons, lesson("handoffs")).id, "coordination");
  assert.equal(nextLesson(lessons, lesson("coordination")).id, "teams");
  assert.equal(nextLesson(lessons, lesson("teams")).id, "remote-agents");
  assert.equal(nextLesson(lessons, lesson("remote-agents")).id, "planning");
  // Long-running work's deep dives follow Planning and end on Tracing, which needs Durable Execution; Coding Agents
  // comes before Evaluation and Cost: its two core lessons, then its deep dives.
  assert.equal(nextLesson(lessons, lesson("planning")).id, "durable");
  assert.equal(nextLesson(lessons, lesson("approvals")).id, "steering");
  assert.equal(nextLesson(lessons, lesson("steering")).id, "always-on");
  assert.equal(nextLesson(lessons, lesson("always-on")).id, "tracing");
  assert.equal(nextLesson(lessons, lesson("tracing")).id, "workspace");
  assert.equal(lesson("tracing").group, "long-running");
  assert.equal(nextLesson(lessons, lesson("budget")).id, "harness");
  assert.equal(nextLesson(lessons, lesson("harness")).id, "workers");
  assert.equal(nextLesson(lessons, lesson("workers")).id, "integrate");
  assert.equal(nextLesson(lessons, lesson("integrate")).id, "ask");
  assert.equal(nextLesson(lessons, lesson("ask")).id, "switch");
  assert.equal(nextLesson(lessons, lesson("switch")).id, "optimize");
  assert.equal(nextLesson(lessons, lesson("testloop")).id, "commands");
  assert.equal(nextLesson(lessons, lesson("checkpoints")).id, "layers");
  assert.equal(nextLesson(lessons, lesson("layers")).id, "eval");
  assert.equal(nextLesson(lessons, lessons.at(-1)), undefined);
});

test("every lesson's page has a body: a panel of its own, its resources, a time axis, a flow figure or a film", () => {
  // In the order app.mjs tries them; a lesson with none would fall through to a film it does not have.
  const own = ["tools", "stream", "output"];
  for (const lesson of curriculum.lessons)
    assert.ok(own.includes(lesson.id) || lesson.resources || hasTimeAxis(lesson.id) || hasFlow(lesson.id) || lesson.id in films,
      lesson.id);
  // A lesson with resources plays its film as the Run trace.
  for (const lesson of curriculum.lessons.filter((item) => item.resources)) assert.ok(lesson.id in films, lesson.id);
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
  // On the map a tab carries the unit's number without a part's letter. The two parts of Messages hang on
  // different parts of the runtime, so 02 stands twice; of the three parts of Safety Controls, Approval and Permissions
  // hang on Tools and Sandbox on its own part, so 19 stands twice.
  const tabs = [...map.matchAll(/class="e-text e-badge-text"[^>]*><tspan[^>]*>([^<]+)</g)].map((match) => match[1]);
  assert.ok(tabs.every((label) => /^\d\d$/.test(label)), tabs.join(" "));
  assert.deepEqual(["02", "03", "08", "19"].map((label) => tabs.filter((tab) => tab === label).length), [2, 1, 1, 2]);
  assert.ok(map.includes('aria-label="Lesson 08: Sessions"') && map.includes('href="#/lesson/sessions/0" aria-label="Lesson 08:'));
  // The key under the map draws a tab as a pill with a number and calls it a lesson. The regions are named on the
  // map and the parts told apart by color, so neither a runtime part nor an outside system is keyed.
  assert.ok(map.includes(">lesson<") && !map.includes("opens the question") && map.includes(">storage<"));
  assert.ok(!map.includes(">runtime component<") && !map.includes(">external system<") && !map.includes("e-divider\" d="));
  // A part's color says what it does in a run, and the key names the four colors: the loop and more loops,
  // the conversation's data, the parts that reach an outside system, and what the application supplies.
  const colors = Object.fromEntries([...map.matchAll(/class="e-block k-\w+ (c-\w+)?[^"]*"[^>]*data-component="(\w+)"/g)]
    .map(([, color = "", id]) => [id, color]));
  assert.deepEqual(colors, { loop: "c-loop", multi: "c-runs", context: "c-data", session: "c-data", memory: "c-data",
    client: "c-reach", tools: "c-reach", mcp: "c-reach", sandbox: "c-reach", interface: "c-yours", hooks: "c-yours",
    provider: "c-outside", world: "c-outside", servers: "c-outside" });
  // Every key is a short noun in lower case, and the keys stand on five equal columns, one row under the other: the
  // lines and tabs, then the colors with "completed" after them. The key stands outside the map's own drawing.
  const keys = [...map.matchAll(/<li(?: class="is-unseen" aria-hidden="true")? data-key="([^"]+)" style="--row:(\d+);--column:(\d+)"/g)]
    .map(([, label, row, column]) => [label, Number(row), Number(column)]);
  assert.deepEqual(keys, [["agent loop", 1, 1], ["call", 1, 2], ["reply", 1, 3], ["storage", 1, 4], ["lesson", 1, 5],
    ["control", 2, 1], ["conversation", 2, 2], ["outside access", 2, 3], ["your code", 2, 4], ["completed", 2, 5]]);
  assert.match(map, /<ul class="map-key" aria-label="Key" style="--key-inset:[\d.]+;--key-columns:5;--key-rows:2"/);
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

test("the eleven stages have earlier prerequisites and every core prerequisite is a core lesson", () => {
  const { lessons, groups } = curriculum;
  assert.equal(groups.length, 11);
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
  // Prompt Injection, with Isolation Levels still to come. A stage of deep dives alone shows it on its last lesson.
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
  // which Evaluation reads. blog.cloudflare.com holds the post that named Code Mode, which Programmatic Tools reads.
  // claude.com holds Anthropic's article on the parts around the loop that keep an agent on, which Always-On Agents
  // reads and sets beside this runtime.
  const hosts = ["code.claude.com", "learn.chatgpt.com", "docs.langchain.com", "opencode.ai", "earendil.com",
    "developers.openai.com", "platform.claude.com", "openai.com", "openai.github.io", "www.anthropic.com",
    "huggingface.co", "blog.cloudflare.com", "claude.com",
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
    "T3 Code": "github", X: "x", Reddit: "reddit" };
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
  for (const [name, model] of [["runtime", { id: "runtime", lessons: curriculum.lessons }]]) {
    const { layout, height, top, width = 1200, pad = 0 } = engineeringSpec(model);
    const bottom = Math.max(height, ...layout.notes.map((n) => n.y + n.h));
    // A figure with `pad` is drawn that much wider on each side.
    const canvas = { x: -pad, y: top, w: width + 2 * pad, h: bottom - top };
    for (const box of layout.boxes) {
      assert.ok(box.need <= box.h, `${name}: ${box.id} needs ${box.need}px of height, has ${box.h}`);
      assert.ok(box.width <= box.w, `${name}: ${box.id} needs ${Math.ceil(box.width)}px of width, has ${box.w}`);
      assert.ok(contains(canvas, box), `${name}: ${box.id} leaves the canvas`);
      for (const other of layout.boxes)
        assert.ok(other === box || !overlaps(box, other), `${name}: ${box.id}/${other.id}`);
      for (const group of layout.groups)
        assert.ok(box.edge === group.label || contains(group, box) || !overlaps(group, box),
          `${name}: ${box.id} straddles ${group.label}`);
      for (const label of layout.labels)
        assert.ok(label.owner === box.id || !overlaps(box, label), `${name}: "${label.text}" covers ${box.id}`);
      for (const note of layout.notes) assert.ok(!overlaps(box, note), `${name}: ${box.id} covers a callout`);
    }
    layout.labels.forEach((a, i) =>
      layout.labels.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${name}: "${a.text}" / "${b.text}"`)),
    );
    for (const item of [...layout.labels, ...layout.groups, ...layout.notes])
      assert.ok(contains(canvas, item), `${name}: "${item.text || item.label || "callout"}" leaves the canvas`);
  }
});

test("the runtime map links every question", () => {
  const pages = [curriculum.introduction, ...curriculum.lessons];
  const map = renderRuntimeMap(pages);
  // A later part of a unit may be reached through the unit's one tab, which opens its first part.
  for (const lesson of pages)
    assert.ok([lesson.id, lesson.parent].some((id) => id && map.includes(`href="#/lesson/${id}/0"`)), lesson.id);
});

test("the hooks figure sets three places side by side, and shows what the hook does at each without code", () => {
  assert.deepEqual(curriculum.lessons.map((lesson) => lesson.id).filter(hasFlow),
    ["messages", "system", "tools", "loop", "stream", "retries", "output", "sessions", "compaction", "caching", "branches", "retrieval", "memory", "hooks", "skills", "mcp", "safety",
     "capabilities", "sandbox", "injection", "discovery", "mcp-loading", "async", "subagents", "swarm", "coordination",
     "remote-agents", "planning", "durable", "approvals", "steering", "always-on", "tracing", "workspace", "testloop",
     "commands", "checkpoints", "layers", "eval", "trajectory", "resolved", "final-state", "budget", "optimize", "experience",
     "evolve"]);
  const figure = flowMarkup("hooks");
  // Parts are named; nothing in the figure is a function call or a sentence, and there is no setting to choose.
  for (const name of ["Loop", "Model Client", "Tools", "Hooks"]) assert.ok(figure.includes(`>${name}<`), name);
  // The sentences beside the title are laid in the figure too, unseen; what is drawn carries no code.
  const drawn = figure.replace(/<div class="flow-said-now">[\s\S]*?<\/div>/, "");
  assert.ok(!/before_|after_|hook\.|\(\)/.test(drawn) && !figure.includes("player-setting"));
  // The three places are not steps of one run, so they are tabs and not marks on a timeline: each has its name
  // and what this hook does there, and plays on its own. No place carries a number.
  const stages = flowStages("hooks");
  assert.deepEqual(stages.map((stage) => [stage.name, stage.does]), [
    ["Before a request", "Add to the request"], ["Before a tool call", "Let a call pass, or block it"],
    ["After a tool call", "Change the result"],
  ]);
  for (const stage of stages) assert.ok(figure.includes(`<strong>${stage.name}</strong><small>${stage.does}</small>`));
  assert.ok(figure.includes("flow-places") && !figure.includes("flow-timeline") && !figure.includes('type="range"'));
  assert.ok(!figure.includes("flow-gate") && !figure.includes('flow-n"'));
  // A line's name stands on the line, and no line is drawn across the hooks. The hooks hang on the loop: close
  // beside it without touching it, and far from the parts the lines lead to. The fourth line runs clear of them.
  const box = (part) => figure.match(new RegExp(`data-part="${part}"\\s+style="left:(\\d+)px;top:\\d+px;width:(\\d+)px`)).slice(1).map(Number);
  const [near, far] = [box("hooks")[0] - box("loop")[0] - box("loop")[1], box("model")[0] - box("hooks")[0] - box("hooks")[1]];
  assert.ok(near >= 24 && near <= 40 && far > 6 * near, "the hooks stand close to the loop, not against it");
  assert.deepEqual([...new Set(["loop", "hooks", "model", "tools"].map((part) => box(part)[1]))], [230], "one width");
  assert.deepEqual([...figure.matchAll(/class="flow-wire-name"[^>]*>([^<]+)</g)].map((match) => match[1]),
    ["response", "request", "tool call", "result"]);
  assert.ok(!figure.includes("flow-lane"));
  const pieces = (edge) => [...figure.matchAll(new RegExp(`data-edge="${edge}"\\s+d="M(\\d+) \\d+H(\\d+)"`, "g"))]
    .map((match) => [Number(match[1]), Number(match[2])]);
  assert.deepEqual(pieces("request"), [[250, 282], [512, 790]]);
  assert.deepEqual(pieces("result"), [[282, 250], [790, 512]]);
  // A name stands on the long piece of its line, past the hooks, never squeezed into the gap before them.
  assert.ok([...figure.matchAll(/class="flow-wire-name"[^>]*\s+style="left:(\d+)px/g)].map((match) => Number(match[1]))
    .every((left) => left === 258 || left === 520));
  assert.deepEqual(pieces("response"), [[790, 250]]);
  // What the loop has is drawn inside the loop: the reply whose calls it sends is not still on its way.
  for (const stage of [1, 2]) assert.deepEqual(flowState("hooks", stage, 0).things.reply, { at: [135, 80], show: true, is: "", set: {} });
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("hooks", stage, frame));
  const acts = (stage) => frames(stage).filter((state) => state.gate === "hooks").map((state) => state.caption);
  assert.deepEqual(acts(0), ["The hook adds a line to the system prompt.", "The hook adds the line again."]);
  assert.deepEqual(acts(1), ["The hook lets the read pass.", "The hook blocks the write."]);
  assert.deepEqual(acts(2), ["The hook masks the secret."]);
  // Every part of the runtime carries its mark and the color of its class on the home map.
  for (const [part, family] of [["loop", "runs"], ["model", "reach"], ["tools", "reach"]])
    assert.ok(new RegExp(`class="flow-part[^"]* c-${family}" data-part="${part}"`).test(figure), part);
  assert.ok(/class="flow-part is-focus c-yours"/.test(figure) && figure.match(/class="part-mark"/g).length === 4);
  // A place is on one line, which is marked for as long as the place is shown; the hook acts only as itself, and
  // between the two requests of the first place the Model Client is lit twice: as it sends the request, and as the
  // model answers; it lights again as it sends the second. Before a tool call, Tools lights as it runs the read the
  // hook let pass.
  assert.deepEqual(stages.map((_, n) => [...new Set(frames(n).flatMap((state) => state.active))]),
    [["request"], ["call"], ["result"]]);
  assert.deepEqual(frames(0).map((state) => state.gate).filter(Boolean), ["hooks", "model", "model", "hooks", "model"]);
  assert.deepEqual(frames(1).map((state) => state.gate).filter(Boolean), ["hooks", "tools", "hooks"]);
  assert.equal(frames(1).find((state) => state.gate === "tools").caption, "Tools runs the read before Loop sends the next call.");
  assert.deepEqual([...new Set(frames(2).map((state) => state.gate).filter(Boolean))], ["hooks"]);

  // Before a request: the line is added at the gate, and a later request leaves the loop without it and gets it again.
  const requests = frames(0).map((state) => [state.gate, state.things.request.is]);
  assert.deepEqual(requests.filter(([gate]) => gate === "hooks"), [["hooks", "has-line"], ["hooks", "is-second has-line"]]);
  assert.ok(requests.some(([, is]) => is === "is-second"), "the second request starts without the line");
  // The place ends on the request at the loop without the line, since nothing saved it.
  const end = frames(0).at(-1).things.request;
  assert.deepEqual([end.show, end.is, end.at[0]], [true, "is-second", frames(0)[0].things.request.at[0]]);
  // The model's answer is what the second request carries back: the reply's two calls and their results.
  const [sent, answered] = frames(0).filter((state) => state.gate === "model");
  assert.equal(sent.caption, "Model Client sends it, and the model reads the added line.");
  assert.ok(!sent.things.request.show, "the request is inside Model Client, which lights in its place");
  assert.equal(answered.caption, "The model replies with two tool calls.");
  assert.deepEqual(answered.things.reply, { at: [135, 80], show: true, is: "", set: {} });
  const later = flowMarkup("hooks").match(/<span class="flow-row flow-later">(.*?)<\/span><\/div>/s)[1];
  assert.deepEqual([...later.matchAll(/>(\w+)<\/span>/g)].map((match) => match[1]), ["assistant", "tool", "tool"]);
  // Before a tool call: the refused call never passes the gate and goes straight back to the loop as its result,
  // on the result line and to where a result lands, as the masked result does after a tool call; the other call
  // reaches the tools.
  const calls = frames(1);
  const refused = calls.filter((state) => state.things.write.show).map((state) => state.things.write);
  assert.ok(refused.every((write) => write.at[0] <= 397), "it never passes the gate");
  assert.ok(refused.slice(0, -1).every((write) => write.at[1] === refused[0].at[1]), "it goes out on the call line");
  assert.deepEqual(refused.at(-1).at, frames(2).at(-1).things.result.at, "it comes back as a result does");
  assert.notEqual(refused.at(-1).at[1], refused[0].at[1]);
  assert.match(calls.at(-1).caption, /before Tools: its refusal goes back to Loop as the call’s result/);
  assert.equal(refused.at(-1).is, "is-stopped");
  assert.ok(calls.some((state) => state.things.read.at[0] > 397));
  // After a tool call: the result passes the gate and is masked there, before it reaches the loop.
  const results = frames(2).map((state) => [state.gate, state.things.result.is]);
  assert.deepEqual(results.filter(([gate]) => gate), [["hooks", "is-masked"]]);
  assert.equal(frames(2).at(-1).things.result.is, "is-masked");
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
      ["tool call", "result", "write", "write"], id);
    assert.ok(controlFrames(id).flat().every((state) => state.caption.length <= 72 && !/\byou\b|approver/i.test(state.caption)), id);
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
  // The lines a write travels, and their names, are not there until the command writes.
  for (const id of ["safety", "capabilities", "sandbox"]) {
    const states = controlFrames(id).flat();
    assert.ok(["writes-in", "writes-out"].every((line) => states[0].hide.includes(line)), id);
    for (const state of states) for (const [line, write] of [["writes-in", "inside"], ["writes-out", "outside"]])
      assert.equal(state.hide.includes(line), !state.things[write].show, `${id}: ${line}: ${state.caption}`);
  }
  // One grid: the main row shares a bottom, Tools and the command's place a top, and the two gates are one size.
  assert.deepEqual([loop, tools, process].map(([, y, , h]) => y + h), [284, 284, 284]);
  assert.equal(tools[1], process[1]);
  assert.deepEqual(approval.slice(1), permissions.slice(1));
});

test("the approval figure refuses one command, lets one through, and shows what the user could not see", () => {
  assert.deepEqual(flowStages("safety").map((stage) => stage.name), ["Reject", "Allow"]);
  const box = controlBoxes("safety"), [refuse, allow] = controlFrames("safety");
  const gate = box("approval");
  // The command whose text shows the harm is refused inside the gate, never starts, and the model is told.
  assert.deepEqual(refuse.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-no", "is-no"]);
  assert.ok(refuse.filter((state) => state.things.plain.show).every((state) => state.things.plain.at[0] < gate[0] + gate[2]));
  // Why this call is put to the user: no sandbox confines the command, so run_command asks about every call. The
  // sandbox is two lessons on, so the sentence names it not yet and says nothing else limits the command.
  assert.ok(refuse.some((state) => state.things.rejected.show));
  assert.ok(refuse.some((state) =>
    /^run_command asks about every call: nothing else limits a command yet\./.test(state.caption)));
  // The rejection goes back into the Loop and stays there, in sight, as the model is told.
  const told = refuse.at(-1).things.rejected, loop = box("loop");
  assert.ok(told.show && told.at[0] > loop[0] && told.at[0] < loop[0] + loop[2], "the Loop holds the rejection");
  // The one whose text hides it is let through and starts, with no sandbox in this lesson's picture: both its
  // writes land, the one outside the project too.
  assert.deepEqual(allow.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  const end = allow.at(-1).things;
  assert.ok(end.script.at[0] > box("tools")[0] + box("tools")[2]);
  assert.deepEqual([end.inside.is, end.outside.is], ["is-landed", "is-breach"]);
  assert.ok(end.outside.at[0] > box("home")[0], "nothing stopped the write outside the project");
});

test("the permissions figure refuses a call outside the rule before anyone is asked, and passes one inside it on", () => {
  assert.deepEqual(flowStages("capabilities").map((stage) => stage.name), ["Set permissions", "Refuse", "Pass"]);
  const box = controlBoxes("capabilities"), [set, refuse, pass] = controlFrames("capabilities");
  const [first, second] = [box("permissions"), box("approval")];
  // The rule comes from the application, stands beside it, and is there for the rest of the run.
  assert.deepEqual(set.map((state) => state.things.rule.show), [false, true, true]);
  assert.ok([...refuse, ...pass].every((state) => state.things.rule.show));
  assert.ok(set.at(-1).things.rule.at[1] < box("tools")[1]);
  // A call outside the rule stops in the first gate. Nobody is asked, and the model is told.
  assert.ok(refuse.filter((state) => state.things.other.show).every((state) => state.things.other.at[0] < first[0] + first[2]));
  assert.ok(refuse.some((state) => state.things.other.is === "is-stopped") && refuse.some((state) => state.things.refused.show));
  assert.ok(refuse.every((state) => !state.things.say.show));
  // A call inside it passes the first gate and is still put to the user at the second.
  const through = pass.filter((state) => state.things.script.show).map((state) => state.things.script.at[0]);
  assert.ok(through.some((x) => x > first[0] && x < first[0] + first[2]) && through.some((x) => x > second[0] && x < second[0] + second[2]));
  assert.deepEqual(pass.filter((state) => state.things.say.show).map((state) => state.things.say.is), ["is-yes"]);
  // What the command then writes no rule has seen either: with no sandbox yet, both writes land.
  assert.deepEqual([pass.at(-1).things.inside.is, pass.at(-1).things.outside.is], ["is-landed", "is-breach"]);
});

test("the sandbox figure passes a command through both gates and stops its write outside the project", () => {
  assert.deepEqual(flowStages("sandbox").map((stage) => stage.name), ["Start the command", "Limit its writes"]);
  const box = controlBoxes("sandbox"), [start, stay] = controlFrames("sandbox");
  const sandbox = box("sandbox");
  // The same command as the lesson before, through the same two gates, and then into the sandbox. In a sandbox
  // run_command needs no approval, as examples/08_safety.py --sandbox shows, so the second gate asks nobody.
  assert.ok(start.every((state) => !state.things.say.show));
  assert.deepEqual(start.filter((state) => state.gate).map((state) => state.gate), ["permissions", "approval", "sandbox"]);
  assert.deepEqual(start.find((state) => state.gate === "approval").metrics.decided, ["a rule; nobody asked"]);
  assert.ok(start.at(-1).things.script.at[0] > sandbox[0] && start.at(-1).things.script.at[0] < sandbox[0] + sandbox[2]);
  // The write inside the project lands; the one outside stops within the sandbox, and the model is told.
  assert.ok(stay.every((state) => state.things.script.show && !state.things.say.show));
  const reached = stay.at(-1).things;
  assert.deepEqual([reached.inside.is, reached.inside.at[0] > box("project")[0]], ["is-landed", true]);
  assert.deepEqual([reached.outside.is, reached.outside.at[0] < sandbox[0] + sandbox[2]], ["is-stopped", true]);
  assert.ok(stay.some((state) => state.things.failed.show));
});

test("the MCP figure moves a server's tools into the registry, and every exchange through the client", () => {
  const figure = flowMarkup("mcp");
  for (const name of ["Loop", "Tools", "MCP Client", "MCP Server"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/servers\.|update\(|\(\)/.test(figure) && !figure.includes("player-setting"));
  const stages = flowStages("mcp");
  // Listing and calling happen at different times, so each is a page that plays on its own, as a hook's places
  // do, and not two marks on one timeline.
  assert.deepEqual(stages.map((stage) => [stage.name, stage.does]),
    [["Discover", "List a server’s tools into Tools"], ["Call", "Pass a call on to the server"]]);
  for (const stage of stages) assert.ok(figure.includes(`<strong>${stage.name}</strong><small>${stage.does}</small>`));
  assert.ok(figure.includes("flow-places") && !figure.includes("flow-timeline") && !figure.includes('type="range"'));
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("mcp", stage, frame));
  const xs = (states, thing) => states.filter((state) => state.things[thing].show).map((state) => state.things[thing].at[0]);
  // Discover: the client asks first; then each tool goes from the server to the client and on into the registry.
  assert.deepEqual(xs(frames(0), "count"), [932, 629, 629, 357]);
  assert.ok(frames(0).findIndex((state) => state.things.list.show) < frames(0).findIndex((state) => state.things.count.show));
  // The server lists a tool by its own name; the client gives it the name the model calls it by, before Tools has it.
  const named = frames(0).findIndex((state) => state.things.count.is === "is-named");
  assert.ok(named > frames(0).findIndex((state) => state.things.count.show));
  assert.equal(frames(0)[named].things.count.at[0], 629);
  assert.ok(figure.includes(">word_count<") && figure.includes(">mcp__example__word_count<"));
  // Call: the call leaves the loop, passes the tools and the client, and its result comes back the same way. The
  // tool it names, by the name Tools holds it by, lights as it is made; MCP Client takes the server's name off
  // before it sends the call on, so the server gets it by its own name.
  assert.deepEqual(xs(frames(1), "call"), [186, 629, 629, 789]);
  // From the client the call goes out on the transport, where its sentence says it is sent, and then into the server,
  // which lights as it lands, as tools/list does; the count appears there, in the server, with its sentence.
  const sent = frames(1).findIndex((state, index) => index && !state.things.call.show && frames(1)[index - 1].things.call.show);
  assert.deepEqual([frames(1)[sent].things.call.at[0], frames(1)[sent].gate], [932, "server"]);
  assert.ok(frames(1)[1].active.includes("count") && frames(1)[1].things.call.is === "is-named");
  const renamed = frames(1).findIndex((state) => state.things.call.show && state.things.call.is === "");
  assert.equal(frames(1)[renamed].things.call.at[0], 629);
  assert.equal(frames(1)[renamed - 1].things.call.at[0], 629);
  assert.match(frames(1)[renamed].caption, /the server knows it as word_count/);
  assert.match(frames(1)[sent].caption, /^The server counts four words/);
  assert.ok(frames(1)[sent].things.result.show && !frames(1)[sent - 1].things.result.show);
  // The count comes back the same way and rests in the Loop, which now has it.
  assert.deepEqual(xs(frames(1), "result"), [932, 629, 186, 79]);
  // What a server changes later is a sentence after the figure, not a third stage.
  assert.ok(!figure.includes("weather") && !figure.includes("list changed"));
});

test("the sessions film shows message origins, Session saves and Context copies read from them, in order", () => {
  const figure = flowMarkup("sessions");
  for (const name of ["Context", "Session", "Loop", "Model Client", "Tools", "Report"])
    assert.ok(figure.includes(`>${name}`), name);
  // Its parts carry the home map's marks and class colors, as every other figure's do.
  for (const [part, family] of [["loop", "runs"], ["model", "reach"], ["tools", "reach"], ["history", "data"], ["store", "data"]])
    assert.ok(new RegExp(`class="flow-part[^"]* c-${family}" data-part="${part}"`).test(figure), part);
  assert.ok(!figure.includes("Agent Loop") && !figure.includes("Harness"));
  assert.ok(!/SQLite|Run\.messages|add_items|get_items|sessions\.db|orders\.txt|#41|1 write/.test(figure));
  assert.ok(figure.includes('data-layout="overview"') && figure.includes('aria-label="Playback position"'));
  assert.ok(figure.includes("data-flow-caption") && figure.includes("Save a Report, Close the App, Open It Again"));
  assert.ok(!figure.includes("Scripted run") && !figure.includes('data-tw="next"'));
  // The home map's lines: the Loop saves to Session, Context loads from Session, the Loop uses Context. Nothing
  // goes from the Loop to Context, or from Context to Session. Every line's name is in lower case.
  const edge = (id) => figure.match(new RegExp(`data-edge="${id}"\\s+d="([^"]+)"`))?.[1];
  assert.match(edge("save"), /^M256 217V401H360$/);
  assert.match(edge("load"), /^M426 357V217$/);
  assert.match(edge("read"), /^M360 185H322$/);
  assert.ok(!figure.includes('data-edge="remember"') && !figure.includes('data-edge="detailSave"'));
  const names = [...figure.matchAll(/class="flow-edge-label[^"]*" data-edge-label="[^"]+"[^>]*>([^<]+)</g)].map(([, name]) => name);
  assert.deepEqual([...new Set(names)].sort(), ["call", "load", "request", "response", "result", "save", "use", "write"]);
  const stages = flowStages("sessions");
  assert.deepEqual(stages.map(stage => stage.name), ["Save results", "App closes", "Resume"]);
  const frames = stage => [...Array(stages[stage].frames).keys()].map(frame => flowState("sessions", stage, frame));
  const architecture = ["app", "loop", "history", "model", "tools", "store", "output"];
  const detail = ["detailMemory", "detailStore", "user", "call", "result", "answer", "keptCall", "keptResult", "keptAnswer"];
  for (const state of [0, 1, 2].flatMap(frames)) {
    assert.ok(state.caption.length > 0 && state.caption.length < 70);
    assert.ok(state.active.some(id => architecture.includes(id)), "the harness identifies the working component");
    assert.ok(state.active.some(id => detail.includes(id)), "the detail identifies its message or destination");
  }
  const inContext = thing => thing.show && thing.at[1] > 78 && thing.at[1] < 260;
  const inSession = thing => thing.show && thing.at[1] > 310;
  const first = frames(0);
  assert.equal(first.find(state => state.things.call.show).things.call.at[1], 22, "the call originates at Model");
  assert.equal(first.find(state => state.things.result.show).things.result.at[1], 58, "the result originates at Tools");
  // The tool's effect, the Loop's save to Session, and Context reading the saved rows are separate steps. A copy
  // for Context starts on its Session row and rises from there.
  const written = first.findIndex(state => state.things.effect.show);
  const stored = first.findIndex(state => inSession(state.things.keptCall) && inSession(state.things.keptResult));
  const copied = first.findIndex((state, at) => at > stored && state.things.call.show);
  const read = first.findIndex(state => inContext(state.things.call) && inContext(state.things.result));
  assert.ok(written < stored && stored < copied && copied < read,
    "tool effect, Session commit, copy from Session and Context read are separate steps");
  assert.ok(first[stored].active.includes("save") && first[stored].active.includes("loop"));
  assert.ok(first[copied].active.includes("load"));
  assert.deepEqual(first[copied].things.call.at, first[copied].things.keptCall.at);
  assert.deepEqual(first[copied].things.result.at, first[copied].things.keptResult.at);
  assert.equal(first[stored].things.keptResult.is, "is-new");
  assert.equal(first[read].things.call.is, "is-new");
  // A row never flies while it shows: one that changes place between two frames is hidden in at least one of them,
  // or travels between Session and Context.
  for (const state of first) {
    assert.equal(inContext(state.things.call), inContext(state.things.result), "Context receives the complete exchange");
    assert.equal(inSession(state.things.keptCall), inSession(state.things.keptResult), "Session receives the complete exchange");
  }
  const stopped = frames(1).at(-1);
  for (const key of ["user", "call", "result"]) assert.equal(stopped.things[key].show, false);
  for (const key of ["effect", "keptUser", "keptCall", "keptResult"]) assert.ok(stopped.things[key].show);
  assert.ok(stopped.off.includes("loop") && stopped.off.includes("detailMemory"));
  const resumed = frames(2);
  const loaded = resumed.findIndex(state => inContext(state.things.result));
  const requested = resumed.findIndex(state => state.active.includes("request"));
  const replied = resumed.findIndex(state => state.things.answer.show);
  const answerStored = resumed.findIndex(state => inSession(state.things.keptAnswer));
  const answerCopied = resumed.findIndex((state, at) => at > answerStored && state.things.answer.show);
  const answerRead = resumed.findIndex(state => inContext(state.things.answer));
  assert.ok(loaded < requested && requested < replied && replied < answerStored);
  assert.ok(answerStored < answerCopied && answerCopied < answerRead);
  assert.equal(resumed[replied].things.answer.at[1], 22, "the final response also originates at Model");
  assert.deepEqual(resumed[answerCopied].things.answer.at, resumed[answerCopied].things.keptAnswer.at);
  for (const state of resumed) {
    assert.ok(!state.active.includes("execute") && !state.active.includes("write"));
    assert.deepEqual(state.things.effect, stopped.things.effect, "resuming leaves the saved report unchanged");
    assert.deepEqual(state.things.keptResult.at, stopped.things.keptResult.at, "loading retains the recorded message");
  }
  // Every row that changes place between two frames is unseen in the first, or goes between Session and Context.
  const all = [0, 1, 2].flatMap(frames);
  for (const [at, state] of all.entries()) {
    if (!at) continue;
    for (const [key, thing] of Object.entries(state.things)) {
      const before = all[at - 1].things[key];
      if (String(before.at) === String(thing.at) || !before.show || !thing.show) continue;
      assert.ok(inSession(before) && inContext(thing) || inContext(before) && inSession(thing), `${key} flies at ${at}`);
    }
  }
});

test("the branches figure forks a second session at an earlier message and rewinds without deleting", () => {
  const figure = flowMarkup("branches");
  assert.ok(figure.includes(">Storage<") && !/BranchJournal|fork\(|\(\)/.test(figure));
  const stages = flowStages("branches");
  assert.deepEqual(stages.map((stage) => stage.name), ["Fork", "Rewind"]);
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("branches", stage, frame));
  const fork = frames(0);
  // The second session starts at the first exchange's last message, then holds two messages of its own.
  assert.deepEqual(fork[1].things.second.at[0], fork[0].things.a1.at[0]);
  assert.ok(fork[1].hide.includes("fork") && !fork.at(-1).hide.includes("fork"));
  assert.ok(fork.at(-1).things.u3.show && fork.at(-1).things.a3.show);
  // The first session is as it was: the same four messages, and its id on the last of them.
  for (const key of ["u1", "a1", "u2", "a2", "first"]) assert.deepEqual(fork.at(-1).things[key], fork[0].things[key], key);
  // The fork ends on what both sessions share, the first two messages. A rewind moves the first session's id back
  // from the formal draft to an earlier message. The messages after it are still there.
  assert.equal(fork.at(-1).caption, "Both sessions share the first two messages, “Write a toast” and “First draft”.");
  assert.deepEqual([fork.at(-1).about, fork.at(-1).active], [["u1", "a1"], ["u1", "a1"]]);
  const rewind = frames(1);
  assert.deepEqual(rewind[0].active, []);
  assert.equal(fork.at(-1).things.first.at[0], fork.at(-1).things.a2.at[0]);
  assert.equal(rewind[0].things.first.at[0], rewind[0].things.a1.at[0]);
  assert.equal(rewind.at(-1).things.first.at[0], rewind[0].things.a1.at[0]);
  assert.ok(rewind.at(-1).things.u2.show && rewind.at(-1).things.a2.show);
  assert.deepEqual([rewind.at(-1).things.u2.is, rewind.at(-1).things.a2.is], ["is-faint", "is-faint"]);
  assert.deepEqual(rewind.at(-1).things.second, rewind[0].things.second);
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
  // Each frame: the parts Context sends, down its panel, and the messages Session stores, down its own.
  const run = stages.flatMap((stage, s) => [...Array(stage.frames).keys()].map((frame) => {
    const state = flowState("compaction", s, frame);
    const down = (keys) => keys.filter((key) => state.things[key].show)
      .sort((a, b) => state.things[a].at[1] - state.things[b].at[1]);
    const all = Object.keys(state.things);
    return { stage: stage.name, ...state, sent: down(all.filter((key) => key in JULY_PARTS)),
      stored: down(all.filter((key) => key.startsWith("e"))) };
  }));
  // While the request grows, Context sends the tools, the system prompt and every message Session holds, and the
  // tokens are those of the request the frame sends.
  const grows = run.filter((state) => state.stage === "Request grows");
  for (const state of grows) {
    assert.deepEqual(state.sent.slice(2), state.stored.map((key) => key.slice(1)), state.caption);
    assert.deepEqual(state.metrics.stored, [String(state.stored.length)]);
  }
  assert.deepEqual([grows[0], grows[1], grows[3]].map((state) => state.sent),
    [JULY_REQUESTS.stable[0], JULY_REQUESTS.stable[1], JULY_REQUESTS.stable[3]]);
  assert.deepEqual([grows[0], grows[1], grows[3]].map((state) => state.metrics.request[0]),
    [0, 1, 3].map((index) => n(julyTokens(JULY_REQUESTS.stable[index]))));
  // The last request passes 70% of the window, so the run ends in a compaction.
  assert.ok(julyTokens(JULY_REQUESTS.stable[3]) >= 0.7 * 3000 && grows.at(-1).metrics.request[1] === "warn");
  // The model is sent the oldest turn to summarize; Session stores the summary after all eight messages; the turn
  // leaves the request, and then the summary stands where it stood, and the newest turn after it.
  const [asked, stored, left, replaced] = run.filter((state) => state.stage === "Compact");
  const turn = ["u1", "c1", "t1", "a1"];
  assert.ok(turn.every((key) => !left.things[key].show) && !left.things.summary.show);
  assert.deepEqual(left.sent, ["tools", "system", "u2", "c2", "t2", "a2"]);
  assert.deepEqual(left.sent.map((key) => left.things[key].at), left.sent.map((key) => stored.things[key].at));
  assert.ok(turn.every((key) => asked.active.includes(key)) && !asked.things.summary.show);
  assert.deepEqual(stored.stored, [...grows.at(-1).stored, "emarker"]);
  assert.equal(stored.things.emarker.is, "is-new");
  assert.deepEqual(stored.sent, asked.sent);
  assert.deepEqual(replaced.sent, ["tools", "system", "summary", "u2", "c2", "t2", "a2"]);
  assert.ok(replaced.things.u2.at[1] < stored.things.u2.at[1], "the kept turn moves up into the room the old one left");
  // The marker keeps the turn it did not summarize: four messages.
  assert.ok(figure.includes(`<span>summary, keep ${replaced.sent.length - 3}</span>`));
  // The next turn goes on from the summary: request 5 is the example's, and Session still holds every message.
  const end = run.filter((state) => state.stage === "Keep going");
  assert.deepEqual(end[1].sent, JULY_REQUESTS.compacted[0]);
  assert.deepEqual(end[1].metrics.request, [n(julyTokens(JULY_REQUESTS.compacted[0])), "ok"]);
  assert.deepEqual(end.at(-1).stored, [...stored.stored, "eu3"]);
  assert.ok(turn.every((key) => end.at(-1).about.includes(`e${key}`)));
  for (const state of run) assert.ok(/^[A-Z].*\.$/.test(state.caption) && state.caption.length <= 72, state.caption);
});

test("the output figure shows constrained decoding first, then the answer as a tool call the runtime checks", () => {
  const figure = flowMarkup("output");
  for (const name of ["Tools", "Loop", "Constrained decoding", "Model"]) assert.ok(figure.includes(`>${name}<`), name);
  assert.ok(!/parse_output|run\.output|response_format|\(\)/.test(figure));
  const stages = flowStages("output");
  assert.deepEqual(stages.map((stage) => stage.name), ["Constrained decoding", "Answer via tool call"]);
  // Each stage does without the other's part.
  assert.deepEqual(stages.map((stage) => [stage.gate, stage.off]), [["g1", ["tools"]], ["g2", ["decoding"]]]);
  // A tab says what happens in general words, never with the values of the example.
  assert.ok(stages.every((stage) => !/68|population|prose|\?/.test(`${stage.name} ${stage.does}`)));
  const frames = (stage) => [...Array(stages[stage].frames).keys()].map((frame) => flowState("output", stage, frame));
  // Constrained decoding: the schema reaches the provider with the request; of two tokens the model could write
  // next, the one that does not fit is stopped before anything is written, and the answer that comes out fits.
  const decoding = frames(0);
  assert.ok(decoding.findIndex((state) => state.things.schema.show) > decoding.findIndex((state) => state.things.ask.show));
  const stopped = decoding.find((state) => state.things.quote.is === "is-stopped");
  assert.ok(stopped.gate === "g1" && stopped.things.quote.at[0] > 660 && stopped.things.text.is === "");
  assert.equal(decoding.at(-1).things.text.is, "is-full is-landed");
  assert.ok(decoding.every((state) => !state.things.added.show && !state.things.call1.show && !state.things.error.show));
  // The tool call: the runtime adds a tool, the first call is stopped at it and an error goes back to the model,
  // and the second call is taken.
  const called = frames(1);
  assert.ok(called[1].things.added.show);
  const refused = called.findIndex((state) => state.things.call1.is === "is-stopped");
  const told = called.findIndex((state) => state.things.error.show);
  assert.ok(refused > 0 && told > refused && called[refused].gate === "g2");
  assert.ok(called.some((state) => !state.things.error.show && state.things.error.at[0] > 810));
  assert.equal(called.at(-1).things.call2.is, "is-landed");
  assert.ok(called.every((state) => !state.things.schema.show && !state.things.quote.show));
});

test("every part of the runtime has a mark before its name on the home map, and no outside system has one", () => {
  const map = renderRuntimeMap([curriculum.introduction, ...curriculum.lessons]);
  const parts = [...map.matchAll(/data-component="([a-z]+)">(.*?)<\/g>/gs)].map(([, id, body]) => [id, body.includes('class="part-mark"')]);
  const marked = parts.filter(([, has]) => has).map(([id]) => id).sort();
  assert.deepEqual(marked, Object.keys(MARKS).sort());
  assert.deepEqual(parts.filter(([, has]) => !has).map(([id]) => id).sort(), ["provider", "servers", "world"]);
  // The drawings are another project's, so its license travels with them.
  assert.ok(existsSync(new URL("../book/learn/lucide-LICENSE.txt", import.meta.url)));
  assert.ok(Object.values(MARKS).every((drawing) => !/<script|href|style=/.test(drawing)));
});

test("the runtime map assigns message history to Session independently of lesson order", () => {
  for (const lessons of [curriculum.lessons, [...curriculum.lessons].reverse()]) {
    const { nodes } = engineeringSpec({ id: "runtime", lessons });
    const part = (id) => nodes.find((node) => node.includes(`data-component="${id}"`));
    const n = lessonNumber(lessons, lessons.find((lesson) => lesson.id === "messages")).replace(/-[a-z]$/, "");
    assert.ok(part("session").includes(`class="e-badge" href="#/lesson/messages/0" aria-label="Lesson ${n}:`));
    assert.ok(!part("context").includes("#/lesson/messages/0"));
    assert.ok(part("context").includes('class="e-badge" href="#/lesson/compaction/0"'));
    assert.ok(part("hooks").includes('class="e-badge" href="#/lesson/hooks/0"'));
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
