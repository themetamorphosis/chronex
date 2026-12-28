// Checks the real screen in a real browser. Expected sizes and colors: SPEC.md 1.1 and 1.3.
// Run with `make verify`. Prices are compared with the server's own answer, because new days get downloaded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { start, until } from "./browser.mjs";

const NAMES = { EUR_USD: "Euro / U.S. Dollar", XAU_USD: "Gold / U.S. Dollar" };
const DECIMALS = { EUR_USD: 5, XAU_USD: 3 };

let app, page;
const legends = {};

before(async () => {
  app = await start();
  page = app.page;
  for (const symbol of Object.keys(NAMES)) legends[symbol] = await expectedLegends(symbol);
});
after(() => app?.close());

beforeEach(async () => {
  page.errors.length = 0;
  await page.fresh(app.url);
  await until("the EUR/USD candles", async () => (await page.text(".legend")) ?.startsWith(NAMES.EUR_USD));
});

/** The legend text every candle should give, oldest first. */
async function expectedLegends(symbol) {
  const { candles } = await (await fetch(`${app.url}/api/candles?symbol=${symbol}&tf=4h&limit=5000`)).json();
  const number = (value, digits) =>
    value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const signed = (value, digits) => (value < 0 ? "\u2212" : "+") + number(Math.abs(value), digits);
  const digits = DECIMALS[symbol];
  return candles.map(([, o, h, l, c], i) => {
    const values = `O${number(o, digits)} H${number(h, digits)} L${number(l, digits)} C${number(c, digits)}`;
    const old = candles[i - 1]?.[4];
    const change = old === undefined ? "" : ` ${signed(c - old, digits)} (${signed(((c - old) / old) * 100, 2)}%)`;
    return `${NAMES[symbol]} · 4h ${values}${change}`;
  });
}

/** Which candle the legend shows, counted from the oldest. */
async function shownCandle(symbol = "EUR_USD") {
  const text = await page.text(".legend");
  const index = legends[symbol].indexOf(text);
  assert.notEqual(index, -1, `the legend shows a candle the server doesn't have: ${text}`);
  return index;
}

test("bars have the sizes of the real screen", async () => {
  const sizes = await page.run(`Object.fromEntries([".top", ".left", ".chart", ".bottom", ".right", ".symbol-button"].map((s) => {
    const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
    return [s, [x, y, width, height]];
  }))`);
  assert.deepEqual(sizes, {
    ".top": [0, 0, 1920, 38],
    ".left": [0, 42, 52, 1038],
    ".chart": [56, 42, 1815, 999],
    ".bottom": [56, 1042, 1815, 38],
    ".right": [1875, 42, 45, 1038],
    ".symbol-button": [56, 5, 128, 28],
  });
});

test("the logos are in their corners and the icon is the app's own", async () => {
  const places = await page.run(`[".top .corner-logo", ".chart .chart-logo"].map((s) => {
    const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
    return [x, y, width, height];
  })`);
  assert.deepEqual(places, [[12, 5, 28, 28], [66, 975, 124, 30]]);
  const [across, down] = await page.run(`(({ x, y, width, height }) => [x + width / 2, y + height / 2])(document.querySelector(".corner-logo path").getBBox())`);
  assert.ok(across > 29.8 && across < 31 && Math.abs(down - 32) < 0.2, `the C looks centered, a bit left of the exact middle: ${across}, ${down}`);
  const { at } = await page.pixels();
  assert.equal(at(87, 990), "#222222", "the chart doesn't cover it");
  // The chart under it still gets the mouse.
  assert.equal(await page.run(`document.elementFromPoint(84, 987).closest(".chart-logo")`), null);
  const icon = await fetch(new URL(await page.run(`document.querySelector("link[rel=icon]").href`)));
  assert.equal(icon.headers.get("content-type"), "image/svg+xml");
  assert.equal(await icon.text(), readFileSync(join(import.meta.dirname, "../../chronex.svg"), "utf8"), "the same as on the desktop");
});

test("colors are those of My setup", async () => {
  const { at, count } = await page.pixels();
  for (const [part, x, y, color] of [
    ["top bar", 900, 19, "#ffffff"],
    ["left bar", 20, 700, "#ffffff"],
    ["right bar", 1900, 500, "#ffffff"],
    ["bottom bar", 900, 1070, "#ffffff"],
    ["gap under the top bar", 900, 40, "#ebebeb"],
    ["gap beside the left bar", 53, 500, "#ebebeb"],
    ["gap beside the right bar", 1872, 500, "#ebebeb"],
    ["symbol button", 130, 10, "#ebebeb"],
    ["price axis", 1868, 300, "#f4f4f4"],
    ["time axis", 60, 1038, "#f4f4f4"],
  ])
    assert.equal(at(x, y), color, part);
  for (const [part, color] of [
    ["falling candles", "#414141"],
    ["falling wicks", "#555555"],
    ["rising borders", "#787878"],
    ["rising wicks", "#5f5f5f"],
  ])
    assert.ok(count(color) > 300, `${part}: only ${count(color)} pixels of ${color}`);
  assert.ok(count("#f4f4f4") > 1_500_000, "the chart is mostly background");
  assert.equal(count("#d6dcde"), 0, "no grid");
});

test("crosshair and legend follow the mouse", async () => {
  assert.equal(await page.text(".legend"), legends.EUR_USD.at(-1), "the newest candle at first");
  await page.move(1000, 500);
  const cursor = (x, y) => page.run(`getComputedStyle(document.elementFromPoint(${x}, ${y})).cursor`);
  assert.equal(await cursor(1000, 500), "none", "only the crosshair on the plot");
  assert.notEqual(await cursor(1840, 500), "none", "price axis");
  assert.notEqual(await cursor(1000, 1025), "none", "time axis");
  const first = await shownCandle();
  const { at } = await page.pixels();
  const line = Array.from({ length: 60 }, (_, i) => at(60 + i, 500));
  assert.ok(line.includes("#9c9c9c") && line.includes("#f4f4f4"), "the crosshair is dashed");
  assert.equal(at(1812, 493), "#000000", "price label");
  assert.equal(at(1000, 1016), "#000000", "time label");
  await page.move(1100, 500);
  assert.ok((await shownCandle()) > first, "further right is a newer candle");
  await page.move(900, 19);
  assert.equal(await shownCandle(), legends.EUR_USD.length - 1, "the newest candle when the mouse is elsewhere");
});

test("mouse wheel zooms in and out", async () => {
  const visible = async () => {
    await page.move(300, 500);
    const left = await shownCandle();
    await page.move(1300, 500);
    return (await shownCandle()) - left;
  };
  const start = await visible();
  for (let i = 0; i < 5; i++) await page.wheel(1000, 500, -120);
  const zoomedIn = await visible();
  assert.ok(zoomedIn < start * 0.8, `${start} candles became ${zoomedIn}`);
  for (let i = 0; i < 10; i++) await page.wheel(1000, 500, 120);
  const zoomedOut = await visible();
  assert.ok(zoomedOut > zoomedIn * 1.3, `${zoomedIn} candles became ${zoomedOut}`);
});

test("dragging moves the candle with the mouse", async () => {
  await page.move(800, 500);
  const grabbed = await shownCandle();
  await page.drag(800, 1100, 500);
  assert.ok(Math.abs((await shownCandle()) - grabbed) <= 3, "the grabbed candle is still under the mouse");
  await page.move(800, 500);
  assert.ok((await shownCandle()) < grabbed - 20, "older candles came in from the left");
});

test("symbol button switches to gold and back", async () => {
  for (const [row, symbol, button] of [
    [92, "XAU_USD", "XAUUSD"],
    [60, "EUR_USD", "EURUSD"],
  ]) {
    await page.click(110, 19);
    await page.click(110, row);
    await page.move(900, 19); // Off the chart, where the legend shows the newest candle.
    await until(`${button} candles`, async () => (await page.text(".legend")) === legends[symbol].at(-1));
    assert.equal(await page.text(".symbol-button"), button);
    assert.equal(await page.text(".menu"), undefined, "the menu closes");
    await page.move(1000, 500);
    await shownCandle(symbol);
  }
  assert.deepEqual(page.errors, []);
});

// Last, because it stops the server.
test("a stopped server is explained and the chart stays", async () => {
  assert.deepEqual(page.errors, []);
  await app.stopServer();
  await page.click(110, 19);
  await page.click(110, 92);
  await until("the message", async () => (await page.text(".problem")) === "Can't reach the server. Is it running?");
  await shownCandle();
});
