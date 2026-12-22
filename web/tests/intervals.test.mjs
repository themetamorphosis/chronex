// Step 3: intervals and what is remembered, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start, until } from "./browser.mjs";
import { source } from "./source.mjs";

const { crosshairDate, price, tradingDay } = await source("format.ts");
const { FAVORITES, GROUPS, label } = await source("intervals.ts");
const NAMES = { EUR_USD: "Euro / U.S. Dollar", XAU_USD: "Gold / U.S. Dollar" };
const DECIMALS = { EUR_USD: 5, XAU_USD: 3 };
const ALL = GROUPS.flatMap(([, list]) => list);
const JUNE = Date.parse("2024-06-12T14:07Z") / 1000;

let app, page;
before(async () => void ({ page } = app = await start()));
after(() => app?.close());

const ask = async (query) => (await fetch(`${app.url}/api/candles?${query}`)).json();

/** Every candle there is, page by page. */
async function everything(symbol, tf) {
  let candles = [];
  for (let more = true, before = ""; more; before = `&before=${candles[0][0]}`) {
    const answer = await ask(`symbol=${symbol}&tf=${tf}&limit=5000${before}`);
    candles = [...answer.candles, ...candles];
    more = answer.more_before;
  }
  return candles;
}

const legend = (symbol, tf, [, o, h, l, c]) => {
  const [O, H, L, C] = [o, h, l, c].map((p) => price(p, DECIMALS[symbol]));
  return `${NAMES[symbol]} · ${label(tf)} O${O} H${H} L${L} C${C}`;
};

/** Opens the app as if this was remembered from last time. */
async function open(memory = {}) {
  page.errors.length = 0;
  await page.fresh(app.url, memory);
  await shows(memory.symbol ?? "EUR_USD", memory.tf ?? "4h");
}

const shows = (symbol, tf) =>
  until(`${symbol} ${tf}`, async () => (await page.text(".legend"))?.startsWith(`${NAMES[symbol]} · ${label(tf)} O`));

/** The middle of the chart without its price axis, whose width depends on the prices. */
const middle = () =>
  page.run(`(({ x, width }) => Math.round(x + width / 2 - 1))(document.querySelector(".canvas canvas").getBoundingClientRect())`);

const button = (text) => `[...document.querySelectorAll(".intervals > button")].find((b) => b.innerText === "${text}")`;
const choice = (tf, part) =>
  `[...document.querySelectorAll(".choice")].find((c) => c.innerText.trim() === "${label(tf)}").querySelector("${part}")`;
const press = (element) => page.run(`${element}.click()`);
const openMenu = () => press(`document.querySelector(".interval-more > button")`);
const topBar = () => page.run(`[...document.querySelectorAll(".intervals > button")].map((b) => b.innerText)`);
const active = () => page.run(`document.querySelector('.intervals > [aria-pressed="true"]').innerText`);

test("every interval on both symbols, from the menu", async () => {
  for (const symbol of Object.keys(NAMES)) {
    await open({ symbol });
    for (const tf of ALL) {
      await openMenu();
      await press(choice(tf, ".pick"));
      await shows(symbol, tf);
      const { candles } = await ask(`symbol=${symbol}&tf=${tf}&limit=1`);
      assert.ok((await page.text(".legend")).startsWith(legend(symbol, tf, candles[0])), `${symbol} ${tf}`);
      assert.equal(await active(), tf === "D" || tf === "W" ? tf : label(tf));
      assert.equal(await page.text(".interval-menu"), undefined, "the menu closes");
    }
  }
  assert.deepEqual(page.errors, []);
});

test("clicking quickly through the intervals ends at the last one", async () => {
  await open();
  assert.deepEqual(await topBar(), FAVORITES);
  for (const last of ["1m", "D", "15m"]) {
    await page.run(`for (const b of [...document.querySelectorAll(".intervals > button")]) b.click(); ${button(last)}.click()`);
    await shows("EUR_USD", last);
    await new Promise((done) => setTimeout(done, 500)); // Late answers would arrive now.
    await shows("EUR_USD", last);
    assert.equal(await active(), last);
  }
  assert.deepEqual(page.errors, []);
});

test("typing a number changes the interval", async () => {
  await open();
  for (const [typed, tf] of [["7", "7m"], ["2h", "2h"], ["1D", "D"], ["1M", "1M"], ["1m", "1m"], ["15", "15m"]]) {
    await page.type(typed);
    assert.equal(await page.run(`document.querySelector(".interval-box input").value`), typed);
    await page.key("Enter");
    await shows("EUR_USD", tf);
    assert.equal(await page.text(".interval-box"), undefined, "the box closes");
  }
  await page.type("2D");
  await page.key("Enter");
  assert.match(await page.text(".interval-box"), /Use 1 to 1440 minutes/, "it says what is possible");
  await page.key("Escape");
  assert.equal(await page.text(".interval-box"), undefined);
  await shows("EUR_USD", "15m");
});

test("a star adds and removes a favorite, also after a reload", async () => {
  await open();
  await openMenu();
  await press(choice("30m", ".star"));
  await press(choice("3m", ".star"));
  const expected = ["1m", "5m", "15m", "30m", "1h", "4h", "D", "W"];
  assert.deepEqual(await topBar(), expected);
  await page.reload();
  await shows("EUR_USD", "4h");
  assert.deepEqual(await topBar(), expected);
});

test("changing interval or symbol keeps the date in view", async () => {
  /** The candle in the middle is the one 12 June 2024, 14:07 UTC belongs to. */
  const inTheMiddle = async (symbol, tf) => {
    const { candles } = await ask(`symbol=${symbol}&tf=${tf}&before=${JUNE + 1}&limit=1`);
    await until(`${symbol} ${tf} at the date`, async () => {
      await page.move(await middle(), 500);
      return (await page.text(".legend")).startsWith(legend(symbol, tf, candles[0]));
    });
  };
  await open({ tf: "15m", place: { time: JUNE, offset: 0, spacing: 6 } });
  await inTheMiddle("EUR_USD", "15m");
  for (const tf of ["1m", "W", "4h", "1M", "D", "15m"]) {
    await openMenu();
    await press(choice(tf, ".pick"));
    await shows("EUR_USD", tf);
    await inTheMiddle("EUR_USD", tf);
  }
  await page.click(110, 19);
  await page.click(110, 92);
  await shows("XAU_USD", "15m");
  await inTheMiddle("XAU_USD", "15m");
});

test("symbol, interval and position are remembered", async () => {
  await open({ symbol: "XAU_USD", tf: "1h", place: { time: JUNE, offset: 0, spacing: 6 } });
  await page.drag(700, 1137, 500);
  await page.wheel(900, 500, -120);
  await page.move(900, 500);
  const seen = await page.text(".legend");
  await page.reload(); // At once, before the usual moment of saving.
  await shows("XAU_USD", "1h");
  await page.move(900, 500);
  await until(`the same candle: ${seen}`, async () => (await page.text(".legend")) === seen);
});

test("damaged memory doesn't stop the app", async () => {
  await page.fresh(app.url, { symbol: "GBP_USD", tf: "5x", favorites: ["1m", 7, "zz"], place: { time: "x" } });
  await shows("EUR_USD", "4h");
  assert.deepEqual(await topBar(), ["1m", "4h"]);
});

test("daily candles are Monday to Friday", async () => {
  for (const symbol of Object.keys(NAMES)) {
    const days = new Set((await everything(symbol, "D")).map(([time]) => crosshairDate(tradingDay(time)).slice(0, 3)));
    assert.deepEqual([...days].sort(), ["Fri", "Mon", "Thu", "Tue", "Wed"], symbol);
  }
});

// Last, because it stops the server.
test("without the server the chart stays and says why", async () => {
  await open({ tf: "15m" });
  assert.deepEqual(page.errors, []);
  await app.stopServer();
  await press(button("1h"));
  await until("the message", async () => (await page.text(".problem")) === "Can't reach the server. Is it running?");
  await shows("EUR_USD", "15m");
});
