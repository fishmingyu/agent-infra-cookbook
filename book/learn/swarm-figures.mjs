// The same July workload as the Run trace. Every schedule uses the same scale, including the parent's last turn.
import { film, swarmSchedule } from "./film-swarm.mjs";
import { mark } from "./marks.mjs";
import { chooseTab, tabList } from "./tablist.mjs";
import { emphasis } from "./text.mjs";

// Keep A and B in the examples. A single assignment, a batch and a message have different destinations.
function assignment(tool) {
  const box = (x, y, label, report = false) =>
    `<g${report ? ' class="sb-result"' : ""}><rect x="${x}" y="${y}" width="68" height="28" rx="5"/>
      <text x="${x + 34}" y="${y + 19}">${label}</text></g>`;
  const link = (d, label) => `<path d="${d}"/>${label ? `<text x="131" y="25">${label}</text>` : ""}`;
  const arrow = "m-5-4 5 4-5 4";
  const views = {
    spawn_agent: () => box(2, 22, "Parent") + link("M75 36H187" + arrow, "travel") + box(192, 22, "Clerk A"),
    run_swarm: () => box(2, 22, "Parent") + link("M75 36H84V18H93" + arrow + "M84 36V54H93" + arrow)
      + box(98, 4, "Clerk A") + box(98, 40, "Clerk B")
      + link("M171 18H179V54H171M179 36H187" + arrow) + box(192, 22, "Table", true),
    send_message: () => box(2, 22, "Clerk A") + link("M75 36H187" + arrow, "I checked #42") + box(192, 22, "Clerk B"),
  };
  return `<svg viewBox="0 0 262 72" aria-hidden="true">${views[tool]()}</svg>`;
}

export function swarmBasicsMarkup({ title, text, items }) {
  return `<section class="swarm-basics"><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    <div class="sb-views">${items.map(([heading, tool, detail]) => `<div>
      <h3>${emphasis(heading)}</h3><code>${tool}</code>${assignment(tool)}<p>${emphasis(detail)}</p>
    </div>`).join("")}</div></section>`;
}

// Tabs keep all the alternatives in one grid cell, so a change never moves the next section.
function comparison(id, title, choices, selected, control = "") {
  const tabs = choices.map(({ key, label }) =>
    `<button type="button" id="${id}-tab-${key}" role="tab" aria-controls="${id}-panel-${key}"
      aria-selected="${key === selected}" tabindex="${key === selected ? 0 : -1}">${label}</button>`).join("");
  const panels = choices.map(({ key, panel }) =>
    `<div role="tabpanel" id="${id}-panel-${key}" aria-labelledby="${id}-tab-${key}"
      aria-hidden="${key !== selected}" tabindex="0">${panel}</div>`).join("");
  return `<div class="swarm-figure" data-swarm="${id}">
    <div class="code-tabs" role="tablist" aria-label="${title}">${tabs}</div>
    ${control}<div class="swarm-panels">${panels}</div>
  </div>`;
}

const serial = swarmSchedule(1);
const span = serial.answer;
const percent = t => `${100 * t / span}%`;
const interval = (start, end, tone) =>
  `<i class="sg-${tone}" style="left:${percent(start)};width:${percent(end - start)}"></i>`;
const capital = word => word[0].toUpperCase() + word.slice(1);

function gantt(plan) {
  const { lanes, table, answer, requests } = plan;
  const last = lanes.find(lane => lane.end === table).item;
  const axis = Array.from({ length: span + 1 }, (_, t) => t % 5 ? "" :
    `<span style="left:${percent(t)}">${t}</span>`).join("");
  const row = (name, start, end, state, tone, baseline) => `<div class="sg-row">
    <span>${name}</span><div class="sg-track" aria-hidden="true">
      ${start ? interval(0, start, "wait") : ""}${interval(start, end, tone)}
      ${interval(baseline.start, baseline.end, "serial")}
    </div>
    <span class="sg-period">${start}–${end}</span><span class="sg-state">${state}</span>
  </div>`;
  const workers = lanes.map(({ item, start, end, error, index }) =>
    row(capital(item), start, end, error ? "Failed" : "Done", error ? "failed" : "work", serial.lanes[index])).join("");
  const parent = row("Parent", table, answer, "Reply", "reply", { start: serial.table, end: serial.answer });
  return `<div class="sg-plot" style="--join:${percent(table)}">
    <div class="sg-row sg-axis"><span>Task</span><div aria-hidden="true">${axis}</div>
      <span>Run</span><span>End</span></div>
    ${workers}${parent}
    <div class="sg-key" aria-hidden="true"><span><i class="sg-wait"></i>Waiting</span>
      <span><i class="sg-work"></i>Clerk</span><span><i class="sg-failed"></i>Failed</span>
      <span><i class="sg-reply"></i>Parent</span><span><i class="sg-serial"></i>One slot</span>
      <span><i class="sg-join"></i>Table ready</span></div>
  </div>
  <p class="sg-caption"><strong>${capital(last)}</strong> finishes last. The parent gets the table at
    <strong>${table}</strong> and answers at <strong>${answer}</strong>.
    The clerks still make ${requests} requests.</p>`;
}

export function swarmScheduleMarkup({ title, text, note }) {
  const choices = film.controls[0].options.map(({ value }) => {
    const plan = swarmSchedule(value);
    return { key: value, label: `${value} ${value === 1 ? "slot" : "slots"}<small>${plan.answer} units</small>`,
      panel: gantt(plan) };
  });
  return `<section><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    ${comparison("schedule", "Clerk slots", choices, film.defaults.maxRunning)}
    <p class="lead-note">${emphasis(note)}</p></section>`;
}

// Hold the lead and both workers in the same places. Follow the result from clerk A to B.
// On a wide page all three maps are visible. On a phone the selected map stands below the tab names.
const node = (kind, name) => `<span class="sr-node sr-${kind}">${mark(kind)}${name}</span>`;
const line = (d, x, y, label, quiet = false) =>
  `<path class="${quiet ? "sr-assign" : "sr-route"}" d="${d}"/><text x="${x}" y="${y}">${label}</text>`;

function routeMap(via) {
  const peer = via === "post", workflow = via === "script";
  const dispatch = peer ? line("M80 18H47V78m-4-5 4 5 4-5", 69, 56, "task", true)
    + line("M174 18H207V78m-4-5 4 5 4-5", 185, 56, "task", true)
    : workflow ? line("M127 41V161m-4-5 4 5 4-5", 151, 59, "writes", true)
    : line("M47 78V18H80m-5-4 5 4-5 4", 75, 56, "report")
      + line("M174 18H207V78m-4-5 4 5 4-5", 183, 56, "relay");
  const exchange = peer || workflow
    ? line("M47 124V184H72m-5-4 5 4-5 4", 78, 151, peer ? "post" : "return")
      + line("M182 184H207V124m-4 5 4-5 4 5", 181, 151, peer ? "read" : "input") : "";
  // Where the result could be lost in a post, a relay or a script.
  const [x, y] = peer ? [47, 148] : workflow ? [207, 148] : [207, 52];
  return `<span class="sr-map" aria-hidden="true">
    <svg viewBox="0 0 254 202" width="254" height="202">${dispatch}${exchange}
      <g class="sr-break" transform="translate(${x} ${y})"><circle r="9"/><path d="M-3-3 3 3M-3 3 3-3"/></g>
    </svg>
    ${node("multi", "Lead")}${node("loop", "Clerk A")}${node("loop", "Clerk B")}
    ${peer ? node("session", "Channel") : workflow ? node("interface", "Script")
      : '<span class="sr-isolated">Separate sessions</span>'}
  </span>`;
}

export function swarmRoutesMarkup({ title, text, baseline, routes, note }) {
  const choices = routes.map(({ name, via, harness, path, missing }) => ({
    key: via, label: `${emphasis(name)}${routeMap(via)}`,
    panel: `<p class="sr-description"><b>${emphasis(harness)}</b> ${emphasis(path)}</p>
      <div class="sr-result" role="status">
        <p class="sr-ready"><b>1 check</b> B gets A’s result in time and moves on to the next receipt.</p>
        <p class="sr-missing"><b>2 checks</b> ${emphasis(missing)}</p>
      </div>`,
  }));
  const omit = '<label><input type="checkbox">Leave out A’s result</label>';
  return `<section><h2>${emphasis(title)}</h2><p class="lead-text">${emphasis(text)}</p>
    <p class="lead-text sr-baseline">${emphasis(baseline)}</p>
    <p class="sr-question">Follow A’s result through three swarm architectures. Try leaving it out.</p>
    ${comparison("routes", "Swarm architecture", choices, routes[0].via, omit)}
    <p class="lead-note">${emphasis(note)}</p></section>`;
}

function mountComparison(card) {
  const list = card.querySelector('[role="tablist"]');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = card.querySelectorAll('[role="tabpanel"]');
  const select = tab => {
    chooseTab(tabs, tab);
    for (const panel of panels)
      panel.setAttribute("aria-hidden", String(panel.id !== tab.getAttribute("aria-controls")));
  };
  const click = event => select(event.currentTarget);
  for (const tab of tabs) tab.addEventListener("click", click);
  const release = tabList(list, select);
  return () => {
    release();
    for (const tab of tabs) tab.removeEventListener("click", click);
  };
}

export function mountSwarmFigures(root) {
  const releases = [...root.querySelectorAll(".swarm-figure")].map(mountComparison);
  return () => releases.forEach(release => release());
}
