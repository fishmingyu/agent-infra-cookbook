import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hasLeadIn, leadIn, leadSections, partsFigure } from "../book/learn/lead-ins.mjs";

const curriculum = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"));
const lesson = (id) => curriculum.lessons.find((item) => item.id === id);
const said = (id) => leadSections(id).map((section) => `${section.title} ${section.sub || ""} ${section.text}`).join(" ");

test("lessons 08 to 16 open with still sections: a heading, a line beside it, a sentence or two", () => {
  const ids = ["branches", "compaction", "retrieval", "memory", "revisions", "hooks", "skills", "discovery", "mcp",
    "safety", "capabilities"];
  for (const id of ["request", "loop", "stream", ...ids]) {
    assert.ok(hasLeadIn(id) && leadIn(id, "before").includes('class="lead-section'), id);
    for (const section of leadSections(id)) {
      assert.ok(section.title.length <= 34 && section.sub && section.sub.length <= 70, `${id}: ${section.title}`);
      // Short enough to read before the figure: three sentences at most.
      assert.ok(section.text.length <= 330 && section.text.split(/[.:] /).length <= 5, `${id}: ${section.title}`);
      assert.ok(section.text.includes("**"), `${id}: ${section.title} marks what matters`);
    }
  }
  assert.equal(leadIn("sessions", "before"), "");
});

test("a lesson defines the words its figure uses before the figure", () => {
  // The window is what compaction is about, and no earlier lesson teaches it.
  assert.ok(leadIn("compaction", "before").includes("<strong>context window</strong>"));
  // Compaction is named and placed before its figure uses the word: Context does it, through the Model Client,
  // and the summary goes to Session. The same three parts stand in both rows of that picture.
  const placed = leadIn("compaction", "before");
  assert.ok(placed.includes("<strong>Compaction</strong>") && placed.includes("Session still holds every message"));
  for (const part of ["Session", "Context", "Model Client"])
    assert.equal(placed.split(`</svg>${part}</span>`).length - 1, 2, part);
  // The Loop is drawn once, between the two parts it talks to, in the lesson that builds it.
  const loop = leadIn("loop", "before");
  for (const part of ["Tools", "Loop", "Model Client"]) assert.ok(loop.includes(`</svg>${part}</span>`), part);
  assert.ok(loop.includes("<strong>Loop</strong>") && loop.includes(">tool call<") && loop.includes(">result<"));
  // Streaming is drawn on the row of parts lesson 04 drew, with what passes between them now.
  const stream = leadIn("stream", "before");
  for (const part of ["Tools", "Loop", "Model Client"]) assert.ok(stream.includes(`</svg>${part}</span>`), part);
  assert.ok(stream.includes(">response, in pieces<") && stream.includes(">call, once complete<"));
  // Structured output has a small picture for each half: two parts for the first, four for the second.
  const [schema, tool] = [partsFigure("output-schema"), partsFigure("output-tool")];
  assert.ok(schema.includes("</svg>Model Client</span>") && !schema.includes("</svg>Loop</span>"));
  for (const part of ["Tools", "Loop", "Model Client"]) assert.ok(tool.includes(`</svg>${part}</span>`), part);
  assert.ok(tool.includes(">answer, as a tool call<") && tool.includes(">error, or accepted<"));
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
  const all = ["request", "loop", "stream", "branches", "compaction", "retrieval", "memory", "revisions", "hooks", "skills", "discovery", "mcp",
    "safety", "capabilities"].map((id) => leadIn(id, "before") + leadIn(id, "after")).join("");
  for (const family of ["c-runs", "c-reach"]) assert.ok(all.includes(`sf-part ${family}`), family);
  assert.ok(!/\(\)|SQLite|Knowledge|search_knowledge|read_skill|before_request|compact_at/.test(all));
  // The closing table of Permissions sets the four controls of lessons 12, 15 and 16 side by side.
  const table = leadIn("capabilities", "after");
  for (const name of ["Hook", "Approval", "Sandbox", "Permissions"]) assert.ok(table.includes(`<th>${name}</th>`), name);
});
