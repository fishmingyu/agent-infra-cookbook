// Isolation Levels sets the levels of isolation side by side and plays one obedient command under two of the
// runtime's sandboxes. What the page says of this runtime is read here from its source: which sandboxes exist and
// what level each is, which variables a command never gets, and what the proxy adds to a request.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALLOWED, KERNEL, ORDER, OUTPUTS } from "../book/learn/film-isolation.mjs";
import { events } from "../book/learn/films.mjs";
import { lessonResourcesMarkup } from "../book/learn/lesson-resources.mjs";
import { plain } from "../book/learn/text.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const curriculum = JSON.parse(read("book/learn/curriculum.json"));
const lesson = curriculum.lessons.find((item) => item.id === "isolation");
const levels = lesson.resources.find((block) => block.kind === "comparison");
const sandbox = read("agent/tools/shell/sandbox.py");
// Each backend class, with the body that sets its attributes.
const backends = Object.fromEntries([...sandbox.matchAll(/^class (\w+)\(Sandbox\):\n([\s\S]*?)(?=^\S)/gm)]
  .map(([, name, body]) => [name, body]));

test("the levels table names every sandbox this runtime has, at its level, and no level it lacks", () => {
  assert.deepEqual(Object.keys(backends).sort(), ["Bubblewrap", "Docker", "Seatbelt"]);
  const [, runtime] = levels.footer;
  for (const name of Object.keys(backends)) assert.match(runtime, new RegExp(`\\*\\*${name}\\*\\*`), name);
  assert.match(plain(runtime), /Bubblewrap and Seatbelt are process sandboxes and Docker is a container/);
  // The levels, from the one that shares most with the host to the one that shares nothing local.
  assert.deepEqual(levels.rows.map(([level]) => level.split(":")[0]),
    ["Process sandbox", "Container", "User-space kernel", "MicroVM", "Remote machine"]);
  assert.ok(levels.rows.slice(0, 2).every(([, shares]) => /\*\*kernel\*\*/.test(shares)));
  for (const missing of ["gVisor", "microVM", "remote"]) assert.match(runtime, new RegExp(missing));
  assert.ok(!/gvisor|firecracker|runsc/i.test(sandbox), "the runtime has no gVisor or microVM backend");
  assert.match(lessonResourcesMarkup(lesson), /<table[\s\S]*<tfoot>/);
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
  assert.ok(lesson.concepts.some((concept) => /end TLS/.test(concept.text) && /which this one does not/.test(concept.text)));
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
