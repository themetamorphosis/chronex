// The menu of a right click on the chart, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { JUNE, open, page, press } from "./looks.mjs";
import { has } from "./replay.mjs";

const items = () => page.run(`[...document.querySelectorAll(".candle-menu button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim())`);
const openAt = async (x, y) => {
  await page.rightClick(x, y);
  await until("the menu", () => has(".candle-menu"));
};

test("it offers what can be done here, and nothing else", async () => {
  await open({ place: JUNE });
  await openAt(900, 400);
  const [reset, copy, ...more] = await items();
  assert.equal(reset, "Reset chart view Alt + R");
  assert.match(copy, /^Copy price 1\.\d{5}$/);
  assert.deepEqual(more, ["Replay from here", "Settings…"]);
  // The titles stand below each other, with an icon or without.
  const lefts = await page.run(`[...document.querySelectorAll(".candle-menu button")].map((b) => {
    const range = document.createRange();
    range.selectNode([...b.childNodes].find((n) => n.nodeType === 3));
    return Math.round(range.getBoundingClientRect().left);
  })`);
  assert.equal(new Set(lefts).size, 1, `${lefts}`);
  await page.key("Escape");
  assert.ok(!(await has(".candle-menu")));
  assert.deepEqual(page.errors, []);
});

test("copying the price", async () => {
  await open({ place: JUNE });
  await page.run(`navigator.clipboard.writeText = async (text) => void (window.copied = text)`);
  await openAt(900, 400);
  const price = (await items())[1].split(" ").at(-1);
  await press(".candle-menu button", "Copy price");
  await until("the price", async () => (await page.run("window.copied")) === price);
  await page.run(`navigator.clipboard.writeText = () => Promise.reject(new Error("no"))`);
  await openAt(900, 400);
  await press(".candle-menu button", "Copy price");
  await until("what went wrong", async () => (await page.text(".problem"))?.includes("copying"));
  assert.deepEqual(page.errors, []);
});

test("resetting the view goes back to the newest candles", async () => {
  await open();
  const newest = await page.chart();
  await page.drag(700, 1300, 500, 60);
  assert.notEqual(await page.chart(), newest);
  await openAt(900, 400);
  await press(".candle-menu button", "Reset chart view");
  await page.move(900, 19);
  await until("the first view", async () => (await page.chart()) === newest);
  assert.deepEqual(page.errors, []);
});

test("removing the indicators", async () => {
  await open({ place: JUNE });
  await press(".indicator-button > button");
  await press(".indicator-window .list button", "Moving Average Exponential");
  await page.key("Escape");
  await openAt(900, 400);
  assert.ok((await items()).includes("Remove 1 indicator"));
  await page.key("Escape");
  await press(".indicator-button > button");
  await press(".indicator-window .list button", "Moving Average Exponential");
  await page.key("Escape");
  await openAt(900, 400);
  await press(".candle-menu button", "Remove 2 indicators");
  await until("none", async () => !(await has(".indicator-legend .line")));
  await openAt(900, 400);
  assert.ok(!(await items()).some((item) => item.startsWith("Remove")));
  assert.deepEqual(page.errors, []);
});

test("it opens the settings", async () => {
  await open({ place: JUNE });
  await openAt(900, 400);
  await press(".candle-menu button", "Settings");
  await until("the settings", () => has(".settings"));
  await page.key("Escape");
  assert.ok(!(await has(".settings")));
  assert.deepEqual(page.errors, []);
});

test("it stays inside the chart in every corner", async () => {
  await open({ place: JUNE });
  for (const [x, y] of [[60, 150], [1790, 150], [60, 1000], [1790, 1000]]) {
    await openAt(x, y);
    const out = await page.run(`(() => {
      const [menu, chart] = [".candle-menu", ".chart"].map((s) => document.querySelector(s).getBoundingClientRect());
      return menu.left < chart.left || menu.right > chart.right || menu.top < chart.top || menu.bottom > chart.bottom;
    })()`);
    assert.ok(!out, `${x}, ${y}`);
    await page.key("Escape");
  }
  assert.deepEqual(page.errors, []);
});

test("right drag pans immediately on an auto-scaled chart and a right click still opens the menu", async () => {
  await open({ place: JUNE });
  const center = async () => {
    await page.move(900, 400);
    return page.text(".legend");
  };
  const before = await center();
  await page.dragTo([900, 400], [1200, 400], { button: "right" });
  assert.equal(await has(".candle-menu"), false);
  assert.notEqual(await center(), before);
  await page.dragTo([1200, 400], [900, 400], { button: "right" });
  assert.equal(await center(), before);
  await openAt(900, 400);
  await page.key("Escape");
  assert.deepEqual(page.errors, []);
});
