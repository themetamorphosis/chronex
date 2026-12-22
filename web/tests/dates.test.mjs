// Step 5: date ranges, Go to date and the watchlist, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, page, ALT, open, press, setInput, shows } from "./looks.mjs";
import { source } from "./source.mjs";

const { price } = await source("format.ts");
const { label } = await source("intervals.ts");

const DAY = 86400;
const at = (text) => Date.parse(text) / 1000;
const ask = async (query) => (await fetch(`${app.url}/api/candles?${query}`)).json();
const memory = () => page.run(`JSON.parse(localStorage.getItem("chronex"))`);
const ohlc = ([, o, h, l, c], decimals = 5) => {
  const [O, H, L, C] = [o, h, l, c].map((p) => price(p, decimals));
  return `O${O} H${H} L${L} C${C}`;
};
const canvas = () =>
  page.run(`(({ x, width }) => ({ x, width }))(document.querySelector(".canvas canvas").getBoundingClientRect())`);
const legendAt = async (x) => {
  await page.move(Math.round(x), 600);
  return page.text(".legend");
};

/** The trading day of a time, worked out without the app's own code: New York's date seven hours later. */
const newYork = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const dayOf = (time) => newYork.format((time + 7 * 3600) * 1000);
const newYorkClock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", timeStyle: "medium" });
/** The clock time seven hours later, so that it starts at 00:00 when the trading day does. */
const clockOf = (time) => newYorkClock.format((time + 7 * 3600) * 1000);

for (const symbol of ["EUR_USD", "XAU_USD"])
  test(`each range button shows its period of ${symbol}`, async () => {
    const decimals = symbol === "EUR_USD" ? 5 : 3;
    for (const [range, tf, from] of [
      ["1D", "1m", 1],
      ["5D", "5m", 5],
      ["1M", "30m", (_, back) => back(0, 1)],
      ["3M", "1h", (_, back) => back(0, 3)],
      ["6M", "2h", (_, back) => back(0, 6)],
      ["YTD", "D", (_, __, newest) => `${newest.slice(0, 4)}-01-01`],
      ["1Y", "D", (_, back) => back(1, 0)],
      ["5Y", "W", (_, back) => back(5, 0)],
      ["All", "1M", () => ""],
    ]) {
      // Start far back, to see that the button comes to the newest candle.
      await open({ symbol, place: { time: at("2024-06-12T14:00Z"), offset: 0, spacing: 6 } });
      const { candles } = await ask(`symbol=${symbol}&tf=${tf}&limit=5000`);
      const days = [...new Set(candles.map(([time]) => dayOf(time)))];
      const newest = days.at(-1);
      /** The day after the same date so long ago. */
      const back = (years, months) => {
        const [y, m, d] = newest.split("-").map(Number);
        return new Date(Date.UTC(y - years, m - 1 - months, d + 1)).toISOString().slice(0, 10);
      };
      let expected;
      if (typeof from === "number") {
        // Everything after this time of day, so many trading days before the newest.
        const [day, clock] = [days.at(-1 - from), clockOf(candles.at(-1)[0])];
        expected = candles.filter(([time]) => dayOf(time) > day || (dayOf(time) === day && clockOf(time) > clock));
      } else {
        const start = from(days, back, newest);
        expected = candles.filter(([time]) => dayOf(time) >= start);
      }
      await press(".ranges button", range);
      await shows(label(tf));
      const place = await until(`${range} to be saved`, async () => {
        const saved = await memory();
        const room = saved.place.offset * saved.place.spacing;
        return saved.tf === tf && saved.place.time === null && Math.abs(room - 80) < 1 && saved.place;
      });
      const { x, width } = await canvas();
      // The canvas is as wide as the chart without its price axis.
      const shown = width / place.spacing - place.offset;
      assert.ok(Math.abs(shown - expected.length) < 1.5, `${range}: ${shown} candles, not ${expected.length}`);
      // The candle at the left edge is the first of the period, give or take the pixels there.
      const left = await legendAt(x + 1);
      const near = expected.slice(0, Math.ceil(2 / place.spacing) + 1);
      assert.ok(near.some((c) => left.includes(ohlc(c, decimals))), `${range}: ${left} at the left, not ${ohlc(expected[0], decimals)}`);
    }
    assert.deepEqual(page.errors, []);
  });

const goTo = async (date, time) => {
  await page.shortcut("KeyG", ALT);
  await until("the date box", () => page.run(`!!document.querySelector(".go-to")`));
  await setInput("Date", date);
  if (time) await setInput("Time", time);
  await press(".go-to button", "Go to");
};
const middle = async () => {
  const { x, width } = await canvas();
  return Math.round(x + width / 2 - 1);
};
const inMiddle = (candle, what) =>
  until(what, async () => (await legendAt(await middle())).includes(ohlc(candle)), 8000);

test("Go to date puts that moment in the middle, in the chosen timezone", async () => {
  await open({ tf: "1m" }, "1m");
  // Midnight in UTC+6 is 18:00 UTC the day before.
  const [first] = (await ask(`symbol=EUR_USD&tf=1m&after=${at("2024-02-13T18:00Z") - 1}&limit=1`)).candles;
  assert.equal(first[0], at("2024-02-13T18:00Z"));
  await goTo("2024-02-14");
  await inMiddle(first, "14 February 2024");
  // Friday 9 February in the evening, then past the weekend both ways.
  const [friday] = (await ask(`symbol=EUR_USD&tf=1m&before=${at("2024-02-09T21:00Z") + 1}&limit=1`)).candles;
  await goTo("2024-02-10", "03:00");
  await inMiddle(friday, "the end of Friday");
  const { x, width } = await canvas();
  const right = x + width - 100;
  const seen = [await legendAt(x + 100), await legendAt(right)];
  for (let i = 0; i < 4; i++) await page.drag(1500, 300, 600, 40);
  assert.notEqual(await legendAt(right), seen[1], "scrolled into the next week");
  for (let i = 0; i < 8; i++) await page.drag(300, 1500, 600, 40);
  assert.notEqual(await legendAt(x + 100), seen[0], "scrolled back before it");
  assert.equal(await page.text(".problem"), undefined);
  assert.deepEqual(page.errors, []);
});

test("Go to date works on daily, weekly and monthly candles", async () => {
  for (const tf of ["D", "W", "1M"]) {
    await open({ tf }, label(tf));
    const day = tf === "D" ? "2024-07-10" : tf === "W" ? "2024-07-08" : "2024-07-01";
    const { candles } = await ask(`symbol=EUR_USD&tf=${tf}&before=${at("2024-07-10T12:00Z")}&limit=1`);
    assert.equal(dayOf(candles[0][0]).slice(0, 8), day.slice(0, 8));
    await goTo("2024-07-10");
    assert.equal(await page.run(`!!document.querySelector('[aria-label="Time"]')`), false);
    await inMiddle(candles[0], `10 July 2024 on ${tf}`);
  }
});

test("the watchlist is closed at first, shows both symbols and stays as it was left", async () => {
  await open();
  const open_ = () => page.run(`!!document.querySelector(".watchlist")`);
  assert.equal(await open_(), false);
  await press('[title="Watchlist"]', "");
  const expected = [];
  for (const [symbol, name, decimals] of [["EUR_USD", "EURUSD", 5], ["XAU_USD", "XAUUSD", 3]]) {
    const { candles } = await ask(`symbol=${symbol}&tf=D&limit=2`);
    const [before, last] = [candles[0][4], candles[1][4]];
    const sign = (value) => (value < 0 ? "\u2212" : "+");
    const percent = ((last - before) / before) * 100;
    expected.push(
      `${name} ${price(last, decimals)} ${sign(last - before)}${price(Math.abs(last - before), decimals)} ${sign(percent)}${price(Math.abs(percent), 2)}%`,
    );
  }
  for (const line of expected) await until(line, async () => (await page.text(".watchlist"))?.includes(line));
  const text = await page.text(".watchlist");
  for (const part of ["Day's range", "Performance", "1W", "YTD", "1Y"]) assert.ok(text.includes(part), part);
  const size = await page.run(`document.querySelector(".watchlist").getBoundingClientRect().width`);
  assert.equal(size, 298);
  await press(".watchlist button", "XAUUSD");
  await until("gold on the chart", async () => (await page.text(".legend")).startsWith("Gold"));
  await page.reload();
  await shows();
  assert.equal(await open_(), true);
  await press('[title="Watchlist"]', "");
  assert.equal(await open_(), false);
  assert.deepEqual(page.errors, []);
});
