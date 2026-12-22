// Step 14, group 2: Fibonacci, text and note in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { ALT, app, JUNE, open, page, press, setInput } from "./looks.mjs";
import { ask, has, memory } from "./replay.mjs";

const CTRL = 2;
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const clear = async () =>
  fetch(`${app.url}/api/drawings`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: "EUR_USD", ids: (await saved()).map((d) => d.id) }) });
const begin = async (more = {}) => (await clear(), await open({ tf: "4h", place: JUNE, ...more }, "4h"));
const drawn = (count) => until(`${count} saved drawings`, async () => { const list = await saved(); return list.length === count && list; });
const changed = (what, is) => until(what, async () => { const list = await saved(); return is(list.at(-1)) && list.at(-1); });
const choose = async (group, tool) => {
  await press(`.left [aria-label="${group}"]`);
  await press(".draw-choice button", tool);
};
const inStyleBar = (title) => press(`.style-bar [title="${title}"]`);
const words = (value) =>
  page.run(`(() => {
    const it = document.querySelector('[aria-label="Words"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(it, ${JSON.stringify(value)});
    it.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
const picture = async () => (await page.move(900, 19), page.chart());
const differs = (what, from) => until(what, async () => (await picture()) !== from);

test("Fibonacci retracement: Alt+F, two clicks, levels that can be changed, and it stays on reload", async () => {
  await begin();
  const empty = await picture();
  await page.shortcut("KeyF", ALT);
  await page.click(700, 700);
  await page.click(1100, 300);
  const [made] = await drawn(1);
  assert.equal(made.tool, "fib-retracement");
  assert.equal(made.points.length, 2);
  assert.ok(made.points[1].price > made.points[0].price);
  await differs("the levels", empty);
  const full = await picture();

  await inStyleBar("Levels");
  await setInput("Level 3", "0.71");
  await page.run(`document.querySelector('[aria-label="Show level 2"]').click()`);
  await press(".level-settings .pick");
  const own = await changed("own levels", (d) => d.style.levels[2].value === 0.71 && !d.style.levels[1].on);
  assert.deepEqual(own.points, made.points);
  await differs("another picture", full);
  await inStyleBar("Levels");
  await setInput("Level 1", "500");
  await press(".level-settings .pick");
  assert.equal(await page.text(".level-settings .refused"), "A level is a number from -100 to 100.");
  await press(".level-buttons button", "Standard levels");
  await press(".level-settings .pick");
  await changed("standard again", (d) => d.style.levels[2].value === 0.382 && d.style.levels[1].on);
  await page.shortcut("KeyZ", CTRL);
  await changed("one undo", (d) => d.style.levels[2].value === 0.71);

  // It is taken hold of by a level line, and both points move together.
  await page.key("Escape");
  await page.dragTo([900, 300], [900, 350], { modifiers: CTRL });
  const moved = await changed("moved down", (d) => d.points[1].price < made.points[1].price);
  assert.ok(moved.points[0].price < made.points[0].price);
  await page.reload();
  await until("the chart", () => has(".legend"));
  assert.deepEqual(await saved(), [moved]);
  assert.deepEqual(page.errors, []);
});

test("trend-based fib extension: three points, each with a handle", async () => {
  await begin();
  await choose("Fibonacci", "Trend-based fib extension");
  await page.click(600, 700);
  await page.click(800, 400);
  assert.equal((await saved()).length, 0, "not yet done");
  await page.click(1000, 550);
  const [made] = await drawn(1);
  const [a, b, c] = made.points.map((p) => p.price);
  assert.ok(b > a && c < b && c > a);
  await page.dragTo([1000, 550], [1000, 600], { modifiers: CTRL });
  const lower = await changed("the third point", (d) => d.points[2].price < c);
  assert.deepEqual(lower.points.slice(0, 2), made.points.slice(0, 2));
  await page.key("Delete");
  await drawn(0);
  assert.deepEqual(page.errors, []);
});

test("text: typed in as soon as it is placed, and kept when clicked away", async () => {
  await begin();
  await choose("Text and notes", "Text");
  await page.click(700, 600);
  await drawn(1);
  await until("a box to type in", () => has('[aria-label="Words"]'));
  assert.ok(await page.run(`document.activeElement.getAttribute("aria-label") === "Words"`));
  const empty = await picture();
  await words("London high\ntaken");
  // Clicking elsewhere keeps what was typed.
  await page.click(300, 900);
  await changed("its words", (d) => d.style.text === "London high\ntaken");
  await differs("the words on the chart", empty);
  // By its words it is selected and moved.
  const before = (await saved())[0];
  await page.dragTo([730, 610], [800, 660], { modifiers: CTRL });
  await changed("moved", (d) => d.points[0].price < before.points[0].price);
  await inStyleBar("Text");
  await words("BOS");
  await page.run(`(() => { const it = document.querySelector('[aria-label="Text size"]'); it.value = "24"; it.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await press(".text-settings .pick");
  await changed("other words, larger", (d) => d.style.text === "BOS" && d.style.size === 24);
  assert.deepEqual(page.errors, []);
});

test("note: a pin whose words show only while it is looked at", async () => {
  await begin();
  await choose("Text and notes", "Note");
  await page.click(700, 600);
  await drawn(1);
  await until("a box to type in", () => has('[aria-label="Words"]'));
  await words("wait for the sweep");
  await press(".text-settings .pick");
  await changed("its words", (d) => d.style.text === "wait for the sweep");
  const open = await picture();
  await page.click(300, 900);
  await until("no bar", async () => !(await has(".style-bar")));
  const shut = await picture();
  assert.notEqual(shut, open);
  await page.move(700, 590);
  await until("words under the mouse", async () => (await page.chart()) !== shut);
  await page.click(700, 590);
  await until("its bar", () => has('.style-bar[aria-label="Note"]'));
  await page.key("Delete");
  await drawn(0);
  assert.equal((await memory()).drawing?.styles?.note, undefined);
  assert.deepEqual(page.errors, []);
});
