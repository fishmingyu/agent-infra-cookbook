import { fieldBreaks, hangStyle, hangingLines, highlightJSON } from "./highlight.mjs";
import { initial, requestDraft, requestBody, emptyResult, acceptResponse, readSSE, tokens, clipped, problemShown,
  jsonLines, FIELD_MARKS, REQUEST_FIELDS, REQUEST_MARKS } from "./request-model.mjs";
import { HEADERS, MESSAGES, scriptedEvents } from "./scripted-model.mjs";
import { watchEdges } from "./edges.mjs";
import { mountHints } from "./hints.mjs";
import { chooseTab, tabList } from "./tablist.mjs";

export function mountRequest(root, { onSend = () => {} } = {}) {
  const $ = id => root.querySelector(`#${id}`);
  let active = true;
  const lifetime = new AbortController();
  const workbench = root.querySelector(".rq-workbench");
  // The workbench is as tall as its form needs, 600, or the window under the top bar where that is less, whatever
  // stands above it on the page: the page scrolls to bring it whole into view, and what is above never squeezes it.
  function fitWorkbench() {
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 64;
    workbench.style.setProperty("--workbench-height", `${Math.max(520, Math.min(600, innerHeight - bar - 40))}px`);
  }
  const layoutObserver = new ResizeObserver(fitWorkbench);
  layoutObserver.observe(root.querySelector(".rq-heading"));
  window.addEventListener("resize", fitWorkbench, { signal: lifetime.signal });
  fitWorkbench();

  // The form's options and the measurements under the reply each explain themselves with a help button.
  const hints = mountHints(root);

  const fields = { message: "message", stream: "stream", limitOn: "limit-on", limit: "limit", temperatureOn: "temperature-on", temperature: "temperature",
    topPOn: "top-p-on", topP: "top-p", json: "json", toolsOn: "tools-on", tools: "tools", stopOn: "stop-on", stop: "stop" };
  const numeric = new Set(["limit", "temperature", "topP"]);
  let state = { ...initial }, lastSent = null, showingSent = false, busy = false;
  let result = emptyResult(), raw = "", eventRows = [], started = 0, sse = "", providerError = "", timer, paced = null;
  const escape = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  $("message").innerHTML = MESSAGES.map(m => `<option>${escape(m.text)}</option>`).join("");

  function syncForm(writeValues = true) {
    if (writeValues) for (const [key, id] of Object.entries(fields)) {
      if (typeof initial[key] === "boolean") $(id).checked = state[key]; else $(id).value = state[key];
    }
    for (const [key, id] of [["limitOn", "limit"], ["temperatureOn", "temperature"], ["topPOn", "top-p"], ["toolsOn", "tools"], ["stopOn", "stop"]]) {
      $(`${id}-fields`).hidden = !state[key];
      for (const input of $(`${id}-fields`).querySelectorAll("input, textarea")) input.disabled = busy || !state[key];
    }
  }
  function preview() {
    let error = null;
    try { requestBody(state); } catch (problem) { error = problem; }
    const body = showingSent && lastSent ? lastSent.body : requestDraft(state);
    // A line of the JSON or the headers that wraps hangs under its own start, as every raw line of the response does;
    // the body's model and messages are marked and named, as Raw response marks its three fields.
    $("request-body").innerHTML = rawLines(body, REQUEST_FIELDS, REQUEST_MARKS);
    $("request-url").textContent = showingSent && lastSent ? lastSent.url : "/chat/completions";
    $("request-url").title = $("request-url").textContent;
    $("request-headers").innerHTML = hangingLines(JSON.stringify(showingSent && lastSent ? lastSent.headers : HEADERS, null, 2), escape);
    $("request-kind").textContent = showingSent ? "Sent" : error ? "Invalid draft" : "Preview";
    $("request-kind").classList.toggle("is-sent", showingSent);
    $("request-kind").classList.toggle("is-invalid", !showingSent && Boolean(error));
    $("field-count").textContent = `${Object.keys(body).length} body fields · ${body.messages.length} message${body.messages.length === 1 ? "" : "s"}`;
    const problem = problemShown(error);
    $("form-error").textContent = problem.form;
    $("json-warning").hidden = !problem.json;
    $("json-warning").textContent = problem.json;
    $("send").disabled = busy || Boolean(error);
    $("show-sent").hidden = !lastSent;
    $("show-sent").textContent = showingSent ? "Show preview" : "Show last sent";
  }
  function metrics() {
    $("usage").textContent = tokens(result.usage);
  }
  function renderResult() {
    $("empty").hidden = true;
    $("answer-result").hidden = false;
    $("answer").textContent = result.content;
    $("calls-section").hidden = !result.calls.length;
    $("calls").innerHTML = hangingLines(JSON.stringify(result.calls, null, 2));
    $("finish").textContent = [result.model, result.finish && `finish_reason: ${result.finish}`].filter(Boolean).join(" · ");
    metrics();
  }
  function status(text, kind) { $("status").textContent = text; $("status").dataset.state = kind; }
  function addEvent(kind, detail) {
    const elapsed = ((paced ?? performance.now() - started) / 1000).toFixed(2);
    eventRows.push({ elapsed, kind, detail });
    $("event-count").textContent = String(eventRows.length);
    $("events").innerHTML = eventRows.slice(-100).map(row => `<li><time>${row.elapsed} s</time><code>${escape(row.kind)}</code><span>${row.kind === "stream" ? fieldBreaks(highlightJSON(row.detail)) : escape(row.detail)}</span></li>`).join("");
  }
  function consume(event) {
    if (event.type === "request") {
      lastSent = event; showingSent = true; preview();
      addEvent("request", `${event.method} ${event.url}`);
    } else if (event.type === "sse") {
      raw += event.text + "\n";
      if (event.text === "") {
        const data = readSSE(sse);
        if (data) { project(data); renderResult(); addEvent("stream", clipped(JSON.stringify(data))); }
        else if (sse.includes("[DONE]")) addEvent("stream", "[DONE]");
        sse = "";
      } else sse += event.text + "\n";
      // Only the new line is marked and added, so a long stream costs one line per event.
      if (raw === event.text + "\n") $("raw").textContent = "";
      $("raw").insertAdjacentHTML("beforeend", hangingLines(event.text, (line) => fieldBreaks(highlightJSON(line))));
    } else if (event.type === "raw") {
      raw = event.text;
      // The lines of the three fields the lesson's table names are marked (`.rq-named`), each field's first line
      // (`.rq-starts`) set apart from the field over it and named at its right (`data-mark`: the reply, why it
      // stopped, token counts), as wrapping lines that hang.
      try { const data = JSON.parse(raw); $("raw").innerHTML = rawLines(data); project(data); renderResult(); }
      catch (error) { $("raw").textContent = raw; if (error instanceof SyntaxError) return; throw error; }
      addEvent("body", `${raw.length} characters received`);
    } else if (event.type === "http") {
      $("http-status").textContent = event.status ?? "—";
      addEvent("HTTP", `${event.status ?? "unknown status"} · ${event.outcome}`);
    } else if (event.type === "error") throw new Error(event.message);
    else if (event.type === "done") { if (providerError) throw new Error(providerError); status("Complete", "success"); addEvent("done", "Request finished. No history saved."); }
  }
  const rawLines = (data, fields = undefined, marks = FIELD_MARKS) => jsonLines(data, fields).map(({ text, named, starts,
    field }) => `<span class="code-hang${named ? " rq-named" : ""}${starts ? " rq-starts" : ""}"${starts
    ? ` data-mark="${marks[field]}"` : ""}${hangStyle(text)}>${highlightJSON(text) || " "}</span>`).join("");
  function project(data) {
    if (data.error) { providerError = data.error.message || JSON.stringify(data.error); return; }
    acceptResponse(result, data);
  }
  // Two sets of views: the request, set with the form or read as JSON, and the response.
  const groups = [["settings", "request"], ["answer", "raw", "events"]];
  const groupOf = view => groups.find(group => group.includes(view));
  function showView(view) {
    chooseTab(groupOf(view).map((name) => $(`tab-${name}`)), $(`tab-${view}`));
    for (const name of groupOf(view)) $(`panel-${name}`).hidden = name !== view;
  }
  for (const [key, id] of Object.entries(fields)) $(id).addEventListener("input", () => {
    state[key] = typeof initial[key] === "boolean" ? $(id).checked : numeric.has(key) ?
      ($(id).value === "" ? NaN : Number($(id).value)) : $(id).value;
    showingSent = false; syncForm(false); preview();
  });
  $("show-sent").addEventListener("click", () => { showingSent = !showingSent; preview(); });
  $("reset").addEventListener("click", () => { state = { ...initial }; showingSent = false; syncForm(); preview(); });
  $("copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(showingSent && lastSent ? lastSent.body : requestDraft(state), null, 2)); $("copy").textContent = "Copied"; }
    catch { $("copy").textContent = "Select JSON to copy"; }
    setTimeout(() => { $("copy").textContent = "Copy JSON"; }, 1800);
  });
  for (const tab of root.querySelectorAll("[data-view]"))
    tab.addEventListener("click", () => showView(tab.dataset.view));
  const releaseTabs = [...root.querySelectorAll('[role="tablist"]')].map((list) =>
    tabList(list, (tab) => showView(tab.dataset.view)));
  function themeLabel() { if (!$("theme")) return; $("theme").textContent = document.documentElement.dataset.theme === "dark" ? "Light theme" : "Dark theme"; }
  $("theme")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("agent-lab-theme-v1", JSON.stringify(next)); } catch { /* theme works for this visit */ }
    themeLabel();
  });
  $("request-form").addEventListener("submit", async event => {
    event.preventDefault(); if (busy) return;
    hints.close();
    let body; try { body = requestBody(state); } catch { preview(); return; }
    busy = true; result = emptyResult(); raw = ""; sse = ""; providerError = ""; eventRows = []; started = performance.now();
    $("response-error").hidden = true; $("empty").hidden = true; $("answer-result").hidden = false;
    $("answer").textContent = "Waiting for the model…"; $("raw").textContent = "Waiting for response data…";
    $("calls-section").hidden = true; $("finish").textContent = "";
    $("http-status").textContent = "—"; $("event-count").textContent = "0"; $("events").replaceChildren();
    metrics(); status("Sending…", "loading");
    // The settings hold still while a request is out; the tabs and the raw request's buttons stay usable.
    const controls = [$("reset"), ...$("panel-settings").querySelectorAll("input, textarea, select, button")];
    controls.forEach(control => { control.disabled = true; }); $("send").disabled = true;
    timer = setInterval(() => { $("elapsed").textContent = `${((performance.now() - started) / 1000).toFixed(1)} s`; }, 100);
    try {
      // The scripted model's events arrive at its own pace; nothing is sent over the network.
      onSend();
      let complete = false;
      for (const [wait, item] of scriptedEvents(body)) {
        if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        if (!active) return;
        if (item.type === "done") complete = true;
        consume(item);
      }
      if (sse) { const data = readSSE(sse); if (data) { project(data); renderResult(); } }
      if (!complete) throw new Error("The reply ended before completion.");
      renderResult();
    } catch (error) {
      if (!active) return;
      status("Request failed", "error"); $("response-error").hidden = false; $("response-error").textContent = error.message;
      if (!result.content) $("answer").textContent = "";
      addEvent("error", error.message);
    } finally {
      clearInterval(timer); if (!active) return; $("elapsed").textContent = `${((performance.now() - started) / 1000).toFixed(2)} s`;
      busy = false; controls.forEach(control => { control.disabled = false; }); syncForm(); preview();
    }
  });
  syncForm(); themeLabel(); preview();
  // The page opens on the starting request already sent and answered: the scripted model's events for it, read at
  // once, each timed at the scripted model's own pace, which Elapsed shows too, as Events does. Nothing leaves the
  // page, and the lesson counts as begun only when the reader sends (onSend). It opens on the raw request and the raw
  // response (request.html), the two JSON bodies the lesson is about.
  for (const [wait, item] of scriptedEvents(requestBody(state))) { paced = (paced ?? 0) + wait; consume(item); }
  $("elapsed").textContent = `${((paced ?? 0) / 1000).toFixed(2)} s`;
  paced = null; renderResult(); preview();
  // Side by side, each column's view scrolls under its tabs on its own, and fades the edge it holds more past.
  const releaseEdges = [...root.querySelectorAll(".rq-workbench [role=tabpanel]")].map((panel) => watchEdges(panel));
  return () => {
    active = false; clearInterval(timer); layoutObserver.disconnect(); lifetime.abort(); hints.release();
    releaseTabs.forEach((release) => release());
    releaseEdges.forEach((release) => release());
  };
}

// Preserve old links while making the course route the only visible page.
if (document.body.classList.contains("request-page")) {
  location.replace(new URL("../index.html#/lesson/request/0", location.href));
}
