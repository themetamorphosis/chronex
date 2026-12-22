// Step 14, group 4: the shapes in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, JUNE, open, page, press } from "./looks.mjs";
import { ask, has } from "./replay.mjs";

const CTRL = 2;
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const clear = async () =>
  fetch(`${app.url}/api/drawings`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: "EUR_USD", ids: (await saved()).map((d) => d.id) }) });
const begin = async () => (await clear(), await open({ tf: "4h", place: JUNE, drawing: { magnet: false } }, "4h"));
const drawn = (count) => until(`${count} saved drawings`, async () => { const list = await saved(); return list.length === count && list; });
const changed = (what, is) => until(what, async () => { const list = await saved(); return is(list.at(-1)) && list.at(-1); });
const choose = async (group, tool) => {
  await press(`.left [aria-label="${group}"]`);
  await press(".draw-choice button", tool);
};
const picture = async () => (await page.move(900, 19), page.chart());
const differs = (what, from) => until(what, async () => (await picture()) !== from);
const SHAPES = "Brush and shapes";

/** Placed with three clicks, filled, taken hold of inside, and there after a reload. */
async function threeClicks(group, title, tool, inside) {
  await begin();
  const empty = await picture();
  await choose(group, title);
  await page.click(600, 600);
  await page.click(1000, 400);
  assert.equal((await saved()).length, 0, "not yet done");
  await page.click(800, 700);
  const [made] = await drawn(1);
  assert.deepEqual([made.tool, made.points.length], [tool, 3]);
  await differs(title, empty);
  await page.key("Escape");
  await until("no bar", async () => !(await has(".style-bar")));
  await page.click(...inside);
  await until("its bar", () => has(`.style-bar[aria-label="${title}"]`));
  await page.dragTo(inside, [inside[0], inside[1] + 50], { modifiers: CTRL });
  const moved = await changed("moved down", (d) => d.points.every((p, i) => p.price < made.points[i].price));
  await page.reload();
  await until("the chart", () => has(".legend"));
  assert.deepEqual(await saved(), [moved]);
  assert.deepEqual(page.errors, []);
}

test("parallel channel", () => threeClicks("Trend lines", "Parallel channel", "parallel-channel", [800, 600]));
test("triangle", () => threeClicks(SHAPES, "Triangle", "triangle", [800, 560]));
test("ellipse", () => threeClicks(SHAPES, "Ellipse", "ellipse", [800, 500]));

test("path: a point for each click, ended by clicking the last one again", async () => {
  await begin();
  await choose(SHAPES, "Path");
  await page.click(600, 700);
  // The first one twice is no path yet.
  await page.click(600, 700);
  await page.click(700, 500);
  await page.click(800, 650);
  await page.click(900, 400);
  assert.equal((await saved()).length, 0, "not yet done");
  await page.click(900, 400);
  const [made] = await drawn(1);
  assert.deepEqual([made.tool, made.points.length], ["path", 4]);
  // Each point has a handle of its own.
  await page.dragTo([800, 650], [800, 750], { modifiers: CTRL });
  const lower = await changed("the third point", (d) => d.points[2].price < made.points[2].price);
  assert.deepEqual([lower.points[0], lower.points[1], lower.points[3]], [made.points[0], made.points[1], made.points[3]]);
  await page.key("Delete");
  await drawn(0);
  assert.deepEqual(page.errors, []);
});

test("highlighter: drawn by hand, wide, and its thickness can be changed", async () => {
  await begin();
  const empty = await picture();
  await choose(SHAPES, "Highlighter");
  await page.dragTo([600, 600], [1000, 450]);
  const [made] = await drawn(1);
  assert.deepEqual([made.tool, made.style.width], ["highlighter", 20]);
  await differs("the stroke", empty);
  // Also a click beside the middle of it takes hold of it.
  await page.key("Escape");
  await page.click(800, 532);
  await until("its bar", () => has('.style-bar[aria-label="Highlighter"]'));
  await press('.style-bar [title="Thickness"]');
  await press(".style-bar .menu button", "40px");
  await changed("wider", (d) => d.style.width === 40);
  await page.reload();
  await until("the chart", () => has(".legend"));
  assert.equal((await saved())[0].style.width, 40);
  assert.deepEqual(page.errors, []);
});
