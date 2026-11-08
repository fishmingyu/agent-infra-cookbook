// Reference pages: the theme, the contents menu on small screens, search, and the current section in the outline.
const THEME = "agent-lab-theme-v1";
const root = document.body.dataset.root;
const dialog = document.querySelector("#search-dialog");
const close = `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg>`;
let entries = null;

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);

// Escape text and mark where the query's words occur.
function mark(text, words) {
  const pattern = new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  let out = "";
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    out += `${escape(text.slice(last, match.index))}<mark>${escape(match[0])}</mark>`;
    last = match.index + match[0].length;
  }
  return out + escape(text.slice(last));
}

function snippet(text, words) {
  const lower = text.toLowerCase();
  const found = words.map((word) => lower.indexOf(word)).filter((at) => at >= 0);
  if (!found.length) return "";
  const at = Math.min(...found);
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + 140);
  return `<span class="search-snippet">${start ? "…" : ""}${mark(text.slice(start, end), words)}${
    end < text.length ? "…" : ""
  }</span>`;
}

// Every word must appear; a word in a section's heading counts most, then in its page title, then in its text.
function search(query) {
  const results = dialog.querySelector("#search-results");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!entries) {
    results.innerHTML = '<p class="search-empty">Loading the index…</p>';
    return;
  }
  if (!words.length) {
    results.innerHTML = `<p class="search-empty">Search ${entries.length} sections, questions and source files.</p>`;
    return;
  }
  const scored = [];
  for (const entry of entries) {
    const fields = [entry.section.toLowerCase(), entry.page.toLowerCase(), entry.text.toLowerCase()];
    let score = 0;
    for (const word of words) {
      const points = [6, 3, 1].reduce((sum, weight, i) => sum + (fields[i].includes(word) ? weight : 0), 0);
      if (!points) {
        score = 0;
        break;
      }
      score += points;
    }
    if (score) scored.push([score, entry]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  results.innerHTML = scored.length
    ? scored
        .slice(0, 20)
        .map(
          ([, entry]) =>
            `<a href="${root}${escape(entry.url)}" data-action="close-search"><span>${mark(
              entry.section || entry.page,
              words,
            )}<small>${escape(entry.section ? entry.page : "")}</small>${snippet(entry.text, words)}</span></a>`,
        )
        .join("")
    : `<p class="search-empty">Nothing matches “${escape(query)}”.</p>`;
}

async function openSearch() {
  dialog.innerHTML = `<div class="search-dialog-head">
      <h2 id="search-title">Search the reference</h2>
      <button class="icon-button" data-action="close-search" aria-label="Close search">${close}</button>
    </div>
    <label class="search-field">${document.querySelector(".search-button .icon").outerHTML}<input
      id="reference-search" type="search" placeholder="A concept, a class, a file…" aria-label="Search the reference"
      autocomplete="off"></label>
    <div id="search-results" class="search-results"></div>
    <div class="search-dialog-foot">Chapters, questions and source files <kbd>esc</kbd> to close</div>`;
  dialog.showModal();
  const input = dialog.querySelector("input");
  input.focus();
  search("");
  try {
    entries ??= await (await fetch(`${root}search-index.json`)).json();
  } catch {
    entries = [];
  }
  search(input.value);
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (event.target === dialog) dialog.close();
  if (!button) return;
  const action = button.dataset.action;
  if (action === "theme") {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME, JSON.stringify(theme));
    } catch {
      /* The theme still applies to this page. */
    }
  } else if (action === "menu") {
    button.setAttribute("aria-expanded", String(document.body.classList.toggle("menu-open")));
  } else if (action === "search") openSearch();
  else if (action === "close-search") dialog.close();
});

document.addEventListener("keydown", (event) => {
  const field = document.activeElement;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(field?.tagName) && !dialog.contains(field);
  if (event.key === "/" && !dialog.open && !typing && !event.metaKey && !event.ctrlKey) {
    event.preventDefault();
    openSearch();
  }
});

dialog.addEventListener("input", (event) => search(event.target.value));

// The next page reopens the contents as this one left them; the template restores them before it paints.
addEventListener("pagehide", () => {
  const nav = document.querySelector(".lesson-nav");
  try {
    sessionStorage.setItem("agent-lab-nav", JSON.stringify({
      top: nav.scrollTop,
      open: [...nav.querySelectorAll("details[open]")].map((part) => part.dataset.part),
    }));
  } catch {
    /* The contents still work; they just start from the top. */
  }
});

// The outline marks the last section whose heading has scrolled under the header.
const outline = new Map(
  [...document.querySelectorAll('.ref-toc a[href^="#"]')].map((link) => [decodeURIComponent(link.hash.slice(1)), link]),
);
const headings = [...outline.keys()].map((id) => document.getElementById(id)).filter(Boolean);
function follow() {
  const line = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 100) + 8;
  let current = headings[0];
  for (const heading of headings) if (heading.getBoundingClientRect().top <= line) current = heading;
  for (const [id, link] of outline) link.classList.toggle("active", id === current?.id);
}
if (headings.length) {
  addEventListener("scroll", () => requestAnimationFrame(follow), { passive: true });
  follow();
}
