// Step 14, group 3: measuring, the price and date range and zoom in, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, JUNE, open, page, pickAxis, press } from "./looks.mjs";
import { ask, has, memory } from "./replay.mjs";

const CTRL = 2;
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const clear = async () =>
  fetch(`${app.url}/api/drawings`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: "EUR_USD", ids: (await saved()).map((d) => d.id) }) });
const begin = async (more = {}) => (await clear(), await open({ tf: "4h", place: JUNE, ...more }, "4h"));
const drawn = (count) => until(`${count} saved drawings`, async () => { const list = await saved(); return list.length === count && list; });
const button = (title) => press(`.left [aria-label="${title}"]`);
const pressed = (title) => page.run(`document.querySelector('.left [aria-label="${title}"]').getAttribute("aria-pressed") === "true"`);
const picture = async () => (await page.move(900, 19), page.chart());

test("measure: two clicks or one drag, gone at the next click or Escape, never saved", async () => {
  await begin();
  const empty = await picture();
  await button("Measure");
  assert.ok(await pressed("Measure"));
  await page.click(600, 700);
  await page.click(900, 400);
  assert.ok(!(await pressed("Measure")), "back to the cursor");
  const up = await picture();
  assert.notEqual(up, empty);
  assert.ok((await page.pixels()).count("#2962ff") > 500, "blue upwards");
  // The next click on the chart takes it away, and does nothing else.
  await page.click(1500, 900);
  assert.equal(await picture(), empty);

  await button("Measure");
  await page.dragTo([600, 400], [900, 700]);
  assert.ok((await page.pixels()).count("#f23645") > 500, "red downwards");
  await page.key("Escape");
  assert.equal(await picture(), empty);

  await button("Measure");
  await page.click(600, 700);
  await page.key("Escape");
  assert.equal(await picture(), empty, "given up halfway");
  assert.ok(!(await has(".style-bar")));
  assert.deepEqual(await saved(), []);
  assert.deepEqual(page.errors, []);
});

test("price range and date range: drawings like any other, from the positions group", async () => {
  await begin();
  for (const [name, tool] of [["Price range", "price-range"], ["Date range", "date-range"]]) {
    await button("Positions");
    await press(".draw-choice button", name);
    await page.click(600, 700);
    await page.click(900, 400);
    const made = (await drawn(1))[0];
    assert.equal(made.tool, tool);
    assert.ok(made.points[1].price > made.points[0].price && made.points[1].time > made.points[0].time);
    await until("its bar", () => has(`.style-bar[aria-label="${name}"]`));
    // Taken hold of inside, it moves whole.
    await page.dragTo([700, 600], [700, 650], { modifiers: CTRL });
    await until("moved", async () => (await saved())[0].points[0].price < made.points[0].price);
    await page.reload();
    await until("the chart", () => has(".legend"));
    assert.equal((await saved())[0].tool, tool);
    // Until the drawings are loaded a click finds nothing.
    await until("selected", async () => (await page.click(700, 650), has(".style-bar")));
    await page.key("Delete");
    await drawn(0);
  }
  assert.deepEqual(page.errors, []);
});

/** The chart without its axes. */
const pane = () => page.run(`(() => {
  const cells = [...document.querySelector(".canvas table").rows[0].cells];
  const { left, top, right, bottom } = cells[1].getBoundingClientRect();
  return { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) };
})()`);

for (const mode of ["Regular", "Logarithmic", "Percent", "inverted"])
  test(`zoom in, ${mode} axis: what was selected fills the chart, and it stays after a reload`, async () => {
    await begin();
    if (mode === "inverted") await pickAxis("Invert scale");
    else if (mode !== "Regular") await pickAxis(mode);
    // A rectangle marks what gets selected.
    await button("Brush and shapes");
    await press(".draw-choice button", "Rectangle");
    await page.dragTo([700, 300], [1100, 700], { modifiers: CTRL });
    await drawn(1);
    await page.key("Escape");

    await button("Zoom in");
    await page.dragTo([700, 300], [1100, 700]);
    assert.ok(!(await pressed("Zoom in")), "once, then back to the cursor");
    const area = await pane();
    const filled = async () => (await page.move(900, 19), (await page.pixels()).find("#e0e8f4", area));
    const close = (box) =>
      box && Math.abs(box.left - area.left) < 40 && Math.abs(box.right - area.right) < 40 && Math.abs(box.top - area.top) < 12 && Math.abs(box.bottom - area.bottom) < 12;
    await until("the rectangle over the whole chart", async () => close(await filled()), 8000);
    assert.equal((await saved()).length, 1, "zooming is not a drawing");
    await until("the place remembered", async () => (await memory()).prices && (await memory()).place.spacing > 20);
    await page.reload();
    await until("the chart", () => has(".legend"));
    await until("the same after a reload", async () => close(await filled()), 8000);
    assert.deepEqual(page.errors, []);
  });

test("zoom in: a click without moving waits for a second one, Escape gives up", async () => {
  await begin();
  const empty = await picture();
  await button("Zoom in");
  await page.click(700, 300);
  await page.key("Escape");
  assert.ok(!(await pressed("Zoom in")));
  assert.equal(await picture(), empty);
  assert.deepEqual(page.errors, []);
});
