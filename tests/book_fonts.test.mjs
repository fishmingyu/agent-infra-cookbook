import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sheet = readFileSync(new URL("../book/learn/tokens.css", import.meta.url), "utf8");
const faces = [...sheet.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => m[1]);
const field = (face, name) => face.match(new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+);`))?.[1].trim();
const fallback = faces.filter((face) => field(face, "font-family") === '"Lab Sans Fallback"');

test("a page drawn before Lab Sans arrives still sets 600 heavier than 400", () => {
  // Synthesis is off and Lab Sans is optional, so a page that misses it keeps the fallback, which serves only the
  // weights it has faces for: without a bold face every 600 is drawn at 400.
  assert.match(sheet, /font-synthesis: none;/);
  assert.match(field(faces.find((face) => field(face, "font-family") === '"Lab Sans"'), "font-display"), /optional/);
  const weights = fallback.map((face) => field(face, "font-weight"));
  assert.deepEqual(weights, ["400", "600 700"]);
  const [regular, bold] = fallback.map((face) => field(face, "src"));
  assert.match(regular, /^local\("Arial"\)/);
  assert.match(bold, /^local\("Arial Bold"\)/);
  for (const family of ["Arial", "Helvetica Neue", "Liberation Sans"]) {
    assert.ok(regular.includes(`local("${family}")`), family);
    assert.ok(bold.includes(`local("${family} Bold")`), `${family} Bold`);
  }
});

test("both fallback weights take one scale and one line box, so a bold word keeps the line it sits on", () => {
  for (const name of ["size-adjust", "ascent-override", "descent-override", "line-gap-override"]) {
    assert.ok(field(fallback[0], name), name);
    assert.equal(field(fallback[1], name), field(fallback[0], name), name);
  }
});
