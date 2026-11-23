import { programExpenses } from "./lesson-diagram-content.mjs";

function counter(node, value) {
  const cover = document.createElement("span");
  cover.className = "program-counter";
  cover.setAttribute("aria-hidden", "true");
  cover.textContent = value;
  node.append(cover);
  return cover;
}

// The ledger reveals completed reads in order. Hold each subtotal at that exact amount
// until the next record arrives. The ordinary frame already contains the settled values.
function addLocalExpenses(scene, before, after, animate) {
  const newReads = programExpenses.filter(({ id }) => after.changed.includes(id));
  if (newReads.length < 2) return 0;
  const seen = programExpenses.filter(({ id }) => before.cells[id].tone !== "idle");
  let sum = seen.reduce((value, record) => value + record.amount, 0);
  let calls = seen.length + 1; // One member-list call precedes the expense reads.
  const register = scene.querySelector(".program-accumulator");
  const subtotal = register.querySelector(".diagram-detail");
  const count = register.querySelector(".diagram-status");
  const beat = 300;
  const reveal = 145;
  function holdReading(delay, duration) {
    for (const cover of [counter(subtotal, "$" + sum.toLocaleString("en-US")), counter(count, calls + " tool calls")]) {
      // The first pose also applies during a delayed animation's backwards fill.
      const poses = delay ? [{ opacity: 0 }, { opacity: 1, offset: 0.001 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 1 }];
      animate(cover, poses, duration, { delay, easing: "linear", finish: () => cover.remove() });
    }
  }
  holdReading(0, reveal);
  newReads.forEach(({ id, amount }, index) => {
    const delay = index * beat;
    const row = scene.querySelector(`[data-cell="${id}"]`);
    animate(row, [{ clipPath: "inset(0 0 100%)" }, { clipPath: "inset(0)" }], reveal, { delay });
    sum += amount;
    calls++;
    if (index < newReads.length - 1) holdReading(delay + reveal, beat);
  });
  return (newReads.length - 1) * beat + reveal;
}

export function enterWorkMotion(scene, before, after, animate) {
  if (after.changed.includes("local-dee")) return addLocalExpenses(scene, before, after, animate);
  return 0;
}
