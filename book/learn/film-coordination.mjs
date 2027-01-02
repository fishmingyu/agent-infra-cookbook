import { call, plural, recorder } from "./film-kit.mjs";

const COORDINATION_CODE = [
  'report = board.artifact("report")  # read_artifact',
  "with transaction:  # publish_task",
  '    if revision_of("report") != base_revision:',
  '        raise ValueError("artifact conflict: …")',
  '    save("report", base_revision + 1, content)',
];

// examples/22_coordination.py: the travel clerk and the meals clerk each read July's report while it is empty, and then
// write it back with a line added. `keeper` is what holds the report: a plain file (the example's first part), where
// the second write replaces the first, or the Board (its second), which refuses the second write until it is made
// from the newest revision. The code is the Board's, so a run in the file marks only the line that it lacks.
function coordinationFilm({ keeper = "board" } = {}) {
  const onBoard = keeper === "board";
  let revision = 0;
  let lost = false;
  const report = [];
  const read = [];
  const last = {}; // the part of the second bar that each clerk's last read stands in
  const held = () => report.map((line) => line.label).join(" | ") || "empty";
  const f = recorder(() => ({
    value: onBoard ? `revision ${revision}` : report.length ? plural(report.length, "line") : "empty",
    label: "July’s report",
    over: lost,
    detail: held(),
  }));
  f.bars.report = report;
  f.bars.read = read;
  const save = (...clerks) =>
    report.splice(0, report.length, ...clerks.map((clerk) => f.segment("tool", `the ${clerk} line`, 1)));
  const reads = (clerk, note) => {
    const what = onBoard ? `revision ${revision}` : held();
    last[clerk] = f.segment("session", `${clerk} · ${what}`, 1);
    read.splice(0, read.length, ...Object.values(last));
    f.event("tool", onBoard ? `read_artifact("report") → ${what}, ${held()}` : `read_report() → ${what}`, note,
      { ...call(onBoard ? "read_artifact" : "read_report"), tag: clerk, line: onBoard ? 0 : null });
  };

  f.phase("Both read the report", onBoard
    ? "Each clerk gets the text of the report, and the revision that text has."
    : "Each clerk gets the text of the report, and nothing that says which version it is.");
  f.event("app", onBoard ? "the report on the Board · revision 0, empty" : "july.txt · empty", onBoard
    ? "The app keeps July’s report on the Board. Nobody has written it yet, so it is at revision 0."
    : "The app keeps July’s report in a plain file. Nobody has written it yet.");
  reads("travel", "The travel clerk has its total, and reads the report before it adds a line.");
  reads("meals", "The meals clerk reads it too, and neither has written yet.");

  if (!onBoard) {
    f.phase("Both write it back",
      "A write replaces the whole file, and the second one was made from the empty report.");
    save("travel");
    f.event("tool", "write_report(…) → saved · the travel line",
      "It writes back what it read, which was nothing, with its own line added.",
      { ...call("write_report"), tag: "travel" });
    save("meals");
    lost = true;
    f.event("tool", "write_report(…) → saved · the meals line",
      "The report this clerk read was empty too, so it writes its own line alone.",
      { ...call("write_report"), tag: "meals" });
    f.event("session", "compare the two versions",
      "A file has no number for its version, so it cannot tell that the report has changed since this clerk read it.",
      { tag: "file", line: 2, skipped: true });
    f.event("error", `the report: ${held()}`,
      "The travel line is gone. Both clerks were told “saved”, so neither knows.", { tag: "lost", seen: true });
    return { id: "coordination", code: COORDINATION_CODE, phases: f.phases };
  }

  const writes = (clerk, from, note, extra) =>
    f.event("tool", `publish_task(…, base_revision=${from})`, note,
      { ...call("publish_task", extra), tag: clerk, line: 1 });
  const compares = (from, note) =>
    f.event("session", `the report is at revision ${revision} · the write says ${from}`, note,
      { tag: "Board", line: 2 });
  const saved = (note, ...clerks) => {
    revision += 1;
    save(...clerks);
    f.event("session", `saved as revision ${revision} · ${held()}`, note, { tag: "Board", line: 4 });
  };
  f.phase("The travel clerk writes",
    "The write says it was made from revision 0, and the report is still at 0, so the Board saves it.");
  writes("travel", 0, "It sends the travel line, and names 0, the revision it read.");
  compares(0, "The Board compares the two and saves the text in one transaction, so no write can come between.");
  saved("The report has its travel line, and its revision goes up by one.", "travel");

  f.phase("The meals clerk writes",
    "The report has moved on since this clerk read it, so the Board refuses the write.");
  writes("meals", 0, "It has not read the report again, so it names 0 too, and sends its own line alone.",
    { status: "error" });
  compares(0, "Revision 1 holds the travel line, and this clerk has not read it.");
  f.event("error", "artifact conflict: read the newer revision …",
    "The Board changes nothing. Its error is the call’s result.", { tag: "refused", line: 3 });

  f.phase("Read, add, write again", "The same run goes on, and the model puts its line under the one it now reads.");
  reads("meals", "It reads again, as the refusal says, and gets the travel line with its revision, 1.");
  writes("meals", 1, "It sends the travel line with its own line under it, and names 1.");
  compares(1, "Nobody has written since this clerk read the report.");
  saved("Both lines are in the report, and its revision goes up again.", "travel", "meals");
  f.event("app", `the report: revision ${revision}, ${held()}`,
    "The app reads the finished report: 898.20 EUR and 171.60 EUR.", { seen: true });
  return { id: "coordination", code: COORDINATION_CODE, phases: f.phases };
}

export const film = {
  title: "Two Clerks, One Report",
  source: "agent/ext/agents/coordination.py",
  bars: [
    { key: "report", label: "July’s report", capacity: 2, unit: "line" },
    { key: "read", label: "what each clerk read last", capacity: 2, unit: "clerk" },
  ],
  controls: [
    {
      key: "keeper",
      label: "The report",
      options: [
        { value: "file", label: "in a plain file" },
        { value: "board", label: "on the Board" },
      ],
    },
  ],
  defaults: { keeper: "board" },
  build: coordinationFilm,
};
