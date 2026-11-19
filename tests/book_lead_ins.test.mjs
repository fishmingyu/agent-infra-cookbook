import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hasLeadIn, leadIn, leadSections, partsFigure } from "../book/learn/lead-ins.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => curriculum.lessons.find((item) => item.id === id);
const said = (id) => leadSections(id).map((section) => `${section.title} ${section.sub || ""} ${section.text}`).join(" ");

test("lessons open with still sections: a heading, a line beside it, and at most two sentences", () => {
  const ids = ["branches", "compaction", "retrieval", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities"];
  for (const id of ["request", "loop", "stream", ...ids]) {
    assert.ok(hasLeadIn(id) && leadIn(id, "before").includes('class="lead-section'), id);
    for (const section of leadSections(id)) {
      // A section that is its picture alone has no heading: the lesson's title already says what it is.
      if (section.bare) assert.ok(section.figure && !section.title, id);
      else assert.ok(section.title.length <= 34 && section.sub && section.sub.length <= 70, `${id}: ${section.title}`);
      // A section has a sentence only where its heading, the line beside it and its picture leave something
      // unsaid, and then two at most, with the new word marked. A section with neither sentence nor picture is
      // not a section.
      assert.ok(section.text || section.figure, `${id}: ${section.title} says nothing`);
      if (!section.text) continue;
      assert.ok(section.text.length <= 170 && section.text.split(/[.:] /).length <= 2, `${id}: ${section.title}`);
      assert.ok(section.text.includes("**"), `${id}: ${section.title} marks what matters`);
    }
  }
  // A picture that stands right over a workbench has one sentence that leads from the one to the other.
  // It hands the workbench to the reader: try it.
  for (const id of ["request", "stream"]) assert.ok(leadSections(id)[0].text.startsWith("Try it below"), id);
  // Sessions is the model lesson and has none; Hooks opens on its figure, whose tabs name the three places.
  for (const id of ["sessions", "hooks"]) assert.equal(leadIn(id, "before") + leadIn(id, "after"), "", id);
});

test("a lesson defines the words its figure uses before the figure", () => {
  // The window is what compaction is about, and no earlier lesson teaches it.
  assert.ok(leadIn("compaction", "before").includes("<strong>context window</strong>"));
  // Compaction is named and placed before its figure uses the word: Context does it, through the Model Client,
  // and the summary goes to Session. The same three parts stand in both rows of that picture.
  const placed = leadIn("compaction", "before");
  assert.ok(placed.includes("<strong>compaction</strong>") && placed.includes("Session still holds every message"));
  for (const part of ["Session", "Context", "Model Client"])
    assert.equal(placed.split(`</svg>${part}</span>`).length - 1, 2, part);
  // The Loop is drawn once, between the two parts it talks to, in the lesson that builds it.
  const loop = leadIn("loop", "before");
  for (const part of ["Tools", "Loop", "Model Client"]) assert.ok(loop.includes(`</svg>${part}</span>`), part);
  assert.ok(loop.includes(">tool call<") && loop.includes(">result<") && !loop.includes("lead-text"));
  // Streaming is a picture that keeps moving: pieces from the model, joined by the Model Client, whole to the
  // Loop. Tools has no place in it. The pieces joined are the whole reply, letter for letter.
  const stream = leadIn("stream", "before");
  for (const part of ["Loop", "Model Client"]) assert.ok(stream.includes(`</svg>${part}</span>`), part);
  assert.ok(!stream.includes("</svg>Tools</span>") && stream.includes(">pieces<") && stream.includes(">whole reply<"));
  const pieces = [...stream.matchAll(/class="sf-chip sf-piece"[^>]*>([^<]*)</g)].map((match) => match[1]);
  assert.equal(pieces.length, 5);
  assert.ok(stream.includes(`<code class="sf-chip sf-whole">${pieces.join("")}</code>`) && pieces.join("") === "Hello, Ada.");
  // Structured output has a small picture for each half: two parts for the first, four for the second.
  const [schema, tool] = [partsFigure("output-schema"), partsFigure("output-tool")];
  assert.ok(schema.includes("</svg>Model Client</span>") && !schema.includes("</svg>Loop</span>"));
  for (const part of ["Tools", "Loop", "Model Client"]) assert.ok(tool.includes(`</svg>${part}</span>`), part);
  // An arrow of such a picture carries a word or two: the figure under it says what travels and why.
  assert.ok(schema.includes(">schema<") && tool.includes(">tool call<") && tool.includes(">result<"));
  for (const picture of [schema, tool, loop, placed])
    for (const [, name] of picture.matchAll(/<small style="[^"]*">([^<]+)<\/small>/g)) assert.ok(name.split(" ").length <= 2, name);
  // Retrieval comes before Saved facts, so it says what Memory is itself.
  assert.ok(leadIn("retrieval", "before").includes("<strong>Memory</strong>"));
  assert.ok(leadIn("retrieval", "before").includes("<strong>passages</strong>"));
  // An abbreviation is spelled out where it first appears.
  assert.ok(leadSections("mcp")[0].title === "Model Context Protocol" && said("mcp").includes("MCP server"));
  // One word for one thing: the sandbox is never also "isolation".
  assert.ok(leadIn("safety", "before").includes("<strong>sandbox</strong>"));
  assert.ok(!/isolation/i.test(said("safety") + lesson("safety").takeaway));
  assert.ok(leadIn("capabilities", "before").includes("<strong>prompt injection</strong>"));
  assert.ok(said("request").includes("Model Client") && leadIn("request", "before").includes("part-mark"));
  // Updates & expiry searches Memory by key; it does not list facts as Saved facts does.
  assert.ok(said("revisions").includes("**searched**") && said("revisions").includes("**key**"));
});

test("a still figure draws runtime parts as the flow figures do, and carries no code", () => {
  const all = ["request", "loop", "stream", "branches", "compaction", "retrieval", "memory", "revisions", "skills", "discovery", "mcp",
    "safety", "capabilities"].map((id) => leadIn(id, "before") + leadIn(id, "after")).join("");
  for (const family of ["c-runs", "c-reach"]) assert.ok(all.includes(`sf-part ${family}`), family);
  assert.ok(!/\(\)|SQLite|Knowledge|search_knowledge|read_skill|before_request|compact_at/.test(all));
  // The closing table of Permissions sets the four controls of lessons 12, 15 and 16 side by side.
  const table = leadIn("capabilities", "after");
  for (const name of ["Hook", "Approval", "Sandbox", "Permissions"]) assert.ok(table.includes(`<th>${name}</th>`), name);
});
