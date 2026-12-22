// Step 14, group 1: the seven line tools in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { ALT, app, JUNE, open, page, press, setInput } from "./looks.mjs";
import { ask, has } from "./replay.mjs";

const CTRL = 2;
const RED = "#e6474e";
const TOOLS = ["horizontal-line", "vertical-line", "cross-line", "ray", "extended-line", "arrow", "info-line"];
/** So that what is drawn can be found on the chart: a thin slanted line has hardly a pixel of its own color. */
const STYLES = Object.fromEntries(TOOLS.map((tool) => [tool, { color: RED, width: 4, dash: "solid" }]));
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const send = (method, body) =>
  fetch(`${app.url}/api/drawings`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const clear = async () => send("DELETE", { symbol: "EUR_USD", ids: (await saved()).map((d) => d.id) });
const begin = async () => (await clear(), await open({ tf: "4h", place: JUNE, drawing: { styles: STYLES } }, "4h"));
const drawn = (count) => until(`${count} saved drawings`, async () => { const list = await saved(); return list.length === count && list; });
const AREA = { left: 58, top: 145, right: 1800, bottom: 1005 };
const PRICES = { left: 1850, top: 145, right: 1915, bottom: 1005 };
const TIMES = { left: 58, top: 1012, right: 1800, bottom: 1035 };
const find = async (color, area = AREA) => (await page.move(900, 19), (await page.pixels()).find(color, area));
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 5, `${what}: ${a} and ${b}`);
const selected = (title) => until(`a selected ${title}`, () => has(`.style-bar[aria-label="${title}"]`));
/** Two clicks, without the magnet. */
const two = async (from, to) => {
  await page.dragTo(from, to, { modifiers: CTRL });
};
const fromMenu = async (name) => {
  await press('.left [aria-label="Trend lines"]');
  await press(".draw-group .menu button", name);
};
const only = async (tool, points) => {
  const [made] = await drawn(1);
  assert.deepEqual([made.tool, made.points.length], [tool, points]);
  return made;
};
const remove = async () => {
  await page.key("Delete");
  await drawn(0);
};

test("horizontal line: Alt+H, across the chart, its price on the axis, dragged and typed", async () => {
  await begin();
  await page.shortcut("KeyH", ALT);
  await page.click(700, 400);
  const made = await only("horizontal-line", 1);
  await selected("Horizontal line");
  const line = await find(RED);
  assert.ok(line.left <= AREA.left + 2 && line.right >= AREA.right - 2, "all the way across");
  near(line.top, 400, "where it was clicked");
  assert.ok(await find(RED, PRICES), "a price on the axis");
  // Taken hold of far from its point, it follows.
  await page.dragTo([1400, line.top], [1400, line.top + 100], { modifiers: CTRL });
  await until("a lower price", async () => (await saved())[0].points[0].price < made.points[0].price);
  near((await find(RED)).top, line.top + 100, "moved down");
  await press('.style-bar [title="Drawing settings"]');
  assert.ok(await has('[aria-label="Price 1"]'));
  assert.ok(!(await has('[aria-label="Time 1"]')), "a time means nothing to it");
  await setInput("Price 1", "1.075");
  await press(".drawing-settings .pick");
  await until("the typed price", async () => (await saved())[0].points[0].price === 1.075);
  await remove();
  assert.deepEqual(page.errors, []);
});

test("vertical and cross line: Alt+V and Alt+C, from top to bottom, the time on the axis", async () => {
  await begin();
  await page.shortcut("KeyV", ALT);
  await page.click(700, 400);
  await only("vertical-line", 1);
  await selected("Vertical line");
  const line = await find(RED);
  assert.ok(line.top <= AREA.top + 2 && line.bottom >= AREA.bottom - 2, "from top to bottom");
  near(line.right - line.left, 4, "one line");
  const label = await find(RED, TIMES);
  assert.ok(label.left < line.left && label.right > line.right, "its time under it");
  assert.equal(await find(RED, PRICES), undefined, "and no price");
  await press('.style-bar [title="Drawing settings"]');
  assert.ok(await has('[aria-label="Time 1"]'));
  assert.ok(!(await has('[aria-label="Price 1"]')));
  await press('.style-bar [title="Drawing settings"]');
  await remove();

  await page.shortcut("KeyC", ALT);
  await page.click(700, 400);
  await only("cross-line", 1);
  const cross = await find(RED);
  assert.ok(cross.left <= AREA.left + 2 && cross.right >= AREA.right - 2 && cross.top <= AREA.top + 2 && cross.bottom >= AREA.bottom - 2);
  assert.ok((await find(RED, TIMES)) && (await find(RED, PRICES)), "time and price");
  // By the upright part as well as by the level one.
  await page.key("Escape");
  await page.click(cross.left + 100, 800);
  assert.ok(!(await has(".style-bar")));
  await page.click((await find(RED, { ...AREA, top: 700, bottom: 701 })).left, 700);
  await selected("Cross line");
  await remove();
  assert.deepEqual(page.errors, []);
});

test("ray and extended line: on past one end or both, and selected there", async () => {
  await begin();
  await fromMenu("Ray");
  await two([600, 500], [700, 450]);
  await only("ray", 2);
  await page.key("Escape");
  const ray = await find(RED);
  near(ray.left, 600, "starts at its first point");
  near(ray.bottom, 500, "not below it");
  near(ray.top, AREA.top, "goes on to the top");
  // The points are on candles, a few pixels from where the mouse was, which counts for more farther on.
  assert.ok(Math.abs(ray.right - 600 - 2 * (500 - AREA.top)) < 30, `straight on: ${ray.right}`);
  await page.click(1000, 300);
  await selected("Ray");
  await remove();

  await fromMenu("Extended line");
  await two([600, 500], [700, 450]);
  await only("extended-line", 2);
  await page.key("Escape");
  const both = await find(RED);
  near(both.left, AREA.left, "back to the left edge");
  near(both.top, AREA.top, "and on to the top");
  assert.ok(Math.abs(both.bottom - 500 - (600 - AREA.left) / 2) < 30, `straight: ${both.bottom}`);
  await page.click(300, 650);
  await selected("Extended line");
  await remove();
  assert.deepEqual(page.errors, []);
});

test("arrow and info line: the head, and figures that stay while it isn't selected", async () => {
  await begin();
  await fromMenu("Arrow");
  await two([600, 500], [800, 500]);
  await only("arrow", 2);
  await page.key("Escape");
  const arrow = await find(RED);
  near(arrow.left, 600, "from");
  near(arrow.right, 800, "to");
  near(arrow.top, 495, "the head above");
  near(arrow.bottom, 505, "and below");
  await page.click(791, 496);
  await selected("Arrow");
  await remove();

  const PLATE = "#dbdbdb";
  const below = { left: 700, top: 510, right: 900, bottom: 580 };
  assert.equal(await find(PLATE, below), undefined);
  await fromMenu("Info line");
  await two([600, 400], [800, 500]);
  await only("info-line", 2);
  await page.key("Escape");
  assert.ok(!(await has(".style-bar")));
  const plate = await find(PLATE, below);
  assert.ok(plate.right - plate.left > 60 && plate.bottom - plate.top > 30, "three lines of figures at its end");
  assert.deepEqual(page.errors, []);
});
