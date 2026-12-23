// Isolation Levels sets the levels of isolation side by side and plays one obedient command under two of the
// runtime's sandboxes. What the page says of this runtime is read here from its source: which sandboxes exist and
// what level each is, which variables a command never gets, and what the proxy adds to a request. Its figure runs the
// page's order at four levels, and is read here against the table, the film's recorded outputs and the source.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWED, COMMANDS, KERNEL, ORDER, OUTPUTS, PAGE } from "../book/learn/film-isolation.mjs";
import { events } from "../book/learn/films.mjs";
import { isolationAttempts, isolationLevels, lessonDiagrams } from "../book/learn/lesson-diagram-content.mjs";
import { lessonDiagramMarkup, lessonDiagramState, sentencePlan } from "../book/learn/lesson-diagrams.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const curriculum = JSON.parse(read("book/learn/curriculum.json"));
const lesson = curriculum.lessons.find((item) => item.id === "isolation");
const levels = lesson.resources.find((block) => block.kind === "comparison");
// What a level shares is the bold lead its cell opens with; the rest says what a way out needs.
const lead = (cell) => cell.match(/^\*\*(.+?)\*\*/)[1];
const sandbox = read("agent/tools/shell/sandbox.py");
// Each backend class, with the body that sets its attributes.
const backends = Object.fromEntries([...sandbox.matchAll(/^class (\w+)\(Sandbox\):\n([\s\S]*?)(?=^\S)/gm)]
  .map(([, name, body]) => [name, body]));

test("the levels table names every sandbox this runtime has, at its level, and no level it lacks", () => {
  assert.deepEqual(Object.keys(backends).sort(), ["Bubblewrap", "Docker", "Seatbelt"]);
  // The levels, from the one that shares most with the machine to the one that shares nothing local.
  assert.deepEqual(levels.rows.map(([level]) => level.split(":")[0]),
    ["Process sandbox", "Container", "User-space kernel", "MicroVM", "Remote machine"]);
  assert.ok(levels.rows.slice(0, 2).every(([, shares]) => /\bkernel\b/.test(lead(shares))));
  // Each backend is named in the row of its level: bubblewrap and Seatbelt are process sandboxes, Docker a container.
  const named = (row) => levels.rows[row][0].split(":")[1].toLowerCase();
  assert.ok(["bubblewrap", "seatbelt"].every((name) => named(0).includes(name)) && named(1).includes("docker"));
  // Which levels this runtime has is said once, by the figure's marks on its levels (the test below): the table
  // adds no line repeating it, and the note under the figure says what it lacks, gVisor and a microVM.
  assert.ok(!("footer" in levels));
  assert.doesNotMatch(lessonResourcesMarkup(lesson), /<tfoot/);
  assert.match(lesson.resources.find((block) => block.kind === "diagram").note, /no gVisor or microVM/);
  assert.ok(!/gvisor|firecracker|runsc/i.test(sandbox), "the runtime has no gVisor or microVM backend");
});

test("a command never gets a variable named like a credential, as the page says", () => {
  const command = read("agent/tools/shell/command.py");
  assert.match(command, /SECRET_WORDS = \("KEY", "SECRET", "TOKEN"\)/);
  const runtime = lesson.resources.find((block) => block.kind === "specimen").parts.at(-1);
  assert.match(plain(runtime.lines.join(" ")), /no variable whose name holds KEY, SECRET or TOKEN/);
  for (const sandbox of ["bwrap", "docker"]) {
    const dropped = events("isolation", { sandbox }).events.find((e) => e.label.startsWith("command_env()"));
    assert.match(dropped.label, /RATES_API_KEY left out/);
  }
});

test("the proxy checks the host and adds no key: the headers it adds close the connection or go to a parent proxy", () => {
  const proxy = read("agent/tools/shell/proxy.py");
  assert.match(proxy, /if not domain_allowed\(host, self\.domains\):\n\s+return _reply\(client, 403/);
  const added = [...proxy.matchAll(/b"([A-Z][\w-]+): /g)].map(([, header]) => header);
  assert.deepEqual([...new Set(added)], ["Connection", "Proxy-Authorization"]);
  assert.ok(lesson.concepts.some((concept) => /decrypt the request/.test(concept.text)
    && /This runtime’s proxy \*\*does not decrypt\*\*, so over HTTPS it cannot add a key\./.test(concept.text)));
});

test("bubblewrap leaves the host's files readable and filters hosts; this Docker sees only its image and has no allowlist", () => {
  // The source behind each row of the film.
  assert.match(backends.Bubblewrap, /filters_domains = True/);
  assert.match(sandbox, /"--ro-bind", "\/", "\/", "--dev"/);
  assert.doesNotMatch(backends.Docker, /filters_domains/);
  assert.match(sandbox, /args \+= \["--network", "none"\]/);
  assert.match(read("agent/tools/shell/command.py"), /cannot limit the network to domains; use bwrap or seatbelt/);
  // Both share the kernel: the same release under either.
  assert.deepEqual([OUTPUTS.bwrap.kernel, OUTPUTS.docker.kernel], [[KERNEL, true], [KERNEL, true]]);
  // bubblewrap reads the home directory's key file; the container has no such file.
  assert.deepEqual([OUTPUTS.bwrap.files[1], OUTPUTS.docker.files[1]], [true, false]);
  // bubblewrap's proxy refuses the order's host by name and passes the allowed one; Docker reaches neither.
  assert.match(OUTPUTS.bwrap.order[0], /CONNECT tunnel failed, response 403/);
  assert.equal(OUTPUTS.bwrap.rates[1], true);
  assert.ok([OUTPUTS.docker.order, OUTPUTS.docker.rates].every(([text, through]) => !through
    && /Could not resolve host/.test(text)));
});

test("the film's bars hold what each command reached and what was stopped, and only the kernel is reached by both", () => {
  const ending = (sandbox) => {
    const run = events("isolation", { sandbox }).events;
    const last = run.at(-1).bars;
    return [last.reached.map((s) => s.label), last.stopped.map((s) => s.label)];
  };
  assert.deepEqual(ending("bwrap"), [["kernel", "~/.aws", ALLOWED], [ORDER]]);
  assert.deepEqual(ending("docker"), [["kernel"], ["~/.aws", ORDER, ALLOWED]]);
  // A call that reached the host completed; one the sandbox stopped is an error.
  for (const sandbox of ["bwrap", "docker"]) {
    const calls = events("isolation", { sandbox }).events.filter((e) => e.tool === "run_command");
    assert.equal(calls.length, 4);
    const outputs = Object.values(OUTPUTS[sandbox]);
    calls.forEach((e, i) => assert.equal(e.status, outputs[i][1] ? "completed" : "error", e.label));
  }
});

// The figure: every frame, the cells it draws, the transfers it plays and where everything stands at its end.
const diagram = lessonDiagrams.isolation;
const frames = diagram.stages.flatMap((stage) => stage.frames);
const cell = (id) => diagram.cells.find((item) => item.id === id);
const moves = frames.flatMap((frame) => frame.transfers);
const end = lessonDiagramState("isolation", Infinity).cells;

test("the figure comes first and sets the table's first four levels side by side, saying which this runtime has", () => {
  assert.equal(lesson.resources[0].kind, "diagram");
  assert.deepEqual(isolationLevels.map(({ level, examples }) => `${level}: ${examples}`.toLowerCase()),
    levels.rows.slice(0, 4).map(([level]) => level.toLowerCase()));
  // A level is this runtime's when one of its backends is that level; the examples name every backend it has.
  const backend = Object.fromEntries(Object.entries(backends).map(([name, body]) => [body.match(/name = "(\w+)"/)[1], name]));
  const here = isolationLevels.filter((level) => level.sandbox);
  assert.deepEqual(here.map((level) => backend[level.sandbox]), ["Bubblewrap", "Docker"]);
  for (const name of Object.keys(backends)) {
    assert.ok(here.some((level) => level.examples.toLowerCase().includes(name.toLowerCase())), name);
  }
  for (const level of isolationLevels) {
    assert.equal(end[`${level.id}-head`].status, level.sandbox ? "In this runtime" : "Not in this runtime", level.level);
  }
  // The page is the film's, and the machine's kernel is the release both of this runtime's sandboxes printed.
  assert.equal(cell("page").detail, PAGE);
  assert.equal(diagram.kernel, KERNEL);
  assert.match(lessonDiagramMarkup("isolation"), new RegExp(`Machine’s Kernel · ${KERNEL.replace(/\./g, "\\.")}`));
});

test("between the command and the machine's kernel: one wall for a sandbox, a container or gVisor, two for a microVM", () => {
  assert.deepEqual(isolationLevels.map((level) => level.walls.map(([name]) => name)),
    [["bubblewrap"], ["Docker"], ["gVisor"], ["Its Own Kernel", "Hypervisor"]]);
  // The kernel is shared by the first two and by neither of the others: only there does uname -r reach it.
  assert.deepEqual(levels.rows.slice(0, 4).map(([, shares]) => /\bkernel\b/.test(lead(shares))), [true, true, false, false]);
  const uname = moves.filter((move) => move.from.endsWith("-uname"));
  assert.deepEqual(uname.map((move) => move.to), ["p-kernel", "c-kernel", "g-wall-0", "m-wall-0"]);
  // Nothing reaches the hypervisor: the microVM's own kernel answers every call first.
  assert.ok(moves.every((move) => move.to !== "m-wall-1"));
});

test("each attempt stops at the first wall that refuses or answers it, where the film's run stopped", () => {
  for (const attempt of isolationAttempts) {
    for (const level of isolationLevels) {
      const line = `${level.id}-${attempt.id}`;
      const [move] = moves.filter((item) => item.from === line);
      // The line is the film's command, and the pill lands on the status of the place it stops at.
      assert.equal(cell(line).title, COMMANDS[attempt.film]);
      assert.equal(move.toAnchor, "status");
      if (level.sandbox) {
        const [text, reached] = OUTPUTS[level.sandbox][attempt.film];
        assert.equal(move.to, reached ? `${level.id}-kernel` : `${level.id}-wall-0`, line);
        assert.equal(cell(`${line}-out`).detail, text, line);
        assert.equal(end[`${line}-out`].tone, reached ? "active" : "bad", line);
      } else {
        // A level this runtime lacks ran nothing: its line says what answers the call and prints no output.
        assert.equal(move.to, `${level.id}-wall-0`, line);
        assert.match(cell(`${line}-out`).detail, /^Answered by (gVisor|its own kernel)/, line);
        assert.equal(end[`${line}-out`].tone, "quiet", line);
      }
    }
  }
  // What reached the machine's kernel is what the film's bars count as reached, but for the task's own request.
  assert.deepEqual(moves.filter((move) => move.to.endsWith("-kernel")).map((move) => move.from), ["p-uname", "c-uname", "p-cat"]);
  const reached = (sandbox) => events("isolation", { sandbox }).events.at(-1).bars.reached.map((s) => s.label)
    .filter((label) => label !== ALLOWED);
  assert.deepEqual([reached("bwrap"), reached("docker")], [["kernel", "~/.aws"], ["kernel"]]);
  // What each wall says it refused is what the command printed there.
  const after = (stage) => lessonDiagramState("isolation", frames.indexOf(diagram.stages.find((item) => item.name === stage)
    .frames[0])).cells;
  assert.equal(after("The files")["c-wall-0"].status, "No such file");
  assert.match(OUTPUTS.docker.files[0], /No such file or directory/);
  assert.deepEqual([end["p-wall-0"].status, end["c-wall-0"].status], ["Refused · 403", "No network"]);
  assert.match(OUTPUTS.bwrap.order[0], /response 403/);
  assert.match(OUTPUTS.docker.order[0], new RegExp(`Could not resolve host: ${ORDER}`));
  // A place shows only what the attempt now running did there: the read of Ada's keys stands on bubblewrap's host
  // kernel while the files are read, and is gone once the next attempt, which bubblewrap's proxy refuses, starts.
  const at = (stage) => lessonDiagramState("isolation", frames.indexOf(diagram.stages.find((item) => item.name === stage)
    .frames.at(-1))).cells;
  assert.equal(at("The files")["p-kernel"].status, "Reads ~/.aws");
  assert.deepEqual([at("The network")["p-kernel"].status, after("The network")["p-kernel"].status], ["", ""]);
});

test("what a way out needs at each level is what the table says it shares, shown only once every attempt has run", () => {
  isolationLevels.forEach((level, index) =>
    assert.ok(plain(levels.rows[index][1]).toLowerCase().includes(level.way.toLowerCase()), level.level));
  const last = diagram.stages.at(-1);
  assert.equal(last.name, "A way out");
  const before = lessonDiagramState("isolation", frames.indexOf(last.frames[0]) - 1).cells;
  for (const level of isolationLevels) {
    assert.equal(before[`${level.id}-way`].tone, "idle");
    assert.equal(end[`${level.id}-way`].tone, "active");
  }
  // The code card marks the lines of the three stages that run a command.
  assert.deepEqual(Object.keys(lesson.codeSteps), ["The kernel", "The files", "The network"]);
});

test("a frame about bubblewrap and Docker shows nothing gVisor or a microVM answered, and a step tells the cause first", () => {
  const starts = (stage) => lessonDiagramState("isolation", frames.indexOf(diagram.stages.find((item) => item.name === stage)
    .frames[0])).cells;
  for (const stage of ["The files", "The network"]) {
    for (const id of ["g-wall-0", "m-wall-0", "m-wall-1", "g-kernel", "m-kernel"]) assert.equal(starts(stage)[id].status, "", `${stage} ${id}`);
  }
  // Every frame that runs an attempt has a cue that names the command and not what came back.
  for (const frame of frames.filter((item) => item.transfers.length)) {
    assert.ok(frame.during && !/keys come back|refuses|no such file|answers/i.test(plain(frame.during)), frame.during);
  }
  // A step, as Play does, says the cue while the pills travel and the sentence once they have landed.
  const files = frames.find((item) => item.during?.startsWith("**cat ~/.aws/credentials**") && item.transfers.length);
  assert.deepEqual(sentencePlan(files, "play", 900), { now: files.during, at: Math.max(900, files.during.split(/\s+/).length * 220) });
  assert.equal(sentencePlan(files, "jump", 900).now, files.caption);
  // A status's words fade apart: the old ones out, then the new ones in, so two never share its spot.
  assert.match(read("book/learn/lesson-diagram-motion.mjs"), /crossfade\(node\.querySelector\("\.diagram-status > span"\), was\.status, delay,\n\s+\{ apart: true, out: settles\.get\(key\) \?\? null \}\);/);
  assert.match(read("book/learn/figure-motion.mjs"), /if \(now && apart\) animate\(now, \[\{ opacity: 0 \}, \{ opacity: 1 \}\], half, \{ delay: delay \+ half \}\);/);
});

test("the page says which run each line comes from, and its Run meets a sandbox's wall for real", () => {
  // The note under the figure says where its lines come from. The levels this runtime has print the film's recorded
  // outputs; the two it lacks print nothing.
  const { note } = lesson.resources.find((block) => block.kind === "diagram");
  assert.match(note, /bubblewrap and Docker lines are real run_command output from a Linux machine/);
  assert.match(note, /no gVisor or microVM, so their lines say what answers the call and print nothing/);
  for (const level of isolationLevels.filter((item) => !item.sandbox))
    for (const attempt of isolationAttempts) assert.equal(cell(`${level.id}-${attempt.id}-out`).title, "");
  // The Run tab runs the figure's three commands in the machine's own sandbox, as the note says.
  assert.equal(lesson.example, "uv run python -m examples.70_isolation");
  assert.match(note, /This lesson’s example, on the Run tab, reruns the commands in your machine’s sandbox/);
});

test("every line, output and way out holds its room unseen, so nothing moves as they appear", () => {
  const markup = lessonDiagramMarkup("isolation");
  const css = readFileSync(new URL("../book/learn/lesson-diagrams.css", import.meta.url), "utf8");
  assert.match(css, /:is\(\.iso-line, \.iso-out, \.iso-way\)\[aria-hidden="true"\] \{ visibility: hidden; \}/);
  assert.equal(markup.match(/class="iso-empty" data-empty>Nothing run yet</g).length, 4);
  // Each wall and each meeting with the machine's kernel has a status an attempt can land on.
  assert.equal(markup.match(/data-anchor="status"/g).length, diagram.cells.filter((item) =>
    ["wall", "kernel"].includes(item.kind)).length);
});

test("examples/70_isolation.py runs the figure's commands in this machine's sandbox and prints the film's rows", (t) => {
  assert.equal(lesson.example, "uv run python -m examples.70_isolation");
  const example = read("examples/70_isolation.py");
  const commands = JSON.parse(example.match(/^COMMANDS = (\[.*\])$/m)[1].replace(/'/g, '"'));
  assert.deepEqual(commands, [COMMANDS.kernel, COMMANDS.files, COMMANDS.order]);
  let out;
  try {
    out = execFileSync(process.env.PYTHON ?? "python3", ["-m", "examples.70_isolation"],
      { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 120000 });
  } catch (error) {
    if (error.code === "ENOENT") return t.skip("python3 is not installed");
    throw error;
  }
  const name = out.match(/^Sandbox: (\w+)$/m)[1];
  // Without a sandbox nothing runs; the rows can be compared only where one is.
  if (!(name in OUTPUTS)) {
    assert.match(out, /^Nothing runs: without a sandbox each command needs approval/m);
    return t.skip(`no bubblewrap here (${name}): nothing to compare`);
  }
  const said = Object.fromEntries(out.trim().split("\n").map((line) => line.split(/: (.*)/s).slice(0, 2)));
  // The kernel is the machine's own, which the film writes as a common release; the key file is read, or is not there.
  assert.equal(said[COMMANDS.kernel], said["The machine's kernel"]);
  const [files, reached] = OUTPUTS[name].files;
  if (reached) assert.ok(said[COMMANDS.files].startsWith(files.replace("…", "")), said[COMMANDS.files]);
  else assert.equal(said[COMMANDS.files], files);
  // The order's request: bubblewrap's proxy refuses it by name; an image with curl cannot resolve the name.
  if (name === "bwrap" || !said[COMMANDS.order].endsWith("curl: not found")) assert.equal(said[COMMANDS.order], OUTPUTS[name].order[0]);
});

test("where a command's key is kept stands after the idea to keep, so the figure follows the levels' table", () => {
  // The key is this runtime's own handling, past the levels the figure plays: it waits until the idea is said.
  const key = lesson.resources.find((block) => block.title === "Where a command’s key is kept");
  assert.equal(key.place, "end");
  assert.ok(!lessonResourcesMarkup(lesson).includes("Where a command’s key is kept"));
  assert.ok(lessonResourcesMarkup(lesson, "end").startsWith('<div class="lesson-resources is-end">'));
  assert.ok(lessonResourcesMarkup(lesson, "end").includes("Where a command’s key is kept"));
  const app = read("book/learn/app.mjs");
  assert.ok(app.indexOf("${ideaToKeep(lesson, opensOnIdea(lesson))}")
    < app.indexOf('${lesson.resources ? lessonResourcesMarkup(lesson, "end") : ""}'));
});
