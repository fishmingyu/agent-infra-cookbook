import { recorder } from "./film-kit.mjs";

// Memory in agent/ext/memory.py: remember and forget are tools, and before each request the saved facts are
// listed after the system prompt. `memory` is the film's setting: an agent with it, or a plain Agent().
const CODE = {
  on: [
    'memory = Memory("memory.json",',
    "                needs_approval=True)",
    "agent = Agent(tools=memory.tools(),",
    "              hooks=[memory.hook()])",
    "def before_request(request):  # memory.hook()",
    "    if facts := memory.facts():",
    '        system += f"\\n\\n{HEADING}\\n{listed}"',
    'fact = {"id": next_id, "text": text}  # remember',
  ],
  off: ["agent = Agent()  # no memory", 'agent.run("I prefer short answers.")', 'agent.run("What is a context window?")'],
};

// What memory does around a request is the application's work, so its rows are grey.
const APP = { tag: "app", aside: true };
const LONG = '"A context window is the span of tokens…"';

// Three conversations, each with a new session, share one memory.json: save a preference, use it, forget it.
function memoryFilm({ memory = true } = {}) {
  const request = [];
  const store = [];
  let nextId = 1;
  const f = recorder(() => ({
    value: `${store.length} fact${store.length === 1 ? "" : "s"}`,
    label: "in memory.json",
    detail: memory ? `next_id ${nextId}` : "no memory · nothing is saved",
  }));
  f.bars.request = request;
  f.bars.store = store;
  const film = { id: "memory", code: memory ? CODE.on : CODE.off, phases: f.phases };

  // A new conversation is a new session: the request starts from the system prompt alone.
  const open = () => request.splice(0, request.length, f.segment("runtime", "system", 50));
  const say = (actor, label, size) => request.push(f.segment(actor, label, size));
  // Facts are listed after the system prompt, before the conversation.
  const list = () => request.splice(1, 0, f.segment("session", "[1] short answers", 40, { fact: 1 }));
  const read = (note) => f.event("runtime", `memory.facts() → ${store.length} fact${store.length === 1 ? "" : "s"}`, note, { ...APP, line: 5 });
  const listed = (note) => {
    list();
    f.event("runtime", 'system += "[1] The user prefers short answers."', note, { ...APP, size: "+40", line: 6 });
  };

  f.phase(
    "Conversation 1",
    memory
      ? "The model proposes the save and you approve it. The fact lands in memory.json under a fresh id."
      : "The model can say it will remember. Without a tool that saves, nothing leaves this conversation.",
  );
  open();
  say("you", "user", 30);
  f.event("you", '"I prefer short answers."', "A preference you want kept beyond this conversation.", { size: "+30", seen: true });
  if (!memory) {
    f.event("runtime", "no remember tool · nothing to call", "A plain agent has no tool that saves a fact.", { ...APP, skipped: true, line: 0 });
    say("model", "reply", 30);
    f.event("model", '"Noted: short answers from now on."', "True for this conversation: the message stays in its session.", { size: "+30", seen: true, line: 1 });
  } else {
    read("Before each request, memory reads memory.json. It is empty, so the system prompt goes out as written.");
    say("model", "remember", 30);
    f.event("model", 'remember(text="The user prefers short answers.")', "The model judges the preference worth keeping and proposes a save. Nothing is written yet.", {
      size: "+30",
      line: 7,
    });
    f.event("you", "approve remember? → yes", "A saved fact reaches later conversations, so each save asks first.", { seen: true, line: 1 });
    say("tool", "id 1", 20);
    store.push(f.segment("session", "[1] The user prefers short answers.", 1, { fact: 1 }));
    nextId = 2;
    f.event("tool", 'remember → {"id": 1, "text": "The user prefers…"}', "The fact is written to memory.json with id 1.", { size: "+1 fact", line: 7 });
    listed("The next request of this conversation already lists it. The listing is rebuilt per request and never stored.");
    say("model", "reply", 30);
    f.event("model", '"Noted: short answers from now on."', "The session keeps the conversation. memory.json keeps the one fact.", { size: "+30", seen: true });
  }

  f.phase(
    "Conversation 2",
    memory
      ? "A new session starts empty, yet the request lists the fact. Memory follows you across conversations."
      : "A new session starts empty, and nothing else carries the preference. The answer is long again.",
  );
  open();
  say("you", "user", 30);
  f.event("you", '"What is a context window?"', "A new conversation. None of conversation 1's messages is here.", { size: "+30", seen: true });
  if (!memory) {
    f.event("runtime", "no memory.hook() · nothing listed", "The request holds the system prompt and one message.", { ...APP, skipped: true, line: 0 });
    say("model", "reply", 70);
    f.event("model", LONG, "A detailed answer. The preference was said in another conversation, and this request has none of it.", {
      size: "+70",
      seen: true,
      line: 2,
    });
    return film;
  }
  read("The fact is still in the file. A new session did not remove it.");
  listed("The fact reaches a conversation that holds none of the words you said before.");
  say("model", "reply", 30);
  f.event("model", '"The text a model can read at once."', "A short answer, from a fact this conversation never mentioned.", { size: "+30", seen: true });

  f.phase("Conversation 3", "forget(id) removes the fact from the file. Its id is retired: the next fact saved gets a new one.");
  open();
  list();
  say("you", "user", 30);
  f.event("you", '"Go back to detailed answers."', "Another new conversation. Its request lists the fact, as every request does.", { size: "+30", seen: true });
  say("model", "forget", 30);
  f.event("model", "forget(id=1)", "The model drops the fact that no longer holds, by the id the listing shows.", { size: "+30" });
  say("tool", "removed", 20);
  store.length = 0;
  f.event("tool", 'forget → {"forgot": 1} · next_id stays 2', "The fact leaves memory.json. Id 1 is never given out again.", { size: "−1 fact" });
  request.splice(1, 1);
  read("The next request of this conversation lists nothing.");
  say("model", "reply", 70);
  f.event("model", LONG, "A detailed answer again. Later conversations start without the fact.", { size: "+70", seen: true });
  return film;
}

export const film = {
  title: "Facts that outlive a conversation",
  subtitle: "Save a preference, meet it in a new conversation, then forget it",
  source: "agent/ext/memory.py",
  bars: [
    { key: "request", label: "Next request", capacity: 300, unit: "unit" },
    { key: "store", label: "memory.json", capacity: 2, unit: "fact" },
  ],
  controls: [
    {
      key: "memory",
      label: "memory",
      options: [
        { value: true, label: "on" },
        { value: false, label: "off" },
      ],
    },
  ],
  defaults: { memory: true },
  intro: "Press play to watch three conversations share one memory file, or step with the arrow keys. Click any event to inspect it.",
  build: memoryFilm,
};
