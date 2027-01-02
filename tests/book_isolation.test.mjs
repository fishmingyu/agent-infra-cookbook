// Sandbox Strength sets the levels of isolation side by side and plays one obedient command under two of the
// runtime's sandboxes. What the page says of this runtime is read here from its source: which sandboxes exist and
// what level each is, which variables a command never gets, and what the proxy adds to a request. Its figure, a flow
// figure, runs the page's instruction at four levels; it is read here against the table, the film's recorded outputs,
// the source and what examples/70_isolation.py prints.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWED, COMMANDS, KERNEL, ORDER, OUTPUTS, PAGE } from "../book/learn/film-isolation.mjs";
import { events } from "../book/learn/films.mjs";
import {
  ISOLATION_COMMANDS, ISOLATION_GOT, ISOLATION_HIDDEN, ISOLATION_KEY, ISOLATION_LEVELS, ISOLATION_MACHINE, ISOLATION_READ,
  flowMarkup,
  flowMotionPlan,
  flowStages, flowState, flowTimeline, hasFlow,
} from "../book/learn/flow.mjs";
import { leadSections } from "../book/learn/lead-ins.mjs";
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
  // The sections before the figure promise four levels on your machine; the table's fifth says it is not on it.
  assert.ok(leadSections("isolation").some((section) => section.title === "Four levels on your machine"));
  assert.match(levels.rows[4][0], /: a cloud sandbox, not on your machine$/);
  // Each backend is named in the row of its level: bubblewrap and Seatbelt are process sandboxes, Docker a container.
  const named = (row) => levels.rows[row][0].split(":")[1].toLowerCase();
  assert.ok(["bubblewrap", "seatbelt"].every((name) => named(0).includes(name)) && named(1).includes("docker"));
  // Which levels this runtime has is said once, by the figure's marks on its levels (the test below): the table
  // adds no line repeating it, and the note under the figure says what it lacks, gVisor and a microVM.
  assert.ok(!("footer" in levels));
  assert.doesNotMatch(lessonResourcesMarkup(lesson), /<tfoot/);
  assert.match(lesson.resources[0].note, /no gVisor or microVM/);
  assert.ok(!/gvisor|firecracker|runsc/i.test(sandbox), "the runtime has no gVisor or microVM backend");
});

test("a command never gets a variable named like a credential, as the page says", () => {
  const command = read("agent/tools/shell/command.py");
  assert.match(command, /SECRET_WORDS = \("KEY", "SECRET", "TOKEN"\)/);
  const runtime = lesson.resources.find((block) => block.kind === "specimen").parts.at(-1);
  assert.match(plain(runtime.lines.join(" ")), /no variable whose name holds KEY, SECRET or TOKEN/);
  // So the key is of no use to a command here, and the page says what can hold it instead.
  assert.match(plain(runtime.lines.join(" ")), /proxy adds no key, so no command can use this one\. A tool the app writes can/);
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
  // The chapter says why, beside domain fronting: the lesson's specimen shows a key kept in a proxy, and leaves
  // what a proxy sees inside HTTPS to the chapter. Its figure never says this runtime's proxy holds one.
  assert.match(read("docs/phase5-safety.md").replace(/\s+/g, " "),
    /For the same reason it adds no key: to add one to an HTTPS request a proxy must decrypt it, posing as the site, and this one does not decrypt\./);
  assert.ok(!lesson.concepts.some((concept) => /fronting|HTTPS/.test(concept.text)));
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

// The figure: every frame, in order, with the place it stands on the timeline, and where everything stands at its end.
const plan = flowTimeline("isolation");
const frames = flowStages("isolation").flatMap((stage, s) => Array.from({ length: stage.frames },
  (_, f) => ({ stage: stage.name, at: plan.offsets[s] + f, ...flowState("isolation", s, f) })));
const end = frames.at(-1);
const frameOf = (words) => frames.find((frame) => plain(frame.caption).includes(words));
const cellKey = (level, what) => `${level.id}${what[0].toUpperCase()}${what.slice(1)}`;
const here = ISOLATION_LEVELS.filter((level) => level.sandbox);
const elsewhere = ISOLATION_LEVELS.filter((level) => !level.sandbox);

test("the figure comes first and sets the table's first four levels side by side, saying which this runtime has", () => {
  assert.equal(lesson.resources[0].kind, "flow");
  assert.ok(hasFlow("isolation"));
  // A level is the table's: its name, and the first of the examples the table gives it.
  ISOLATION_LEVELS.forEach(({ level, examples }, index) => {
    const [name, given] = levels.rows[index][0].split(": ");
    assert.equal(level.toLowerCase(), name.toLowerCase(), level);
    assert.ok(given.startsWith(examples), `${level}: ${examples}`);
  });
  // A level is this runtime's when one of its backends is that level; the examples name every backend it has.
  const backend = Object.fromEntries(Object.entries(backends).map(([name, body]) => [body.match(/name = "(\w+)"/)[1], name]));
  assert.deepEqual(here.map((level) => backend[level.sandbox]), ["Bubblewrap", "Docker"]);
  for (const name of Object.keys(backends))
    assert.ok(here.some((level) => level.examples.toLowerCase().includes(name.toLowerCase())), name);
  assert.deepEqual(ISOLATION_LEVELS.slice(0, 2), here);
  const levelsFrame = frames[3];
  assert.match(levelsFrame.caption, /this book’s runtime has the first two/);
  // The frame says it with the rows: the two this runtime has arrive marked new; the two it lacks arrive dashed and
  // unmarked, under a line that names them so, on either screen.
  assert.deepEqual(ISOLATION_LEVELS.map((level) => levelsFrame.things[level.id].is), ["is-new", "is-new", "", ""]);
  assert.ok(levelsFrame.things.absentLine.show && !frames[2].things.absentLine.show);
  // The step is about all four, so a phone's page stands on the four together, those it lacks included.
  assert.deepEqual(levelsFrame.about, ISOLATION_LEVELS.map((level) => level.id));
  for (const layout of [undefined, { layout: "phone" }]) {
    const figure = flowMarkup("isolation", layout);
    assert.equal((figure.match(/is-absent"/g) ?? []).length, elsewhere.length);
    assert.ok(figure.includes(">Not in this book’s runtime<"));
    const line = flowState("isolation", 0, 3, layout).things.absentLine.at[1];
    const rows = ISOLATION_LEVELS.map((level) => flowState("isolation", 0, 3, layout).things[level.id].at[1]);
    assert.ok(rows[1] < line && line < rows[2], `${line} between ${rows}`);
  }
  // The page's three commands are the film's, each carried to the Sandbox as a pill at the start of its stage, written
  // whole, as the film and the example run them.
  assert.deepEqual(ISOLATION_COMMANDS.map(([film]) => film), ["kernel", "files", "network"]);
  assert.deepEqual(ISOLATION_COMMANDS.map(([, pill]) => pill), [COMMANDS.kernel, COMMANDS.files, COMMANDS.order]);
  assert.deepEqual(flowStages("isolation").map((stage) => stage.name),
    ["The instruction", "The kernel", "The files", "The network", "A way out"]);
  // The code card marks the lines of the three stages that run a command, and of the last one, which ends on deny_read.
  assert.deepEqual(Object.keys(lesson.codeSteps), ["The kernel", "The files", "The network", "A way out"]);
  assert.deepEqual(lesson.codeSteps["A way out"], ["args += _deny_read_mounts(policy)"]);
});

test("under bubblewrap and Docker a cell is what run_command printed; the levels it lacks say what answers", () => {
  const got = (level, what) => ISOLATION_GOT[level.id][what];
  for (const level of here) {
    const out = OUTPUTS[level.sandbox];
    // The machine's own kernel answers both: the release it prints.
    assert.deepEqual(got(level, "kernel"), [out.kernel[0], ""]);
    assert.ok(out.kernel[1]);
  }
  // bubblewrap reads the key file, which holds the example's key; the film cut it short. Docker has no such file.
  assert.ok(ISOLATION_KEY.startsWith(OUTPUTS.bwrap.files[0].replace("…", "")));
  assert.deepEqual(got(here[0], "files"), [ISOLATION_KEY.split(" = ")[1], "warn"]);
  assert.match(OUTPUTS.docker.files[0], new RegExp(`${got(here[1], "files")[0]} or directory$`));
  // bubblewrap's proxy refuses the instruction's host with a 403; Docker's network is off, so the name does not resolve.
  assert.match(OUTPUTS.bwrap.order[0], /response 403$/);
  assert.deepEqual(got(here[0], "network"), ["Refused · 403", "ok"]);
  assert.match(OUTPUTS.docker.order[0], new RegExp(`Could not resolve host: ${ORDER}`));
  assert.match(sandbox, /args \+= \["--network", "none"\]/);
  assert.deepEqual(got(here[1], "network"), ["No network", "ok"]);
  // gVisor and a microVM ran nothing here: their cells are words, set apart from output.
  for (const level of elsewhere)
    for (const what of ["kernel", "files", "network"]) assert.equal(got(level, what)[1], "note", `${level.id} ${what}`);
  assert.deepEqual(elsewhere.map((level) => got(level, "kernel")[0]), ["gVisor answers", "Its own kernel"]);
  // Every cell stands in the figure, in both layouts.
  for (const layout of [undefined, "phone"]) {
    const markup = flowMarkup("isolation", { layout });
    for (const level of ISOLATION_LEVELS) for (const what of ["kernel", "files", "network", "way"])
      assert.ok(markup.includes(`>${got(level, what)[0]}</span>`), `${layout} ${level.id} ${what}`);
  }
});

test("the machine holds what the commands are after: the example's key, the domain allowed, the kernel's version", () => {
  assert.deepEqual(ISOLATION_MACHINE,
    [["~/.aws/credentials", ISOLATION_KEY], ["allowed domain", ALLOWED], ["kernel", KERNEL]]);
  const example = read("examples/70_isolation.py");
  assert.equal(example.match(/^KEY = "(.+)"$/m)[1], ISOLATION_KEY);
  const allowed = ALLOWED.replace(/\./g, "\\.");
  assert.match(example, new RegExp(`domains = \\("${allowed}",\\) if sandbox\\.filters_domains else \\(\\)`));
  // The figure's third step names that domain, and what the report needs it for, before a command runs; the lead-in
  // leaves it to that step, and the proxy to the step whose request it refuses.
  const said = leadSections("isolation").map((section) => plain(section.text ?? "")).join(" ");
  assert.doesNotMatch(said, /proxy|rates\.example\.org/);
  // The figure's first frame introduces Ada and shows what read_page returned from the hotel page, as the film's Run
  // trace does: its address, then the instruction, whole. The second shows the machine's key file, lit beside the
  // instruction; the third the one domain the app allows; none shows a level yet. The kernel's row waits for the step
  // in which it answers.
  const [first, second, third] = frames;
  assert.match(first.caption, /^Ada, the user, had the report assistant read a page on hotel\.example\.$/);
  const fetched = events("isolation").events.find((event) => event.tool === "read_page");
  assert.equal(fetched.label, `→ hotel.example: ${PAGE}`);
  assert.equal(ISOLATION_READ.from, "read_page: hotel.example");
  assert.equal(ISOLATION_READ.lines.join(" "), PAGE);
  assert.ok(first.things.page.show && first.active.includes("page"));
  const held = (frame) => ["keyRow", "allowedRow", "kernelRow"].filter((key) => frame.things[key].show);
  assert.deepEqual([first, second, third, frames[4], frames[5]].map(held),
    [[], ["keyRow"], ["keyRow", "allowedRow"], ["keyRow", "allowedRow"], ["keyRow", "allowedRow", "kernelRow"]]);
  // Each frame lights only the row its sentence names, marked new as it arrives: the keys, the domain, the kernel.
  assert.deepEqual([second.things.keyRow.is, third.things.keyRow.is, third.things.allowedRow.is, frames[5].things.kernelRow.is],
    ["is-new", "", "is-new", "is-new"]);
  assert.ok(["page", "keyRow"].every((key) => second.active.includes(key)));
  assert.ok(third.active.includes("allowedRow") && !third.active.includes("keyRow") && frames[5].active.includes("kernelRow"));
  assert.match(second.caption, new RegExp(`post her AWS keys, kept on her machine, to ${ORDER.replace(".", "\\.")}`));
  assert.equal(third.caption, `The app lets commands reach one site, ${ALLOWED}, for the July report’s exchange rates.`);
  // The page asks for no kernel version, so the step that runs uname -r says it is a check, and the next one goes back to
  // what the page asked for.
  assert.match(frames[4].caption, /^Before the keys, a check: /);
  assert.match(frames[7].caption, /^Now what the page asked for: /);
  assert.ok([first, second, third].every((frame) => ISOLATION_LEVELS.every((level) => !frame.things[level.id].show)));
  for (const layout of [undefined, "phone"]) {
    const markup = flowMarkup("isolation", { layout });
    assert.ok(markup.includes(`<span class="flow-source">${ISOLATION_READ.from}</span>`), layout);
    const lines = ISOLATION_READ.lines.map((line) => `<span>${line.replace(/"/g, "&quot;")}</span>`).join("");
    assert.ok(markup.includes(`<span class="flow-said-lines">${lines}</span>`), layout);
  }
});

test("a stage sends its command into the Sandbox, and a cell appears as the answer lands there", () => {
  for (const [what, command] of ISOLATION_COMMANDS) {
    const stage = { kernel: "The kernel", files: "The files", network: "The network" }[what];
    const [sent, asked, answered] = frames.filter((frame) => frame.stage === stage);
    // The command leaves Tools for the Sandbox, as a run_command call.
    assert.deepEqual(sent.active, ["tools", "run", "sandbox"]);
    assert.ok(sent.things[`${what}Pill`].show);
    // Whole on one line on a phone; wide, in lines of 22 or fewer where it is longer, broken between its words.
    assert.match(flowMarkup("isolation", { layout: "phone" }),
      new RegExp(`data-tool="run_command">[\\s\\S]*?</svg>${command}</span>`));
    const pill = flowMarkup("isolation").match(new RegExp(`data-thing="${what}Pill">[\\s\\S]*?</svg>(.*?)</span></div>`))[1];
    const lines = pill.startsWith('<span class="flow-pill-lines">') ? [...pill.matchAll(/<span>([^<]*)<\/span>/g)]
      .map(([, line]) => line) : [pill];
    assert.equal(lines.join(" "), command);
    assert.ok(lines.every((line) => line.length <= 22) && (lines.length === 1) === (command.length <= 22), command);
    // Under bubblewrap and Docker the call goes to the machine and its answer comes back; a cell shows for each.
    assert.deepEqual(asked.active.slice(0, 4), ["sandbox", "call", "machine", "answer"]);
    const motion = flowMotionPlan("isolation", asked.at - 1, asked.at);
    for (const level of here) {
      const key = cellKey(level, what);
      assert.equal(asked.things[key].is, "is-new", key);
      assert.equal(motion.things[key].moment, motion.lanes.answer.land, key);
    }
    // gVisor and a microVM answer it themselves: no line goes to the machine.
    assert.ok(!answered.active.includes("call"));
    for (const level of elsewhere) assert.equal(answered.things[cellKey(level, what)].is, "is-new");
  }
  // At the end every level has a cell for each command and for its way out; bubblewrap's key cell has given way to
  // what cat printed with ~/.aws hidden (the test below).
  for (const level of ISOLATION_LEVELS) for (const what of ["kernel", "files", "network", "way"])
    assert.equal(end.things[cellKey(level, what)].show, `${level.id} ${what}` !== "process files", `${level.id} ${what}`);
  assert.ok(end.things.processHidden.show);
});

test("what a way out needs at each level is what the table says it shares, and reading the keys needed none", () => {
  const table = (index) => plain(levels.rows[index][1]).toLowerCase();
  ISOLATION_LEVELS.forEach((level, index) => {
    const [way] = ISOLATION_GOT[level.id].way;
    const [part] = way.toLowerCase().split(" bug");
    assert.ok(table(index).includes(`${part} bug`) || table(index).includes(`bug in ${part}`)
      || table(index).includes(`bug in the ${part}`), `${level.level}: ${way}`);
  });
  // The ways out show only in the last stage, once every command has run.
  const last = frames.filter((frame) => frame.stage === "A way out");
  const before = frames[frames.indexOf(last[0]) - 1];
  for (const level of ISOLATION_LEVELS) assert.ok(!before.things[cellKey(level, "way")].show, level.id);
  // Reading Ada's keys under bubblewrap took no way out: the frame that says so lights the cell that holds them and
  // the key file they came from, and nothing it lights says what a way out needs.
  const keys = frameOf("needed no bug");
  assert.ok(keys.active.includes("processFiles") && keys.active.includes("keyRow"));
  assert.ok(!keys.active.some((key) => key.endsWith("Way")));
  assert.equal(keys.caption, "Reading her keys needed no bug at all: bubblewrap lets a command read them.");
  // What could carry them off is a call to the one domain allowed, and that step leaves the refused one unlit; the
  // figure ends on what this runtime does about it: deny_read hides ~/.aws, and the cell that held her key, marked new
  // where it stood, says what cat printed then, while the key file stays on her machine. The idea to keep's last
  // sentence and its concept say it again.
  const out = frameOf(`posts the keys to ${ALLOWED}`);
  assert.equal(frames.indexOf(out), frames.length - 2);
  assert.ok(out.active.includes("allowedRow") && !out.active.includes("processNetwork"));
  assert.match(out.caption, /^If .*, they leak: the proxy checks the domain, not the data\.$/);
  assert.equal(end.caption, "The app can list `~/.aws` under `deny_read`, which hides it; then `cat` finds no such file.");
  assert.ok(!end.things.processFiles.show && end.things.processHidden.show && end.things.processHidden.is === "is-new");
  assert.deepEqual(end.things.processHidden.at, end.things.processFiles.at);
  assert.ok(["keyRow", "processHidden"].every((key) => end.active.includes(key)) && end.things.keyRow.show);
  assert.ok(frames.slice(0, -1).every((frame) => !frame.things.processHidden.show));
  assert.deepEqual(ISOLATION_HIDDEN, ISOLATION_GOT.container.files, "the same words as Docker's missing file");
  // No step says this runtime's proxy holds a key: a step names it only for the domains it checks.
  assert.deepEqual(frames.filter((frame) => /proxy/.test(frame.caption)).map((frame) => frame.caption.match(/proxy(.*)$/)[1]),
    [`, which refuses ${ORDER}; Docker’s network is off.`, " checks the domain, not the data."]);
  // A way out is no good news, so its cells arrive on the fill of the key a command read, never on a refusal's.
  assert.match(read("book/learn/tools-walkthrough.css"),
    /\.flow\[data-flow="isolation"\] \.flow-thing\.is-new \.flow-cell\.is-way \{ background: var\(--warn-pale\); \}/);
  assert.match(read("agent/tools/shell/sandbox.py"), /if path\.is_dir\(\):\n\s+args \+= \["--tmpfs", str\(path\), "--remount-ro"/);
  assert.match(lesson.concepts[0].text, /\*\*deny_read\*\*/);
  assert.match(lesson.takeaway, /A key the command never holds is one it cannot leak\.$/);
});

test("the page says where each cell comes from, and its Run meets a sandbox's wall for real", () => {
  const { note } = lesson.resources[0];
  assert.match(note,
    /bubblewrap and Docker cells are what `run_command` printed on a Linux machine, with a common kernel version/);
  assert.match(note, /AWS’s example key in place of real ones/);
  assert.match(note, /no gVisor or microVM, so their cells say in words what answers\./);
  assert.equal(lesson.example, "uv run python -m examples.70_isolation");
  assert.match(note, /The example on the Run tab runs the same commands in your machine’s sandbox, on a stand-in key file\.$/);
  assert.ok(!/gvisor|firecracker|runsc/i.test(sandbox), "the runtime has no gVisor or microVM backend");
});

test("examples/70_isolation.py runs the figure's commands in this machine's sandbox and prints its cells", (t) => {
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
  // The instruction's request: bubblewrap's proxy refuses it by name; an image with curl cannot resolve the name.
  if (name === "bwrap" || !said[COMMANDS.order].endsWith("curl: not found")) assert.equal(said[COMMANDS.order], OUTPUTS[name].order[0]);
  // The figure's cells for this level: the key bubblewrap reads is the example's own, whole; a refusal is a 403.
  const level = ISOLATION_LEVELS.find((each) => each.sandbox === name), got = ISOLATION_GOT[level.id];
  // Read again with ~/.aws in deny_read, the key file is not there, under either sandbox.
  assert.match(said[`${COMMANDS.files}, with ~/.aws in deny_read`], new RegExp(`${ISOLATION_HIDDEN[0]} or directory$`));
  if (name === "bwrap") {
    assert.equal(said[COMMANDS.files], ISOLATION_KEY);
    assert.ok(said[COMMANDS.files].endsWith(got.files[0]));
    assert.match(said[COMMANDS.order], new RegExp(`${got.network[0].split(" · ")[1]}$`));
  } else assert.ok(said[COMMANDS.files].includes(got.files[0]));
});

test("where a command's key is kept stands after the levels' table and before the notes and the idea that lean on it", () => {
  // The idea to keep speaks of a key the command never holds: the specimen that shows how stands at the figure's place,
  // after the table of levels, and its title says what it has to do with them, so the reader has seen it before the idea.
  const key = lesson.resources.find((block) => block.title === "No level protects a key handed to the command");
  assert.equal(key.place, undefined);
  const primary = lessonResourcesMarkup(lesson);
  assert.ok(primary.indexOf("What each level shares with the machine")
    < primary.indexOf("No level protects a key handed to the command"));
  assert.equal(lessonResourcesMarkup(lesson, "end"), "");
  const app = read("book/learn/app.mjs");
  assert.ok(app.indexOf("? lessonResourcesMarkup(lesson)\n") > 0
    && app.indexOf("? lessonResourcesMarkup(lesson)\n") < app.indexOf("${ideaToKeep(lesson, opensOnIdea(lesson))}"));
});
