import { recorder } from "./film-kit.mjs";

// `hooks` is the film's setting: with catalog.hook() after the policy, or the policy alone.
const SKILLS_CODE = [
  "catalog = Catalog(tools, [Skill.load(dir)], limit=2)",
  "hooks = [policy, catalog.hook()]  # or [policy]",
  "agent = Agent(tools=catalog.tools(), hooks=hooks)",
  "# catalog.hook(), before every request:",
  "active = names in find_tools receipts of history",
  "hidden = candidates - active - always",
  "tools = request.tools.only(names not in hidden)",
  'system += "Available skills:" + metadata',
];

const REGISTERED = 102; // 100 calendar candidates, then find_tools and read_skill

// Bo asks to cancel a meeting. His policy lets him read the calendar but not delete from it.
function skillsFilm({ hook = true } = {}) {
  const offered = [];
  const skill = [];
  let receipts = 0;
  const f = recorder(() => {
    const count = offered.reduce((sum, s) => sum + s.size, 0);
    const read = skill.some((s) => s.body);
    return {
      value: `${count} / ${REGISTERED}`,
      label: "tool schemas offered",
      detail: `receipts ${receipts} · skill ${read ? "body read" : skill.length ? "listed" : "not listed"}`,
    };
  });
  f.bars.offered = offered;
  f.bars.skill = skill;
  const film = { id: "skills", code: SKILLS_CODE, phases: f.phases };

  // Each request starts from the agent's registry: every candidate, then the two controls.
  const candidates = f.segment("tool", "100 calendar candidates", 100, { names: 100 });
  const controls = [f.segment("runtime", "find_tools", 1, { tool: "find_tools" }), f.segment("runtime", "read_skill", 1, { tool: "read_skill" })];
  const policy = (note) => {
    offered.splice(0, offered.length, { ...candidates, label: "99 candidates", size: 99 }, ...controls);
    f.event("runtime", "policy hook · 102 → 101, no calendar_delete", note, { tag: "policy", size: "−1", line: 1 });
  };

  f.phase(
    hook ? "Request 1: two controls" : "Request 1: every schema",
    hook
      ? "Of 102 registered tools the first request offers two controls. The skill costs one line until the model reads it."
      : "Without catalog.hook() all 101 permitted schemas go into every request, and nothing tells the model a skill exists.",
  );
  offered.push(candidates, ...controls);
  f.event("you", "bo: Cancel Thursday's design review.", "The agent registers 100 calendar tools and the two catalog controls. One calendar skill waits on disk.", {
    seen: true,
  });
  policy("The application's policy hook runs first. Bo may read the calendar, so it drops only calendar_delete.");
  if (!hook) {
    f.event("runtime", "catalog hook · not registered", "Nothing hides the 99 candidates, and nothing lists the calendar skill in the system prompt.", {
      tag: "catalog",
      line: 1,
      skipped: true,
    });
    f.event("loop", "request #1 → model · 101 of 102 schemas", "Every request pays for 99 calendar schemas, most of which this task never needs.");
    f.event("model", 'calendar_search(query="design review")', "The model picks from 99 similar tools. It never reads the skill, because nothing names it.");
    f.event("tool", '→ Thu 15:00 "Design review" · id ev_42', "The meeting is found. So far the run works, at the price of every schema.");

    f.phase("Request 2: again", "The policy still holds without the catalog. What changed is the cost: 101 schemas in each request, and no skill read.");
    f.event("loop", "request #2 → model · 101 schemas again", "The schemas go out again with every request of the run.");
  } else {
    offered.splice(0, offered.length, ...controls);
    f.event("runtime", "catalog hook · no receipt → hide 99", "No find_tools result in this conversation yet, so every candidate is hidden. The two controls stay.", {
      tag: "catalog",
      size: "−99",
      line: 5,
    });
    skill.push(f.segment("runtime", "metadata", 8));
    f.event("runtime", 'system += "- calendar: Manage events."', "The skill's name and description. Its body stays on disk until the model asks for it.", {
      tag: "catalog",
      size: "+8 words",
      line: 7,
    });
    f.event("loop", "request #1 → model · 2 of 102 schemas", "The model sees two tool schemas and one line about the skill.");
    f.event("model", 'read_skill(name="calendar")', "The task is about the calendar, so the model reads the skill first.");
    skill.push(f.segment("tool", "SKILL.md body", 410, { body: true }));
    f.event("tool", 'SKILL.md → "Use calendar_search first…"', "The body arrives as a tool result, 410 words, only because the model asked. Reading it grants no tool.", {
      tag: "skill",
      size: "+410",
    });

    f.phase("Request 2: find a tool", "Naming a tool in text does not offer it. A find_tools result names candidates for the next request and grants nothing.");
    f.event("loop", "request #2 → model · still 2 schemas", "The skill names calendar_search, but text offers nothing. With no receipt the hook still hides it.", {
      line: 4,
    });
    f.event("model", 'find_tools(query="calendar search delete")', "The model asks the catalog for tools that match its task.", { line: 1 });
    receipts = 1;
    f.event("tool", "activated: calendar_delete, calendar_search", "The two best matches by shared words. The receipt is a tool result in history; nothing is offered yet.", {
      tag: "catalog",
      size: "+1 msg",
    });

    f.phase("Request 3: receipt ∩ policy", "The catalog hook only removes tools. It offers what the receipt found and the policy left, so calendar_delete stays out.");
    policy("Each request is derived again from the full registry. The policy drops calendar_delete before the catalog looks.");
    f.event("runtime", "receipts → calendar_delete, calendar_search", "The hook reads this conversation's find_tools results. Activation is kept nowhere else.", {
      tag: "catalog",
      line: 4,
    });
    offered.splice(0, offered.length, f.segment("tool", "calendar_search", 1, { tool: "calendar_search" }), ...controls);
    f.event("runtime", "offer calendar_search · hide 98", "The one activated candidate the policy left. Its full schema enters this request.", {
      tag: "catalog",
      size: "+1 schema",
      line: 6,
    });
    f.event("runtime", "calendar_delete · not in the registry it got", "The policy removed it first, and this hook can only remove. A receipt cannot bring a tool back.", {
      tag: "catalog",
      line: 6,
      skipped: true,
    });
    f.event("model", 'calendar_search(query="design review")', "The model calls the tool it was just offered.");
    f.event("tool", '→ Thu 15:00 "Design review" · id ev_42', "The meeting is found.");

    f.phase("Request 4: the limit holds", "A tool the request did not offer cannot run, whatever the receipt said. Bo gets the facts and a plain refusal.");
  }
  f.event("model", 'calendar_delete(id="ev_42")', hook ? "The model read the name in the receipt and tries it anyway." : "The model tries a tool the policy removed.");
  f.event("error", "unknown tool: calendar_delete · nothing ran", "The request did not offer it, so the registry answers with an error message. The tool never runs.");
  f.event("model", '"It\'s Thu 15:00. I can\'t cancel it for you."', "Bo learns when the meeting is and that this agent may not cancel it.", { seen: true });
  return film;
}

export const film = {
  title: "A catalog of 100 tools, two offered",
  subtitle: "Bo asks to cancel a meeting; his policy forbids deleting",
  source: "agent/ext/skills.py",
  bars: [
    { key: "offered", label: "Tool schemas the next request offers", capacity: REGISTERED, unit: "schema" },
    { key: "skill", label: "Calendar skill in the model's context", capacity: 500, unit: "word" },
  ],
  controls: [
    {
      key: "hook",
      label: "catalog.hook()",
      options: [
        { value: true, label: "registered" },
        { value: false, label: "left out" },
      ],
    },
  ],
  defaults: { hook: true },
  intro: "Press play to watch requests offer tools as the model finds them, or step with the arrow keys. Click any event to inspect it.",
  build: skillsFilm,
};
