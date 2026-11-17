// Predictions made in a figure, checked against a run, and a debugging exercise for transfer.
// Every function here is pure: the app owns state, events and storage.

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// Lesson text marks its few key phrases as **phrase** and a link to another lesson as [text](#/lesson/id/0);
// everything else is escaped.
const LESSON_LINK = /\[([^\]]+)\]\((#\/[^)\s]+)\)/g;
export const emphasis = (value) =>
  escape(value)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(LESSON_LINK, '<a href="$2">$1</a>');
export const plain = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(LESSON_LINK, "$1");

export const CONFIDENCE = [
  ["guess", "Guessing"],
  ["fair", "Fairly sure"],
  ["sure", "Certain"],
];

// ---------- state ----------

export function emptyPrediction(lesson) {
  const p = lesson.predict;
  if (p.type === "turns") return { turns: [{ reply: "tools", calls: [...p.given], given: true }] };
  return { marks: Object.fromEntries(p.columns.map((column) => [column.id, {}])) };
}

// Apply one edit from a control's data attributes; returns a new prediction.
export function edit(lesson, prediction, data) {
  if (lesson.predict.type === "turns") {
    const turns = prediction.turns.map((turn) => ({ ...turn, calls: [...turn.calls] }));
    const turn = turns[Number(data.turn)];
    if (data.edit === "reply") {
      turn.reply = data.value;
      return { turns: data.value === "final" ? turns.slice(0, Number(data.turn) + 1) : turns };
    }
    if (data.edit === "call")
      turn.calls = turn.calls.includes(data.value)
        ? turn.calls.filter((call) => call !== data.value)
        : [...turn.calls, data.value];
    if (data.edit === "add-turn") turns.push({ reply: "tools", calls: [] });
    if (data.edit === "remove-turn") turns.pop();
    return { turns };
  }
  const marks = Object.fromEntries(Object.entries(prediction.marks).map(([k, v]) => [k, { ...v }]));
  marks[data.column][data.row] = data.value;
  return { marks };
}

export function ready(lesson, prediction) {
  const p = lesson.predict;
  if (p.type === "turns")
    return (
      prediction.turns.at(-1).reply === "final" &&
      prediction.turns.every((turn) => turn.reply === "final" || turn.calls.length)
    );
  return p.columns.every((column) => p.rows.every((row) => prediction.marks[column.id][row.id] !== undefined));
}

// ---------- the prediction surface ----------

const describe = (turn) =>
  !turn
    ? "no request"
    : turn.reply === "final"
      ? "final answer"
      : turn.calls.length
        ? `tool_calls · ${turn.calls.join(", ")}`
        : "tool_calls · none chosen";

const LANES = [50, 220, 390, 545];
const WIDE = 600;
function arrow(from, to, y, label, cls, reply) {
  const [a, b] = [LANES[from], LANES[to]];
  const right = b > a;
  const d = `M${a + (right ? 7 : -7)} ${y}H${b + (right ? -7 : 7)}`;
  return `<path class="pr-line ${cls}${reply ? " is-reply" : ""}" d="${d}"
      marker-end="url(#pr-arrow${cls ? "-pred" : ""})"/>
    <text class="pr-label ${cls}" x="${(a + b) / 2}" y="${y - 7}" text-anchor="middle">${escape(label)}</text>`;
}

function turnFigure(lesson, turn, index, predicted) {
  const values = lesson.predict.values;
  const rows = [[0, 1, `request #${index + 1}`]];
  rows.push([1, 0, describe(turn), true]);
  if (turn.reply === "tools" && turn.calls.length) {
    rows.push([0, 2, `execute ${turn.calls.join(", ")}`]);
    rows.push([2, 0, `results · ${turn.calls.map((call) => values[call]).join(", ")}`, true]);
    rows.push([0, 3, `commit batch #${index + 1}`]);
  } else if (turn.reply === "final") rows.push([0, 3, "commit the final answer · the loop ends"]);
  const height = 18 + rows.length * 34;
  return `<svg class="pr-band" viewBox="0 0 ${WIDE} ${height}" role="img"
      aria-label="Request ${index + 1}: ${escape(describe(turn))}">
    ${LANES.map((x) => `<path class="pr-lifeline" d="M${x} 0V${height}"/>`).join("")}
    ${rows
      .map(([a, b, label, reply], i) => arrow(a, b, 34 + i * 34, label, predicted ? "is-pred" : "", reply))
      .join("")}</svg>`;
}

// Options are values, or [value, label] pairs.
function segmented(options, selected, data, locked, label, caption = "") {
  const stacked = options.length > 2 && options.some((o) => (Array.isArray(o) ? o[1] : o).length > 14);
  return `<div class="pr-seg${stacked ? " is-stacked" : ""}" role="group" aria-label="${escape(label)}"
    ${caption ? `data-caption="${escape(caption)}"` : ""}>${options
      .map((option) => {
        const [value, text] = Array.isArray(option) ? option : [option, option];
        const attributes = Object.entries({ ...data, value })
          .map(([k, v]) => `data-${k}="${escape(v)}"`)
          .join(" ");
        return `<button data-action="predict-edit" ${attributes} aria-pressed="${selected === value}"
        ${locked ? "disabled" : ""}>${escape(text)}</button>`;
      })
      .join("")}</div>`;
}

// Lane names over the bands. A narrow screen repeats them in each band, which scrolls on its own.
const laneNames = (p, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 ${WIDE} 30" aria-hidden="true">${p.lanes
    .map((name, i) => `<text class="pr-lane-name" x="${LANES[i]}" y="20" text-anchor="middle">${escape(name)}</text>`)
    .join("")}</svg>`;

function turnsSurface(lesson, prediction, locked) {
  const p = lesson.predict;
  const turns = prediction.turns
    .map((turn, i) => {
      const controls = turn.given
        ? `<p class="pr-given">${escape(p.givenNote)}</p>`
        : `<div class="pr-reply"><span>The model replies with</span>${segmented(
            [
              ["tools", "tool calls"],
              ["final", "the final answer"],
            ],
            turn.reply,
            { edit: "reply", turn: i },
            locked,
            `Request ${i + 1} reply`,
          )}
          ${
            turn.reply === "tools"
              ? `<div class="pr-chips" role="group" aria-label="Calls in request ${i + 1}">${p.calls
                  .map(
                    (call) => `<button data-action="predict-edit" data-edit="call" data-turn="${i}"
                      data-value="${escape(call)}" aria-pressed="${turn.calls.includes(call)}"
                      ${locked ? "disabled" : ""}>${escape(call)}</button>`,
                  )
                  .join("")}</div>`
              : ""
          }</div>`;
      return `<div class="pr-turn${turn.given ? " is-given" : ""}">
        <div class="pr-turn-side"><span class="pr-caps">Request ${i + 1}</span>${controls}</div>
        <div class="pr-scroll">${laneNames(p, "pr-band-lanes")}${turnFigure(lesson, turn, i, !turn.given)}</div></div>`;
    })
    .join("");
  const final = prediction.turns.findIndex((turn) => turn.reply === "final");
  const calls = prediction.turns.reduce((n, turn) => n + (turn.reply === "tools" ? turn.calls.length : 0), 0);
  const count = prediction.turns.length;
  return `<div class="pr-turn pr-lanes"><div></div>${laneNames(p)}</div>${turns}
    ${
      locked
        ? ""
        : `<div class="pr-actions">${
            final < 0
              ? `<button class="button secondary" data-action="predict-edit" data-edit="add-turn">
                  + Add request #${count + 1}</button>`
              : ""
          }${
            count > 1
              ? `<button class="text-button" data-action="predict-edit" data-edit="remove-turn">
                  Remove request #${count}</button>`
              : ""
          }</div>`
    }
    <p class="pr-summary">Your run: <strong>${count}</strong> model request${count > 1 ? "s" : ""} ·
      <strong>${calls}</strong> tool call${calls === 1 ? "" : "s"} ·
      ${final < 0 ? "no final answer yet" : `final answer in request #${final + 1}`}</p>`;
}

const EXIT = 60;
function lifetime(lesson, column, values, locked) {
  const rows = lesson.predict.rows
    .map((row) => {
      const before =
        row.begin === null
          ? `<b class="pr-q" style="left:${(36 + EXIT) / 2}%">?</b>`
          : `<i class="pr-bar is-${row.id}" style="left:${row.begin}%;width:${EXIT - row.begin}%"></i>`;
      const value = values[row.id];
      const after =
        value === row.options[0]
          ? `<i class="pr-bar is-${row.id} is-pred" style="left:${EXIT}%;width:${100 - EXIT}%">
              <em>${escape(value)}</em></i>`
          : value === row.options[1]
            ? `<b class="pr-gone" style="left:${EXIT}%">✕ ${escape(value)}</b>`
            : `<b class="pr-q" style="left:${EXIT + 4}%">?</b>`;
      const data = { edit: "mark", column: column.id, row: row.id };
      return `<div class="pr-life-row"><span>${escape(row.label)}</span>
        <div class="pr-track" style="--exit:${EXIT}%">${before}${after}</div>
        ${segmented(row.options, value, data, locked, `${column.label}: ${row.label}`)}</div>`;
    })
    .join("");
  return `<div class="pr-life"><div class="pr-life-row pr-life-axis"><span></span>
    <div class="pr-track" style="--exit:${EXIT}%">
      <span class="pr-exit-label" style="left:${EXIT}%">${escape(
        lesson.predict.event,
      )}</span></div><span></span></div>${rows}</div>`;
}

function marksSurface(lesson, prediction, locked) {
  const p = lesson.predict;
  if (p.style === "lifetime")
    return p.columns
      .map(
        (column) =>
          `<div class="pr-backend"><h3>${escape(column.label)}</h3>
            ${lifetime(lesson, column, prediction.marks[column.id], locked)}</div>`,
      )
      .join("");
  return `<div class="pr-grid" style="--columns:${p.columns.length}">
    <div class="pr-grid-head"><span></span>${p.columns
      .map((column) => `<span class="pr-column">${escape(column.label)}</span>`)
      .join("")}</div>
    ${p.rows
      .map(
        (row) =>
          `<div class="pr-grid-row"><span class="pr-row-label">${escape(row.label)}</span>${p.columns
            .map((column) =>
              segmented(
                row.options,
                prediction.marks[column.id][row.id],
                { edit: "mark", column: column.id, row: row.id },
                locked,
                `${column.label}: ${row.label}`,
                column.label,
              ),
            )
            .join("")}</div>`,
      )
      .join("")}</div>`;
}

export function surface(lesson, prediction, { locked = false, confidence = "" } = {}) {
  const p = lesson.predict;
  const label = CONFIDENCE.find(([value]) => value === confidence)?.[1];
  return `<div class="pr-figure">
    <div class="pr-figure-head"><span class="pr-caps">${escape(p.figure)}</span>${
      locked ? `<span class="pr-locked">Locked${label ? ` · ${escape(label)}` : ""}</span>` : ""
    }</div>
    ${p.type === "turns" ? turnsSurface(lesson, prediction, locked) : marksSurface(lesson, prediction, locked)}
  </div>`;
}

// ---------- the run checks the prediction ----------

const matches = (condition, settings) =>
  Object.entries(condition).every(([key, value]) => String(settings[key]) === String(value));

function surprise(confidence, right) {
  if (right) return confidence === "guess" ? "You guessed, and it held. Now you know why." : "";
  if (confidence === "sure") return "You were certain, so this is the most useful surprise in the lesson.";
  if (confidence === "fair") return "Worth a closer look: you were fairly sure.";
  return "";
}

function turnsVerdict(lesson, turns) {
  const { answer, feedback } = lesson.predict;
  const same = (a, b) =>
    a && b && a.reply === b.reply && (a.reply === "final" || [...a.calls].sort().join() === [...b.calls].sort().join());
  if (turns.length === answer.length && turns.every((turn, i) => same(turn, answer[i]))) return [true, feedback.right];
  const second = turns[1];
  if (second.reply === "final") return [false, feedback.early];
  if (second.calls.some((call) => !answer[1].calls.includes(call))) return [false, feedback.repeat];
  if (turns.length > answer.length) return [false, feedback.extra];
  return [false, feedback.other];
}

// Rows comparing a locked prediction with what this run shows, plus a verdict once the run can judge it.
// Returns null when no prediction was locked.
export function compare(lesson, state) {
  const p = lesson.predict;
  if (!state.locked) return null;
  if (p.type === "turns") {
    const result = state.result;
    const budget = Number(state.settings.maxTurns);
    const seen = result ? result.events.slice(0, state.cursor) : [];
    const asked = seen.filter((event) => event.role.startsWith("MODEL")).length;
    const done = !!result && state.cursor >= result.events.length;
    const length = Math.max(state.prediction.turns.length, p.answer.length);
    const rows = Array.from({ length }, (_, i) => {
      const actual = i < budget ? p.answer[i] : null;
      const revealed = !!result && (i < asked || (done && i < p.answer.length));
      const you = state.prediction.turns[i];
      const match =
        !!you &&
        !!actual &&
        you.reply === actual.reply &&
        (you.reply === "final" || [...you.calls].sort().join() === [...actual.calls].sort().join());
      return {
        label: `Request #${i + 1}`,
        you: describe(you),
        run: revealed ? (actual ? describe(actual) : "not sent") : "…",
        state: revealed ? (match ? "match" : "miss") : "pending",
      };
    });
    let verdict = null;
    if (done && budget >= p.answer.length) {
      const [right, text] = turnsVerdict(lesson, state.prediction.turns);
      verdict = { right, title: right ? "Your prediction held." : "The run disagrees with your prediction.", text };
    } else if (done)
      verdict = {
        right: null,
        title: "The budget stopped this run.",
        text:
          `With a budget of ${budget}, the run ends before it can check your prediction. ` +
          `Set it to ${p.answer.length} or more.`,
      };
    return { title: "", rows, verdict, confidence: surprise(state.confidence, verdict?.right) };
  }
  const column = state.result ? p.columns.find((c) => matches(c.condition, state.settings)) : null;
  const status = p.columns.map((c) => ({ label: c.label, checked: state.checked?.includes(c.id) }));
  if (!column)
    return {
      title: "",
      rows: [],
      status,
      verdict: state.result
        ? {
            right: null,
            title: "You did not predict this condition.",
            text: `Set the controls to one of: ${p.columns.map((c) => c.label).join("; ")}.`,
          }
        : null,
    };
  const marks = state.prediction.marks[column.id];
  const answer = p.answer[column.id];
  const rows = p.rows.map((row) => ({
    label: row.label,
    you: marks[row.id],
    run: answer[row.id],
    state: marks[row.id] === answer[row.id] ? "match" : "miss",
  }));
  const notes = [
    ...new Set(
      p.rows
        .filter((row) => marks[row.id] !== answer[row.id])
        .map((row) => p.feedback[`${row.id}=${marks[row.id]}@${column.id}`] ?? p.feedback[`${row.id}=${marks[row.id]}`])
        .filter(Boolean),
    ),
  ];
  const right = !notes.length && rows.every((row) => row.state === "match");
  return {
    title: column.label,
    rows,
    status,
    verdict: {
      right,
      title: right ? "Your prediction held for this condition." : "The run disagrees with your prediction.",
      text: right ? p.feedback.right : notes.join(" "),
    },
    confidence: surprise(state.confidence, right),
  };
}

// The columns of a marks prediction that the current run can check.
export function checkedColumn(lesson, settings) {
  const p = lesson.predict;
  return p.type === "marks" ? p.columns.find((c) => matches(c.condition, settings))?.id : undefined;
}

export function comparison(lesson, state) {
  const c = compare(lesson, state);
  if (!c)
    return `<section class="pr-compare is-empty"><span class="pr-caps">Your prediction vs this run</span>
      <p>You have not locked a prediction, so there is nothing to check. <a href="#/lesson/${escape(
        lesson.id,
      )}/0">Make one first</a>, or simply explore.</p></section>`;
  return `<section class="pr-compare" aria-live="polite"><span class="pr-caps">Your prediction vs this run</span>
    ${
      c.status
        ? `<div class="pr-status">${c.status
            .map(
              (s) => `<span class="${s.checked ? "is-checked" : ""}">${s.checked ? "✓ " : ""}${escape(s.label)}</span>`,
            )
            .join("")}</div>`
        : ""
    }
    ${c.title ? `<h4>${escape(c.title)}</h4>` : ""}
    ${
      c.rows.length
        ? `<ol>${c.rows
            .map(
              (row) => `<li class="is-${row.state}"><span>${escape(row.label)}</span>
                <span>you · ${escape(row.you ?? "—")}</span><span>run · ${escape(row.run)}</span>
                <b aria-label="${row.state}">${row.state === "match" ? "✓" : row.state === "miss" ? "✗" : ""}</b></li>`,
            )
            .join("")}</ol>`
        : ""
    }
    ${
      c.verdict
        ? `<div class="answer-feedback ${c.verdict.right ? "positive" : "reflect"}"><div><strong>${escape(
            c.verdict.title,
          )}</strong><p>${escape(c.verdict.text)} ${escape(c.confidence || "")}</p></div></div>`
        : `<p class="pr-muted">Run the experiment to check your prediction.</p>`
    }</section>`;
}

// ---------- apply: find the line that breaks the contract ----------

export function assembleRequest(exercise, roles, next = false) {
  const ready = exercise.parts.every((part) => roles[part.id]);
  const correct = ready && exercise.parts.every((part) => roles[part.id] === part.role);
  const messages = ready ? ["system", "user"].flatMap((role) => {
    const content = exercise.parts.filter((part) => roles[part.id] === role).map((part) => part.text).join("\n");
    return content ? [{ role, content }] : [];
  }) : [];
  if (next && correct) messages.push(
    { role: "assistant", content: exercise.followup.reply },
    { role: "user", content: exercise.followup.question },
  );
  return { ready: Boolean(ready), correct: Boolean(correct), messages };
}

export function assemblyComplete(exercise, state) {
  return Boolean(state.submitted && assembleRequest(exercise, state.roles).correct &&
    state.next === exercise.followup.answer);
}

function assemblyView(exercise, state) {
  const result = assembleRequest(exercise, state.roles, state.next === exercise.followup.answer);
  const locked = state.submitted && result.correct;
  const next = exercise.followup.options.find((option) => option.id === state.next);
  return `<div class="step-intro"><p>${emphasis(exercise.prompt)}</p></div>
    <ul class="request-cards">${exercise.parts.map((part) => `<li>
      <p>${escape(part.text)}</p>
      <div class="pr-seg" role="group" aria-label="${escape(`Role for ${part.text}`)}">${[
        ["system", "System prompt"], ["user", "User message"],
      ].map(([role, label]) => `<button type="button" data-action="assemble-role" data-part="${part.id}"
        data-role="${role}" aria-pressed="${state.roles[part.id] === role}" ${locked ? "disabled" : ""}>${label}</button>`).join("")}</div>
    </li>`).join("")}</ul>
    ${!locked ? `<button type="button" class="button secondary" data-action="assemble-check"
      ${result.ready ? "" : "disabled"}>Check request</button>` : ""}
    ${state.submitted ? `<p class="request-feedback" role="status">${result.correct
      ? "Both instructions belong in system. The password question belongs in user."
      : "Check the roles: general instructions belong in system; the current question belongs in user."}</p>` : ""}
    ${result.ready ? `<div class="request-preview"><h3>Request preview</h3>
      <pre><code>${escape(JSON.stringify(result.messages, null, 2))}</code></pre></div>` : ""}
    ${locked ? `<div class="request-followup"><h3>The next turn</h3><p>${emphasis(exercise.followup.prompt)}</p>
      <div class="request-options" role="group" aria-label="The next turn">${exercise.followup.options.map((option) =>
        `<button type="button" class="button secondary" data-action="assemble-next" data-choice="${option.id}"
        aria-pressed="${state.next === option.id}" ${assemblyComplete(exercise, state) ? "disabled" : ""}>${escape(option.text)}</button>`).join("")}</div>
      ${next ? `<p class="request-feedback" role="status">${escape(next.why)}</p>` : ""}</div>` : ""}`;
}

// ---------- review: put the lesson's picture back together ----------

// A cards check hands back the pieces of what the lesson showed and asks the reader to arrange them: `group`
// sorts each card under one of a few headings, `order` puts the cards in sequence. Nothing is marked until Check;
// then each misplaced card says why, and the reader moves it and checks again. A step of an order check is a
// role chip and what that role does; the reader drags it to its place, or moves it with its two buttons.
const GRIP = `<svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">${
  [3, 8, 13].map((y) => `<circle cx="2" cy="${y}" r="1.3"/><circle cx="8" cy="${y}" r="1.3"/>`).join("")}</svg>`;
export const cardsStart = (d) => ({ place: {}, order: d.cards.map((card) => card.id), checked: false, mistake: false });

export function cardsResult(d, state) {
  if (d.mode === "order") {
    const want = [...d.cards].sort((a, b) => a.answer - b.answer).map((card) => card.id);
    const wrong = state.order.filter((id, i) => id !== want[i]);
    // The hint belongs to the step that should stand at the first wrong position.
    const first = state.order.findIndex((id, i) => id !== want[i]);
    return { ready: true, wrong, correct: !wrong.length, hint: first < 0 ? "" : d.cards.find((c) => c.id === want[first]).why };
  }
  const ready = d.cards.every((card) => state.place[card.id]);
  const wrong = d.cards.filter((card) => state.place[card.id] !== card.answer).map((card) => card.id);
  return { ready, wrong, correct: ready && !wrong.length, hint: "" };
}

export const cardsComplete = (d, state) => state.checked && cardsResult(d, state).correct;

function cardsView(d, state) {
  const result = cardsResult(d, state);
  const done = cardsComplete(d, state);
  const mark = (id) => (state.checked ? (result.wrong.includes(id) ? " is-wrong" : " is-right") : "");
  const byId = Object.fromEntries(d.cards.map((card) => [card.id, card]));
  const list =
    d.mode === "order"
      ? `<ol class="order-cards"${done ? " data-locked" : ""}>${state.order
          .map((id, i) => {
            const { role, text } = byId[id];
            const said = escape(role ? `${role} ${text}` : text);
            return `<li class="${mark(id).trim()}" data-step="${id}"><span class="order-grip">${GRIP}</span><span
              class="order-n"></span><p>${role ? `<span class="player-chip actor-${ROLE_ACTOR[role]}">${role}</span>` : ""}${
              escape(text)}</p>
            <span class="order-moves"><button type="button" data-action="cards-move" data-card="${id}" data-dir="-1"
              aria-label="Move up: ${said}" ${done || i === 0 ? "disabled" : ""}>↑</button><button
              type="button" data-action="cards-move" data-card="${id}" data-dir="1"
              aria-label="Move down: ${said}" ${done || i === state.order.length - 1 ? "disabled" : ""}>↓</button></span></li>`;
          })
          .join("")}</ol>`
      : `<ul class="request-cards">${d.cards
          .map((card) => `<li class="${mark(card.id).trim()}"><p>${escape(card.text)}</p>
            <div class="pr-seg" role="group" aria-label="${escape(card.text)}">${d.groups
              .map((group) => `<button type="button" data-action="cards-place" data-card="${card.id}"
                data-group="${group.id}" aria-pressed="${state.place[card.id] === group.id}" ${done ? "disabled" : ""}>${escape(group.label)}</button>`)
              .join("")}</div>${
              state.checked && result.wrong.includes(card.id) ? `<p class="request-feedback is-wrong" role="status">${escape(card.why)}</p>` : ""
            }</li>`)
          .join("")}</ul>`;
  return `<div class="step-intro"><p>${emphasis(d.prompt)}</p></div>${list}
    ${state.checked && result.hint ? `<p class="request-feedback is-wrong" role="status">${escape(result.hint)}</p>` : ""}
    ${done ? "" : `<button type="button" class="button secondary" data-action="cards-check" ${result.ready ? "" : "disabled"}>Check</button>`}`;
}

// A message's role and the actor colour its chip takes in a film. `app` is not a role: it is the grey chip of what
// the program does between messages.
const ROLE_ACTOR = { user: "you", assistant: "model", system: "runtime", tool: "tool", app: "runtime" };

// A choice check asks one question with a few answers. An answer explains itself when picked, as a trace line does,
// and the same picks record it: the check is complete once the right answer is among them.
function choiceView(d, picks, inline) {
  const found = picks.includes(d.answer);
  return `<div class="step-intro">${inline ? `<p>${emphasis(d.prompt)}</p>` : `<h2>${escape(plain(d.prompt))}</h2>`}</div>
    ${d.context ? `<p class="choice-context">${escape(d.context)}</p>` : ""}
    <div class="request-options" role="group" aria-label="Choose an answer">${d.options
      .map(
        (option, i) => `<button type="button" class="button secondary${option.request ? " choice-request" : ""}"
        data-action="debug-pick" data-line="${i}" aria-pressed="${picks.includes(i)}" ${found ? "disabled" : ""}>${
          option.request
            ? option.request
                .map(([role, said]) => `<span><span class="player-chip actor-${ROLE_ACTOR[role]}">${role}</span>${escape(said)}</span>`)
                .join("")
            : escape(option.text)
        }</button>${
          picks.includes(i)
            ? `<p class="request-feedback ${i === d.answer ? "is-right" : "is-wrong"}" role="status">${
                i === d.answer ? "" : "Not this one. "
              }${escape(option.why)}</p>`
            : ""
        }`,
      )
      .join("")}</div>`;
}

// `inline` renders the prompt alone, as a paragraph, for a page that gives the check its own heading.
export function debugView(lesson, picks, inline = false, assembly = { roles: {} }, cards = null) {
  const d = lesson.debug;
  if (d.type === "assemble") return assemblyView(d, assembly);
  if (d.type === "cards") return cardsView(d, cards || cardsStart(d));
  if (d.type === "choice") return choiceView(d, picks, inline);
  const found = picks.includes(d.answer);
  return `<div class="step-intro">${
    inline
      ? `<p>${emphasis(d.prompt)}</p>`
      : `<h2>${escape(plain(d.prompt))}</h2>
      <p>Click a line. Every click explains itself; only your first click is recorded.</p>`
  }</div>
    <div class="pr-trace">${d.context ? `<div class="pr-trace-head"><code>${escape(d.context)}</code></div>` : ""}
      <ol>${d.lines
        .map(
          (line, i) =>
            `<li><button data-action="debug-pick" data-line="${i}" class="${
              picks.includes(i) ? (i === d.answer ? "is-right" : "is-wrong") : ""
            }" ${found ? "disabled" : ""} aria-pressed="${picks.includes(i)}"><span class="pr-ln">${String(
              i + 1,
            ).padStart(
              2,
              "0",
            )}</span><span class="pr-src">${escape(line.source)}</span><code>${escape(line.text)}</code></button>${
              picks.includes(i)
                ? `<p class="pr-why ${i === d.answer ? "is-right" : "is-wrong"}">${
                    i === d.answer ? "" : "Not this one. "
                  }${escape(line.why)}</p>`
                : ""
            }</li>`,
        )
        .join("")}</ol></div>`;
}
