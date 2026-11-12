// The streaming lesson: the first lesson's response panel, fed by a recorded response instead of a provider.
// Nothing leaves the page. Send replays the lines below at a pace slow enough to read, so the reader sees the
// message the app has assembled grow beside the lines it arrived as.
import { highlightJSON } from "./highlight.mjs";
import { acceptResponse, emptyResult, initial, readSSE, requestDraft } from "./request-model.mjs";

// Milliseconds between two chunks: slower than a provider, so each one can be read as it lands.
const PACE = 800;
const USAGE = { prompt_tokens: 62, completion_tokens: 21, total_tokens: 83 };
const chunk = (delta, finish = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] });
const call = (fields) => ({ tool_calls: [{ index: 0, ...fields }] });
// One response to "Compute 2 + 3." with the add tool on offer, as stream chunks.
const CHUNKS = [
  chunk({ role: "assistant", content: "" }),
  chunk({ content: "Let me add " }),
  chunk({ content: "those." }),
  chunk(call({ id: "call_1", type: "function", function: { name: "add", arguments: "" } })),
  chunk(call({ function: { arguments: '{"a": 2,' } })),
  chunk(call({ function: { arguments: ' "b": 3}' } })),
  chunk({}, "tool_calls"),
  { choices: [], usage: USAGE },
];
// The same response as one body, for a request without a stream.
const BODY = {
  choices: [
    {
      index: 0,
      message: {
        role: "assistant",
        content: "Let me add those.",
        tool_calls: [{ id: "call_1", type: "function", function: { name: "add", arguments: '{"a": 2, "b": 3}' } }],
      },
      finish_reason: "tool_calls",
    },
  ],
  usage: USAGE,
};

/** The request this lesson shows: the first lesson's body, with the add tool and the stream switch as set. */
export function replayRequest(stream) {
  return requestDraft({ ...initial, model: "your-model", message: "Compute 2 + 3.", toolsOn: true, stream });
}

/** What the page receives, in order, as [milliseconds to wait, event]: the events the first lesson's panel reads. */
export function replay(stream) {
  const events = [[0, { type: "request", method: "POST", url: "/chat/completions" }]];
  if (stream) {
    events.push([PACE, { type: "http", status: 200 }]);
    for (const data of CHUNKS) events.push([PACE, { type: "sse", text: `data: ${JSON.stringify(data)}` }], [0, { type: "sse", text: "" }]);
    events.push([PACE / 2, { type: "sse", text: "data: [DONE]" }], [0, { type: "sse", text: "" }]);
  } else {
    events.push([PACE * (CHUNKS.length + 1), { type: "raw", text: JSON.stringify(BODY) }], [0, { type: "http", status: 200 }]);
  }
  return [...events, [0, { type: "done" }]];
}

/** The answer so far: the message as the app would append it, and how the response ended, null until it has. */
export function answer(result) {
  const message = { role: "assistant", content: result.content, ...(result.calls.length ? { tool_calls: result.calls } : {}) };
  return { message, finish_reason: result.finish };
}

const escape = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function streamReplayMarkup() {
  return `<section class="stream-replay request-page" aria-labelledby="response-title">
    <div class="rq-section-heading"><div class="rq-title-with-status"><h2 id="response-title">Response</h2><span id="status" class="rq-status" role="status">Not sent</span></div>
      <div class="stream-replay-actions"><div class="rq-toggle-row"><label for="stream">Stream response <code>stream</code></label><input id="stream" type="checkbox" role="switch" checked></div>
      <button type="button" id="send" class="rq-primary">Send request <span aria-hidden="true">↗</span></button></div></div>
    <div class="stream-replay-split">
      <div class="stream-replay-side">
        <div class="rq-tabs"><h3 id="answer-title">Answer</h3></div>
        <div class="rq-output-panel" id="panel-answer" aria-labelledby="answer-title"><pre id="answer">The reply will appear here.</pre></div>
      </div>
      <div class="stream-replay-side">
        <div class="rq-tabs" role="tablist" aria-label="Request and response views">
          <button id="tab-request" role="tab" aria-selected="false" aria-controls="panel-request" data-view="request" tabindex="-1">Request</button>
          <button id="tab-raw" role="tab" aria-selected="true" aria-controls="panel-raw" data-view="raw">Raw response</button>
          <button id="tab-events" role="tab" aria-selected="false" aria-controls="panel-events" data-view="events" tabindex="-1">Events <span id="event-count">0</span></button>
        </div>
        <div class="rq-output-panel" id="panel-request" role="tabpanel" aria-labelledby="tab-request" hidden><pre id="request-body" class="rq-json" tabindex="0" aria-label="Request body JSON"></pre></div>
        <div class="rq-output-panel" id="panel-raw" role="tabpanel" aria-labelledby="tab-raw"><div id="raw" class="stream-replay-raw" tabindex="0">No response received.</div></div>
        <div class="rq-output-panel" id="panel-events" role="tabpanel" aria-labelledby="tab-events" hidden><ol id="events" class="rq-events"><li>No events received.</li></ol></div>
      </div>
    </div>
    <div class="rq-metrics"><div><span>HTTP</span><output id="http-status">—</output></div><div><span>Elapsed</span><output id="elapsed">—</output></div>
      <div><span>First event</span><output id="first-event">—</output></div><div><span>Tokens</span><output id="usage">— / —</output></div></div>
    <p class="stream-replay-note">A recorded response is replayed here. No request leaves this page.</p>
  </section>`;
}

// The panel's place survives a re-render of the page, as the tools walkthrough keeps its stage: the switch, the open
// view, and how far the last replay got, with the moment each event arrived.
const saved = { stream: true, view: "raw", sent: true, started: 0, times: [] };

/** Wires the panel under `root`. Returns a function that stops a replay in progress and releases the panel. */
export function mountStreamReplay(root) {
  const box = root.querySelector(".stream-replay");
  if (!box) return () => {};
  const $ = (id) => box.querySelector(`#${id}`);
  let active = true;
  let result = emptyResult();
  let raw = "";
  let sse = "";
  let rows = [];
  let first = null;
  let clock = 0;
  let timer;
  const seconds = () => (performance.now() - saved.started) / 1000;
  const preview = () => { $("request-body").innerHTML = highlightJSON(JSON.stringify(replayRequest($("stream").checked), null, 2)); };
  const status = (text, kind) => { $("status").textContent = text; $("status").dataset.state = kind; };
  function addEvent(kind, detail) {
    rows.push({ elapsed: clock.toFixed(2), kind, detail });
    $("event-count").textContent = String(rows.length);
    $("events").innerHTML = rows.map((row) => `<li><time>${row.elapsed} s</time><code>${escape(row.kind)}</code><span>${
      row.kind === "SSE" ? highlightJSON(row.detail) : escape(row.detail)}</span></li>`).join("");
  }
  function accept(data) {
    acceptResponse(result, data);
    $("answer").innerHTML = highlightJSON(JSON.stringify(answer(result), null, 2));
    $("usage").textContent = `${result.usage?.prompt_tokens ?? "—"} / ${result.usage?.completion_tokens ?? "—"}`;
    $("first-event").textContent = first === null ? "—" : `${first.toFixed(2)} s`;
  }
  // The same handling as the first lesson's panel, event by event. One block per raw line, so a long one wraps under itself.
  function consume(event) {
    if (event.type === "request") addEvent("request", `${event.method} ${event.url}`);
    else if (event.type === "http") { $("http-status").textContent = event.status; addEvent("HTTP", String(event.status)); }
    else if (event.type === "sse") {
      if (first === null && event.text.startsWith("data:")) first = clock;
      raw += event.text + "\n";
      if (event.text === "") {
        const data = readSSE(sse);
        if (data) { accept(data); addEvent("SSE", JSON.stringify(data).slice(0, 160)); }
        else if (sse.includes("[DONE]")) addEvent("SSE", "[DONE]");
        sse = "";
      } else sse += event.text + "\n";
      $("raw").innerHTML = raw.split("\n").filter(Boolean).map((line) => `<p>${highlightJSON(line)}</p>`).join("");
    } else if (event.type === "raw") {
      first = clock;
      const data = JSON.parse(event.text);
      $("raw").innerHTML = `<pre>${highlightJSON(JSON.stringify(data, null, 2))}</pre>`;
      accept(data);
      addEvent("body", `${event.text.length} characters received`);
    } else if (event.type === "done") { status("Complete", "success"); addEvent("done", "Request finished. No history saved."); }
    for (const id of ["panel-raw", "panel-events"]) $(id).scrollTop = $(id).scrollHeight;
  }
  function chooseTab(view) {
    saved.view = view;
    for (const tab of box.querySelectorAll("[role=tab]")) {
      const on = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      $(`panel-${tab.dataset.view}`).hidden = !on;
    }
  }
  // Plays the replay from its first event. Events already seen before a re-render are shown at once, at the time
  // they arrived; the rest keep their pace.
  async function play() {
    const events = replay(saved.sent);
    const done = saved.times.length;
    $("answer").textContent = "Waiting for the provider…"; $("raw").textContent = "Waiting for response data…";
    $("events").replaceChildren();
    $("send").disabled = true; $("stream").disabled = true; status("Sending…", "loading");
    if (done < events.length) timer = setInterval(() => { $("elapsed").textContent = `${seconds().toFixed(1)} s`; }, 100);
    for (const [index, [wait, event]] of events.entries()) {
      if (index >= done && wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (!active) return;
      clock = index < done ? saved.times[index] : seconds();
      if (index >= done) saved.times.push(clock);
      consume(event);
    }
    clearInterval(timer);
    $("elapsed").textContent = `${saved.times.at(-1).toFixed(2)} s`;
    $("send").disabled = false; $("stream").disabled = false;
  }
  function send() {
    if ($("send").disabled) return;
    saved.sent = saved.stream = $("stream").checked; saved.started = performance.now(); saved.times = [];
    $("http-status").textContent = "—"; $("event-count").textContent = "0";
    $("first-event").textContent = "—"; $("usage").textContent = "— / —";
    play();
  }
  const onClick = (event) => {
    const tab = event.target.closest("[role=tab]");
    if (tab) chooseTab(tab.dataset.view);
    else if (event.target.closest("#send")) send();
  };
  box.addEventListener("click", onClick);
  $("stream").checked = saved.stream;
  $("stream").addEventListener("input", () => { saved.stream = $("stream").checked; preview(); });
  chooseTab(saved.view);
  preview();
  if (saved.times.length) play();
  return () => { active = false; clearInterval(timer); box.removeEventListener("click", onClick); };
}
