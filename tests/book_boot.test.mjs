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

// The script at the page's head that opens the book in the reader's language, run against a stand-in browser: the
// address it leaves, and where it goes.
const language = page.match(/<script>\s*(\/\/ The book opens in the language[\s\S]*?)<\/script>/)[1];
const ROOT = "https://book.example/cookbook/";

function visit(href, { asks = "en-US", kept = null, storageFails = false, lang = "en" } = {}) {
  const storage = new Map(kept ? [["agent-lab-language-v1", JSON.stringify(kept)]] : []);
  const url = new URL(href, ROOT);
  const location = { href: url.href, protocol: url.protocol, search: url.search, hash: url.hash,
    replace: (to) => { went = to; } };
  let went = null, shown = url.href;
  const history = { replaceState(state, title, to) {
    shown = String(to);
    Object.assign(location, { href: shown, search: new URL(shown).search });
  } };
  const localStorage = storageFails
    ? { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
    : { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  new Function("document", "location", "history", "localStorage", "navigator", language)(
    { documentElement: { lang } }, location, history, localStorage, { language: asks });
  return { went, shown, kept: JSON.parse(storage.get("agent-lab-language-v1") ?? "null") };
}

test("the book opens in Chinese where the browser asks for it, and in the language chosen once one was", () => {
  for (const asks of ["zh-CN", "zh-TW", "zh"])
    assert.equal(visit("#/lesson/loop/0", { asks }).went, "zh/#/lesson/loop/0");
  for (const asks of ["en-US", "ja-JP"]) assert.equal(visit("", { asks }).went, null);
  assert.equal(visit("?from=x", { asks: "en-US", kept: "zh" }).went, "zh/?from=x");
  assert.equal(visit("", { asks: "zh-CN", kept: "en" }).went, null);
  // The Chinese book stays Chinese, a browser that keeps nothing gets the address it asked for, and so does a book
  // opened from a disk, where a folder would show as a list of its files.
  assert.equal(visit("zh/", { asks: "zh-CN", kept: "en", lang: "zh-CN" }).went, null);
  assert.equal(visit("", { asks: "zh-CN", storageFails: true }).went, null);
  assert.equal(visit("file:///book/index.html", { asks: "zh-CN" }).went, null);
});

test("the Chinese book's EN opens English in a tab of its own too, and its address keeps no trace of it", () => {
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  assert.ok(app.includes('href="../?lang=en${escape(location.hash)}"'));
  for (const kept of [null, "zh"]) assert.deepEqual(visit("?lang=en#/lesson/loop/0", { asks: "zh-CN", kept }),
    { went: null, shown: `${ROOT}#/lesson/loop/0`, kept: "en" });
  assert.equal(visit("?lang=en#/lesson/loop/0", { asks: "zh-CN", storageFails: true }).went, null);
});

test("a press on the language link keeps the reader's place, and the page in the other language opens there", () => {
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const source = app.match(/const PLACE = [\s\S]*?\nfunction goToPlace[\s\S]*?\n\}\n/)[0], kept = new Map();
  // A page by its texts, each [top, height] on the screen, under a bar of 64px.
  const open = (chinese, texts, { scrollY = 0, hash = "#/lesson/loop/0" } = {}) => {
    const main = { querySelectorAll: () => texts.map(([top, height]) =>
      ({ getBoundingClientRect: () => ({ top, height, bottom: top + height }) })) };
    let went = null;
    const sessionStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value),
      removeItem: (key) => kept.delete(key) };
    const window = { scrollY, scrollTo: ({ top }) => { went = top; } };
    const page = new Function("window", "scrollY", "app", "CHINESE", "location", "sessionStorage", "headerHeight",
      `${source} return { keepPlace, keptPlace, goToPlace };`)(window, scrollY, { querySelector: () => main }, chinese,
      { hash }, sessionStorage, () => 64);
    return { ...page, arrive() { const at = page.keptPlace(); if (at) page.goToPlace(main, at); return went; } };
  };
  const CHINESE_PAGE = [[100, 240], [360, 150], [530, 40]];
  // As much of the same text is past the bar, though it is shorter here; one that starts on the screen starts there.
  open(false, [[-400, 300], [-60, 200], [180, 50]], { scrollY: 900 }).keepPlace();
  assert.equal(open(true, CHINESE_PAGE).arrive(), 360 + 0.62 * 150 - 64);
  assert.equal(open(true, CHINESE_PAGE).arrive(), null, "a place is taken once");
  open(false, [[-400, 300], [90, 200]], { scrollY: 900 }).keepPlace();
  assert.equal(open(true, CHINESE_PAGE).arrive(), 360 - 26 - 64);
  // At a page's top there is nothing to keep, and a place is for that page in the other language alone.
  open(false, [[90, 200]]).keepPlace();
  assert.equal(open(true, CHINESE_PAGE).arrive(), null);
  for (const [chinese, hash] of [[false, "#/lesson/loop/0"], [true, "#/lesson/tools/0"]]) {
    open(false, [[-60, 200]], { scrollY: 900 }).keepPlace();
    assert.equal(open(chinese, CHINESE_PAGE, { hash }).arrive(), null);
  }
});

test("progress another page of the book saved is read again, and shown by a page a Back brings back", () => {
  const app = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const [start, shown] = ["storage", "pageshow"].map((type) => app.indexOf(`window.addEventListener("${type}"`));
  const listeners = app.slice(start, app.indexOf("\n});", shown) + 4);
  const open = (saved) => {
    const heard = {}, drawn = [];
    const window = { scrollY: 340, addEventListener: (type, fn) => { heard[type] = fn; },
      scrollTo: (x, y) => drawn.push(y) };
    const state = new Function("window", "drawn", "saved", `
      const STORAGE = "progress", THEME = "theme", curriculum = {}, storageAvailable = true;
      let progress = { completed: [] }, theme = "light";
      const savedProgress = () => ({ completed: [...saved.completed] }), stored = () => saved.theme;
      const progressKey = () => JSON.stringify(progress), render = (focus) => drawn.push(focus);
      const showTheme = (next) => { theme = next; };
      ${listeners}
      return () => ({ progress, theme, drawn });`)(window, drawn, saved);
    return { heard, state };
  };
  const tab = open({ completed: ["loop"], theme: "light" });
  tab.heard.storage({ key: "theme" });
  assert.deepEqual(tab.state().progress.completed, []);
  tab.heard.storage({ key: "progress" });
  assert.deepEqual(tab.state(), { progress: { completed: ["loop"] }, theme: "light", drawn: [] });
  // Out of the browser's cache, the page is drawn again where the reader was, only if there is something to show.
  const back = open({ completed: ["loop"], theme: "dark" });
  back.heard.pageshow({ persisted: false });
  assert.deepEqual(back.state(), { progress: { completed: [] }, theme: "light", drawn: [] });
  back.heard.pageshow({ persisted: true });
  assert.deepEqual(back.state(), { progress: { completed: ["loop"] }, theme: "dark", drawn: [false, 340] });
  back.heard.pageshow({ persisted: true });
  assert.deepEqual(back.state().drawn, [false, 340]);
});
