// Hooks, Skills, Tool Search, MCP, Sandbox, Programmatic Tools and Async Tools show what their examples print. Each example is run
// for real here, its output read back, and the lesson's figure, film and pictures compared with it, and with the
// runtime's own strings where a figure quotes them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANSWER, ASYNC_RUN, CONTACTS } from "../book/learn/film-async.mjs";
import { events } from "../book/learn/films.mjs";
import { MCP_SERVER, MCP_TOOLS, SKILL_FILES, TOOL_SEARCH, flowMarkup, flowStages, flowState, mcpName, skillLine }
  from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
import { lessonDiagrams, programAnswer, programAsk, programCode } from "../book/learn/lesson-diagram-content.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const course = JSON.parse(read("book/learn/curriculum.json"));
const lesson = (id) => course.lessons.find((item) => item.id === id);

// The examples run offline with the standard library; python3 is skipped only where it is missing.
function python(...args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", ["-m", ...args], { cwd: root, encoding: "utf8", timeout: 60000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
// A lesson's command, as its Run tab gives it, without `uv run python -m`.
const command = (id) => lesson(id).example.replace(/^uv run python -m /, "").split(" ");

test("Async Tools: the contact lookup starts while the page is read, as the example checks, in figure and film", (t) => {
  const out = python(...command("async"));
  if (out === null) return t.skip("python3 is not installed");
  const said = Object.fromEntries(out.trim().split("\n").map((line) => line.split(/: (.*)/s).slice(0, 2)));
  assert.equal(said["fetch started while HTML was pending"], "True");
  assert.equal(said["send waited for all inputs"], "True");
  // The run the figure and the film both draw: the lookup starts before the page read ends.
  const { tasks, requests } = ASYNC_RUN;
  assert.ok(tasks.fetch_contacts[0] < tasks.read_html[1]);
  const figure = Object.fromEntries(lessonDiagrams.async.cells.map((cell) => [cell.id, cell]));
  assert.ok(figure.contacts.column < figure.page.column + figure.page.span);
  const run = events("async", { tools: "async" }).events;
  const at = (label) => run.findIndex((event) => event.label.startsWith(label));
  assert.ok(at("receipt · fetch_contacts running") < at("read_html done"));
  // send starts once the PDF, the contacts and the style have all finished and reached a request.
  const sent = requests.findIndex((request) => request.calls.includes("send"));
  for (const tool of ["save_pdf", "fetch_contacts", "read_style"]) {
    assert.ok(tasks[tool][1] <= tasks.send[0], tool);
    assert.ok(requests.slice(0, sent + 1).some((request) => request.inbox.includes(tool)), tool);
  }
  // The same answer, with the example's count of contacts, ends both settings of the film.
  assert.equal(said.answer, ANSWER);
  assert.equal(CONTACTS.length, 2);
  for (const tools of ["async", "plain"]) assert.equal(events("async", { tools }).events.at(-1).label, said.answer);
  // The run keeps the runtime's rule: a task's report joins the first request that starts after it ends, and a
  // wait_tasks call ends when the first running task does.
  requests.forEach((request, index) => {
    const before = requests[index - 1]?.at[0] ?? -1;
    const due = Object.entries(tasks).filter(([, [, end]]) => end > before && end <= request.at[0]).map(([tool]) => tool);
    assert.deepEqual([...request.inbox].sort(), due.sort(), `request ${index + 1}`);
    if (request.waits) {
      const running = Object.values(tasks).filter(([start, end]) => start <= request.at[1] && end >= request.at[1]);
      assert.equal(request.waits[1], Math.max(request.at[1], Math.min(...running.map(([, end]) => end))), `wait ${index + 1}`);
    }
  });
});

test("MCP: the figure's server offers the example server's tools, and Tools holds them by the names it prints", (t) => {
  assert.equal(lesson("mcp").source, "agent/mcp/server.py");
  assert.deepEqual(command("mcp"), ["examples.11_mcp"]);
  assert.ok(lesson("discovery").moreExamples.some((more) => more.example.endsWith("examples.25_mcp_discovery")));
  const out = python(...command("mcp"));
  if (out === null) return t.skip("python3 is not installed");
  const listed = [...out.matchAll(/^tool: (\S+)/gm)].map((match) => match[1]);
  assert.deepEqual(listed, MCP_TOOLS.map(mcpName));
  assert.match(out, new RegExp(`^server: ${MCP_SERVER} `, "m"));
  // The server lists them by its own names, and the figure's server holds those; Tools holds the prefixed names.
  const server = read("examples/mcp_server.py");
  const described = Object.fromEntries([...server.matchAll(/\{"name": "(\w+)", "description": "([^"]+)",\s+"inputSchema"/g)]
    .map((match) => [match[1], match[2]]));
  assert.deepEqual(Object.keys(described), MCP_TOOLS);
  const figure = flowMarkup("mcp");
  for (const name of MCP_TOOLS) assert.ok(figure.includes(`>${name}<`) && figure.includes(`>${mcpName(name)}<`), name);
  // What the model sees is each tool as McpServer.tools hands it over: the prefixed name, and the description
  // with the server named at its end.
  assert.match(read("agent/mcp/server.py"), /f"\{description\} \(MCP server \{self\.name\}\)"/);
  const seen = leadSections("mcp").find((section) => section.title === "What the model sees").figure;
  for (const [name, description] of Object.entries(described)) {
    assert.ok(seen.includes(`>${mcpName(name)}<`) && seen.includes(`${description} (MCP server ${MCP_SERVER})`), name);
  }
  // The call the figure plays is the example's: word_count of four words.
  assert.match(out, /"content": "4"/);
  assert.ok(figure.includes("&quot;4&quot;") || figure.includes('"4"'));
});

test("Tool Search: the figure holds, offers, finds and calls what examples/69_tool_search.py does", (t) => {
  assert.deepEqual(command("discovery"), ["examples.69_tool_search"]);
  const out = python(...command("discovery"));
  if (out === null) return t.skip("python3 is not installed");
  const said = Object.fromEntries(out.trim().split("\n").map((line) => line.split(/: (.*)/s).slice(0, 2)));
  const list = (key) => said[key].split(", ");
  const { held, total, offered, query, found, called } = TOOL_SEARCH;
  // A hundred held, the first ten drawn by name and description as the example defines them.
  assert.equal(Number(said["Tools held"]), total);
  const example = read("examples/69_tool_search.py");
  for (const [name, does] of held) assert.ok(example.includes(`tool('${name}', '${does}'`), name);
  const figure = flowMarkup("discovery");
  assert.ok(figure.includes(`${total - held.length} more tools`));
  // Every request offers the same three, in the example's order, and the figure lists them in it.
  assert.deepEqual(list("Offered in every request"), offered);
  assert.equal(said["Same tools in every request"], "True");
  const stages = flowStages("discovery");
  const state = flowState("discovery", 0, 1);
  const rows = Object.entries(state.things).filter(([, thing]) => thing.show && thing.at[0] === 780 && thing.at[1] < 180)
    .sort(([, a], [, b]) => a.at[1] - b.at[1]).map(([key]) => ({ finder: "find_tools", caller: "call_tool" })[key]
      ?? key.replace(/_offered$/, ""));
  assert.deepEqual(rows, offered);
  assert.equal(state.caption, `The request offers ${offered[0]}, a search tool and call_tool.`);
  // The system prompt names the groups; the figure's line opens with the first two.
  const groups = list("Groups named");
  assert.ok(figure.includes(`Groups: ${groups[0]} · ${groups[1]} · …`));
  // The search finds the three calendar tools, and two are called through call_tool, as the figure says.
  assert.deepEqual(list(`Search "${query}" found`), found);
  assert.ok(figure.includes(`Calls find_tools “${query}”`) && figure.includes(`Found ${found.length}, with their definitions`));
  for (const name of called) {
    assert.ok(said[`call_tool ${name}`] !== undefined, name);
    assert.ok(figure.includes(`Calls call_tool “${name}”`), name);
  }
  assert.equal(JSON.parse(said["call_tool calendar_search"]).length, 1);
  assert.ok(figure.includes("calendar_search: 1 event") && figure.includes(`calendar_cancel: ${said["call_tool calendar_cancel"]}`));
  // What was never sent, and the definitions the model read: the one offered and the three found.
  const never = Number(said["Definitions never sent"]);
  assert.equal(never, total - offered.filter((name) => held.some(([tool]) => tool === name)).length - found.length);
  const last = flowState("discovery", stages.length - 1, stages.at(-1).frames - 1);
  assert.equal(last.caption, `The other ${never} tools were never sent.`);
  assert.equal(last.metrics.offered[0], `${total - never} of ${total}`);
  // The user's task and the model's answer are the example's.
  assert.match(example, /agent\.run\('Cancel Thursday’s design review\.'\)/);
  assert.ok(figure.includes("Cancel Thursday’s design review."));
  assert.equal(said.Answer, "Cancelled Thursday’s design review.");
});

test("Hooks: the line the hook adds and the mask it writes are the example's", (t) => {
  const out = python(...command("hooks"));
  if (out === null) return t.skip("python3 is not installed");
  const guarded = out.split("hooks=[]:")[0];
  const added = guarded.match(/request: system 'You manage files\. (.+)'/)[1];
  const masked = guarded.match(/answer: (API_KEY=\S+)/)[1];
  const figure = flowMarkup("hooks");
  // The line the figure's hook adds is the example's, without its subject, so the request fits on its way.
  const line = figure.match(/class="flow-added"><span class="flow-row">.*?<\/svg>([^<]+)</s)[1];
  assert.ok(added.toLowerCase().endsWith(line.toLowerCase()) && line.split(" ").length >= 3, line);
  assert.ok(figure.includes(masked.replace("API_KEY=", "")), masked);
  // The write the hook refuses never ran: the file keeps its key.
  assert.match(guarded, /files: \{'config\.env': 'API_KEY=sk-live-1234'\}/);
});

test("Skills: Context lists each skill as the catalog writes it, and every picture counts the same lines", () => {
  assert.match(read("agent/ext/skills.py"), /f"- \{s\.name\}: \{s\.description\}"/);
  const figure = flowMarkup("skills");
  for (const file of SKILL_FILES) {
    assert.ok(figure.includes(skillLine(file)), skillLine(file));
    assert.ok(figure.includes(`${file[3]} lines`), file[0]);
  }
  // The file a reader opens before the figure shows its first lines and how many more it has: the figure's total.
  const opened = leadSections("skills")[0].figure;
  for (const [name, , lines, total] of SKILL_FILES) {
    const [, more] = opened.slice(opened.lastIndexOf(`${name}/SKILL.md`)).match(/… (\d+) more lines/);
    assert.equal(3 + lines.length + Number(more), total, name);
  }
  // The text that enters Context when the model reads the calendar skill opens as the file's instructions do.
  const stages = flowStages("skills");
  const last = flowState("skills", stages.length - 1, stages.at(-1).frames - 1);
  assert.ok(last.things.loaded.show && !last.things.system.show && last.things.listed.show);
  assert.ok(figure.includes(SKILL_FILES[0][2][0]));
});

test("Sandbox: the lesson runs its example in a sandbox where one is, nobody is asked, and the write outside stops", (t) => {
  assert.deepEqual(command("sandbox"), ["examples.08_safety", "--sandbox", "auto"]);
  const out = python(...command("sandbox"));
  if (out === null) return t.skip("python3 is not installed");
  const [first] = out.split("\n");
  // The scripted run writes outside the workspace, as the figure's command does.
  assert.match(out, /run_command \{"command": "echo done > \.\.\/outside\.txt"\}/);
  // Where no sandbox is available the example says so, every command asks and that write lands; inside one, nobody
  // is asked and it stops, as the figure draws it.
  if (first.startsWith("Sandbox: none")) {
    assert.match(out, /approved: /);
    assert.match(out, /^outside write landed: True$/m);
  } else {
    assert.doesNotMatch(out, /approved: /);
    assert.match(out, /^outside write landed: False$/m);
  }
  const blocked = flowState("sandbox", flowStages("sandbox").length - 1, flowStages("sandbox").at(-1).frames - 1);
  assert.equal(blocked.things.outside.is, "is-stopped");
  assert.match(read("agent/tools/shell/command.py"), /needs_approval = not sandbox\.isolated or policy\.network/);
  // The Run tab says both: what prints in a sandbox, and what prints without one.
  const about = (lesson("sandbox").exampleAbout ?? read("examples/08_safety.py")).replace(/\s+/g, " ");
  assert.match(about, /--sandbox auto/);
  assert.match(about, /write outside the workspace stops in the sandbox/);
  assert.match(about, /Without one, the first line says every command needs approval, and that write lands/);
});

test("Approval and Permissions: what the model is told is the registry's own error type", () => {
  const registry = read("agent/tools/registry.py");
  assert.match(registry, /\{"error": \{"type": "Refused", "message": refusal\}\}/);
  assert.match(registry, /\{"error": \{"type": "Rejected", "message": reason\}\}/);
  for (const [id, word] of [["safety", "rejected"], ["capabilities", "refused"], ["injection", "refused"]])
    assert.ok(flowMarkup(id).includes(`<span class="flow-pill is-file">${word}</span>`), id);
  // The example the Permissions lesson runs refuses the write outside drafts before it runs.
  const out = python(...command("capabilities"));
  if (out !== null) assert.match(out, /capability decisions: True, False, True/);
});

test("Programmatic Tools: the Run trace sends the program the figure shows and the example runs", (t) => {
  const run = events("program", { mode: "program" });
  for (const line of programCode.split("\n")) assert.ok(run.code.some((code) => code.startsWith(line)), line);
  const example = read("examples/20_programmatic.py");
  for (const line of programCode.split("\n")) assert.ok(example.includes(line.trim()), line);
  // The task is the one the example sends, in the figure and in both settings of the film.
  assert.ok(example.includes(`agent.run('${programAsk}')`));
  const figure = Object.fromEntries(lessonDiagrams.program.cells.map((cell) => [cell.id, cell]));
  assert.equal(figure["l-user"].title, programAsk);
  assert.equal(figure["r-user"].title, programAsk);
  for (const mode of ["program", "calls"]) assert.ok(events("program", { mode }).events.some((event) => event.label === programAsk), mode);
  const out = python("examples.20_programmatic");
  if (out === null) return t.skip("python3 is not installed");
  // One answer: what the example prints ends the figure and both settings of the film.
  const answer = out.match(/^answer: (.+)$/m)[1];
  assert.equal(answer, programAnswer);
  assert.equal(figure["r-answer"].title, answer);
  for (const mode of ["program", "calls"]) assert.equal(events("program", { mode }).events.at(-1).label, answer, mode);
});
