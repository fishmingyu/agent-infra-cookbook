import { call, plural, recorder } from "./film-kit.mjs";

// _with_retries in agent/model/client.py, sketched: one request, sent until an attempt succeeds, its error is not
// worth another try, or max_retries retries are spent.
const CODE = [
  "for retries in range(max_retries + 1):",
  "    try: return dispatch(), receipt",
  "    except APIError as error:",
  "        if retries == max_retries: raise",
  "        if not _should_retry(error): raise",
  "        delay = _backoff(error, retries)",
  "        _sleep(delay)",
];

// The client's constants, as agent/model/client.py sets them.
export const DEFAULT_MAX_RETRIES = 2;
export const INITIAL_RETRY_DELAY = 0.5;
export const MAX_RETRY_DELAY = 8;
export const MAX_RETRY_AFTER = 120;
// What _backoff waits after the failure of attempt `retries + 1`: retry-after when it is given and 120 s or less,
// else 0.5 s doubled per retry before it, at most 8 s, less up to a quarter at random (`draw` stands for random()).
export const backoff = (retries, retryAfter, draw) => retryAfter !== undefined && retryAfter > 0 && retryAfter <= MAX_RETRY_AFTER
  ? retryAfter
  : Math.min(INITIAL_RETRY_DELAY * 2 ** retries, MAX_RETRY_DELAY) * (1 - 0.25 * draw);
// What _should_retry says of a status and an x-should-retry header; a connection error is always worth another try.
export const shouldRetry = (status, header) => header === "true" || header === "false" ? header === "true"
  : [408, 409, 429].includes(status) || status >= 500;

// examples/54_retries.py: what the API answers the July receipts request, attempt by attempt, and the loop's next
// request. The example's server answers at once; each attempt is drawn `time` seconds wide, as the lesson's diagram
// draws it, so only the sleeps are to scale. The jitter of the one backoff is drawn once, as 0.4.
export const ANSWERS = [
  { status: 429, reason: "Too Many Requests", retryAfter: 2, time: 1, error: "RateLimitError" },
  { status: 503, reason: "Service Unavailable", time: 1, error: "InternalServerError" },
  { status: 200, reason: "OK", time: 2 },
];
export const NEXT = { status: 400, reason: "Bad Request", time: 2, error: "APIStatusError" };
export const DRAW = 0.4;

function retriesFilm({ maxRetries = DEFAULT_MAX_RETRIES } = {}) {
  let t = 0;
  let attempt = 0;
  let slept = 0; // retries the current request has spent
  let asleep = 0; // seconds the client has slept, the only time the film measures
  const time = [];
  const attempts = [];
  const left = () => maxRetries - slept;
  const f = recorder(() => ({
    value: `t = ${t.toFixed(1)} s`,
    label: "seconds, as drawn",
    detail: attempt ? `attempt ${attempt} of ${maxRetries + 1} · ${left()} ${left() === 1 ? "retry" : "retries"} left`
      : `max_retries=${maxRetries}: ${plural(maxRetries + 1, "attempt")} at most`,
  }));
  f.bars.time = time;
  f.bars.attempts = attempts;
  // The client's time: an attempt waits on the API until its answer, and a sleep is the client's own.
  const answer = ({ time: took, status, error }) => {
    t += took;
    time.push(f.segment(error ? "error" : "model", String(status), took));
    attempts.push(f.segment(error ? "error" : "model", String(status), 1));
  };
  const sleep = (delay) => {
    time.push(f.segment("runtime", "sleep", delay));
    t += delay;
    asleep += delay;
    slept += 1;
  };
  const stop = (error, why) => {
    f.event("error", `${error} → the run stops`, why, { tag: "loop", seen: true });
  };

  f.phase("You ask", "The loop sends one request and waits for one reply, however many attempts the client needs.");
  f.event("you", "Sort the July receipts by category.", "One question for the July report assistant.", { seen: true });
  f.event("loop", "request #1 → client.chat(messages)", "The loop asks once. Sending it again is the client’s job, inside this one call.");

  const titles = ["Attempt 1: 429", "Attempt 2: 503", "Attempt 3: the reply"];
  const takeaways = [
    maxRetries > 0
      ? "retry-after is 120 s or less, so the client waits exactly what it says."
      : "With max_retries=0 no failure is sent again, not even one whose server named a wait.",
    maxRetries > 1
      ? "No retry-after, so the client backs off: 0.5 s, doubled for each next retry up to 8 s, minus up to a quarter at random."
      : "A 503 is worth another try, but both tries max_retries=1 allows are spent.",
    "The third attempt succeeds. The loop gets one reply and never sees the two failures.",
  ];
  for (const [index, reply] of ANSWERS.entries()) {
    f.phase(titles[index], takeaways[index]);
    attempt = index + 1;
    f.event("runtime", index ? `attempt ${attempt} → the same body again` : "attempt 1 → POST /chat/completions",
      index ? "A retry sends the same request, byte for byte."
        : "The first try. On the bar only the sleeps are to scale: the example’s server answers at once.",
      { tag: "client", line: 1 });
    answer(reply);
    if (!reply.error) {
      f.event("model", 'tool_calls · read_receipts(month="July")',
        `The reply, after ${asleep.toFixed(1)} s of sleep in all. dispatch() returns it, and so does chat().`,
        { line: 1 });
      f.event("tool", "read_receipts → 3 receipts", "The loop runs the call. The two failures left nothing in the conversation.", call("read_receipts"));
      f.event("session", "commit · assistant + 1 result", "The batch is recorded whole before the next request.", { size: "+2 msgs" });
      break;
    }
    const header = reply.retryAfter ? ` · retry-after: ${reply.retryAfter}` : "";
    f.event("error", `${reply.status} ${reply.reason}${header}`, reply.retryAfter
      ? "A rate limit is worth another try, and the server says how long to wait."
      : "A 5xx is the server’s failure, not the request’s, so it is worth another try.", { tag: "api", line: 2 });
    if (index === maxRetries) {
      f.event("runtime", `retries == max_retries · raise ${reply.error}`, `max_retries=${maxRetries}: no retry is left, so the error of this attempt is raised.`, {
        tag: "client", line: 3,
      });
      stop(reply.error, "The loop never got a reply. The error carries the run’s messages in error.run: the question alone.");
      return { id: "retries", code: CODE, phases: f.phases };
    }
    const delay = backoff(index, reply.retryAfter, DRAW);
    sleep(delay);
    f.event("runtime", `sleep ${delay.toFixed(1)} s · retry ${index + 1} of ${maxRetries}`, reply.retryAfter
      ? "The server’s own number, waited in full: it is 120 s or less, and no random part comes off it."
      : `The second retry: 0.5 s doubled once is 1 s, minus up to a quarter at random. Here it is ${delay.toFixed(1)} s.`, {
      tag: "client", line: 6,
    });
  }

  f.phase("Request 2: a 400", "A 400 says the request itself is wrong. Another try would get the same answer, so the error reaches the loop at once.");
  attempts.length = 0;
  [attempt, slept] = [0, 0];
  f.event("loop", "request #2 → client.chat(messages)", "The tool result goes back to the model in a new request.");
  attempt = 1;
  f.event("runtime", "attempt 1 → POST /chat/completions", "Its first try.", { tag: "client", line: 1 });
  answer(NEXT);
  f.event("error", `${NEXT.status} ${NEXT.reason}`, "Not 408, 409, 429 or 5xx, and no x-should-retry header says otherwise.", { tag: "api", line: 4 });
  stop(NEXT.error, "No sleep and no attempt 2. The error carries the run’s messages in error.run: the question, the reply and the tool result.");
  return { id: "retries", code: CODE, phases: f.phases };
}

export const film = {
  title: "Three Attempts, Then a 400",
  source: "agent/model/client.py",
  bars: [
    { key: "time", label: "Model Client: sending or asleep", capacity: 9, unit: "second" },
    { key: "attempts", label: "attempts · this request", capacity: 3, unit: "attempt" },
  ],
  controls: [{ key: "maxRetries", label: "max_retries", options: [0, 1, 2].map((n) => ({ value: n, label: String(n) })) }],
  defaults: { maxRetries: DEFAULT_MAX_RETRIES },
  build: retriesFilm,
};
