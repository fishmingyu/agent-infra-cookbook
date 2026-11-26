import { call, recorder } from "./film-kit.mjs";

// The loop in agent/loop.py with AsyncTools from agent/ext/async_tools.py as its tools and inbox.
// The player draws the code once, so it covers both settings: without AsyncTools there is no inbox,
// and execute(call) runs the handler instead of starting a thread.
const CODE = [
  "for turn in range(1, max_turns + 1):",
  "    messages += inbox()  # bg.finished",
  "    response = ask_model(messages)",
  "    for call in response.tool_calls:",
  "        results.append(execute(call))",
  "    messages += [response, *results]",
  "# bg worker: self._ready.append(task.id)",
  "# wait_tasks: block until _ready, return counts",
];

// Synthetic seconds on one shared axis. The decoder does one thing at a time; tools may overlap.
// Each part is [start, end, label]; a null label is idle time.
const SCHEDULES = {
  async: {
    model: [[0, 3, "#1 reads"], [3, 4, "#2"], [4, 5, null], [5, 8, "#3 contacts"], [8, 10, "#4 pdf"], [10, 11, null], [11, 12, "#5"], [12, 13, null], [13, 14, "#6"]],
    tools: [[0, 3, null], [3, 5, "3 reads"], [5, 6, "html+style"], [6, 7, "html"], [7, 8, null], [8, 10, "contacts"], [10, 11, "contacts+pdf"], [11, 12, null], [12, 13, "send"], [13, 14, null]],
  },
  plain: {
    model: [[0, 3, "#1 reads"], [3, 12, null], [12, 17, "#2 contacts+pdf"], [17, 21, null], [21, 22, "#3"], [22, 23, null], [23, 24, "#4"]],
    tools: [[0, 3, null], [3, 7, "html"], [7, 9, "xls"], [9, 12, "style"], [12, 17, null], [17, 20, "contacts"], [20, 21, "pdf"], [21, 22, null], [22, 23, "send"], [23, 24, null]],
  },
};
const ASK = "Summarize the page, then announce it.";
const ANSWER = "Prepared event.pdf for 3 contacts.";

function asyncFilm({ tools = "async" } = {}) {
  const wrapped = tools === "async";
  const plan = SCHEDULES[tools];
  const model = [];
  const busy = [];
  const tasks = {};
  let now = 0;
  const f = recorder(() => {
    const idle = plan.model.reduce((sum, [start, end, label]) => sum + (label ? 0 : Math.max(0, Math.min(end, now) - start)), 0);
    const count = (status) => Object.values(tasks).filter((s) => s === status).length;
    return {
      value: `t = ${now} s`,
      label: "seconds elapsed (synthetic)",
      detail: wrapped ? `model idle ${idle} s · ${count("queued")} queued · ${count("running")} running` : `model idle ${idle} s · one tool at a time`,
    };
  });
  f.bars.model = model;
  f.bars.tools = busy;
  // Every part keeps one id, so the player grows it in place as time passes.
  const parts = (list, actor) => list.map(([start, end, label]) => ({ start, end, segment: f.segment(label ? actor : "reserve", label || "idle", 0) }));
  const timeline = { model: parts(plan.model, "model"), tools: parts(plan.tools, "tool") };
  const draw = (into, list) => {
    into.length = 0;
    for (const { start, end, segment } of list) {
      if (start >= now) break;
      const part = { ...segment, size: Math.min(end, now) - start };
      if (end > now && segment.actor !== "reserve") part.pending = true;
      into.push(part);
    }
  };
  const at = (t) => {
    now = t;
    draw(model, timeline.model);
    draw(busy, timeline.tools);
  };

  f.phase(
    wrapped ? "Three reads, three receipts" : "Three reads, one batch",
    wrapped
      ? "A wrapped call returns a receipt at once. The batch is whole, so the next request can go out while the reads run."
      : "Without AsyncTools the loop runs a batch's calls one after another. The model idles until the last one returns.",
  );
  at(0);
  f.event("you", ASK, "Read three files. The PDF needs the page, the contacts need the sheet, and send needs all of it.", { seen: true });
  at(3);
  f.event("model", "tool_calls · read_html, read_xls, read_style", "Request 1 decodes three independent reads, from 0 to 3 s. Nothing runs until the response is complete.", {
    line: 2,
  });

  if (!wrapped) {
    at(7);
    f.event("tool", "read_html → page · 4 s", "execute(call) blocks. The handler runs in the loop's thread and the next call waits for it.", {
      ...call("read_html"),
      line: 4,
    });
    at(9);
    f.event("tool", "read_xls → 2 rows · 2 s", "The sheet is ready at 9 s, but it travels with its batch, which is not done.", { ...call("read_xls"), line: 4 });
    at(12);
    f.event("tool", "read_style → font · 3 s", "The last call of the batch returns.", { ...call("read_style"), line: 4 });
    f.event("session", "commit · assistant + 3 results", "All three results enter history at once. The model has idled for 9 s.", { line: 5, size: "+4 msgs" });

    f.phase("The batch is the barrier", "The rows were ready at 9 s, but nothing could use them before the whole batch returned at 12 s.");
    f.event("loop", "request #2 → model · 5 messages", "No inbox here: a result arrives only as a tool result of its own batch.", { line: 2 });
    at(17);
    f.event("model", "tool_calls · fetch_contacts, save_pdf", "Both are possible now and both go in one response, decoded from 12 to 17 s.", { line: 2 });
    at(20);
    f.event("tool", "fetch_contacts → 3 contacts", "The contacts come only after the page, the sheet and the style have all been read.", { ...call("fetch_contacts"), line: 4 });
    at(21);
    f.event("tool", "save_pdf → event.pdf", "Again one after the other, in the order the model wrote them.", { ...call("save_pdf"), line: 4 });

    f.phase("Send and answer", "The same graph takes 24 s. The model decoded for 10 of them and waited on tools for the other 14.");
    at(22);
    f.event("model", "tool_calls · send(pdf, contacts, style)", "Request 3, once the batch with the PDF and the contacts is in history.", { line: 2 });
    at(23);
    f.event("tool", "send → prepared for 3 contacts", "The last tool runs.", { ...call("send"), line: 4 });
    at(24);
    f.event("model", ANSWER, "Request 4 answers at 24 s.", { seen: true, line: 2 });
    return { id: "async", code: CODE, phases: f.phases };
  }

  Object.assign(tasks, { html: "running", xls: "running", style: "running" });
  f.event("tool", '3 receipts · {"status": "running"}', "Each wrapped call starts a thread and returns {id, tool, status} at once. A receipt is not the page.", {
    kind: "call",
    status: "running",
    tag: "async",
    line: 4,
  });
  f.event("session", "commit · assistant + 3 receipts", "Every call has an answer, so the batch is whole and the next request can go out now.", {
    line: 5,
    size: "+4 msgs",
  });

  f.phase("Wait for any one", "wait_tasks returns when any task is ready, not all. It returns counts; the report itself waits for the inbox.");
  f.event("runtime", "request #2 · inbox → nothing", "Before each request the loop drains finished(). Nothing is done, so the model has only receipts.", { line: 1 });
  at(4);
  f.event("model", "tool_calls · wait_tasks(timeout=30)", "No result is visible yet, so the model waits instead of guessing.", { line: 2 });
  at(5);
  tasks.xls = "queued";
  f.event("tool", "read_xls done · report queued in _ready", "The thread finishes and queues its report. Nothing enters history yet.", { ...call("read_xls"), tag: "worker", line: 6 });
  f.event("tool", 'wait_tasks → {"ready": 1, "pending": 2}', "It returns as soon as one task is ready, with counts only. Its batch commits.", { ...call("wait_tasks"), tag: "wait", line: 7 });

  f.phase("Decode while HTML runs", "The model decodes fetch_contacts while read_html still runs. Reports that finish mid-request wait for the next one.");
  tasks.xls = "delivered";
  f.event("runtime", "request #3 · inbox → read_xls", 'The report joins history with role "notice" and is sent as a user message. Now the rows are visible.', {
    line: 1,
    size: "+1 msg",
  });
  at(6);
  tasks.style = "queued";
  f.event("tool", "read_style done · queued", "Request 3 is decoding. Its input was fixed when it was sent, so this report waits.", { ...call("read_style"), tag: "worker", line: 6 });
  at(7);
  tasks.html = "queued";
  f.event("tool", "read_html done · queued", "The page is ready, but request 3 cannot see it. It waits in _ready for the next boundary.", { ...call("read_html"), tag: "worker", line: 6 });
  at(8);
  f.event("model", "tool_calls · fetch_contacts(rows=[…])", "Decoded from 5 to 8 s, while read_html ran. It uses the rows the inbox delivered.", { line: 2 });
  tasks.contacts = "running";
  f.event("tool", "receipt · fetch_contacts running", "Another background task. Its batch, the call and the receipt, commits at once.", {
    ...call("fetch_contacts", { status: "running" }),
    tag: "async",
    line: 4,
    size: "+2 msgs",
  });

  f.phase("Results join at boundaries", "Each request starts with every report that has finished. This run leaves save_pdf and send unwrapped, so they run in their batch.");
  tasks.style = "delivered";
  tasks.html = "delivered";
  f.event("runtime", "request #4 · inbox → read_style, read_html", "Both reports that finished during request 3 arrive now, in completion order.", { line: 1, size: "+2 msgs" });
  at(10);
  f.event("model", "tool_calls · save_pdf(html={…})", "The page is visible at last, so the summary can be written.", { line: 2 });
  at(11);
  f.event("tool", "save_pdf → event.pdf", "Left unwrapped in this run, save_pdf runs inside its batch and returns its real result.", { ...call("save_pdf"), tag: "plain", line: 4 });
  tasks.contacts = "queued";
  f.event("tool", "fetch_contacts done · queued", "It ran from 8 to 11 s, beside the decoder and save_pdf.", { ...call("fetch_contacts"), tag: "worker", line: 6 });
  tasks.contacts = "delivered";
  f.event("runtime", "request #5 · inbox → fetch_contacts", "The PDF, the contacts and the style are all in history now.", { line: 1, size: "+1 msg" });

  f.phase("Send and answer", "The same graph takes 14 s instead of 24, because the decoder and the tools work at the same time.");
  at(12);
  f.event("model", "tool_calls · send(pdf, contacts, style)", "send is proposed only once all three inputs are visible.", { line: 2 });
  at(13);
  f.event("tool", "send → prepared for 3 contacts", "Unwrapped here, so its result returns in the batch.", { ...call("send"), tag: "plain", line: 4 });
  at(14);
  f.event("model", ANSWER, "Request 6 answers at 14 s. The model was idle for 3 of them.", { seen: true, line: 2 });
  return { id: "async", code: CODE, phases: f.phases };
}

export const film = {
  title: "Decoding while the tools run",
  source: "agent/ext/async_tools.py",
  bars: [
    { key: "model", label: "Model: decoding or idle", capacity: 24, unit: "second" },
    { key: "tools", label: "Tools: running or idle", capacity: 24, unit: "second" },
  ],
  controls: [
    {
      key: "tools",
      label: "tools",
      options: [
        { value: "async", label: "AsyncTools" },
        { value: "plain", label: "plain" },
      ],
    },
  ],
  defaults: { tools: "async" },
  build: asyncFilm,
};
