import { call, recorder } from "./film-kit.mjs";

// examples/59_workspace_layers.py: the July report's total leaves out Lena's 310. The file tools write to an Overlay
// (agent/ext/workspace/overlay.py); the first run's fix deletes Lena's row and is discarded, the second corrects the total line
// and is committed. With the setting at run_command, the second fix is a command, which writes the workspace itself.
const CODE = [
  "tools = file_tools(workspace, layer=overlay)",
  "source = overlay.source(file)  # copy, or the file",
  "overlay.write(file, data)  # into the upper layer",
  "overlay.diff()  # what the layer changes",
  "overlay.discard()  # the workspace is untouched",
  "overlay.commit()  # each copy written down",
];

// The example's report and what it prints: each run's task, its edit and its answer, and the diff before the choice.
export const REPORT = "member,category,amount\nLena,travel,310\nBo,meals,275\nOmar,software,420\ntotal,,695\n";
export const RUNS = [
  {
    task: "The July total looks wrong. Make the report add up.",
    edit: { old_text: "Lena,travel,310\n", new_text: "" },
    result: "Edited july_report.csv: from line 2, 1 line replaced by 0 lines.",
    answer: "The rows now add up to the total, 695.",
    diff: ["-Lena,travel,310"],
  },
  {
    task: "Keep every row. Correct the total line instead.",
    edit: { old_text: "total,,695", new_text: "total,,1005" },
    result: "Edited july_report.csv: from line 5, 1 line replaced by 1 line.",
    answer: "The total now counts every row: 310 + 275 + 420 = 1005.",
    diff: ["-total,,695", "+total,,1005"],
  },
];
export const SED = "sed -i 's/total,,695/total,,1005/' july_report.csv";

// A line of the report as a bar part: "Lena 310", or "header" for the column names.
const part = (line) => (line.startsWith("member") ? "header" : line.split(",").filter(Boolean).join(" "));

function layersFilm({ writer = "edit_file" } = {}) {
  const command = writer === "run_command";
  let workspaceText = REPORT;
  let changes = [];
  const workspace = [];
  const upper = [];
  const f = recorder(() => ({
    value: changes.length ? `${changes.length} change` : "no change",
    label: "diff() · the layer’s changes",
    detail: `workspace total: ${workspaceText.trim().split("\n").at(-1).split(",").at(-1)}`,
  }));
  f.bars.workspace = workspace;
  f.bars.upper = upper;
  // A bar's parts are the file's lines, in the neutral of what no actor owns; a line the run changed is the tool's
  // color.
  const draw = (bar, text, changed = []) => bar.splice(0, bar.length,
    ...text.trim().split("\n").map((line) => f.segment(changed.includes(line) ? "tool" : "runtime", part(line), 1)));
  draw(workspace, workspaceText);
  // The report stands in the workspace before the run starts.
  const start = f.opening();
  const read = (note) => {
    f.event("model", "tool_calls · read_file(july_report.csv)", "Read before it edits, as the file tools ask.");
    f.event("tool", "→ 5 lines, the last: total,,695", note, { ...call("read_file"), line: 1 });
  };

  RUNS.forEach((run, index) => {
    const second = index === 1;
    f.phase(second ? "Run 2: the total line" : "Run 1: a wrong fix", second
      ? command
        ? "The fix is a command this time. It runs in the workspace itself, which the layer does not cover."
        : "The layer is empty again. The total line is fixed in a new copy, and the workspace still says 695."
      : "The file tools read through the layer and write into it. The workspace’s report stays the file it was.");
    f.event("you", run.task, second ? "Kim says what she wants instead." : "Kim’s first request.", { seen: true });
    read(second ? "The discard emptied the layer, so the read falls through to the workspace again."
      : "The layer holds nothing yet, so the read falls through to the workspace.");
    if (second && command) {
      f.event("model", `tool_calls · run_command(sed -i … july_report.csv)`, "The same change, made by a shell command.");
      workspaceText = workspaceText.replace(run.edit.old_text, run.edit.new_text);
      draw(workspace, workspaceText, ["total,,1005"]);
      f.event("tool", "→ exit code 0", "sed rewrote the workspace’s report at once: no copy, no diff.", {
        ...call("run_command"),
      });
    } else {
      const words = second ? "total,,695 → total,,1005" : "drop Lena,travel,310";
      f.event("model", `tool_calls · edit_file(${words})`, second ? "One exact line, the total."
        : "It makes the rows match the total by removing a row.");
      const copy = REPORT.replace(run.edit.old_text, run.edit.new_text);
      draw(upper, copy, second ? ["total,,1005"] : []);
      changes = ["july_report.csv"];
      f.event("tool", `→ ${run.result.replace("Edited july_report.csv: ", "")}`, "write() puts the report’s copy in the upper layer, not in the workspace.", {
        ...call("edit_file"),
        line: 2,
      });
    }
    f.event("model", run.answer, second && command ? "The answer. The workspace already holds the change."
      : "The answer. Nothing in the workspace has changed yet.", { seen: true });

    if (!second) {
      f.phase("Discard", "diff() shows Lena’s row gone. Kim drops the layer, and the workspace was never touched.");
      f.event("loop", `diff · july_report.csv modified\n${run.diff.join("  ")}`, "Kim reads the change before anything reaches the workspace.", {
        line: 3,
        seen: true,
      });
      changes = [];
      upper.length = 0;
      f.event("loop", "discard() → july_report.csv", "The copies go. The workspace’s report still has all four rows.", { line: 4 });
      return;
    }
    f.phase("Commit", command
      ? "The command wrote the workspace itself: the diff is empty, and a discard would not undo it."
      : "diff() shows the one line. A commit writes the copy down, after checking the workspace did not change.");
    if (command) {
      f.event("loop", "diff · no change", "The layer holds nothing: the command’s write is in no diff.", { line: 3, seen: true });
      f.event("loop", "commit() → nothing", "There is no copy to write. The workspace already says 1005, unreviewed.", { line: 5 });
      return;
    }
    f.event("loop", `diff · july_report.csv modified\n${run.diff.join("  ")}`, "Kim reads the one changed line.", {
      line: 3,
      seen: true,
    });
    workspaceText = REPORT.replace(run.edit.old_text, run.edit.new_text);
    changes = [];
    upper.length = 0;
    draw(workspace, workspaceText, ["total,,1005"]);
    f.event("loop", "commit() → july_report.csv", "The workspace’s report held what the layer first copied, so the copy replaces it whole.", {
      line: 5,
    });
  });
  return { id: "layers", code: CODE, phases: f.phases, start };
}

export const film = {
  title: "Two Fixes, One Commit",
  source: "examples/59_workspace_layers.py",
  bars: [
    { key: "workspace", label: "july_report.csv in the workspace", capacity: 5, unit: "line" },
    { key: "upper", label: "its copy in the upper layer", capacity: 5, unit: "line" },
  ],
  controls: [
    {
      key: "writer",
      label: "the second fix by",
      options: [
        { value: "edit_file", label: "edit_file" },
        { value: "run_command", label: "run_command" },
      ],
    },
  ],
  defaults: { writer: "edit_file" },
  build: layersFilm,
};
