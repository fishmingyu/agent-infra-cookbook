import { recorder } from "./film-kit.mjs";
import { SWITCH, SWITCH_COLD, SWITCH_SESSIONS, seen } from "./sketches.mjs";

const SWITCH_CODE = [
  "seen = cursor(name)  # the last turn it ran",
  "missed = [t for t in turns if t.number > seen]",
  "kept = newest(missed, limit)  # whole turns",
  "prompt = carried(kept) + question",
  "turn = worker.send(prompt)  # its own session",
  "record.append(question, turn.answer)",
];

// examples/81_switch_harnesses.py: six questions in one conversation, the fifth put to another harness. Kim talks
// to the orchestrator, which sends each question on. The questions, the answers, what each prompt carried and its
// size are the example's own (SWITCH in sketches.mjs), and so is what Kim says fifth.
const NAME = { claude: "Claude Code", codex: "Codex" };
export const SECOND = "Get a second opinion on that total from Codex.";
export const LIMIT = 400;
const listed = (numbers) => `${numbers.length > 1 ? "turns" : "turn"} ${numbers.join(", ")}`;
// An answer as a row of the log shows it: whole, or up to its first comma when it is longer than the row.
export const shown = (answer) => (answer.length <= 60 ? answer : `${answer.split(",")[0]}…`);

function switchFilm() {
  const record = [];
  const sessions = { claude: [], codex: [] };
  const f = recorder(() => ({
    value: `${record.length} of ${SWITCH.length} turns`,
    label: "in the record",
    detail: `cursor: ${NAME.claude} ${seen("claude", record.length)} · ${NAME.codex} ${seen("codex", record.length)}`,
  }));
  Object.assign(f.bars, { record, claude: sessions.claude, codex: sessions.codex });
  const turn = (number) => ({ number, ...SWITCH[number - 1] });
  const asks = (number, note) => f.event("you", turn(number).question, note, { seen: true });
  const cursor = (number, note) => f.event("runtime", `${NAME[turn(number).to]}’s cursor: ${seen(turn(number).to, number - 1)}`,
    note, { line: 0 });
  const prompt = (number, note) => {
    const { carried, size } = turn(number);
    const carries = carried.length ? `${listed(carried)}, then the question` : "the question alone";
    f.event("runtime", `prompt: ${carries} · ${size} characters`, note, { line: 3 });
  };
  const sends = (number, note) => {
    const { to, carried } = turn(number);
    const verb = seen(to, number - 1) ? "resumes" : "starts";
    sessions[to].push(...carried.map((earlier) => f.segment("session", `turn ${earlier}`, 1)));
    f.event("tool", `${NAME[to]} ${verb} ${SWITCH_SESSIONS[to]}`, note, { line: 4 });
  };
  const answers = (number, note) => {
    sessions[turn(number).to].push(f.segment("model", `turn ${number}`, 1));
    f.event("model", shown(turn(number).answer), note, { seen: true });
  };
  const records = (number, note) => {
    record.push(f.segment("session", `turn ${number}`, 1));
    f.event("session", `turn ${number} → the record`, note, { line: 5 });
  };

  f.phase("Record", "The orchestrator writes each question and its answer to a file of its own, whichever harness was asked.");
  asks(1, "Kim asks the orchestrator, which sends her questions to Claude Code until she names another harness.");
  prompt(1, "The record is empty, so there is nothing to carry.");
  sends(1, "One process for the turn, as in Harness as a Worker. Its worker keeps the session id.");
  answers(1, "The tool returns the answer, and the orchestrator tells Kim. Claude Code’s session also holds the files it read.");
  records(1, "The question, the answer and who was asked. Not the tool calls.");

  f.phase("Cursor", "A harness’s cursor is the last turn it ran. With no turn after it, the prompt is the question alone.");
  asks(2, "The same harness again.");
  cursor(2, "Turn 1 was its own, and no turn came after it.");
  prompt(2, "Its session holds turn 1, so the record adds nothing.");
  answers(2, "It answers from what it already read.");
  records(2, "Claude Code’s cursor moves to 2.");
  for (const number of [3, 4]) {
    asks(number, number === 3 ? "A third question for Claude Code." : "And a fourth.");
    answers(number, number === 3 ? "Again the prompt was the question alone." : "Four turns in one session.");
    records(number, number === 3 ? "The record grows by one turn each time." : "Four short prompts: 38, 20, 40 and 25 characters.");
  }

  f.phase("Carry", "A harness with no session is sent the turns so far, from the newest back, up to a limit.");
  f.event("you", SECOND, "Kim names the harness. “That total” is in the orchestrator’s session, and in no file.", { seen: true });
  f.event("model", turn(5).question, "The orchestrator picks Codex and writes the question out for it, as its tool’s argument.");
  cursor(5, "Codex has no session. It has seen nothing of this conversation.");
  f.event("runtime", `missed: ${listed([...turn(5).cut, ...turn(5).carried])} · kept: ${listed(turn(5).carried)}`,
    `Whole turns, from the newest back, while they fit in ${LIMIT} characters. Turn 1 does not.`, { line: 2 });
  prompt(5, "The prompt says that one earlier turn was left out.");
  sends(5, "Its session starts with three turns it did not run.");
  answers(5, "It read the files itself. What Claude Code read stayed in session-1.");
  records(5, "Codex’s cursor is 5. Claude Code’s is still 4.");

  f.phase("Resume", "A harness whose session is behind is sent only the turns after its cursor.");
  asks(6, "Kim names no harness, so the question goes back to Claude Code.");
  cursor(6, "Its session holds turns 1 to 4. One turn went to the other harness since.");
  prompt(6, `With no session to resume, this prompt would be ${SWITCH_COLD} characters.`);
  sends(6, "The session it had, with Codex’s question and answer added.");
  answers(6, "It knows of both checks: its own, and the one it was told of.");
  records(6, "Six turns in the record. Each session holds its own turns and the ones it was sent.");
  return { id: "switch", code: SWITCH_CODE, phases: f.phases };
}

export const film = {
  title: "Six Turns, Two Harnesses",
  source: "agent/ext/orchestration/conversation.py",
  bars: [
    { key: "record", label: "record · the orchestrator’s file", capacity: SWITCH.length, unit: "turn" },
    { key: "claude", label: "Claude Code · what session-1 holds", capacity: SWITCH.length, unit: "turn" },
    { key: "codex", label: "Codex · what session-2 holds", capacity: SWITCH.length, unit: "turn" },
  ],
  controls: [],
  defaults: {},
  build: switchFilm,
};
