import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The opening screen's error handler, as index.html holds it, run against a stand-in page: what the screen shows and
// whether the page loads itself again.
const page = readFileSync(new URL("../book/learn/index.html", import.meta.url), "utf8");
const handler = page.match(/<script>\s*(\/\/ A module the page could not fetch[\s\S]*?)<\/script>/)[1];
const OPENING = "<p>Opening your workbench…</p>";

function opening({ storage = new Map(), now = 1_000_000, storageFails = false } = {}) {
  class HTMLScriptElement {}
  class ErrorEvent {}
  const main = { innerHTML: OPENING, querySelector: () => ({ addEventListener() {} }) };
  const timers = [];
  let listener, reloads = 0;
  const sessionStorage = storageFails
    ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
    : { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  // The handler asks for the opening screen that shows no failure yet.
  const document = { querySelector: () => (main.innerHTML.includes("<h1>") ? null : main) };
  new Function("addEventListener", "document", "sessionStorage", "location", "setTimeout", "Date", "HTMLScriptElement",
    "ErrorEvent", handler)((type, fn) => { assert.equal(type, "error"); listener = fn; }, document, sessionStorage,
    { reload: () => reloads++ }, (fn) => timers.push(fn), { now: () => now }, HTMLScriptElement, ErrorEvent);
  return {
    main, storage,
    unfetched: () => listener({ target: new HTMLScriptElement() }),
    thrown: () => listener(Object.assign(new ErrorEvent(), { target: {} })),
    settle: () => timers.splice(0).forEach((fn) => fn()),
    reloads: () => reloads,
  };
}

test("a module the page could not fetch loads the page again once, the opening screen still showing", () => {
  const first = opening();
  first.unfetched();
  first.unfetched();
  first.thrown();
  first.settle();
  assert.equal(first.main.innerHTML, OPENING);
  assert.equal(first.reloads(), 1);
  // Loaded again within the minute, a module that still does not come is said, with the button to load again.
  const again = opening({ storage: first.storage, now: 1_000_000 + 5_000 });
  again.unfetched();
  again.settle();
  assert.equal(again.reloads(), 0);
  assert.match(again.main.innerHTML, /<h1>The workbench could not open\.<\/h1>/);
  assert.match(again.main.innerHTML, /Part of the page did not load\./);
  // A minute on, a dropped module is fetched again as the first time.
  const later = opening({ storage: first.storage, now: 1_000_000 + 61_000 });
  later.unfetched();
  later.settle();
  assert.equal(later.reloads(), 1);
  assert.equal(later.main.innerHTML, OPENING);
});

test("a module that failed as it ran, or a page that cannot keep the retry, says so at once", () => {
  const thrown = opening();
  thrown.thrown();
  thrown.settle();
  assert.equal(thrown.reloads(), 0);
  assert.match(thrown.main.innerHTML, /<h1>The workbench could not open\.<\/h1>/);
  const blocked = opening({ storageFails: true });
  blocked.unfetched();
  blocked.settle();
  assert.equal(blocked.reloads(), 0);
  assert.match(blocked.main.innerHTML, /<h1>The workbench could not open\.<\/h1>/);
});
