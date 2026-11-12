/** Optional browser regression for zoom relative to a diagram's actual fitted width. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).flatMap((v, i, a) =>
  v.startsWith("--") ? [[v.slice(2), a[i + 1]]] : []));
if (!args.url) throw new Error("Supply the served book URL with --url.");
const require = createRequire(import.meta.url);
const { chromium } = require(args.playwright ? resolve(args.playwright) : "playwright-core");
const browser = await chromium.launch({ executablePath: args.browser, headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ reducedMotion: "reduce" }), errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  for (const width of [390, 1280, 1600]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const route of ["#/"]) {
      await page.goto(new URL(route, args.url).href);
      await page.reload();
      const opener = page.locator('[data-action="diagram-expand"]').first();
      await opener.click();
      const figure = page.locator("#diagram-dialog .diagram-dialog-content svg");
      const rendered = () => figure.evaluate(el => el.getBoundingClientRect().width);
      const fitted = await rendered();
      await page.locator('[data-action="diagram-in"]').click();
      assert.ok(Math.abs((await rendered()) / fitted - 1.25) < 0.01, `${route} ${width}px: zoom in shrank`);
      assert.equal(await page.locator("#diagram-scale").textContent(), "125%");
      await page.locator('[data-action="diagram-out"]').click();
      assert.ok(Math.abs((await rendered()) - fitted) < 1);
      await page.locator('[data-action="diagram-in"]').click();
      await page.setViewportSize({ width: width === 390 ? 768 : 900, height: 1000 });
      await page.locator('[data-action="diagram-fit"]').click();
      const refitted = await rendered();
      await page.locator('[data-action="diagram-in"]').click();
      assert.ok(Math.abs((await rendered()) / refitted - 1.25) < 0.01, "Fit did not update the zoom baseline");
      const viewport = page.locator("#diagram-dialog .diagram-dialog-content");
      await viewport.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(el => el.scrollLeft > 0, await viewport.elementHandle());
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#diagram-dialog").evaluate(el => el.open), false);
      assert.equal(await opener.evaluate(el => el === document.activeElement), true);
      await page.setViewportSize({ width, height: 1000 });
    }
    console.log(`${width}px: home zoom, refit after resize, Escape and returned focus passed`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
