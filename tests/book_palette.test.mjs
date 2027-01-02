import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name) => readFileSync(new URL(`../book/learn/${name}`, import.meta.url), "utf8");
const sheet = read("tokens.css");
const cut = sheet.indexOf(':root[data-theme="dark"]');
const tokens = (text) => Object.fromEntries([...text.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
const light = tokens(sheet.slice(0, cut));
const dark = { ...light, ...tokens(sheet.slice(cut)) };

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** A color as OKLCH: lightness 0 to 1, chroma, and hue in degrees. */
function oklch(hex) {
  const [r, g, b] = channels(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180) / Math.PI + (bb < 0 ? 360 : 0) };
}
const luminance = (hex) => { const [r, g, b] = channels(hex).map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test("a color has one hue in both themes", () => {
  for (const name of Object.keys(light)) {
    const [a, b] = [oklch(light[name]), oklch(dark[name])];
    if (a.c < 0.04 || b.c < 0.04) continue; // a neutral's hue carries no color, and eight bits round it about
    assert.ok(turn(a.h, b.h) <= 4, `${name}: ${a.h.toFixed(0)} in light, ${b.h.toFixed(0)} in dark`);
  }
});

test("the strong colors share one lightness in each theme, the dark blue a step under it", () => {
  const strong = ["held", "actor-you", "actor-tool", "actor-session", "actor-error"];
  for (const [theme, set] of [["light", light], ["dark", dark]]) {
    const all = (theme === "light" ? [...strong, "accent", "actor-model"] : strong).map((name) => oklch(set[name]).l);
    assert.ok(Math.max(...all) - Math.min(...all) < 0.012, `${theme}: ${all.map((v) => v.toFixed(3))}`);
  }
  // Blue fills the buttons and reads brighter than the other hues at their lightness.
  assert.equal(dark.accent, dark["actor-model"]);
  assert.ok(oklch(dark["actor-you"]).l - oklch(dark.accent).l > 0.04);
});

// The series are the Mark step: one lightness in each theme, and the chroma of the step for each hue family, but the
// slate, which is the neutrals' hue at the strong neutral's chroma, so it reads as gray beside the others.
test("a series is the Mark step of its family, and the slate the neutrals' at that lightness", () => {
  for (const [theme, set, lightness] of [["light", light, 0.78], ["dark", dark, 0.74]]) {
    for (const n of [1, 2, 3, 4, 5]) {
      const { l, c, h } = oklch(set[`series-${n}`]);
      assert.ok(Math.abs(l - lightness) < 0.006, `${theme} series-${n}: ${l.toFixed(3)}`);
      if (n < 5) assert.ok(c > 0.085, `${theme} series-${n}: ${c.toFixed(3)}`);
      else assert.ok(Math.abs(c - oklch(set["actor-runtime"]).c) < 0.01 && turn(h, 250) <= 4, `${theme} slate: ${c.toFixed(3)} ${h.toFixed(0)}`);
    }
  }
});

test("a state is not the color of an actor of its hue", () => {
  for (const set of [light, dark]) {
    assert.notEqual(set.ok, set["actor-you"]);
    assert.notEqual(set.danger, set["actor-error"]);
    assert.notEqual(set.warn, set["actor-tool"]);
  }
});

test("every color used for text passes 4.5:1 where it stands", () => {
  const text = ["ink", "muted", "faint", "accent", "ok", "warn", "danger", "held",
    "actor-you", "actor-model", "actor-tool", "actor-session", "actor-runtime", "actor-error"];
  for (const [theme, set] of [["light", light], ["dark", dark]]) {
    for (const name of text) {
      for (const ground of ["paper", "surface", "sunken"]) {
        assert.ok(contrast(set[name], set[ground]) >= 4.5, `${theme}: ${name} on ${ground} is ${contrast(set[name], set[ground]).toFixed(2)}`);
      }
    }
    for (const [name, ground] of [["accent-ink", "accent-pale"], ["ok", "ok-pale"], ["warn", "warn-pale"], ["danger", "danger-pale"],
      ["on-accent", "accent"], ...[1, 2, 3, 4, 5].map((n) => ["series-ink", `series-${n}`])]) {
      assert.ok(contrast(set[name], set[ground]) >= 4.5, `${theme}: ${name} on ${ground} is ${contrast(set[name], set[ground]).toFixed(2)}`);
    }
  }
});

test("the dark theme mixes more of a part's color into its fill and outline than the light theme", () => {
  const scenes = read("scenes.css");
  const at = scenes.indexOf(':root[data-theme="dark"]');
  assert.ok(at > 0, "scenes.css has the dark theme's own mixes");
  const mixes = (text, kind) => Object.fromEntries([...text.matchAll(new RegExp(`--fig-(you|model|tool|store)-${kind}: color-mix\\(in srgb, var\\(--[a-z-]+\\) (\\d+)%`, "g"))].map((m) => [m[1], Number(m[2])]));
  for (const kind of ["pale", "line", "active"]) {
    const [day, night] = [mixes(scenes.slice(0, at), kind), mixes(scenes.slice(at), kind)];
    assert.deepEqual(Object.keys(night).sort(), ["model", "store", "tool", "you"], kind);
    for (const part of Object.keys(night)) assert.ok(night[part] > day[part], `${part} ${kind}: ${day[part]}% in light, ${night[part]}% in dark`);
  }
  // A part in use reads its fill from the theme; a rule that mixed its own would be the light theme's in both.
  for (const name of ["tools-walkthrough.css", "lead-ins.css"]) {
    assert.ok(!/is-(active|on)[^{]*\{[^}]*color-mix\(in srgb, var\(--fig-(model|store|tool|you)\)/.test(read(name)), name);
  }
});

test("a running bar on a timeline takes its part's fill in use, which stands apart from its fill at rest", () => {
  const diagrams = read("lesson-diagrams.css");
  // The part of a bar the clock has reached is drawn in the running fill set beside the bar's fill at rest.
  assert.match(diagrams, /\[data-tone="active"\] \.schedule-elapsed \{ background: var\(--bar-active\); \}/);
  const scenes = read("scenes.css");
  const at = scenes.indexOf(':root[data-theme="dark"]');
  const actor = { you: "actor-you", model: "actor-model", tool: "actor-tool", store: "actor-session" };
  const share = (text, part, kind) =>
    Number(text.match(new RegExp(`--fig-${part}-${kind}: color-mix\\(in srgb, var\\(--[a-z-]+\\) (\\d+)%`))[1]);
  const mix = (set, part, percent) => "#" + [0, 1, 2].map((i) => Math.round(255 * (channels(set[actor[part]])[i]
    * percent + channels(set.surface)[i] * (100 - percent)) / 100).toString(16).padStart(2, "0")).join("");
  const bars = [...diagrams.matchAll(/\{([^{}]*--bar-fill: var\(--fig-([a-z]+)-pale\)[^{}]*)\}/g)];
  assert.ok(bars.length > 0, "a timeline bar takes a part's pale fill");
  for (const [, body, part] of bars) {
    const inUse = new RegExp(`--bar-active: var\\(--fig-${part}-active\\)`);
    assert.match(body, inUse, `a ${part} bar runs in its fill in use`);
    for (const [theme, set, text] of [["light", light, scenes.slice(0, at)], ["dark", dark, scenes.slice(at)]]) {
      const [rest, running] = ["pale", "active"].map((kind) => mix(set, part, share(text, part, kind)));
      const ratio = contrast(running, rest);
      assert.ok(ratio >= 1.12, `${theme}: ${part} running ${running} against ${rest} at rest is ${ratio.toFixed(3)}`);
    }
  }
});

test("a part outside the runtime takes the group outline in a still figure and in a flow figure alike", () => {
  for (const [name, selector] of [["lead-ins.css", ".sf-part.is-outside"], ["tools-walkthrough.css", ".flow-part.is-outside"]]) {
    const rule = read(name).split("\n").find((line) => line.startsWith(`${selector} {`));
    assert.match(rule, /border-color: var\(--fig-group-line\)/, name);
  }
});

test("a role chip keeps its word at 4.5:1 on its tint over every row it stands on, in both themes", () => {
  const css = read("player.css");
  const chip = css.match(/\n\.player-chip \{([^}]*)\}/)[1];
  // The word is the actor's color mixed with ink; the tint is the actor's color, thinned over the row under it.
  const word = Number(chip.match(/\n {2}color: color-mix\(in srgb, var\(--actor\) (\d+)%, var\(--ink\)\);/)[1]) / 100;
  const tint = Number(chip.match(/\n {2}background: color-mix\(in srgb, var\(--actor\) (\d+)%, transparent\);/)[1]) / 100;
  const aside = Number(css.match(/\.player-row\.is-aside button \{\s*background: color-mix\(in srgb, var\(--actor-runtime\) (\d+)%, transparent\);/)[1]) / 100;
  const over = (hex, ground, p) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * p
    + parseInt(ground.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
  for (const [theme, set] of [["light", light], ["dark", dark]]) {
    // A chip stands on the card, the page, a sunken lead-in row or panel, the stage, a selected row, a failed or a
    // warned one, a new piece, and a row of the app's own work.
    const rows = { surface: set.surface, paper: set.paper, sunken: set.sunken, stage: set.stage,
      "accent-pale": set["accent-pale"], "danger-pale": set["danger-pale"], "warn-pale": set["warn-pale"],
      "ok-pale": set["ok-pale"], aside: over(set["actor-runtime"], set.surface, aside) };
    for (const actor of ["you", "model", "tool", "session", "runtime", "error"]) {
      const color = set[`actor-${actor}`];
      for (const [name, row] of Object.entries(rows)) {
        const ratio = contrast(over(color, set.ink, word), over(color, row, tint));
        assert.ok(ratio >= 4.5, `${theme}: ${actor} on ${name} is ${ratio.toFixed(2)}`);
      }
    }
  }
});

test("a film's part not yet recorded keeps its name at 4.5:1 on its stripes, in both themes", () => {
  const css = read("player.css");
  // The stripes are the actor's fill, thinned in dark, over the track's sunken ground; the name is in ink.
  assert.match(css, /color-mix\(in srgb, var\(--actor-fill\) var\(--hatch, 100%\), transparent\) 0 3px, transparent 3px 7px\);/);
  const share = Number(css.match(/:root\[data-theme="dark"\] \.player-seg\.is-pending \{\s*--hatch: (\d+)%;/)[1]) / 100;
  const over = (hex, ground, p) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * p
    + parseInt(ground.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
  for (const actor of ["you", "model", "tool", "session", "runtime", "error"])
    for (const [theme, set, p] of [["light", light, 1], ["dark", dark, share]]) {
      const stripe = over(set[`actor-${actor}-fill`], set.sunken, p);
      assert.ok(contrast(set.ink, stripe) >= 4.5, `${theme} ${actor}: ${contrast(set.ink, stripe).toFixed(2)}`);
    }
});

test("a control on the soft fill changes under the pointer as plainly in dark as in light", () => {
  // The dark theme's edge shade stood 8/255 over its fill, a hover a reader could barely see (round 10, item 10): the
  // hover step is at least as wide in lightness as the light theme's, and the light theme's is its edge.
  const step = (set) => Math.abs(oklch(set["stage-hover"]).l - oklch(set.stage).l);
  assert.equal(light["stage-hover"], light["stage-edge"]);
  assert.ok(step(dark) >= step(light), `${step(dark).toFixed(3)} in dark, ${step(light).toFixed(3)} in light`);
  assert.ok(contrast(dark["stage-hover"], dark.stage) >= contrast(light["stage-hover"], light.stage));
  // Every control on the soft fill steps by it, a step button among them.
  for (const name of ["stage.css", "lesson-resources.css", "lead-ins.css"]) {
    assert.doesNotMatch(read(name), /:hover[^{]*\{[^}]*background: var\(--stage-edge\)/, name);
  }
  assert.match(read("stage.css"),
    /\.flow-transport :is\(\[data-tw="frame-back"\], \[data-tw="frame-next"\]\):hover:not\(:disabled\) \{\n {2}background: var\(--stage-hover\);/);
});

test("a thing a figure fades keeps each word at 4:1 or more on its ground in both themes, a faded row dashed", () => {
  const faded = Number(sheet.match(/\n {2}--faded: (0\.\d+);/)[1]);
  // Every fade of a thing that holds words takes the one strength: a tool never sent, a part a stage does without, a
  // row's words once it expired or was left out, a role chip in a row still to come, a spot a lead-in passes by, and
  // the program of Programmatic Tools while the calls made one at a time play.
  const flows = [".flow-thing.is-shown.is-faint", ".flow-part.is-off", ".flow-coming .player-chip",
    ".flow-line.is-basic.is-left > :not(.flow-tag)", ".flow-thing.is-shown.is-expired .flow-line > span:not(.flow-tag)"];
  const uses = [...flows.map((selector) => ["tools-walkthrough.css", selector]), ["lead-ins.css", ".sf-map > .sf-spot.is-idle"],
    ["lesson-diagrams.css", '.diagram-scene[data-stage="0"] .program-way[data-way="r"]']];
  for (const [file, selector] of uses) {
    const at = read(file).indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    assert.match(read(file).slice(at, read(file).indexOf("}", at)), /opacity: var\(--faded\);/, selector);
  }
  // A faded row is dashed as well, so the fade is never its only mark.
  assert.ok(read("tools-walkthrough.css").includes(".flow-thing.is-shown.is-faint .flow-line { outline: 1.5px dashed var(--faint); outline-offset: -1.5px; }"));
  const chip = read("player.css").match(/\n\.player-chip \{([^}]*)\}/)[1];
  const word = Number(chip.match(/color: color-mix\(in srgb, var\(--actor\) (\d+)%, var\(--ink\)\);/)[1]) / 100;
  const tint = Number(chip.match(/background: color-mix\(in srgb, var\(--actor\) (\d+)%, transparent\);/)[1]) / 100;
  const over = (hex, ground, p) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * p
    + parseInt(ground.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
  for (const [theme, set] of [["light", light], ["dark", dark]]) {
    // A faded thing stands on the card: its words in `ink`, `muted` or `faint`, and a role chip, whole, faded with it.
    for (const color of ["ink", "muted", "faint"]) {
      const ratio = contrast(over(set[color], set.surface, faded), set.surface);
      assert.ok(ratio >= 4, `${theme}: ${color} faded is ${ratio.toFixed(2)}`);
    }
    for (const actor of ["you", "model", "tool", "session", "runtime", "error"]) {
      const color = set[`actor-${actor}`], ground = over(color, set.surface, tint);
      const ratio = contrast(over(over(color, set.ink, word), set.surface, faded), over(ground, set.surface, faded));
      assert.ok(ratio >= 4, `${theme}: a faded ${actor} chip is ${ratio.toFixed(2)}`);
    }
  }
});
