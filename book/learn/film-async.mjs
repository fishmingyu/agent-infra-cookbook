import { call, recorder } from "./film-kit.mjs";

// The loop in agent/loop.py with AsyncTools from agent/ext/scale/async_tools.py as its tools and inbox.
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

// The run of examples/15_async_tools.py on an illustrative clock. The example wraps all six of its tools in
// AsyncTools and holds each task until the request it ends during has gone out, so it prints these nine requests,
// each with the reports its inbox took and the calls it made; the page ends only after the contact lookup has
// started ("lookup started while the page was read: True"). Each task runs [start, end) in seconds; a request
// decodes [start, end), takes what the inbox holds as it starts, and asks for `calls`. A wait_tasks call blocks the
// model until any task is ready. The lesson's figure draws the first five requests from these numbers.
export const ASYNC_RUN = {
  tasks: {
    read_html: [3, 10], read_xls: [3, 5], read_style: [3, 6],
    fetch_contacts: [8, 11], save_pdf: [12, 13], send: [14, 15],
  },
  requests: [
    { at: [0, 3], inbox: [], calls: ["read_html", "read_xls", "read_style"] },
    { at: [3, 4], inbox: [], calls: ["wait_tasks"], waits: [4, 5] },
    { at: [5, 8], inbox: ["read_xls"], calls: ["fetch_contacts"] },
    { at: [8, 9], inbox: ["read_style"], calls: ["wait_tasks"], waits: [9, 10] },
    { at: [10, 12], inbox: ["read_html"], calls: ["save_pdf"] },
    { at: [12, 13], inbox: ["fetch_contacts"], calls: ["wait_tasks"], waits: [13, 13] },
    { at: [13, 14], inbox: ["save_pdf"], calls: ["send"] },
    { at: [14, 15], inbox: [], calls: ["wait_tasks"], waits: [15, 15] },
    { at: [15, 16], inbox: ["send"], calls: [] },
  ],
};
// The example's attendee sheet has one row; the lookup adds the chair, and send counts both.
export const CONTACTS = ["ada@example.test", "chair@example.test"];
export const ANSWER = `Prepared event.pdf for ${CONTACTS.length} contacts using sans-serif.`;

// Synthetic seconds on one shared axis. The decoder does one thing at a time; tools may overlap.
// Each part is [start, end, label]; a null label is idle time.
const SCHEDULES = {
  async: {
    model: [[0, 3, "#1 reads"], [3, 4, "#2 wait"], [4, 5, null], [5, 8, "#3 contacts"], [8, 9, "#4 wait"], [9, 10, null],
      [10, 12, "#5 pdf"], [12, 13, "#6 wait"], [13, 14, "#7 send"], [14, 15, "#8 wait"], [15, 16, "#9"]],
    tools: [[0, 3, null], [3, 5, "3 reads"], [5, 6, "page+style"], [6, 8, "page"], [8, 10, "page+contacts"],
      [10, 11, "contacts"], [11, 12, null], [12, 13, "pdf"], [13, 14, null], [14, 15, "send"], [15, 16, null]],
  },
  plain: {
    model: [[0, 3, "#1 reads"], [3, 15, null], [15, 18, "#2 contacts+pdf"], [18, 22, null], [22, 23, "#3 send"],
      [23, 24, null], [24, 25, "#4"]],
    tools: [[0, 3, null], [3, 10, "page"], [10, 12, "sheet"], [12, 15, "style"], [15, 18, null], [18, 21, "contacts"],
      [21, 22, "pdf"], [22, 23, null], [23, 24, "send"], [24, 25, null]],
  },
};
// The user's request, as the example gives it.
export const ASK = "Summarize the event page and prepare the announcement.";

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
      label: "seconds, illustrative",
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
  // A background task: its receipt as the batch commits, and later the report it queues when its thread finishes.
  const started = (tool, note, extra = {}) => {
    tasks[tool] = "running";
    f.event("tool", `receipt · ${tool} running`, note, { ...call(tool, { status: "running" }), line: 4, size: "+2 msgs", ...extra });
  };
  const done = (tool, result, note) => {
    tasks[tool] = "queued";
    f.event("tool", `${tool} done · ${result}`, note, { ...call(tool), line: 6 });
  };
  const delivered = (n, tools, note, size) => {
    for (const tool of tools) tasks[tool] = "delivered";
    f.event("runtime", `request #${n} · inbox → ${tools.join(", ") || "nothing"}`, note, { line: 1, ...(size ? { size } : {}) });
  };
  const waited = (ready, pending, note) =>
    f.event("tool", `wait_tasks → {"ready": ${ready}, "pending": ${pending}}`, note, { ...call("wait_tasks"), line: 7 });

  f.phase(
    wrapped ? "Three reads, three receipts" : "Three reads, one batch",
    wrapped
      ? "A wrapped call returns a receipt at once. The batch is whole, so the next request can go out while the reads run."
      : "Without AsyncTools the loop runs a batch’s calls one after another. The model idles until the last one returns.",
  );
  at(0);
  f.event("you", ASK, "Read three files. The PDF needs the page, the contacts need the sheet, and send needs all of it.", { seen: true });
  at(3);
  f.event("model", "tool_calls · read_html, read_xls, read_style", "Request 1 decodes three independent reads, from 0 to 3 s. Nothing runs until the response is complete.", {
    line: 2,
  });

  if (!wrapped) {
    at(10);
    f.event("tool", "read_html → page · 7 s", "execute(call) blocks. The handler runs in the loop’s thread and the next call waits for it.", {
      ...call("read_html"),
      line: 4,
    });
    at(12);
    f.event("tool", "read_xls → 1 row · 2 s", "The sheet is ready at 12 s, but it travels with its batch, which is not done.", { ...call("read_xls"), line: 4 });
    at(15);
    f.event("tool", "read_style → font · 3 s", "The last call of the batch returns.", { ...call("read_style"), line: 4 });
    f.event("session", "commit · assistant + 3 results", "All three results enter history at once. The model has idled for 12 s.", { line: 5, size: "+4 msgs" });

    f.phase("The batch is the barrier", "The sheet was read by 12 s, but nothing could use it before the whole batch returned at 15 s.");
    f.event("loop", "request #2 → model · 5 messages", "No inbox here: a result arrives only as a tool result of its own batch.", { line: 2 });
    at(18);
    f.event("model", "tool_calls · fetch_contacts, save_pdf", "Both are possible now and both go in one response, decoded from 15 to 18 s.", { line: 2 });
    at(21);
    f.event("tool", `fetch_contacts → ${CONTACTS.length} contacts`, "The contacts come only after the page, the sheet and the style have all been read.", { ...call("fetch_contacts"), line: 4 });
    at(22);
    f.event("tool", "save_pdf → event.pdf", "Again one after the other, in the order the model wrote them.", { ...call("save_pdf"), line: 4 });

    f.phase("Send and answer", "The same work takes 25 s. The model decoded for 8 of them and waited on tools for the other 17.");
    at(23);
    f.event("model", "tool_calls · send(pdf, contacts, style)", "Request 3, once the batch with the PDF and the contacts is in history.", { line: 2 });
    at(24);
    f.event("tool", `send → prepared for ${CONTACTS.length} contacts`, "The last tool runs.", { ...call("send"), line: 4 });
    at(25);
    f.event("model", ANSWER, "Request 4 answers at 25 s.", { seen: true, line: 2 });
    return { id: "async", code: CODE, phases: f.phases };
  }

  Object.assign(tasks, { read_html: "running", read_xls: "running", read_style: "running" });
  f.event("tool", '3 receipts · {"status": "running"}', "Each wrapped call starts a thread and answers {id, tool, status} at once, so the batch is whole.", {
    kind: "call",
    status: "running",
    line: 4,
    size: "+4 msgs",
  });

  f.phase("Wait for any one", "wait_tasks returns when any task is ready, not all. It returns counts; the report itself waits for the inbox.");
  delivered(2, [], "Before each request the loop drains finished(). Nothing is done, so the model has only receipts.");
  at(4);
  f.event("model", "tool_calls · wait_tasks(timeout=2)", "No result is visible yet, so the model waits instead of guessing.", { line: 2 });
  at(5);
  done("read_xls", "queued", "The thread finishes and queues its report in _ready. Nothing enters history yet.");
  waited(1, 2, "It returns as soon as one task is ready, with counts only. Its batch commits.");

  f.phase("Contacts before the page", "The model asks for the contacts while read_html still runs. A report that finishes mid-request waits for the next one.");
  delivered(3, ["read_xls"], 'The report joins history with role "notice" and is sent as a user message. Now the rows are visible.', "+1 msg");
  at(6);
  done("read_style", "queued", "Request 3 is decoding. Its input was fixed when it was sent, so this report waits.");
  at(8);
  f.event("model", "tool_calls · fetch_contacts(rows=[…])", "Decoded from 5 to 8 s, from the rows the inbox delivered.", { line: 2 });
  started("fetch_contacts", "The lookup starts while read_html is still running, as the example checks.");
  delivered(4, ["read_style"], "The style finished during request 3, so it arrives now. The page is not ready.", "+1 msg");
  at(9);
  f.event("model", "tool_calls · wait_tasks(timeout=2)", "The PDF needs the page, so the model waits again.", { line: 2 });
  at(10);
  done("read_html", "queued", "The page is read at last, while the contact lookup still runs.");
  waited(1, 1, "One task is ready, one still runs.");

  f.phase("Results join at boundaries", "Each request starts with every report that has finished. A task that ends mid-request waits for the next.");
  delivered(5, ["read_html"], "The page is visible now, so the summary can be written.", "+1 msg");
  at(11);
  done("fetch_contacts", `${CONTACTS.length} contacts`, "The attendee’s address and the chair’s. Request 5 is decoding, so they wait.");
  at(12);
  f.event("model", "tool_calls · save_pdf(html={…})", "Decoded from 10 to 12 s, beside the contact lookup.", { line: 2 });
  started("save_pdf", "save_pdf is wrapped too, so it also answers with a receipt.");
  delivered(6, ["fetch_contacts"], "The contacts arrive. The PDF is still being written.", "+1 msg");
  at(13);
  f.event("model", "tool_calls · wait_tasks(timeout=2)", "send needs the PDF, so the model waits for it.", { line: 2 });
  done("save_pdf", "event.pdf", "The PDF is ready as the wait begins, so wait_tasks returns at once.");

  f.phase("Send and answer",
    "16 s instead of 25, mostly because the reads ran at once, 7 s in place of 12; "
    + "the model also planned while tools ran.");
  delivered(7, ["save_pdf"], "The PDF, the contacts and the style are all in history now.", "+1 msg");
  at(14);
  f.event("model", "tool_calls · send(pdf, contacts, style)", "send is proposed only once all three inputs are visible.", { line: 2 });
  started("send", "Its receipt comes back; the message itself is prepared in the background.");
  delivered(8, [], "Nothing has finished yet.");
  at(15);
  f.event("model", "tool_calls · wait_tasks(timeout=2)", "Only send is left, so the model waits for it.", { line: 2 });
  done("send", `${CONTACTS.length} contacts`, "send checks that the PDF, the contacts and the style were ready; wait_tasks returns.");
  delivered(9, ["send"], "Its report carries the answer the model gives.", "+1 msg");
  at(16);
  f.event("model", ANSWER, "Request 9 answers at 16 s. The model was idle for 2 of them.", { seen: true, line: 2 });
  return { id: "async", code: CODE, phases: f.phases };
}

export const film = {
  title: "Decoding While the Tools Run",
  source: "agent/ext/scale/async_tools.py",
  bars: [
    { key: "model", label: "Model: decoding or idle", capacity: 25, unit: "second" },
    { key: "tools", label: "Tools: running or idle", capacity: 25, unit: "second" },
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
