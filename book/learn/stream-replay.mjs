// The streaming lesson: the first lesson's response panel, answered by the book's scripted model.
// Nothing leaves the page. Send plays the reply at a pace slow enough to read, so the reader sees the
// message the app has assembled grow beside the lines it arrived as: what the latest line added is filled in
// both, and a caret stands where the answer last grew. Without a stream the whole answer is one such piece.
import { fieldBreaks, hangingLines, hangStyle, highlightJSON } from "./highlight.mjs";
import { acceptResponse, clipped, emptyResult, initial, readSSE, requestDraft, tokens } from "./request-model.mjs";
import { scriptedEvents } from "./scripted-model.mjs";
import { lineTops, snapToLine, watchEdges } from "./edges.mjs";
import { mountHints } from "./hints.mjs";
import { chooseTab, tabList } from "./tablist.mjs";

// Milliseconds between two chunks: slower than the first lesson, so each one can be read as it lands.
const PACE = 800;

/** The request this lesson shows: the first lesson's body, with the add tool and the stream switch as set. */
export function replayRequest(stream) {
  return requestDraft({ ...initial, model: "your-model", message: "Compute 2 + 3.", toolsOn: true, stream });
}

/** What the page receives, in order, as [milliseconds to wait, event]: the scripted model's events for that request. */
export function replay(stream) {
  return scriptedEvents(replayRequest(stream), { pace: PACE });
}

/** The answer so far: the message as the app would append it, and how the response ended, null until it has. */
export function answer(result) {
  const message = { role: "assistant", content: result.content, ...(result.calls.length ? { tool_calls: result.calls } : {}) };
  return { message, finish_reason: result.finish };
}

/** Where `after` differs from `before`, as [start, end) in `after`: what arrived when one became the other. */
export function arrived(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let kept = 0;
  while (kept < before.length - start && kept < after.length - start && before.at(-1 - kept) === after.at(-1 - kept)) kept += 1;
  return [start, after.length - kept];
}

/**
 * Where a panel of lines that grows scrolls to show what arrived last: the newest block's `top` at the panel's top,
 * inside its padding `pad`, or (`at: "bottom"`) its `bottom` at the panel's foot, stopped on the top of a line the
 * panel can reach (`tops`, each line's top in the panel's content; `max`, the farthest it scrolls), so the line at its
 * upper edge stands whole under the fade, never cut through its letters.
 */
export function newestScroll({ top, bottom, tops, pad, height, max, at = "top" }) {
  const to = at === "top" ? top - pad : bottom + pad - height;
  return snapToLine(Math.max(0, to), tops.map((line) => line - pad), max);
}

const CARET = '<i class="stream-caret" aria-hidden="true"></i>';
/**
 * Highlighted markup with the text characters in [start, end) filled as new, and a caret before character `caret`
 * (none when it is -1). Positions count characters of the text the markup shows. A line's indentation is never
 * filled, so a piece that spans lines is filled line by line.
 */
export function marked(html, start, end, caret = -1) {
  let out = "";
  let at = 0;
  let open = false;
  let indent = true;
  const close = () => { if (open) { out += "</mark>"; open = false; } };
  for (const [piece] of html.matchAll(/<[^>]*>|&[#\w]+;|[\s\S]/g)) {
    if (piece.startsWith("<")) { close(); out += piece; continue; }
    if (at === caret) { close(); out += CARET; }
    indent = piece === "\n" || (indent && piece === " ");
    if (at >= start && at < end && !indent) { if (!open) { out += '<mark class="stream-new">'; open = true; } } else close();
    out += piece;
    at += 1;
  }
  close();
  return at === caret ? out + CARET : out;
}

/**
 * The answer's JSON, a line to a block that wraps under its own start (hangStyle), with the characters in [start, end)
 * filled and the caret placed as `marked` does; positions count characters of the whole text, newlines included.
 */
export function answerMarkup(text, start, end, caret = -1) {
  let offset = 0;
  return text.split("\n").map((line) => {
    const at = offset;
    offset += line.length + 1;
    const inside = marked(highlightJSON(line), start - at, end - at, caret < 0 ? -1 : caret - at);
    return `<span class="code-hang"${hangStyle(line)}>${inside || " "}</span>`;
  }).join("");
}

const escape = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** What a panel says while it holds nothing. */
const note = (text) => `<span class="stream-replay-empty">${escape(text)}</span>`;
/** A help button and the explanation it opens on hover, focus or a tap (hints.mjs), as the first lesson's has. */
const hint = (id, label, text) => `<span class="rq-hint"><button type="button" class="rq-help-trigger" aria-label="${
  label}" aria-describedby="${id}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></button><span id="${
  id}" class="rq-tooltip" role="tooltip">${escape(text)}</span></span>`;

export function streamReplayMarkup() {
  // The section's own heading hands the panel to the reader, with the switch and Send on its row; the card under it
  // holds what came back. Its Status says where the send stands, and is read out as it changes.
  return `<section class="stream-replay request-page" aria-labelledby="stream-try-title">
    <div class="lead-heading stream-replay-head"><h2 id="stream-try-title">Try It</h2><p>Send the same request with stream on and off</p>
      <div class="stream-replay-actions"><div class="rq-toggle-row"><label for="stream">Stream response <code>stream</code></label><input id="stream" type="checkbox" role="switch" checked></div>
      <button type="button" id="send" class="rq-primary">Send request <svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg></button></div></div>
    <div class="stream-replay-card">
    <div class="stream-replay-split">
      <div class="stream-replay-side">
        <div class="rq-tabs"><h3 id="answer-title">Response</h3><p class="stream-replay-key"><mark class="stream-new">Added by the latest event</mark></p></div>
        <div class="rq-output-panel" id="panel-answer" role="region" aria-labelledby="answer-title"><pre id="answer">${note("The reply will appear here.")}</pre></div>
      </div>
      <div class="stream-replay-side">
        <div class="rq-tabs" role="tablist" aria-label="Raw views">
          <button type="button" id="tab-raw" role="tab" aria-selected="true" aria-controls="panel-raw" data-view="raw">Raw response</button>
          <button type="button" id="tab-request" role="tab" aria-selected="false" aria-controls="panel-request" data-view="request" tabindex="-1">Raw request</button>
          <button type="button" id="tab-events" role="tab" aria-selected="false" aria-controls="panel-events" data-view="events" tabindex="-1">Events <span id="event-count">0</span></button>
        </div>
        <div class="rq-output-panel" id="panel-request" role="tabpanel" aria-labelledby="tab-request" hidden><pre id="request-body" class="rq-json" tabindex="0" aria-label="Request body JSON"></pre></div>
        <div class="rq-output-panel" id="panel-raw" role="tabpanel" aria-labelledby="tab-raw"><div id="raw" class="stream-replay-raw" tabindex="0" role="region" aria-label="Raw response lines">${note("No response received.")}</div></div>
        <div class="rq-output-panel" id="panel-events" role="tabpanel" aria-labelledby="tab-events" hidden><ol id="events" class="rq-events"><li>No events received.</li></ol></div>
      </div>
    </div>
    <div class="rq-metrics"><div title="Where the send stands: not sent, sending, complete or failed."><span>Status</span><output id="status" class="rq-status" role="status">Not sent</output></div><div title="The HTTP status code of the reply. 200 means the HTTP request succeeded; inspect the reply for its contents."><span>HTTP status</span><output id="http-status">—</output></div><div><span>Elapsed</span>${hint("elapsed-help", "Explain elapsed time", "Seconds from clicking Send until the reply is complete.")}<output id="elapsed">—</output></div><div title="A call’s arguments arrive in pieces too, so the app runs it only once the response has finished."><span>Tool call</span><output id="call-state">—</output></div><div><span>Tokens</span>${hint("usage-help", "Explain tokens", "Tokens sent in the request, and tokens the model generated. The scripted model counts a word as a token, and in a tool definition each word and each run of marks; a provider’s tokens are not words.")}<output id="usage">—</output></div></div>
    </div>
    <p class="stream-replay-note">A scripted model answers here. Its replies are written in advance, and no request leaves this page.</p>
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
  // The answer as text, the piece of it the latest event added, where it last grew, and the raw lines that event was.
  let shown = "";
  let fresh = [0, 0];
  let grewAt = -1;
  let lines = [0, 0];
  let open = false;
  let clock = 0;
  let timer;
  const seconds = () => (performance.now() - saved.started) / 1000;
  const preview = () => { $("request-body").innerHTML = hangingLines(JSON.stringify(replayRequest($("stream").checked), null, 2)); };
  const status = (text, kind) => { $("status").textContent = text; $("status").dataset.state = kind; };
  function addEvent(kind, detail) {
    rows.push({ elapsed: clock.toFixed(2), kind, detail });
    $("event-count").textContent = String(rows.length);
    $("events").innerHTML = rows.map((row) => `<li><time>${row.elapsed} s</time><code>${escape(row.kind)}</code><span>${
      row.kind === "SSE" ? fieldBreaks(highlightJSON(row.detail)) : escape(row.detail)}</span></li>`).join("");
  }
  const paintAnswer = () => {
    $("answer").innerHTML = answerMarkup(shown, ...fresh, open ? grewAt : -1);
  };
  function accept(data) {
    acceptResponse(result, data);
    const before = shown;
    shown = JSON.stringify(answer(result), null, 2);
    fresh = arrived(before, shown);
    if (fresh[1] > fresh[0]) grewAt = fresh[1];
    paintAnswer();
    $("usage").textContent = tokens(result.usage);
    // A call that has begun is still arriving until the response has finished.
    if (result.calls.length) $("call-state").textContent = "Arriving";
  }
  // The same handling as the first lesson's panel, event by event. One block per raw line, so a long one wraps under
  // itself, between its fields.
  function consume(event) {
    if (event.type === "request") addEvent("request", `${event.method} ${event.url}`);
    else if (event.type === "http") { $("http-status").textContent = event.status; addEvent("HTTP", String(event.status)); }
    else if (event.type === "sse") {
      const received = raw.split("\n").filter(Boolean);
      raw += event.text + "\n";
      if (event.text === "") {
        const data = readSSE(sse);
        if (data) { lines = [received.length - sse.split("\n").filter(Boolean).length, received.length]; accept(data); addEvent("SSE", clipped(JSON.stringify(data))); }
        else if (sse.includes("[DONE]")) addEvent("SSE", "[DONE]");
        sse = "";
      } else { sse += event.text + "\n"; received.push(event.text); }
      $("raw").innerHTML = received.map((line, index) =>
        `<p${index >= lines[0] && index < lines[1] ? ' class="is-new"' : ""}>${fieldBreaks(highlightJSON(line))}</p>`).join("");
    } else if (event.type === "raw") {
      const data = JSON.parse(event.text);
      $("raw").innerHTML = `<pre class="is-new">${hangingLines(JSON.stringify(data, null, 2))}</pre>`;
      accept(data);
      addEvent("body", `${event.text.length} characters received`);
    } else if (event.type === "done") {
      open = false;
      paintAnswer();
      status("Complete", "success"); addEvent("done", "Request finished. No history saved.");
      $("call-state").textContent = result.calls.length && result.finish === "tool_calls" ? "Ready to run" : "None";
    }
    showNewest();
  }
  // The raw lines go to the block the latest event added, its top at the panel's top where the panel can scroll so
  // far; the events go to the latest. Either stops on a line's top it can reach, so no line is cut through its
  // letters at the panel's top, and the edge it holds more past fades (watchEdges). A view chosen later goes there too.
  function showNewest() {
    for (const [id, newest, at] of [["panel-raw", ".is-new", "top"], ["panel-events", "li:last-child", "bottom"]]) {
      const panel = $(id), block = panel.querySelector(newest);
      if (!block || panel.hidden) continue;
      const box = panel.getBoundingClientRect(), { top, height } = block.getBoundingClientRect();
      const from = top - box.top - panel.clientTop + panel.scrollTop;
      panel.scrollTop = newestScroll({ top: from, bottom: from + height, at,
        tops: lineTops(panel, [...panel.querySelectorAll(".stream-replay-raw > *, .rq-events > li")]),
        pad: parseFloat(getComputedStyle(panel).paddingTop), height: panel.clientHeight,
        max: panel.scrollHeight - panel.clientHeight });
    }
  }
  function showView(view) {
    saved.view = view;
    const tabs = [...box.querySelectorAll("[role=tab]")];
    chooseTab(tabs, tabs.find((tab) => tab.dataset.view === view));
    for (const tab of tabs) $(`panel-${tab.dataset.view}`).hidden = tab.dataset.view !== view;
    showNewest();
  }
  // Plays the replay from its first event, with nothing kept from the replay before it. Events already seen before
  // a re-render are shown at once, at the time they arrived; the rest keep their pace.
  async function play() {
    const events = replay(saved.sent);
    const done = saved.times.length;
    result = emptyResult(); raw = ""; sse = ""; rows = [];
    shown = JSON.stringify(answer(result), null, 2); fresh = [0, 0]; grewAt = -1; lines = [0, 0]; open = saved.sent;
    $("answer").innerHTML = note("Waiting for the provider…"); $("raw").innerHTML = note("Waiting for response data…");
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
    $("usage").textContent = "—"; $("call-state").textContent = "—";
    play();
  }
  const onClick = (event) => {
    const tab = event.target.closest("[role=tab]");
    if (tab) showView(tab.dataset.view);
    else if (event.target.closest("#send")) send();
  };
  box.addEventListener("click", onClick);
  const releaseTabs = tabList(box.querySelector("[role=tablist]"), (tab) => showView(tab.dataset.view));
  $("stream").checked = saved.stream;
  $("stream").addEventListener("input", () => { saved.stream = $("stream").checked; preview(); });
  showView(saved.view);
  preview();
  const releaseEdges = [...box.querySelectorAll(".rq-output-panel")].map((panel) => watchEdges(panel));
  // Elapsed and Tokens say how they are counted with a help button, as the first lesson's measurements do.
  const hints = mountHints(box);
  if (saved.times.length) play();
  return () => {
    active = false; clearInterval(timer); box.removeEventListener("click", onClick); releaseTabs();
    releaseEdges.forEach((release) => release()); hints.release();
  };
}
