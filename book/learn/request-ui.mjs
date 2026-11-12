import { initial, requestDraft, requestBody, emptyResult, acceptResponse, readSSE } from "./request-model.mjs";

export function mountRequest(root, { onSend = () => {} } = {}) {
  const $ = id => root.querySelector(`#${id}`);
  let active = true;
  const lifetime = new AbortController();
  const workbench = root.querySelector(".rq-workbench");
  function fitWorkbench() {
    const top = workbench.getBoundingClientRect().top + window.scrollY;
    workbench.style.setProperty("--workbench-height", `${Math.max(180, innerHeight - top - 16)}px`);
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

  const fields = { base: "base", model: "model", message: "message", stream: "stream", systemOn: "system-on",
    system: "system", limitOn: "limit-on", limit: "limit", temperatureOn: "temperature-on", temperature: "temperature",
    topPOn: "top-p-on", topP: "top-p", json: "json", toolsOn: "tools-on", tools: "tools", stopOn: "stop-on", stop: "stop" };
  const numeric = new Set(["limit", "temperature", "topP"]);
  let state = { ...initial }, lastSent = null, showingSent = false, busy = false, configured = {}, online = false;
  let result = emptyResult(), raw = "", eventRows = [], started = 0, first = null, sse = "", providerError = "", timer;
  const escape = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function highlighted(body) {
    const source = JSON.stringify(body, null, 2);
    const pattern = /"(?:\\.|[^"\\])*"|\b(?:true|false|null|-?\d+(?:\.\d+)?)\b/g;
    let at = 0, html = "";
    for (const match of source.matchAll(pattern)) {
      const token = match[0], start = match.index;
      const kind = !token.startsWith('"') ? "rq-number" : source.slice(start + token.length).trimStart().startsWith(":") ? "rq-key" : "rq-string";
      html += escape(source.slice(at, start)) + `<span class="${kind}">${escape(token)}</span>`;
      at = start + token.length;
    }
    return html + escape(source.slice(at));
  }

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
    $("request-body").innerHTML = highlighted(body);
    $("request-url").textContent = showingSent && lastSent ? lastSent.url :
      `${state.base.replace(/\/$/, "")}/chat/completions`;
    $("request-url").title = $("request-url").textContent;
    $("request-headers").textContent = JSON.stringify(showingSent && lastSent ? lastSent.headers : {
      "Content-Type": "application/json", Authorization: "Bearer [redacted]" }, null, 2);
    $("request-kind").textContent = showingSent ? "Sent" : error ? "Invalid draft" : "Preview";
    $("request-kind").classList.toggle("is-sent", showingSent);
    $("request-kind").classList.toggle("is-invalid", !showingSent && Boolean(error));
    $("field-count").textContent = `${Object.keys(body).length} body fields · ${body.messages.length} message${body.messages.length === 1 ? "" : "s"}`;
    $("form-error").textContent = error?.message || "";
    $("json-warning").hidden = !error?.message.startsWith("JSON mode");
    $("json-warning").textContent = $("json-warning").hidden ? "" : error.message;
    $("send").disabled = busy || !online || Boolean(error);
    $("show-sent").hidden = !lastSent;
    $("show-sent").textContent = showingSent ? "Show preview" : "Show last sent";
  }
  function connectionNote() {
    const hasKey = configured[state.base.replace(/\/$/, "")];
    $("connection-note").textContent = !online ? "Live requests need the local Python preview server. See book setup." :
      hasKey ? "Local server key available. Leave this blank to use it." : "Enter a key for this endpoint. It stays in this page's memory.";
    $("api-key").placeholder = hasKey ? "Use local server key" : "Paste your API key";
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
    $("calls").textContent = JSON.stringify(result.calls, null, 2);
    $("finish").textContent = [result.model, result.finish && `finish_reason: ${result.finish}`].filter(Boolean).join(" · ");
    metrics();
  }
  function status(text, kind) { $("status").textContent = text; $("status").dataset.state = kind; }
  function addEvent(kind, detail) {
    const elapsed = ((performance.now() - started) / 1000).toFixed(2);
    eventRows.push({ elapsed, kind, detail });
    $("event-count").textContent = String(eventRows.length);
    $("events").innerHTML = eventRows.slice(-100).map(row => `<li><time>${row.elapsed} s</time><code>${escape(row.kind)}</code><span>${escape(row.detail)}</span></li>`).join("");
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
      $("raw").textContent = raw;
    } else if (event.type === "raw") {
      if (first === null) first = (performance.now() - started) / 1000;
      raw = event.text;
      try { const data = JSON.parse(raw); $("raw").textContent = JSON.stringify(data, null, 2); project(data); renderResult(); }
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
    if (key === "base" && $(id).value !== state.base) $("api-key").value = "";
    state[key] = typeof initial[key] === "boolean" ? $(id).checked : numeric.has(key) ?
      ($(id).value === "" ? NaN : Number($(id).value)) : $(id).value;
    showingSent = false; syncForm(false); preview(); connectionNote();
  });
  $("provider").addEventListener("change", () => {
    const option = $("provider").value;
    state.base = option === "deepseek" ? "https://api.deepseek.com" : option === "openai" ? "https://api.openai.com/v1" : "http://127.0.0.1:8000/v1";
    state.model = option === "deepseek" ? "deepseek-flash" : "";
    $("api-key").value = ""; showingSent = false; syncForm(); preview(); connectionNote();
  });
  $("show-sent").addEventListener("click", () => { showingSent = !showingSent; preview(); });
  $("reset").addEventListener("click", () => { state = { ...initial }; $("provider").value = "deepseek"; $("api-key").value = ""; showingSent = false; syncForm(); preview(); connectionNote(); });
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
  $("request-form").addEventListener("invalid", event => {
    const settings = event.target.closest(".rq-model-settings");
    if (settings) settings.open = true;
  }, true);
  $("request-form").addEventListener("submit", async event => {
    event.preventDefault(); if (busy) return;
    closeHints();
    let body; try { body = requestBody(state); } catch (error) { $("form-error").textContent = error.message; return; }
    busy = true; result = emptyResult(); raw = ""; sse = ""; providerError = ""; eventRows = []; first = null; started = performance.now();
    $("response-error").hidden = true; $("empty").hidden = true; $("answer-result").hidden = false;
    $("answer").textContent = "Waiting for the provider…"; $("raw").textContent = "Waiting for response data…";
    $("calls-section").hidden = true; $("finish").textContent = "";
    $("http-status").textContent = "—"; $("event-count").textContent = "0"; $("events").replaceChildren();
    metrics(); status("Sending…", "loading");
    const controls = [...$("request-form").querySelectorAll("input, textarea, select, button")];
    controls.forEach(control => { control.disabled = true; }); $("send").disabled = true;
    timer = setInterval(() => { $("elapsed").textContent = `${((performance.now() - started) / 1000).toFixed(1)} s`; }, 100);
    try {
      const pending = fetch("/api/request", { method: "POST", headers: { "Content-Type": "application/json" },
        signal: lifetime.signal, body: JSON.stringify({ base_url: state.base, api_key: $("api-key").value, body }) });
      onSend();
      const response = await pending;
      if (!response.ok) {
        let detail; try { detail = (await response.json()).error; } catch { detail = "Run the local book server with scripts/build_book.py serve."; }
        throw new Error(detail || `Local server returned HTTP ${response.status}.`);
      }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = "", complete = false;
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let end; while ((end = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          if (line) { const item = JSON.parse(line); if (item.type === "done") complete = true; consume(item); }
        }
        if (done) break;
      }
      if (sse) { const data = readSSE(sse); if (data) { project(data); renderResult(); } }
      if (!complete) throw new Error("Connection ended before completion. The provider may still have processed the request.");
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
  void (async () => {
  try {
    const response = await fetch("/api/request/config", { cache: "no-store", signal: lifetime.signal });
    if (!active) return;
    if (response.ok) { configured = (await response.json()).providers; online = true; }
  } catch { /* Static hosting still offers an editable request preview. */ }
  if (active) { connectionNote(); preview(); }
  })();
  return () => { active = false; clearInterval(timer); layoutObserver.disconnect(); lifetime.abort(); };
}

// Preserve old links while making the course route the only visible page.
if (document.body.classList.contains("request-page")) {
  location.replace(new URL("../index.html#/lesson/request/0", location.href));
}
