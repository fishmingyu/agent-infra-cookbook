// Every tab list in the book: the request's and the stream's views, the code card's Code and Run, the places of a
// figure. The tab chosen is the list's one stop for Tab; the arrow keys, Home and End move the choice along the list
// and wrap at its ends, and a tab is chosen as the focus reaches it.

/** Marks `chosen` among `tabs` as the tab chosen: selected, and the list's one stop for Tab. */
export function chooseTab(tabs, chosen) {
  for (const tab of tabs) {
    const on = tab === chosen;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
}

/** The tab a key moves to from the tab at `at` of `count`, or null for a key that moves nothing. */
export function tabKey(key, at, count) {
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: count - 1 }[key];
  return to === undefined ? null : (to + count) % count;
}

/** Wires the keys of the tab list `list`: a key that moves the choice focuses the tab it reaches and calls
 *  `choose(tab)`, which shows that tab's panel and marks it with `chooseTab`. Returns a function that unwires it. */
export function tabList(list, choose) {
  if (!list) return () => {};
  const keydown = (event) => {
    const tabs = [...list.querySelectorAll('[role="tab"]')].filter((tab) => !tab.disabled);
    const at = tabs.indexOf(event.target.closest?.('[role="tab"]'));
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const to = tabKey(event.key, at, tabs.length);
    if (to === null) return;
    event.preventDefault();
    tabs[to].focus();
    choose(tabs[to]);
  };
  list.addEventListener("keydown", keydown);
  return () => list.removeEventListener("keydown", keydown);
}
