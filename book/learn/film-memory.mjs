import { recorder } from "./film-kit.mjs";

// `scope` is the film's setting: lambda ctx: ctx["user"], or None.
const MEMORY_CODE = [
  'memory = Memory("memory.json", scope=scope,',
  "                needs_approval=True)",
  "def before_request(request):  # memory.hook()",
  "    name = memory.scope_of(request.context)",
  "    if facts := memory.facts(name):",
  '        system += f"\\n\\n{HEADING}\\n{listed}"',
  'fact = {"id": next_id, "text": text}  # remember',
  "os.replace(tmp, path)  # scopes and next_id",
];

// Three conversations share one memory.json: Ada saves a preference, Ada starts again, then Bo starts his own.
function memoryFilm({ scope = "user" } = {}) {
  const scoped = scope === "user";
  const scopeOf = (person) => (scoped ? person : "default");
  const request = [];
  const store = [];
  let person = "ada";
  let nextId = 1;
  const f = recorder(() => {
    const count = (name) => store.filter((fact) => fact.scope === name).length;
    return {
      value: `scope "${scopeOf(person)}"`,
      label: "memory scope of this run",
      // A request that lists another person's fact is the failure this lesson is about.
      over: request.some((s) => s.owner && s.owner !== person),
      detail: `memory.json: ${scoped ? `ada ${count("ada")}, bo ${count("bo")}` : `default ${count("default")}`} · next_id ${nextId}`,
    };
  });
  f.bars.request = request;
  f.bars.store = store;
  const film = { id: "memory", code: MEMORY_CODE, phases: f.phases };

  const open = (who) => {
    person = who;
    request.splice(0, request.length, f.segment("runtime", "system", 50));
  };
  const say = (actor, label, size) => request.push(f.segment(actor, label, size));
  // The hook lists facts after the system prompt, in id order, before the conversation.
  const list = (fact) => {
    const at = request.findLastIndex((s) => s.label === "system" || s.owner) + 1;
    request.splice(at, 0, f.segment("session", `[${fact.id}] ${fact.short}`, 40, { owner: fact.owner, fact: fact.id }));
  };
  const save = (owner, short, long) => {
    const fact = { id: nextId, owner, short, scope: scopeOf(owner) };
    nextId += 1;
    store.push(f.segment("session", `${fact.scope} [${fact.id}] ${long}`, 1, { scope: fact.scope, owner, fact: fact.id }));
    return fact;
  };
  const inScope = (who) => store.filter((s) => s.scope === scopeOf(who));

  f.phase(
    "Ada saves a preference",
    scoped
      ? "The model proposes the save and Ada approves it. The fact lands in her scope of memory.json under a fresh id."
      : 'With scope=None the fact lands in the one shared scope, "default", which every run reads, whoever it acts for.',
  );
  open("ada");
  say("you", "user", 30);
  f.event(
    "you",
    "ada: I prefer short answers.",
    scoped
      ? 'The application runs this with context={"user": "ada"}. The context, not the text, picks the scope.'
      : 'The application passes context={"user": "ada"}, but with scope=None nothing reads it.',
    { size: "+30", seen: true },
  );
  f.event(
    "runtime",
    `scope_of(context) → "${scopeOf("ada")}" · 0 facts`,
    scoped
      ? "Before each request the hook reads memory.json. Ada's scope is empty, so the system prompt goes out as written."
      : 'Every run maps to one scope, "default". It is empty, so the system prompt goes out as written.',
    { tag: "hook", line: 3 },
  );
  say("model", "remember", 30);
  f.event("model", 'remember(text="Ada prefers short answers.")', "The model judges the preference worth keeping and proposes a save. Nothing is written yet.", {
    size: "+30",
  });
  f.event("you", "approve remember? → yes", "needs_approval=True. A saved fact reaches every later request, so text from a web page must not save one unasked.", {
    tag: "approve",
    seen: true,
    line: 1,
  });
  say("tool", "id 1", 20);
  f.event("tool", 'remember → {"id": 1, "text": "Ada prefers…"}', `The tool reads the scope from run_context(), "${scopeOf("ada")}" again, and takes its id from next_id.`, {
    tag: "memory",
    size: "+20",
    line: 6,
  });
  const ada = save("ada", "Ada: short", "short answers");
  f.event("session", `scopes.${ada.scope} = [1] · next_id 2`, "memory.json is written to a temporary file, then renamed over the old one, so a crash never leaves half a file.", {
    tag: "file",
    size: "+1 fact",
    line: 7,
  });
  list(ada);
  f.event("runtime", 'system += "[1] Ada prefers short answers."', "The next request of this conversation already lists it. The listing is rebuilt per request and never stored.", {
    tag: "hook",
    size: "+40",
    line: 5,
  });
  say("model", "reply", 30);
  f.event("model", '"Noted: short answers from now on."', "Ada sees this. The session keeps the conversation; memory.json keeps the one fact.", {
    size: "+30",
    seen: true,
  });

  f.phase(
    "A new conversation",
    scoped
      ? "A new session starts empty, yet the hook lists Ada's fact again. Memory follows the scope, not the conversation."
      : "A new session starts empty, and the hook lists the fact again. So far a shared scope looks no different.",
  );
  open("ada");
  say("you", "user", 30);
  f.event("you", "ada: What is a context window?", "A new session and a new Memory read from the same file. None of conversation 1's messages is here.", {
    size: "+30",
    seen: true,
  });
  f.event("runtime", `scope_of(context) → "${scopeOf("ada")}" · ${inScope("ada").length} fact`, "Same person, same scope. Her fact is still in the file.", {
    tag: "hook",
    line: 4,
  });
  list(ada);
  f.event("runtime", 'system += "[1] Ada prefers short answers."', "The fact follows Ada into a conversation that holds none of the words she said before.", {
    tag: "hook",
    size: "+40",
    line: 5,
  });
  say("model", "reply", 30);
  f.event("model", '"The text a model can read at once."', "One sentence, as the system prompt asks. The model never saw conversation 1.", { size: "+30", seen: true });

  f.phase(
    "Bo, a new conversation",
    scoped
      ? "The run's context picks Bo's scope. Ada's fact stays in the file and out of his request."
      : 'Every run reads "default", so Bo\'s request carries Ada\'s preference. Nothing raises an error.',
  );
  open("bo");
  say("you", "user", 40);
  f.event(
    "you",
    "bo: What is a context window? I like detail.",
    scoped
      ? 'Same agent, same memory.json. This time the application passes context={"user": "bo"}.'
      : 'The application passes context={"user": "bo"}. With scope=None nothing reads it.',
    { size: "+40", seen: true },
  );
  f.event(
    "runtime",
    `scope_of(context) → "${scopeOf("bo")}" · ${inScope("bo").length} fact${inScope("bo").length === 1 ? "" : "s"}`,
    scoped ? "Bo's scope is empty, so the hook lists nothing." : "Bo's run lands in the same scope as Ada's.",
    { tag: "hook", line: scoped ? 3 : 4 },
  );
  if (scoped) {
    f.event("runtime", 'system += "[1] Ada prefers short answers."', "Ada's fact is in the file but not in Bo's scope, so it never enters his request.", {
      tag: "hook",
      line: 5,
      skipped: true,
    });
  } else {
    list(ada);
    f.event("runtime", 'system += "[1] Ada prefers short answers."', "Bo's request now carries Ada's preference. Nothing failed, so nothing reports it.", {
      tag: "hook",
      size: "+40",
      line: 5,
    });
  }

  f.phase(
    "Bo saves his own",
    scoped
      ? "Each person's facts reach only that person's requests. Ids come from one counter and are never reused."
      : "One shared scope puts everyone's facts in every request. Bo asked for detail and got a one-line answer.",
  );
  say("model", "remember", 30);
  f.event(
    "model",
    'remember(text="Bo prefers detailed answers.")',
    scoped ? "Bo asked for detail, so the model proposes a save." : "Bo asked for detail, though his request already says short answers.",
    { size: "+30" },
  );
  f.event("you", "approve remember? → yes", "Every save asks first, whoever the person is.", { tag: "approve", seen: true, line: 1 });
  say("tool", "id 2", 20);
  const bo = save("bo", "Bo: detail", "detailed answers");
  f.event(
    "tool",
    scoped ? "remember → id 2 · scopes.bo = [2]" : "remember → id 2 · scopes.default = [1, 2]",
    scoped
      ? "Id 2, not 1: next_id counts for the whole file, so no id is reused, even in another scope."
      : 'Saved beside Ada\'s fact. "default" now says short answers and detailed answers.',
    { tag: "memory", size: "+20", line: 6 },
  );
  list(bo);
  f.event(
    "runtime",
    'system += "[2] Bo prefers detailed answers."',
    scoped ? "Bo's next request lists his own fact, and only his." : "Bo's request lists both facts, and they disagree. Ada's next conversation will list both too.",
    { tag: "hook", size: "+40", line: 5 },
  );
  say("model", "reply", scoped ? 70 : 30);
  f.event(
    "model",
    scoped ? '"A context window is the span of tokens…"' : '"The text a model can read at once."',
    scoped
      ? "A detailed answer for Bo. Ada's next conversation still lists only her own fact."
      : "Bo asked for detail and got Ada's style. The model cannot tell whose fact is whose.",
    { size: scoped ? "+70" : "+30", seen: true },
  );
  return film;
}

export const film = {
  title: "Facts that outlive a conversation",
  subtitle: "Ada saves a preference, then Bo starts his own conversation",
  source: "agent/ext/memory.py",
  bars: [
    { key: "request", label: "Next request", capacity: 300, unit: "unit" },
    { key: "store", label: "memory.json · facts by scope", capacity: 4, unit: "fact" },
  ],
  controls: [
    {
      key: "scope",
      label: "scope",
      options: [
        { value: "user", label: 'ctx["user"]' },
        { value: "none", label: "None" },
      ],
    },
  ],
  defaults: { scope: "user" },
  intro: "Press play to watch three conversations share one memory file, or step with the arrow keys. Click any event to inspect it.",
  build: memoryFilm,
};
