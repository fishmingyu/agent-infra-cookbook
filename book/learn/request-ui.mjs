import { highlightJSON } from "./highlight.mjs";
import { initial, requestDraft, requestBody, emptyResult, acceptResponse, readSSE } from "./request-model.mjs";
import { HEADERS, MESSAGES, scriptedEvents } from "./scripted-model.mjs";

export function mountRequest(root, { onSend = () => {} } = {}) {
  const $ = id => root.querySelector(`#${id}`);
  let active = true;
  const lifetime = new AbortController();
  const workbench = root.querySelector(".rq-workbench");
  // The workbench is as tall as the window under the top bar, whatever stands above it on the page: the page
  // scrolls to bring it whole into view, and what is above never squeezes it.
  function fitWorkbench() {
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 64;
    workbench.style.setProperty("--workbench-height", `${Math.max(520, innerHeight - bar - 40)}px`);
  }
  const layoutObserver = new ResizeObserver(fitWorkbench);
  layoutObserver.observe(root.querySelector(".rq-heading"));
  window.addEventListener("resize", fitWorkbench, { signal: lifetime.signal });
  fitWorkbench();

  const hints = [...root.querySelectorAll(".rq-hint")];
  function closeHints(except) {
    for (const hint of hints) if (hint !== except) hint.removeAttribute("data-open");
  }
  function showHint(hint) {
    closeHints(hint);
    const tip = hint.querySelector(".rq-tooltip"), box = hint.getBoundingClientRect();
    hint.dataset.open = "";
    const width = tip.offsetWidth, height = tip.offsetHeight;
    tip.style.left = `${Math.max(12, Math.min(box.left, innerWidth - width - 12))}px`;
    tip.style.top = `${box.bottom + height + 8 < innerHeight ? box.bottom + 6 : box.top - height - 6}px`;
  }
  for (const hint of hints) {
    const trigger = hint.querySelector("button");
    hint.addEventListener("mouseenter", () => showHint(hint));
    hint.addEventListener("mouseleave", () => hint.removeAttribute("data-open"));
    trigger.addEventListener("focus", () => showHint(hint));
    trigger.addEventListener("blur", () => hint.removeAttribute("data-open"));
    trigger.addEventListener("click", () => showHint(hint));
    trigger.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeHints(); }
    });
  }
  window.addEventListener("scroll", () => closeHints(), { capture: true, signal: lifetime.signal });
  window.addEventListener("resize", () => closeHints(), { signal: lifetime.signal });

  const fields = { message: "message", stream: "stream", systemOn: "system-on",
    system: "system", limitOn: "limit-on", limit: "limit", temperatureOn: "temperature-on", temperature: "temperature",
    topPOn: "top-p-on", topP: "top-p", json: "json", toolsOn: "tools-on", tools: "tools", stopOn: "stop-on", stop: "stop" };
  const numeric = new Set(["limit", "temperature", "topP"]);
  let state = { ...initial }, lastSent = null, showingSent = false, busy = false;
  let result = emptyResult(), raw = "", eventRows = [], started = 0, first = null, sse = "", providerError = "", timer;
  const escape = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  $("message").innerHTML = MESSAGES.map(m => `<option>${escape(m.text)}</option>`).join("");

  function syncForm(writeValues = true) {
    if (writeValues) for (const [key, id] of Object.entries(fields)) {
      if (typeof initial[key] === "boolean") $(id).checked = state[key]; else $(id).value = state[key];
    }
    for (const [key, id] of [["systemOn", "system"], ["limitOn", "limit"], ["temperatureOn", "temperature"], ["topPOn", "top-p"], ["toolsOn", "tools"], ["stopOn", "stop"]]) {
      $(`${id}-fields`).hidden = !state[key];
      for (const input of $(`${id}-fields`).querySelectorAll("input, textarea")) input.disabled = busy || !state[key];
    }
  }
  function preview() {
    let error = null;
    try { requestBody(state); } catch (problem) { error = problem; }
    const body = showingSent && lastSent ? lastSent.body : requestDraft(state);
    $("request-body").innerHTML = highlightJSON(JSON.stringify(body, null, 2));
    $("request-url").textContent = showingSent && lastSent ? lastSent.url : "/chat/completions";
    $("request-url").title = $("request-url").textContent;
    $("request-headers").textContent = JSON.stringify(showingSent && lastSent ? lastSent.headers : HEADERS, null, 2);
    $("request-kind").textContent = showingSent ? "Sent" : error ? "Invalid draft" : "Preview";
    $("request-kind").classList.toggle("is-sent", showingSent);
    $("request-kind").classList.toggle("is-invalid", !showingSent && Boolean(error));
    $("field-count").textContent = `${Object.keys(body).length} body fields · ${body.messages.length} message${body.messages.length === 1 ? "" : "s"}`;
    $("form-error").textContent = error?.message || "";
    $("json-warning").hidden = !error?.message.startsWith("JSON mode");
    $("json-warning").textContent = $("json-warning").hidden ? "" : error.message;
    $("send").disabled = busy || Boolean(error);
    $("show-sent").hidden = !lastSent;
    $("show-sent").textContent = showingSent ? "Show preview" : "Show last sent";
  }
  function metrics() {
    $("usage").textContent = `${result.usage?.prompt_tokens ?? "—"} / ${result.usage?.completion_tokens ?? "—"}`;
    $("first-event").textContent = first === null ? "—" : `${first.toFixed(2)} s`;
  }
  function renderResult() {
    $("empty").hidden = true;
    $("answer-result").hidden = false;
    $("answer").textContent = result.content;
    $("calls-section").hidden = !result.calls.length;
    $("calls").innerHTML = highlightJSON(JSON.stringify(result.calls, null, 2));
    $("finish").textContent = [result.model, result.finish && `finish_reason: ${result.finish}`].filter(Boolean).join(" · ");
    metrics();
  }
  function status(text, kind) { $("status").textContent = text; $("status").dataset.state = kind; }
  function addEvent(kind, detail) {
    const elapsed = ((performance.now() - started) / 1000).toFixed(2);
    eventRows.push({ elapsed, kind, detail });
    $("event-count").textContent = String(eventRows.length);
    $("events").innerHTML = eventRows.slice(-100).map(row => `<li><time>${row.elapsed} s</time><code>${escape(row.kind)}</code><span>${row.kind === "SSE" ? highlightJSON(row.detail) : escape(row.detail)}</span></li>`).join("");
  }
  function consume(event) {
    if (event.type === "request") {
      lastSent = event; showingSent = true; preview();
      addEvent("request", `${event.method} ${event.url}`);
    } else if (event.type === "sse") {
      if (first === null && event.text.startsWith("data:")) first = (performance.now() - started) / 1000;
      raw += event.text + "\n";
      if (event.text === "") {
        const data = readSSE(sse);
        if (data) { project(data); renderResult(); addEvent("SSE", JSON.stringify(data).slice(0, 160)); }
        else if (sse.includes("[DONE]")) addEvent("SSE", "[DONE]");
        sse = "";
      } else sse += event.text + "\n";
      // Only the new line is marked and added, so a long stream costs one line per event.
      if (raw === event.text + "\n") $("raw").textContent = "";
      $("raw").insertAdjacentHTML("beforeend", highlightJSON(event.text) + "\n");
    } else if (event.type === "raw") {
      if (first === null) first = (performance.now() - started) / 1000;
      raw = event.text;
      try { const data = JSON.parse(raw); $("raw").innerHTML = highlightJSON(JSON.stringify(data, null, 2)); project(data); renderResult(); }
      catch (error) { $("raw").textContent = raw; if (error instanceof SyntaxError) return; throw error; }
      addEvent("body", `${raw.length} characters received`);
    } else if (event.type === "http") {
      $("http-status").textContent = event.status ?? "—";
      addEvent("HTTP", `${event.status ?? "unknown status"} · ${event.outcome}`);
    } else if (event.type === "error") throw new Error(event.message);
    else if (event.type === "done") { if (providerError) throw new Error(providerError); status("Complete", "success"); addEvent("done", "Request finished. No history saved."); }
  }
  function project(data) {
    if (data.error) { providerError = data.error.message || JSON.stringify(data.error); return; }
    acceptResponse(result, data);
  }
  const views = ["request", "answer", "raw", "events"];
  function chooseTab(view, focus = false) {
    for (const name of views) {
      $(`tab-${name}`).setAttribute("aria-selected", String(name === view));
      $(`tab-${name}`).tabIndex = name === view ? 0 : -1;
      $(`panel-${name}`).hidden = name !== view;
    }
    if (focus) $(`tab-${view}`).focus();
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
  for (const tab of root.querySelectorAll("[data-view]")) {
    tab.addEventListener("click", () => chooseTab(tab.dataset.view));
    tab.addEventListener("keydown", event => {
      const index = views.indexOf(tab.dataset.view);
      if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 :
          (index + (event.key === "ArrowRight" ? 1 : views.length - 1)) % views.length;
        chooseTab(views[next], true);
      }
    });
  }
  function themeLabel() { if (!$("theme")) return; $("theme").textContent = document.documentElement.dataset.theme === "dark" ? "Light theme" : "Dark theme"; }
  $("theme")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("agent-lab-theme-v1", JSON.stringify(next)); } catch { /* theme works for this visit */ }
    themeLabel();
  });
  $("request-form").addEventListener("submit", async event => {
    event.preventDefault(); if (busy) return;
    closeHints();
    let body; try { body = requestBody(state); } catch (error) { $("form-error").textContent = error.message; return; }
    busy = true; result = emptyResult(); raw = ""; sse = ""; providerError = ""; eventRows = []; first = null; started = performance.now();
    $("response-error").hidden = true; $("empty").hidden = true; $("answer-result").hidden = false;
    $("answer").textContent = "Waiting for the model…"; $("raw").textContent = "Waiting for response data…";
    $("calls-section").hidden = true; $("finish").textContent = "";
    $("http-status").textContent = "—"; $("event-count").textContent = "0"; $("events").replaceChildren();
    metrics(); status("Sending…", "loading");
    const controls = [...$("request-form").querySelectorAll("input, textarea, select, button")];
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
  root.addEventListener("pointerdown", event => {
    if (!event.target.closest(".rq-hint")) closeHints();
  }, { signal: lifetime.signal });
  syncForm(); themeLabel(); preview();
  return () => { active = false; clearInterval(timer); layoutObserver.disconnect(); lifetime.abort(); };
}

// Preserve old links while making the course route the only visible page.
if (document.body.classList.contains("request-page")) {
  location.replace(new URL("../index.html#/lesson/request/0", location.href));
}
