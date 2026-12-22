// Step 4: the price axis, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { page, ALT, JUNE, shows, open, press, pickType, pickAxis, survives } from "./looks.mjs";

test("the price axis menu and its shortcuts", async () => {
  await open({ place: JUNE });
  await page.move(900, 19);
  const regular = await page.chart();
  const checked = async () => {
    await press(".corner");
    const list = await page.run(`[...document.querySelectorAll('.price-menu [aria-checked="true"]')].map((b) => b.innerText.split("\\n")[0].trim())`);
    await page.key("Escape");
    return list;
  };
  const auto = "Auto (fits data to screen)";
  assert.deepEqual(await checked(), [auto, "Regular"]);
  for (const [name, key, now] of [
    ["Invert scale", "KeyI", [auto, "Invert scale", "Regular"]],
    ["Percent", "KeyP", [auto, "Percent"]],
    ["Logarithmic", "KeyL", [auto, "Logarithmic"]],
  ]) {
    await page.shortcut(key, ALT);
    const byKey = await page.chart();
    assert.notEqual(byKey, regular, name);
    assert.deepEqual(await checked(), now);
    await survives(name);
    await page.shortcut(key, ALT);
    assert.equal(await page.chart(), regular, `${name} off again`);
    await pickAxis(name);
    assert.equal(await page.chart(), byKey, `${name} from the menu`);
    await pickAxis(name === "Invert scale" ? name : "Regular");
    assert.equal(await page.chart(), regular);
  }
  await page.move(1840, 300);
  await page.rightClick(1840, 300);
  assert.match(await page.text(".price-menu .menu"), /Logarithmic/, "a right click on the axis opens it too");
  assert.deepEqual(page.errors, []);
});

test("prices chosen by hand survive a reload and a change of type, until Auto", async () => {
  // The chart library doesn't let you drag an axis in percent.
  for (const mode of ["regular", "logarithmic"]) {
    await open({ place: JUNE, axis: { mode, invert: false } });
    await page.move(900, 19);
    const fitted = await page.chart();
    await page.dragDown(1840, 300, 500);
    await page.move(900, 19);
    const chosen = await page.chart();
    assert.notEqual(chosen, fitted, mode);
    await pickType("Bars");
    await pickType("Candles");
    assert.equal(await page.chart(), chosen, `${mode}: same prices after changing type`);
    if (mode === "logarithmic") {
      // The chart library rounds these to the last decimal, so the picture may differ by a pixel.
      const range = () => page.run(`JSON.parse(localStorage.getItem("chronex")).prices`);
      await until("the prices to be saved", range);
      const before = await range();
      await page.reload();
      await shows();
      await page.dragDown(900, 300, 300); // Saves again.
      await page.move(900, 19);
      await new Promise((done) => setTimeout(done, 500));
      const now = await range();
      for (const end of ["from", "to"]) assert.ok(Math.abs(now[end] - before[end]) < 5e-5, `${end}: ${before[end]} became ${now[end]}`);
    } else await survives(mode);
    await pickAxis("Auto");
    assert.equal(await page.chart(), fitted, `${mode}: Auto fits them again`);
  }
});

test("changing the kind of axis fits the prices again", async () => {
  await open({ place: JUNE });
  await page.shortcut("KeyL", ALT);
  await page.move(900, 19);
  const logarithmic = await page.chart();
  await page.shortcut("KeyL", ALT);
  await page.dragDown(1840, 300, 500);
  await page.shortcut("KeyL", ALT);
  await page.move(900, 19);
  assert.equal(await page.chart(), logarithmic);
});

test("Alt+R goes back to how the chart starts", async () => {
  await open();
  await page.move(900, 19);
  const first = await page.chart();
  await open({ place: JUNE });
  await page.dragDown(1840, 300, 500);
  await page.move(900, 19);
  assert.notEqual(await page.chart(), first);
  await page.shortcut("KeyR", ALT);
  await until("the first view", async () => (await page.chart()) === first);
});
